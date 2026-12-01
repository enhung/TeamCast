import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GRAPH_BASE,
  GraphAdapter,
  GraphError,
  entryToFields,
  itemToEntry,
} from '../src/adapters/graph-adapter.js';
import { ConflictError } from '../src/adapters/errors.js';

function json(data, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    async json() {
      return data;
    },
    async text() {
      return typeof data === 'string' ? data : JSON.stringify(data);
    },
  };
}

const LIST_ROUTE = /\/lists\/TeamCast/;
const decode = (url) => decodeURIComponent(url);

function serverItem(id, fields, etag = null) {
  return { id, '@odata.etag': etag, fields };
}

function setup(handler, opts = {}) {
  const calls = [];
  const sleepMs = [];
  const adapter = new GraphAdapter({
    siteId: 'site-1',
    listName: 'TeamCast',
    getToken: async () => 'test-token',
    fetchImpl: async (url, init = {}) => {
      const call = {
        url,
        method: init.method ?? 'GET',
        headers: init.headers ?? {},
        body: init.body ? JSON.parse(init.body) : null,
      };
      calls.push(call);
      return handler(call);
    },
    sleep: async (ms) => {
      sleepMs.push(ms);
    },
    ...opts,
  });
  return { adapter, calls, sleepMs };
}

async function initialized(handler, opts) {
  const base = setup((call) => {
    if (LIST_ROUTE.test(call.url)) return json({ id: 'list-1', displayName: 'TeamCast' });
    return handler(call);
  }, opts);
  await base.adapter.init();
  return base;
}

test('init resolves the SharePoint list id', async () => {
  const { adapter, calls } = await initialized(() => json({}));
  assert.equal(adapter.listId, 'list-1');
  assert.match(decode(calls[0].url), /\/sites\/site-1\/lists\/TeamCast/);
  assert.equal(calls[0].headers.Authorization, 'Bearer test-token');
});

test('init resolves siteId from siteUrl', async () => {
  const { adapter, calls } = await initialized(() => json({}));
  assert.equal(adapter.siteId, 'site-1');

  const calls2 = [];
  const fromUrl = new GraphAdapter({
    siteUrl: 'https://contoso.sharepoint.com/sites/PM',
    listName: 'TeamCast',
    getToken: async () => 't',
    fetchImpl: async (url) => {
      calls2.push(url);
      if (url.includes('/sites/contoso.sharepoint.com:/sites/PM')) return json({ id: 'site-9' });
      if (url.includes('/sites/site-9/lists/TeamCast')) return json({ id: 'list-9' });
      return json({ value: [] });
    },
  });
  await fromUrl.init();
  assert.equal(fromUrl.siteId, 'site-9');
  assert.match(calls2[0], /contoso\.sharepoint\.com:\/sites\/PM/);
});

test('getCurrentUser maps /me', async () => {
  const { adapter } = await initialized(() =>
    json({ userPrincipalName: 'a@contoso.com', displayName: '王小明' }),
  );
  assert.deepEqual(await adapter.getCurrentUser(), { upn: 'a@contoso.com', name: '王小明' });
});

test('listEntries queries the date filter, follows paging and sends Prefer', async () => {
  const page2 = `${GRAPH_BASE}/sites/site-1/lists/list-1/items?page=2`;
  const { adapter, calls } = await initialized((call) => {
    if (call.url.includes('page=2')) {
      return json({
        value: [
          serverItem('2', {
            Title: 'b@x.com|2026-12-01',
            MemberUPN: 'b@x.com',
            MemberName: 'B',
            Date: '2026-12-01T00:00:00Z',
            Code: 'P',
            LeaveType: 'annual',
          }),
        ],
      });
    }
    const label = decode(call.url);
    assert.match(label, /fields\/Date ge '2026-11-30' and fields\/Date le '2026-12-04'/);
    return json({
      value: [
        serverItem('1', {
          Title: 'a@x.com|2026-11-30',
          MemberUPN: 'a@x.com',
          MemberName: 'A',
          Date: '2026-11-30',
          Code: 'B',
          Location: 'Tokyo',
          Note: 'kickoff',
        }),
      ],
      '@odata.nextLink': page2,
    });
  });

  const entries = await adapter.listEntries('2026-11-30', '2026-12-04');
  assert.equal(entries.length, 2);
  assert.equal(entries[0].code, 'B');
  assert.equal(entries[0].location, 'Tokyo');
  assert.equal(entries[1].date, '2026-12-01');
  assert.equal(entries[1].leaveType, 'annual');

  const itemCalls = calls.filter((c) => c.url.includes('/items'));
  assert.equal(itemCalls.length, 2);
  assert.ok(itemCalls.every((c) => c.headers.Prefer === 'HonorNonIndexedQueriesWarningMayFailRandomly'));
  assert.equal(itemCalls[1].url, page2);
});

test('listMembers merges roster and list entries without duplicates', async () => {
  const { adapter } = await initialized((call) => {
    if (call.url.includes('/items')) {
      return json({
        value: [
          serverItem('1', { MemberUPN: 'a@x.com', MemberName: 'A from list' }),
          serverItem('2', { MemberUPN: 'z@x.com', MemberName: 'Z' }),
        ],
      });
    }
    return json({ value: [] });
  });

  adapter.roster = [
    { upn: 'a@x.com', name: 'A roster' },
    { upn: 'b@x.com', name: 'B roster' },
  ];
  const members = await adapter.listMembers();
  assert.deepEqual(
    members.map((m) => m.upn),
    ['a@x.com', 'b@x.com', 'z@x.com'],
  );
  assert.equal(members[0].name, 'A roster');
});

test('upsertEntry creates a new item with the Title key', async () => {
  const { adapter, calls } = await initialized((call) => {
    if (decode(call.url).includes("fields/Title eq 'a@x.com|2026-12-01'")) {
      return json({ value: [] });
    }
    if (call.method === 'POST') return json({ id: 'new-1' }, { status: 201 });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });

  const saved = await adapter.upsertEntry({
    memberUpn: 'a@x.com',
    memberName: 'A',
    date: '2026-12-01',
    code: 'B',
    location: 'Tokyo',
  });
  assert.equal(saved.code, 'B');

  const post = calls.find((c) => c.method === 'POST');
  assert.ok(post.url.endsWith('/lists/list-1/items'));
  assert.equal(post.body.fields.Title, 'a@x.com|2026-12-01');
  assert.equal(post.body.fields.MemberUPN, 'a@x.com');
  assert.equal(post.body.fields.Code, 'B');
  assert.equal(post.body.fields.Location, 'Tokyo');
  assert.equal(post.body.fields.Note, '');
});

test('upsertEntry updates an existing item with PATCH', async () => {
  const { adapter, calls } = await initialized((call) => {
    if (decode(call.url).includes('fields/Title eq')) {
      return json({
        value: [
          {
            id: '7',
            '@odata.etag': 'W/"7"',
            fields: { Title: 'a@x.com|2026-12-01' },
          },
        ],
      });
    }
    if (call.method === 'PATCH') return json({ id: '7' });
    throw new Error('unexpected');
  });

  await adapter.upsertEntry({
    memberUpn: 'a@x.com',
    memberName: 'A',
    date: '2026-12-01',
    code: 'H',
  });

  assert.equal(calls.some((c) => c.method === 'POST'), false);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.ok(patch.url.endsWith('/items/7/fields'));
  assert.equal(patch.headers['If-Match'], 'W/"7"');
  assert.equal(patch.body.Code, 'H');
});

test('listEntries exposes @odata.etag for concurrency checks', async () => {
  const { adapter } = await initialized(() =>
    json({
      value: [
        {
          id: '1',
          '@odata.etag': 'W/"1"',
          fields: {
            Title: 'a@x.com|2026-12-01',
            MemberUPN: 'a@x.com',
            Date: '2026-12-01',
            Code: 'H',
          },
        },
      ],
    }),
  );
  const [entry] = await adapter.listEntries('2026-12-01', '2026-12-01');
  assert.equal(entry.etag, 'W/"1"');
});

test('upsertEntry uses If-Match and rejects a stale etag before PATCH', async () => {
  const etag = 'W/"old"';
  const { adapter, calls } = await initialized((call) => {
    if (decode(call.url).includes('fields/Title eq')) {
      return json({
        value: [
          {
            id: '7',
            '@odata.etag': etag,
            fields: { Title: 'a@x.com|2026-12-01' },
          },
        ],
      });
    }
    if (call.method === 'PATCH') return json({ id: '7' });
    throw new Error('unexpected');
  });
  const entry = {
    memberUpn: 'a@x.com',
    memberName: 'A',
    date: '2026-12-01',
    code: 'H',
  };

  await assert.rejects(
    () => adapter.upsertEntry(entry, { expected: { ...entry, etag: 'W/"stale"' } }),
    ConflictError,
  );
  assert.equal(calls.some((c) => c.method === 'PATCH'), false);

  await adapter.upsertEntry(entry, { expected: { ...entry, etag } });
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.headers['If-Match'], etag);
});

test('a 412 from PATCH surfaces as ConflictError', async () => {
  const { adapter } = await initialized((call) => {
    if (decode(call.url).includes('fields/Title eq')) {
      return json({
        value: [
          {
            id: '7',
            '@odata.etag': 'W/"old"',
            fields: { Title: 'a@x.com|2026-12-01' },
          },
        ],
      });
    }
    if (call.method === 'PATCH') {
      return json({ error: { message: 'precondition failed' } }, { status: 412 });
    }
    throw new Error('unexpected');
  });

  await assert.rejects(
    () =>
      adapter.upsertEntry(
        { memberUpn: 'a@x.com', memberName: 'A', date: '2026-12-01', code: 'H' },
        { expected: { etag: 'W/"old"' } },
      ),
    ConflictError,
  );
});

test('a first-time user with no entries still appears in listMembers', async () => {
  const { adapter } = await initialized((call) => {
    if (call.url.includes('/me?')) {
      return json({ userPrincipalName: 'new@x.com', displayName: 'New Person' });
    }
    return json({ value: [] });
  });
  adapter.roster = [];
  const members = await adapter.listMembers();
  assert.deepEqual(members, [{ upn: 'new@x.com', name: 'New Person' }]);
});

test('deleteEntry finds the item and deletes it, no-op when absent', async () => {
  let hasItem = true;
  const { adapter, calls } = await initialized((call) => {
    if (decode(call.url).includes('fields/Title eq')) {
      return json({ value: hasItem ? [{ id: '9', '@odata.etag': 'W/"9"', fields: {} }] : [] });
    }
    if (call.method === 'DELETE') return json(null, { status: 204 });
    throw new Error('unexpected');
  });

  await adapter.deleteEntry('a@x.com', '2026-12-02');
  const del = calls.find((c) => c.method === 'DELETE');
  assert.ok(del.url.endsWith('/items/9'));
  assert.equal(del.headers['If-Match'], 'W/"9"');

  hasItem = false;
  const before = calls.length;
  await adapter.deleteEntry('a@x.com', '2026-12-03');
  assert.equal(calls.length, before + 1);
});

test('upsertEntries sends If-Match on every PATCH and reports per-entry failures', async () => {
  const entries = Array.from({ length: 20 }, (_, i) => ({
    memberUpn: `m${i}@x.com`,
    memberName: `M${i}`,
    date: `2026-12-${String((i % 20) + 1).padStart(2, '0')}`,
    code: 'O',
  }));
  const { adapter, calls } = await initialized((call) => {
    if (call.url.includes('/items') && call.method === 'GET') {
      return json({
        value: entries.map((entry, i) => ({
          id: String(i + 1),
          '@odata.etag': `W/"${i + 1}"`,
          fields: {
            Title: `${entry.memberUpn}|${entry.date}`,
            MemberUPN: entry.memberUpn,
            Date: entry.date,
            Code: 'O',
          },
        })),
      });
    }
    if (call.url.endsWith('/$batch')) {
      return json({
        responses: call.body.requests.map((request) => {
          if (request.id === '3') {
            return {
              id: request.id,
              status: 412,
              body: { error: { message: 'etag mismatch' } },
            };
          }
          if (request.id === '7') {
            return {
              id: request.id,
              status: 403,
              body: { error: { message: 'access denied' } },
            };
          }
          return { id: request.id, status: 200, body: {} };
        }),
      });
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });

  const result = await adapter.upsertEntries(entries, { detailed: true });
  assert.equal(result.saved.length, 18);
  assert.equal(result.failures.length, 2);
  assert.deepEqual(
    result.failures.map((failure) => failure.status).sort((a, b) => a - b),
    [403, 412],
  );
  assert.ok(result.failures.every((failure) => failure.key && failure.reason));

  const batch = calls.find((call) => call.url.endsWith('/$batch'));
  assert.equal(batch.body.requests.length, 20);
  assert.ok(batch.body.requests.every((request) => request.method === 'PATCH'));
  assert.ok(batch.body.requests.every((request) => request.headers['If-Match']));
});

test('upsertEntries retries 429 responses inside $batch', async () => {
  const entries = [
    { memberUpn: 'm1@x.com', memberName: 'M1', date: '2026-12-01', code: 'O' },
    { memberUpn: 'm2@x.com', memberName: 'M2', date: '2026-12-01', code: 'H' },
  ];
  let batchCalls = 0;
  const { adapter, sleepMs } = await initialized((call) => {
    if (call.url.includes('/items') && call.method === 'GET') {
      return json({ value: [] });
    }
    if (call.url.endsWith('/$batch')) {
      batchCalls += 1;
      if (batchCalls === 1) {
        return json({
          responses: call.body.requests.map((request, index) =>
            index === 0
              ? {
                  id: request.id,
                  status: 429,
                  headers: { 'Retry-After': '1' },
                  body: { error: { message: 'slow down' } },
                }
              : { id: request.id, status: 201, body: {} },
          ),
        });
      }
      return json({
        responses: call.body.requests.map((request) => ({
          id: request.id,
          status: 201,
          body: {},
        })),
      });
    }
    throw new Error('unexpected');
  });

  const result = await adapter.upsertEntries(entries, { detailed: true });
  assert.equal(result.failures.length, 0);
  assert.equal(result.saved.length, 2);
  assert.equal(batchCalls, 2);
  assert.ok(sleepMs.includes(1000));
});

test('deleteEntry uses If-Match and rejects a stale etag', async () => {
  const { adapter, calls } = await initialized((call) => {
    if (decode(call.url).includes('fields/Title eq')) {
      return json({
        value: [
          {
            id: '9',
            '@odata.etag': 'W/"old"',
            fields: { Title: 'a@x.com|2026-12-02' },
          },
        ],
      });
    }
    if (call.method === 'DELETE') return json(null, { status: 204 });
    throw new Error('unexpected');
  });
  const expected = { memberUpn: 'a@x.com', date: '2026-12-02', code: 'N', etag: 'W/"old"' };

  await adapter.deleteEntry('a@x.com', '2026-12-02', { expected });
  const del = calls.find((call) => call.method === 'DELETE');
  assert.equal(del.headers['If-Match'], 'W/"old"');

  await assert.rejects(
    () =>
      adapter.deleteEntry('a@x.com', '2026-12-02', {
        expected: { ...expected, etag: 'W/"stale"' },
      }),
    ConflictError,
  );
});

test('upsertEntries marks a stale planned etag as 412 and sends no request', async () => {
  const entry = {
    memberUpn: 'm1@x.com',
    memberName: 'M1',
    date: '2026-12-01',
    code: 'H',
    etag: 'W/"stale"',
  };
  const { adapter, calls } = await initialized((call) => {
    if (call.url.includes('/items') && call.method === 'GET') {
      return json({
        value: [
          {
            id: '41',
            '@odata.etag': 'W/"current"',
            fields: { MemberUPN: 'm1@x.com', Date: '2026-12-01', Code: 'O' },
          },
        ],
      });
    }
    throw new Error('batch should not be called');
  });

  const result = await adapter.upsertEntries([entry], { detailed: true });
  assert.equal(result.saved.length, 0);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].status, 412);
  assert.equal(calls.some((call) => call.url.endsWith('/$batch')), false);
});

test('upsertEntries uses $batch in chunks of 20 (or the configured size)', async () => {
  const entries = [1, 2, 3].map((n) => ({
    memberUpn: `m${n}@x.com`,
    memberName: `M${n}`,
    date: `2026-12-0${n}`,
    code: 'O',
  }));
  const { adapter, calls } = await initialized((call) => {
    if (call.url.includes('/items') && call.method === 'GET') return json({ value: [] });
    if (call.url.endsWith('/$batch')) {
      return json({
        responses: call.body.requests.map((r) => ({ id: r.id, status: 201, body: {} })),
      });
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  }, { batchSize: 2 });

  const saved = await adapter.upsertEntries(entries);
  assert.equal(saved.length, 3);

  const batches = calls.filter((c) => c.url.endsWith('/$batch'));
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.map((b) => b.body.requests.length), [2, 1]);
  assert.ok(batches[0].body.requests.every((r) => r.method === 'POST'));
  assert.equal(batches[0].body.requests[0].body.fields.Title, 'm1@x.com|2026-12-01');
  assert.equal(batches[0].body.requests[1].id, '2');
});

test('upsertEntries PATCHes items that already exist', async () => {
  const { adapter, calls } = await initialized((call) => {
    if (call.url.includes('/items') && call.method === 'GET') {
      return json({
        value: [
          serverItem(
            '41',
            { MemberUPN: 'm1@x.com', Date: '2026-12-01', Code: 'O' },
            'W/"41"',
          ),
        ],
      });
    }
    if (call.url.endsWith('/$batch')) {
      return json({
        responses: call.body.requests.map((r) => ({ id: r.id, status: 200, body: {} })),
      });
    }
    throw new Error('unexpected');
  });

  await adapter.upsertEntries([
    { memberUpn: 'm1@x.com', memberName: 'M1', date: '2026-12-01', code: 'H' },
  ]);
  const batch = calls.find((c) => c.url.endsWith('/$batch'));
  assert.equal(batch.body.requests[0].method, 'PATCH');
  assert.ok(batch.body.requests[0].url.endsWith('/items/41/fields'));
  assert.equal(batch.body.requests[0].headers['If-Match'], 'W/"41"');
});

test('429 and 503 responses are retried honoring Retry-After', async () => {
  let attempt = 0;
  const { adapter, sleepMs } = await initialized(() => {
    attempt += 1;
    if (attempt === 1) {
      return json({ error: { message: 'slow down' } }, { status: 429, headers: { 'retry-after': '2' } });
    }
    if (attempt === 2) return json({}, { status: 503 });
    return json({ value: [] });
  });

  const entries = await adapter.listEntries('2026-11-30', '2026-12-04');
  assert.deepEqual(entries, []);
  assert.equal(attempt, 3);
  assert.deepEqual(sleepMs, [2000, 4000]);
});

test('Graph errors surface status and message', async () => {
  const { adapter } = await initialized(() =>
    json({ error: { message: 'Access denied' } }, { status: 403 }),
  );
  await assert.rejects(
    () => adapter.listEntries('2026-11-30', '2026-12-04'),
    (error) => {
      assert.ok(error instanceof GraphError);
      assert.equal(error.status, 403);
      assert.equal(error.message, 'Access denied');
      return true;
    },
  );
});

test('itemToEntry rejects rows without a valid code or date', () => {
  assert.equal(itemToEntry({ fields: { MemberUPN: 'a@x.com', Date: '2026-12-01', Code: 'Z' } }), null);
  assert.equal(itemToEntry({ fields: { MemberUPN: 'a@x.com', Code: 'O' } }), null);
  assert.equal(itemToEntry({ fields: { Date: '2026-12-01', Code: 'O' } }), null);
  const ok = itemToEntry({ fields: { MemberUPN: 'a@x.com', Date: '2026-12-01', Code: 'o' } });
  assert.equal(ok.code, 'O');
});

test('entryToFields writes the Graph column shape', () => {
  const fields = entryToFields({
    memberUpn: 'a@x.com',
    memberName: 'A',
    date: '2026-12-01',
    code: 'B',
    location: 'Tokyo',
    leaveType: 'sick',
    note: 'x',
  });
  assert.equal(fields.Location, 'Tokyo');
  assert.equal(fields.LeaveType, '');
  assert.equal(fields.Note, 'x');
  assert.equal(fields.Title, 'a@x.com|2026-12-01');
});
