/**
 * MSAL.js browser authentication (authorization code + PKCE, SPA platform).
 *
 * The library is pinned to one version and loaded lazily, so demo mode needs no
 * network at all. By default the **UMD build is loaded as a classic script with
 * a fixed SRI hash** and the constructor is taken from `globalThis.msal`.
 * If the integrity check fails we abort with an AuthError instead of silently
 * executing another (unhashed) copy. `resolveMsalConstructor()` still accepts
 * an ESM module or default export when a test/custom loader injects one.
 *
 * No client secret is used or stored.
 */

export const GRAPH_SCOPES = ['User.Read', 'Sites.ReadWrite.All'];

export const MSAL_VERSION = '3.30.0';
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
    script.addEventListener(
      'error',
      () => {
        script.remove();
        reject(new Error(`Failed to load ${url}`));
      },
      { once: true },
    );
    document.head.append(script);
  });
}

/**
 * SRI values we emit must be exactly `sha384-` + 64 base64 characters
 * (48 bytes). Anything else is rejected before a request is made.
 */
export function validateSri(value) {
  return typeof value === 'string' && /^sha384-[A-Za-z0-9+/]{64}$/.test(value);
}

function isHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Resolve which MSAL script to load, validating integrity **before** any
 * network request. A custom mirror (msalUmdUrl or the legacy msalCdnUrl) is
 * only allowed together with a well-formed sha384 SRI; otherwise this throws.
 * @returns {{url: string, integrity: string}}
 */
export function resolveMsalSource(config = {}) {
  const customUrl = config.msalUmdUrl || config.msalCdnUrl;
  const sri = config.msalUmdSri;

  if (customUrl) {
    if (!isHttpUrl(customUrl)) {
      throw new AuthError('自訂 MSAL 鏡像 URL 無效，必須是 http(s) 網址');
    }
    if (!validateSri(sri)) {
      throw new AuthError(
        '自訂 MSAL 鏡像必須提供有效的 sha384 SRI（msalUmdSri，sha384-<64 字元 base64>）',
      );
    }
    return { url: customUrl, integrity: sri };
  }

  if (sri !== undefined && !validateSri(sri)) {
    throw new AuthError('msalUmdSri 格式錯誤：需為 sha384-<64 字元 base64>');
  }
  return { url: DEFAULT_MSAL_UMD, integrity: sri ?? DEFAULT_MSAL_UMD_SRI };
}

/**
 * Default loader: the pinned UMD build, verified with SRI. No unhashed
 * fallback — if integrity fails the caller gets an AuthError.
 */
async function loadDefaultMsal(config) {
  const { url, integrity } = resolveMsalSource(config);
  await loadScript(url, integrity);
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
    if (error instanceof AuthError) throw error;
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
