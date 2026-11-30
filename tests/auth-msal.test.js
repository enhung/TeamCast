import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AuthError,
  createMsalAuth,
  isEmbedded,
  resolveMsalConstructor,
} from '../src/adapters/auth-msal.js';

class FakePca {
  static instances = [];

  constructor(config) {
    this.config = config;
    this.accounts = [];
    this.initialized = false;
    FakePca.instances.push(this);
  }

  async initialize() {
    this.initialized = true;
  }

  getAllAccounts() {
    return this.accounts;
  }

  setActiveAccount(account) {
    this.active = account;
  }

  async handleRedirectPromise() {
    return null;
  }

  async acquireTokenSilent({ scopes, account }) {
    this.lastScopes = scopes;
    if (!account) throw new Error('no account');
    return { accessToken: 'token-1' };
  }

  async loginPopup() {
    this.accounts = [{ username: 'a@contoso.com', homeAccountId: '1' }];
    return { account: this.accounts[0] };
  }

  async loginRedirect() {
    this.accounts = [{ username: 'a@contoso.com', homeAccountId: '1' }];
  }

  async logoutPopup() {
    this.accounts = [];
  }
}

const config = {
  tenantId: 'common',
  clientId: '11111111-1111-1111-1111-111111111111',
  redirectUri: 'http://localhost:4173/',
};

test('resolveMsalConstructor accepts ESM, default and UMD global shapes', () => {
  assert.equal(resolveMsalConstructor({ PublicClientApplication: FakePca }), FakePca);
  assert.equal(resolveMsalConstructor({ default: { PublicClientApplication: FakePca } }), FakePca);
  assert.equal(resolveMsalConstructor({ msal: { PublicClientApplication: FakePca } }), FakePca);
  assert.equal(resolveMsalConstructor({}, null, undefined), null);
  assert.equal(resolveMsalConstructor({ PublicClientApplication: 'nope' }), null);
});

test('createMsalAuth builds a PCA from an ESM module export', async () => {
  const auth = await createMsalAuth(config, {
    loadMsal: async () => ({ PublicClientApplication: FakePca }),
  });
  assert.ok(auth.pca instanceof FakePca);
  assert.equal(auth.isSignedIn(), false);
  assert.deepEqual(auth.scopes, ['User.Read', 'Sites.ReadWrite.All']);
  assert.equal(auth.pca.config.auth.redirectUri, config.redirectUri);
  assert.equal(auth.pca.config.auth.authority, 'https://login.microsoftonline.com/common');
});

test('createMsalAuth builds a PCA from a default export', async () => {
  const auth = await createMsalAuth(config, {
    loadMsal: async () => ({ default: { PublicClientApplication: FakePca } }),
  });
  assert.ok(auth.pca instanceof FakePca);
});

test('createMsalAuth falls back to the UMD globalThis.msal constructor', async () => {
  const previous = globalThis.msal;
  globalThis.msal = { PublicClientApplication: FakePca };
  try {
    const auth = await createMsalAuth(config, { loadMsal: async () => ({}) });
    assert.ok(auth.pca instanceof FakePca);
  } finally {
    if (previous === undefined) delete globalThis.msal;
    else globalThis.msal = previous;
  }
});

test('createMsalAuth rejects when no constructor is available', async () => {
  const previous = globalThis.msal;
  delete globalThis.msal;
  try {
    await assert.rejects(
      () => createMsalAuth(config, { loadMsal: async () => ({}) }),
      (error) => error instanceof AuthError && /找不到 PublicClientApplication/.test(error.message),
    );
  } finally {
    if (previous !== undefined) globalThis.msal = previous;
  }
});

test('createMsalAuth wraps loader failures in AuthError', async () => {
  const cause = new Error('offline');
  await assert.rejects(
    () =>
      createMsalAuth(config, {
        loadMsal: async () => {
          throw cause;
        },
      }),
    (error) => error instanceof AuthError && error.cause === cause,
  );
});

test('createMsalAuth requires clientId and tenantId', async () => {
  await assert.rejects(() => createMsalAuth({}), AuthError);
  await assert.rejects(
    () => createMsalAuth({ tenantId: 'common' }, { loadMsal: async () => FakePca }),
    AuthError,
  );
});

test('login and token acquisition use the PCA', async () => {
  const auth = await createMsalAuth(config, {
    loadMsal: async () => ({ PublicClientApplication: FakePca }),
  });
  await assert.rejects(() => auth.getToken(), AuthError);

  const account = await auth.login();
  assert.equal(account.username, 'a@contoso.com');
  assert.equal(auth.isSignedIn(), true);
  assert.equal(await auth.getToken(), 'token-1');
  assert.deepEqual(auth.pca.lastScopes, ['User.Read', 'Sites.ReadWrite.All']);

  await auth.logout();
  assert.equal(auth.isSignedIn(), false);
});

test('isEmbedded is false outside a browser', () => {
  assert.equal(typeof window, 'undefined');
  assert.equal(isEmbedded(), false);
});
