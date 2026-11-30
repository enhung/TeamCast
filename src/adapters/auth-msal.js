/**
 * MSAL.js browser authentication (authorization code + PKCE, SPA platform).
 *
 * The library is pinned to one version and loaded lazily, so demo mode needs no
 * network at all. MSAL ships both an ESM bundle and a UMD bundle; depending on
 * the CDN/version the ESM module can come back without exports while the
 * constructor is attached to `globalThis.msal`. `resolveMsalConstructor()`
 * accepts either shape, and the default path tries the ESM bundle first and
 * falls back to the pinned UMD build (with SRI) loaded as a classic script.
 *
 * No client secret is used or stored.
 */

export const GRAPH_SCOPES = ['User.Read', 'Sites.ReadWrite.All'];

export const MSAL_VERSION = '3.30.0';
export const DEFAULT_MSAL_ESM = `https://cdn.jsdelivr.net/npm/@azure/msal-browser@${MSAL_VERSION}/+esm`;
export const DEFAULT_MSAL_UMD = `https://cdn.jsdelivr.net/npm/@azure/msal-browser@${MSAL_VERSION}/lib/msal-browser.min.js`;
/** sha384 of the pinned UMD file above; update together with MSAL_VERSION. */
export const DEFAULT_MSAL_UMD_SRI =
  'sha384-YnOjsoOxSYo65h1BXWnSq24bFbqW8HfzMWSEQxYEMRmjW9Vl1J3HZI3iZxqNYvIi';
/** @deprecated kept for older configs; points at the UMD build. */
export const DEFAULT_MSAL_CDN = DEFAULT_MSAL_UMD;

export class AuthError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'AuthError';
    this.cause = cause;
  }
}

/**
 * Find `PublicClientApplication` in an ES module, its default export, or the
 * global object populated by the UMD build.
 * @param {...any} sources
 * @returns {Function|null}
 */
export function resolveMsalConstructor(...sources) {
  for (const source of sources) {
    if (!source) continue;
    const candidates = [
      source.PublicClientApplication,
      source.default?.PublicClientApplication,
      source.msal?.PublicClientApplication,
    ];
    for (const candidate of candidates) {
      if (typeof candidate === 'function') return candidate;
    }
  }
  return null;
}

function loadScript(url, integrity) {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('document is not available'));
      return;
    }
    const existing = document.querySelector(`script[data-teamcast-msal="${url}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') resolve();
      else {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error(`Failed to load ${url}`)), {
          once: true,
        });
      }
      return;
    }
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.teamcastMsal = url;
    script.dataset.loaded = 'false';
    if (integrity) {
      script.integrity = integrity;
      script.referrerPolicy = 'no-referrer';
    }
    script.addEventListener(
      'load',
      () => {
        script.dataset.loaded = 'true';
        resolve();
      },
      { once: true },
    );
    script.addEventListener('error', () => reject(new Error(`Failed to load ${url}`)), {
      once: true,
    });
    document.head.append(script);
  });
}

async function loadDefaultMsal(config) {
  const esmUrl = config.msalCdnUrl || DEFAULT_MSAL_ESM;
  try {
    const module = await import(/* @vite-ignore */ esmUrl);
    const fromModule = resolveMsalConstructor(module, globalThis.msal);
    if (fromModule) return fromModule;
  } catch {
    /* fall through to the UMD script */
  }

  const umdUrl = config.msalUmdUrl || (config.msalCdnUrl ? config.msalCdnUrl : DEFAULT_MSAL_UMD);
  const integrity =
    config.msalUmdUrl || config.msalCdnUrl ? undefined : DEFAULT_MSAL_UMD_SRI;
  await loadScript(umdUrl, integrity);
  return resolveMsalConstructor(globalThis.msal);
}

/**
 * @param {Object} config TEAMCAST_CONFIG
 * @param {Object} [opts]
 * @param {() => Promise<any>} [opts.loadMsal] test hook returning an MSAL module/global
 */
export async function createMsalAuth(config, { loadMsal } = {}) {
  if (!config?.clientId || !config?.tenantId) {
    throw new AuthError('M365 mode needs tenantId and clientId in config.js');
  }
  const authority = `https://login.microsoftonline.com/${config.tenantId}`;
  const redirectUri =
    config.redirectUri ||
    (typeof window !== 'undefined'
      ? window.location.href.split('#')[0].split('?')[0]
      : 'http://localhost/');
  const scopes = config.scopes ?? GRAPH_SCOPES;

  let PublicClientApplication = null;
  try {
    if (loadMsal) {
      PublicClientApplication = resolveMsalConstructor(await loadMsal(), globalThis.msal);
    } else {
      PublicClientApplication = await loadDefaultMsal(config);
    }
  } catch (error) {
    throw new AuthError('無法載入 MSAL.js，請檢查網路或 CDN 設定', error);
  }
  if (!PublicClientApplication) {
    throw new AuthError('MSAL.js 載入失敗：找不到 PublicClientApplication');
  }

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
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}
