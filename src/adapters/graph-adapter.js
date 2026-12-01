/**
 * Microsoft 365 backend: SharePoint List via Microsoft Graph.
 *
 * Columns expected on the list (all text/choice, see docs/M365-SETUP.md):
 *   Title (unique key `{memberUpn}|{date}`), MemberUPN, MemberName, Date,
 *   Code (choice O/H/B/N/P), Location, LeaveType (choice annual/sick/other), Note
 *
 * Only public identifiers live in config.js; the access token comes from MSAL
 * at runtime and is never persisted by this adapter.
 */

import { normalizeEntry, entryKey, sortEntries } from '../entries.js';
import { ConflictError, BatchWriteError } from './errors.js';

export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
export const SELECT_FIELDS = [
  'Title',
  'MemberUPN',
  'MemberName',
  'Date',
  'Code',
  'Location',
  'LeaveType',
  'Note',
];
export const BATCH_SIZE = 20;
export const NON_INDEXED_PREFER = 'HonorNonIndexedQueriesWarningMayFailRandomly';

export class GraphError extends Error {
  constructor(status, message, body) {
    super(message || `Graph request failed (${status})`);
    this.name = 'GraphError';
    this.status = status;
    this.body = body;
  }
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    return headers.get(name) ?? headers.get(name.toLowerCase()) ?? null;
  }
  const wanted = name.toLowerCase();
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === wanted);
  return key ? headers[key] : null;
}

function retryAfterMs(headers) {
  const raw = headerValue(headers, 'Retry-After');
  if (raw === null || raw === undefined) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const when = Date.parse(String(raw));
  if (Number.isFinite(when)) return Math.max(0, when - Date.now());
  return null;
}

function etagOf(value) {
  if (!value || typeof value !== 'object') return null;
  return (
    value['@odata.etag'] ??
    value.etag ??
    value.fields?.['@odata.etag'] ??
    null
  );
}

export class GraphAdapter {
  /**
   * @param {Object} opts
   * @param {string} [opts.siteId]
   * @param {string} [opts.siteUrl] e.g. https://contoso.sharepoint.com/sites/PM
   * @param {string} opts.listName
   * @param {() => Promise<string>} opts.getToken
   * @param {typeof fetch} [opts.fetchImpl]
   * @param {{upn:string,name:string}[]} [opts.roster]
   * @param {number} [opts.batchSize]
   * @param {number} [opts.maxRetries]
   * @param {(ms:number)=>Promise<void>} [opts.sleep]
   */
  constructor({
    siteId,
    siteUrl,
    listName = 'TeamCast',
    getToken,
    fetchImpl,
    roster = [],
    batchSize = BATCH_SIZE,
    maxRetries = 3,
    sleep,
  }) {
    if (!listName) throw new Error('listName is required');
    if (typeof getToken !== 'function') throw new Error('getToken is required');
    this.siteId = siteId || null;
    this.siteUrl = siteUrl || null;
    this.listName = listName;
    this.getToken = getToken;
    this.fetchImpl = fetchImpl ?? globalThis.fetch;
    this.roster = roster;
    this.batchSize = batchSize;
    this.maxRetries = maxRetries;
    this.sleep = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.listId = null;
    this.me = null;
  }

  async init() {
    if (!this.siteId && this.siteUrl) this.siteId = await this._resolveSiteId(this.siteUrl);
    if (!this.siteId) throw new Error('Either siteId or siteUrl must be configured');
    const list = await this._fetchJson(
      `/sites/${this.siteId}/lists/${encodeURIComponent(this.listName)}?$select=id,displayName`,
    );
    this.listId = list?.id;
    if (!this.listId) throw new Error(`SharePoint list not found: ${this.listName}`);
    return this;
  }

  _ensureReady() {
    if (!this.siteId || !this.listId) throw new Error('GraphAdapter.init() must run first');
  }

  _url(path) {
    return path.startsWith('http') ? path : `${GRAPH_BASE}${path}`;
  }

  async _resolveSiteId(siteUrl) {
    let parsed;
    try {
      parsed = new URL(siteUrl);
    } catch {
      throw new Error(`Invalid siteUrl: ${siteUrl}`);
    }
    const path = parsed.pathname.replace(/\/+$/, '');
    const site = await this._fetchJson(`/sites/${parsed.host}:${path}`);
    if (!site?.id) throw new Error(`Site not found: ${siteUrl}`);
    return site.id;
  }

  /**
   * Single HTTP round-trip with bearer token and 429/503 retry.
   * @returns {Promise<any>} parsed JSON (or null for 204)
   */
  async _fetchJson(path, { method = 'GET', body, headers = {} } = {}) {
    const token = await this.getToken();
    const requestHeaders = {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...headers,
    };
    if (body !== undefined && !('Content-Type' in requestHeaders)) {
      requestHeaders['Content-Type'] = 'application/json';
    }

    let attempt = 0;
    for (;;) {
      const response = await this.fetchImpl(this._url(path), {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const status = response.status ?? 200;
      if ((status === 429 || status === 503) && attempt < this.maxRetries) {
        attempt += 1;
        const wait = retryAfterMs(response.headers) ?? Math.min(1000 * 2 ** attempt, 30000);
        await this.sleep(wait);
        continue;
      }
      if (!response.ok) {
        const { message, body } = await this._readError(response);
        throw new GraphError(status, message, body);
      }
      if (status === 204) return null;
      if (typeof response.json !== 'function') return null;
      return response.json();
    }
  }

  async _readError(response) {
    let body = '';
    try {
      if (typeof response.text === 'function') body = await response.text();
      else if (typeof response.json === 'function') body = JSON.stringify(await response.json());
    } catch {
      body = '';
    }
    let message = '';
    try {
      message = JSON.parse(body)?.error?.message ?? '';
    } catch {
      message = '';
    }
    return { message: message || `Graph request failed (${response.status})`, body };
  }

  _itemsPath(query = '') {
    this._ensureReady();
    return `/sites/${this.siteId}/lists/${this.listId}/items${query ? `?${query}` : ''}`;
  }

  _itemPath(id, suffix = '') {
    this._ensureReady();
    return `/sites/${this.siteId}/lists/${this.listId}/items/${id}${suffix}`;
  }

  _itemsQuery({ filter, select = SELECT_FIELDS, top = 999 } = {}) {
    const params = [
      '$select=id',
      `$expand=${encodeURIComponent(`fields($select=${select.join(',')})`)}`,
      `$top=${top}`,
    ];
    if (filter) params.push(`$filter=${encodeURIComponent(filter)}`);
    return params.join('&');
  }

  /** Follow `@odata.nextLink` until the collection is exhausted. */
  async _paged(url, headers = {}) {
    const items = [];
    let next = url;
    while (next) {
      const page = await this._fetchJson(next, { headers });
      items.push(...(page?.value ?? []));
      next = page?.['@odata.nextLink'] ?? null;
    }
    return items;
  }

  async getCurrentUser() {
    if (this.me) return { ...this.me };
    const me = await this._fetchJson('/me?$select=userPrincipalName,displayName,mail');
    this.me = {
      upn: me.userPrincipalName ?? me.mail ?? '',
      name: me.displayName ?? me.userPrincipalName ?? '',
    };
    return { ...this.me };
  }

  async listMembers() {
    this._ensureReady();
    const items = await this._paged(
      this._itemsPath(this._itemsQuery({ select: ['MemberUPN', 'MemberName'] })),
      { Prefer: NON_INDEXED_PREFER },
    );
    const members = [];
    const seen = new Set();
    for (const roster of this.roster) {
      const upn = String(roster.upn ?? '').trim();
      if (!upn || seen.has(upn.toLowerCase())) continue;
      seen.add(upn.toLowerCase());
      members.push({ upn, name: roster.name ?? upn });
    }
    for (const item of items) {
      const fields = item.fields ?? {};
      const upn = String(fields.MemberUPN ?? '').trim();
      if (!upn || seen.has(upn.toLowerCase())) continue;
      seen.add(upn.toLowerCase());
      members.push({ upn, name: fields.MemberName ?? upn });
    }

    // A first-time user has no list items yet; make sure the signed-in user
    // still sees their own row (and can start filling it).
    if (!this.me) {
      try {
        await this.getCurrentUser();
      } catch {
        /* /me may be unavailable; membership still works from list/roster */
      }
    }
    const me = this.me;
    if (me?.upn && !seen.has(me.upn.toLowerCase())) {
      seen.add(me.upn.toLowerCase());
      members.push({ upn: me.upn, name: me.name || me.upn });
    }
    return members;
  }

  async listEntries(fromDate, toDate) {
    this._ensureReady();
    const filter = `fields/Date ge '${fromDate}' and fields/Date le '${toDate}'`;
    const items = await this._paged(this._itemsPath(this._itemsQuery({ filter })), {
      Prefer: NON_INDEXED_PREFER,
    });
    return sortEntries(items.map(itemToEntry).filter(Boolean));
  }

  async _findItem(memberUpn, date) {
    const key = entryKey(memberUpn, date).replace(/'/g, "''");
    const filter = `fields/Title eq '${key}'`;
    const items = await this._paged(
      this._itemsPath(this._itemsQuery({ filter, select: ['Title'], top: 1 })),
      { Prefer: NON_INDEXED_PREFER },
    );
    const item = items[0];
    if (!item) return null;
    return { id: item.id, etag: item['@odata.etag'] ?? item.etag ?? null };
  }

  async _findItemId(memberUpn, date) {
    return (await this._findItem(memberUpn, date))?.id ?? null;
  }

  /** Existing items in a date range, keyed by `upn|date`. */
  async _existingItems(fromDate, toDate) {
    const filter = `fields/Date ge '${fromDate}' and fields/Date le '${toDate}'`;
    const items = await this._paged(
      this._itemsPath(
        this._itemsQuery({ filter, select: ['Title', 'MemberUPN', 'Date', 'Code'] }),
      ),
      { Prefer: NON_INDEXED_PREFER },
    );
    const map = new Map();
    for (const item of items) {
      const fields = item.fields ?? {};
      const title = String(fields.Title ?? '').trim().toLowerCase();
      const key =
        title ||
        (fields.MemberUPN && fields.Date
          ? entryKey(fields.MemberUPN, String(fields.Date).slice(0, 10))
          : '');
      if (key) {
        map.set(key, {
          id: item.id,
          etag: item['@odata.etag'] ?? item.etag ?? null,
        });
      }
    }
    return map;
  }

  async upsertEntry(entry, options = {}) {
    this._ensureReady();
    const next = normalizeEntry(entry);
    const hasExpected = Object.prototype.hasOwnProperty.call(options, 'expected');
    const expected = options.expected ?? null;
    const existing = await this._findItem(next.memberUpn, next.date);

    if (hasExpected) {
      if (!expected && existing) {
        throw new ConflictError('This cell was created in another session');
      }
      if (expected && !existing) {
        throw new ConflictError('This cell was deleted in another session');
      }
      if (expected?.etag && existing?.etag && expected.etag !== existing.etag) {
        throw new ConflictError('This cell was changed in another session');
      }
    }

    const fields = entryToFields(next);
    let response = null;
    try {
      if (existing) {
        if (!existing.etag) {
          throw new ConflictError('Item has no etag; refusing to overwrite');
        }
        response = await this._fetchJson(this._itemPath(existing.id, '/fields'), {
          method: 'PATCH',
          body: fields,
          headers: { 'If-Match': existing.etag },
        });
      } else {
        response = await this._fetchJson(this._itemsPath(), {
          method: 'POST',
          body: { fields },
        });
      }
    } catch (error) {
      if (error?.status === 412) {
        throw new ConflictError('This cell was changed in another session');
      }
      throw error;
    }

    let etag = etagOf(response);
    if (!etag) {
      try {
        etag = (await this._findItem(next.memberUpn, next.date))?.etag ?? null;
      } catch {
        etag = null;
      }
    }
    return { ...next, etag };
  }

  async upsertEntries(entries, options = {}) {
    this._ensureReady();
    const normalized = entries.map((entry) => {
      const next = normalizeEntry(entry);
      if (entry?.etag) next.etag = entry.etag;
      return next;
    });
    const saved = [];
    const failures = [];
    const detailed = Boolean(options.detailed);

    for (let i = 0; i < normalized.length; i += this.batchSize) {
      const chunk = normalized.slice(i, i + this.batchSize);
      const dates = chunk.map((e) => e.date).sort();
      const existing = await this._existingItems(dates[0], dates[dates.length - 1]);

      const requests = [];
      const planned = [];
      chunk.forEach((entry, index) => {
        const key = entryKey(entry.memberUpn, entry.date);
        const found = existing.get(key);
        const expectedEtag = entry.etag ?? null;

        // A planned entry that carried an etag must still match the item on
        // the server; otherwise this is a stale write.
        if (found && expectedEtag && found.etag && expectedEtag !== found.etag) {
          failures.push({
            key,
            status: 412,
            reason: 'This cell was changed in another session',
          });
          return;
        }

        const requestId = String(index + 1);
        const fields = entryToFields(entry);
        if (found && !found.etag) {
          failures.push({
            key,
            status: 412,
            reason: 'Item has no etag; refusing to overwrite',
          });
          return;
        }
        const headers = { 'Content-Type': 'application/json' };
        if (found?.etag) headers['If-Match'] = found.etag;
        requests.push(
          found
            ? {
                id: requestId,
                method: 'PATCH',
                url: `/sites/${this.siteId}/lists/${this.listId}/items/${found.id}/fields`,
                headers,
                body: fields,
              }
            : {
                id: requestId,
                method: 'POST',
                url: `/sites/${this.siteId}/lists/${this.listId}/items`,
                headers,
                body: { fields },
              },
        );
        planned.push({ id: requestId, key, entry });
      });

      if (!requests.length) continue;
      const responses = await this._batch(requests);
      const byId = new Map(responses.map((response) => [String(response.id), response]));
      const chunkSaved = [];
      for (const item of planned) {
        const response = byId.get(item.id);
        if (!response) {
          failures.push({
            key: item.key,
            status: 0,
            reason: 'Missing batch response',
          });
        } else if (response.status >= 400) {
          failures.push({
            key: item.key,
            status: response.status,
            reason:
              response.body?.error?.message ??
              `Batch request failed (${response.status})`,
          });
        } else {
          // Start with no etag: if the response/refresh cannot provide the
          // new one, never keep the pre-write etag (that would cause a false
          // conflict on the next action in this session).
          const entry = { ...item.entry, etag: null };
          const etag = etagOf(response.body) ?? etagOf(response);
          if (etag) entry.etag = etag;
          chunkSaved.push(entry);
        }
      }

      // Fields PATCH responses usually omit the item wrapper, so fetch the
      // affected dates once to pick up the new etags before handing entries
      // back to the UI.
      if (chunkSaved.some((entry) => !entry.etag)) {
        try {
          const refreshed = await this._existingItems(dates[0], dates[dates.length - 1]);
          for (const entry of chunkSaved) {
            const fresh = refreshed.get(entryKey(entry.memberUpn, entry.date));
            if (fresh?.etag) entry.etag = fresh.etag;
          }
        } catch {
          /* leave etag missing; the caller can re-read the dates */
        }
      }
      saved.push(...chunkSaved);
    }

    if (failures.length && !detailed) {
      throw new BatchWriteError(`${failures.length} entries failed`, { saved, failures });
    }
    return detailed ? { saved, failures } : saved;
  }

  /**
   * POST /$batch. Returns every response (including 4xx) so the caller can
   * report per-entry failures; only 429 is retried.
   */
  async _batch(requests) {
    let pending = requests;
    let attempt = 0;
    const done = [];
    while (pending.length) {
      const data = await this._fetchJson('/$batch', {
        method: 'POST',
        body: { requests: pending },
      });
      const responses = data?.responses ?? [];
      const byId = new Map(responses.map((response) => [String(response.id), response]));
      const retry = [];
      let wait = null;
      for (const request of pending) {
        const response = byId.get(String(request.id));
        if (!response) {
          done.push({
            id: request.id,
            status: 0,
            body: { error: { message: 'Missing batch response' } },
          });
          continue;
        }
        if (response.status === 429) {
          retry.push(request);
          const raw = Number(headerValue(response.headers, 'Retry-After') ?? 0);
          wait = Math.max(wait ?? 0, Number.isFinite(raw) ? raw * 1000 : 0);
          continue;
        }
        done.push(response);
      }

      pending = retry;
      if (pending.length) {
        attempt += 1;
        if (attempt > this.maxRetries) {
          for (const request of pending) {
            done.push({
              id: request.id,
              status: 429,
              body: { error: { message: 'Graph batch throttled' } },
            });
          }
          pending = [];
          break;
        }
        await this.sleep(wait ?? Math.min(1000 * 2 ** attempt, 30000));
      }
    }
    return done;
  }

  async deleteEntry(memberUpn, date, options = {}) {
    this._ensureReady();
    const hasExpected = Object.prototype.hasOwnProperty.call(options, 'expected');
    const expected = options.expected ?? null;
    const existing = await this._findItem(memberUpn, date);

    if (hasExpected) {
      if (!expected && existing) {
        throw new ConflictError('This cell was created in another session');
      }
      if (expected && !existing) {
        throw new ConflictError('This cell was deleted in another session');
      }
      if (expected?.etag && existing?.etag && expected.etag !== existing.etag) {
        throw new ConflictError('This cell was changed in another session');
      }
    }

    if (!existing) return;
    if (!existing.etag) {
      throw new ConflictError('Item has no etag; refusing to delete');
    }
    try {
      await this._fetchJson(this._itemPath(existing.id), {
        method: 'DELETE',
        headers: { 'If-Match': existing.etag },
      });
    } catch (error) {
      if (error?.status === 412) {
        throw new ConflictError('This cell was changed in another session');
      }
      throw error;
    }
  }
}

export function entryToFields(entry) {
  return {
    Title: `${entry.memberUpn}|${entry.date}`,
    MemberUPN: entry.memberUpn,
    MemberName: entry.memberName ?? '',
    Date: entry.date,
    Code: entry.code,
    Location: entry.code === 'B' ? (entry.location ?? '') : '',
    LeaveType: entry.code === 'P' && entry.leaveType ? entry.leaveType : '',
    Note: entry.note ?? '',
  };
}

/** @returns {import('../entries.js').Entry|null} */
export function itemToEntry(item) {
  const fields = item?.fields ?? item ?? {};
  const rawDate = String(fields.Date ?? '').trim();
  const entry = {
    memberUpn: String(fields.MemberUPN ?? '').trim(),
    memberName: String(fields.MemberName ?? '').trim(),
    date: rawDate.slice(0, 10),
    code: String(fields.Code ?? '').toUpperCase(),
    location: fields.Location ?? '',
    leaveType: fields.LeaveType ? String(fields.LeaveType).toLowerCase() : null,
    note: fields.Note ?? '',
  };
  if (!entry.memberUpn || !entry.date || !entry.code) return null;
  try {
    const normalized = normalizeEntry(entry);
    normalized.etag = item?.['@odata.etag'] ?? item?.etag ?? null;
    return normalized;
  } catch {
    return null;
  }
}
