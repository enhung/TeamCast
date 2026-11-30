/**
 * MSAL.js browser authentication (authorization code + PKCE, SPA platform).
 *
 * Loaded lazily from a pinned CDN URL so the demo mode needs no network.
 * No client secret is used or stored.
 */

export const GRAPH_SCOPES = ['User.Read', 'Sites.ReadWrite.All'];
export const DEFAULT_MSAL_CDN =
  'https://cdn.jsdelivr.net/npm/@azure/msal-browser@3.30.0/lib/msal-browser.min.js';

export class AuthError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'AuthError';
    this.cause = cause;
  }
}

/**
 * @param {Object} config TEAMCAST_CONFIG
 * @param {Object} [opts]
 * @param {() => Promise<any>} [opts.loadMsal] override for tests // returns the msal module
 */
export async function createMsalAuth(config, { loadMsal } = {}) {
  if (!config?.clientId || !config?.tenantId) {
    throw new AuthError('M365 mode needs tenantId and clientId in config.js');
  }
  const authority = `https://login.microsoftonline.com/${config.tenantId}`;
  const redirectUri = config.redirectUri || window.location.href.split('#')[0].split('?')[0];
  const scopes = config.scopes ?? GRAPH_SCOPES;

  const loader = loadMsal ?? (() => import(/* @vite-ignore */ config.msalCdnUrl || DEFAULT_MSAL_CDN));
  let msal;
  try {
    msal = await loader();
  } catch (error) {
    throw new AuthError('無法載入 MSAL.js，請檢查網路或 CDN 設定', error);
  }

  const PublicClientApplication = msal.PublicClientApplication ?? msal.default?.PublicClientApplication;
  if (!PublicClientApplication) throw new AuthError('MSAL.js 載入失敗');

  const pca = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority,
      redirectUri,
      navigateToLoginRequestUrl: true,
    },
    cache: { cacheLocation: 'sessionStorage', storeAuthStateInCookie: false },
  });

  await pca.initialize?.();

  let account = pca.getAllAccounts?.()[0] ?? null;
  if (!account) {
    try {
      const result = await pca.handleRedirectPromise?.();
      if (result?.account) account = result.account;
    } catch {
      /* no redirect in flight */
    }
    if (!account) account = pca.getAllAccounts?.()[0] ?? null;
  }
  if (account) pca.setActiveAccount?.(account);

  async function acquireSilent() {
    if (!account) throw new AuthError('尚未登入');
    try {
      const result = await pca.acquireTokenSilent({ scopes, account });
      return result.accessToken;
    } catch {
      return null;
    }
  }

  async function login({ useRedirect = false } = {}) {
    if (useRedirect) {
      await pca.loginRedirect({ scopes });
      return null;
    }
    try {
      const result = await pca.loginPopup({ scopes });
      account = result.account;
      pca.setActiveAccount?.(account);
      return account;
    } catch (error) {
      throw new AuthError('登入失敗或視窗被封鎖，請允許彈出視窗或改用重新導向登入', error);
    }
  }

  return {
    pca,
    scopes,
    getAccount: () => account,
    isSignedIn: () => Boolean(account),
    async login() {
      return login({ useRedirect: isEmbedded() });
    },
    async loginRedirect() {
      return login({ useRedirect: true });
    },
    async logout() {
      const current = account;
      account = null;
      await pca.logoutPopup?.({ account: current }).catch(() => {});
    },
    /** Access token for Graph; silently refreshes, falls back to popup. */
    async getToken() {
      const silent = await acquireSilent();
      if (silent) return silent;
      await login({ useRedirect: isEmbedded() });
      const token = await acquireSilent();
      if (!token) throw new AuthError('無法取得存取權杖，請重新登入');
      return token;
    },
  };
}

/** Teams tabs / Loop embeds are iframes: popups are usually blocked there. */
export function isEmbedded() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}
