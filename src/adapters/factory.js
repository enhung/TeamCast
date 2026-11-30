/**
 * Adapter factory: picks demo or Microsoft 365 based on config.js.
 */

import { LocalStorageAdapter } from './local-adapter.js';
import { GraphAdapter } from './graph-adapter.js';
import { createMsalAuth } from './auth-msal.js';

export function isM365Config(config) {
  return Boolean(
    config &&
      config.mode !== 'demo' &&
      config.clientId &&
      config.tenantId &&
      (config.siteId || config.siteUrl),
  );
}

/**
 * @param {any} config TEAMCAST_CONFIG (or null)
 * @param {{today?: Date, storage?: Storage, auth?: any}} [opts]
 */
export async function createAdapter(config, opts = {}) {
  if (!isM365Config(config)) {
    const adapter = new LocalStorageAdapter({
      storage: opts.storage ?? globalThis.localStorage,
      today: opts.today ?? new Date(),
    });
    await adapter.init();
    return { mode: 'demo', adapter, auth: null, config: null };
  }

  const auth = opts.auth ?? (await createMsalAuth(config));
  const adapter = new GraphAdapter({
    siteId: config.siteId,
    siteUrl: config.siteUrl,
    listName: config.listName ?? 'TeamCast',
    roster: config.roster ?? [],
    getToken: () => auth.getToken(),
    fetchImpl: opts.fetchImpl,
  });
  await adapter.init();
  return { mode: 'm365', adapter, auth, config };
}
