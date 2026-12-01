/**
 * Small stateful Microsoft Graph fake for list items.
 * Every successful write advances that item's @odata.etag by one.
 */

function response(data, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headers[String(name).toLowerCase()] ?? null,
    },
    async json() {
      return data;
    },
    async text() {
      return typeof data === 'string' ? data : JSON.stringify(data);
    },
  };
}

function fieldsOf(entry) {
  return {
    Title: `${entry.memberUpn}|${entry.date}`,
    MemberUPN: entry.memberUpn,
    MemberName: entry.memberName ?? '',
    Date: entry.date,
    Code: entry.code,
    Location: entry.location ?? '',
    LeaveType: entry.leaveType ?? '',
    Note: entry.note ?? '',
  };
}

export function createStatefulGraph(initialEntries = []) {
  let nextId = 1;
  let nextEtag = 1;
  const items = new Map();

  const bump = (item) => {
    item.etag = `W/"${nextEtag}"`;
    nextEtag += 1;
    return item.etag;
  };

  for (const entry of initialEntries) {
    const id = String(nextId);
    nextId += 1;
    const item = { id, etag: '', fields: fieldsOf(entry) };
    bump(item);
    items.set(id, item);
  }

  const byTitle = (title) =>
    [...items.values()].find(
      (item) => String(item.fields.Title).toLowerCase() === String(title).toLowerCase(),
    );

  const shape = (item) => ({
    id: item.id,
    '@odata.etag': item.etag,
    fields: { ...item.fields },
  });

  const calls = [];

  async function fetchImpl(url, init = {}) {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body, headers: init.headers ?? {} });
    const decoded = decodeURIComponent(url);

    if (decoded.includes('/lists/TeamCast')) {
      return response({ id: 'list-1', displayName: 'TeamCast' });
    }
    if (decoded.includes('/me?')) {
      return response({ userPrincipalName: 'me@x.com', displayName: 'Me' });
    }
    if (decoded.endsWith('/$batch')) {
      const responses = (body?.requests ?? []).map((request) => {
        const patch = request.url.match(/\/items\/(\d+)\/fields$/);
        if (patch) {
          const item = items.get(patch[1]);
          if (!item) return { id: request.id, status: 404, body: { error: { message: 'missing' } } };
          const ifMatch = request.headers?.['If-Match'];
          if (ifMatch && ifMatch !== item.etag) {
            return { id: request.id, status: 412, body: { error: { message: 'etag mismatch' } } };
          }
          item.fields = { ...item.fields, ...request.body };
          const etag = bump(item);
          return { id: request.id, status: 200, body: { '@odata.etag': etag, ...item.fields } };
        }
        if (request.url.endsWith('/items') && request.method === 'POST') {
          const id = String(nextId);
          nextId += 1;
          const item = { id, etag: '', fields: { ...request.body.fields } };
          const etag = bump(item);
          items.set(id, item);
          return { id: request.id, status: 201, body: { id, '@odata.etag': etag, fields: item.fields } };
        }
        return { id: request.id, status: 400, body: { error: { message: 'unsupported batch' } } };
      });
      return response({ responses });
    }

    const patch = decoded.match(/\/items\/(\d+)\/fields$/);
    if (patch && method === 'PATCH') {
      const item = items.get(patch[1]);
      const ifMatch = init.headers?.['If-Match'];
      if (!item) return response({ error: { message: 'missing' } }, { status: 404 });
      if (ifMatch && ifMatch !== item.etag) {
        return response({ error: { message: 'etag mismatch' } }, { status: 412 });
      }
      item.fields = { ...item.fields, ...body };
      const etag = bump(item);
      return response({ id: item.id, '@odata.etag': etag, fields: item.fields });
    }

    if (method === 'POST' && decoded.endsWith('/items')) {
      const id = String(nextId);
      nextId += 1;
      const item = { id, etag: '', fields: { ...body.fields } };
      const etag = bump(item);
      items.set(id, item);
      return response({ id, '@odata.etag': etag, fields: item.fields }, { status: 201 });
    }

    const deleteMatch = decoded.match(/\/items\/(\d+)$/);
    if (deleteMatch && method === 'DELETE') {      const item = items.get(deleteMatch[1]);
      const ifMatch = init.headers?.['If-Match'];
      if (!item) return response(null, { status: 404 });
      if (ifMatch && ifMatch !== item.etag) {
        return response({ error: { message: 'etag mismatch' } }, { status: 412 });
      }
      items.delete(item.id);
      return response(null, { status: 204 });
    }

    if (method === 'GET' && decoded.includes('/items')) {
      const title = decoded.match(/fields\/Title eq '([^']+)'/)?.[1];
      if (title) {
        const item = byTitle(title);
        return response({ value: item ? [shape(item)] : [] });
      }
      const dates = [...decoded.matchAll(/fields\/Date (?:ge|le) '(\d{4}-\d{2}-\d{2})'/g)].map(
        (match) => match[1],
      );
      let values = [...items.values()];
      if (dates.length === 2) {
        values = values.filter(
          (item) => item.fields.Date >= dates[0] && item.fields.Date <= dates[1],
        );
      }
      return response({ value: values.map(shape) });
    }

    return response({ error: { message: `unhandled ${method} ${url}` } }, { status: 500 });
  }

  return {
    fetchImpl,
    calls,
    items,
    entryFor(title) {
      return byTitle(title);
    },
    bumpEtag(title) {
      const item = byTitle(title);
      if (!item) throw new Error('item not found');
      return bump(item);
    },
  };
}
