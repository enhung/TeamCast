import { test, expect } from '@playwright/test';

const config = {
  tenantId: 'common',
  clientId: '11111111-1111-1111-1111-111111111111',
  redirectUri: 'http://localhost:4173/',
};

test('MSAL loads the pinned UMD build with SRI by default', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');

  const result = await page.evaluate(async (cfg) => {
    const { createMsalAuth, MSAL_VERSION } = await import('/src/adapters/auth-msal.js');
    const auth = await createMsalAuth({ ...cfg, redirectUri: location.href.split('#')[0] });
    const script = document.querySelector('script[data-teamcast-msal]');
    return {
      version: MSAL_VERSION,
      signedIn: auth.isSignedIn(),
      scopes: auth.scopes,
      hasPca: Boolean(auth.pca),
      integrity: script?.integrity ?? '',
      src: script?.getAttribute('src') ?? '',
    };
  }, config);

  expect(result.version).toBe('3.30.0');
  expect(result.hasPca).toBe(true);
  expect(result.signedIn).toBe(false);
  expect(result.integrity).toMatch(/^sha384-/);
  expect(result.src).toContain('/lib/msal-browser.min.js');
  expect(result.scopes).toContain('User.Read');
});

test('a failed SRI check aborts instead of running an unhashed bundle', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');

  const outcome = await page.evaluate(async (cfg) => {
    const { createMsalAuth, DEFAULT_MSAL_UMD } = await import('/src/adapters/auth-msal.js');
    try {
      await createMsalAuth({
        ...cfg,
        msalUmdUrl: DEFAULT_MSAL_UMD,
        msalUmdSri: `sha384-${'0'.repeat(64)}`,
        redirectUri: location.href.split('#')[0],
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, name: error.name, message: error.message };
    }
  }, config);

  expect(outcome.ok).toBe(false);
  expect(outcome.name).toBe('AuthError');
  expect(outcome.message).toContain('無法載入 MSAL.js');
});

test('M365 boot reaches the sign-in screen with the default MSAL loader', async ({ page }) => {
  test.setTimeout(60_000);
  await page.route('**/config.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.TEAMCAST_CONFIG = {
        mode: 'm365',
        tenantId: 'common',
        clientId: '11111111-1111-1111-1111-111111111111',
        siteId: 'contoso.sharepoint.com,site,web',
        listName: 'TeamCast',
        managers: []
      };`,
    }),
  );

  await page.goto('/');
  await expect(page.locator('#signin')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#signin-error')).toBeHidden();
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#main')).toBeHidden();
});

test('accepts an explicit UMD URL only with a valid SRI', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');

  const result = await page.evaluate(async (cfg) => {
    const { createMsalAuth, DEFAULT_MSAL_UMD, DEFAULT_MSAL_UMD_SRI } = await import(
      '/src/adapters/auth-msal.js'
    );
    const auth = await createMsalAuth({
      ...cfg,
      msalUmdUrl: DEFAULT_MSAL_UMD,
      msalUmdSri: DEFAULT_MSAL_UMD_SRI,
      redirectUri: location.href.split('#')[0],
    });
    return { hasPca: Boolean(auth.pca), signedIn: auth.isSignedIn() };
  }, config);

  expect(result.hasPca).toBe(true);
  expect(result.signedIn).toBe(false);
});

const badSources = [
  {
    label: 'a custom URL without SRI',
    extra: { msalUmdUrl: 'https://msal-mirror.invalid/lib/msal-browser.min.js' },
  },
  {
    label: 'a malformed SRI',
    extra: {
      msalUmdUrl: 'https://msal-mirror.invalid/lib/msal-browser.min.js',
      msalUmdSri: 'sha384-short',
    },
  },
  {
    label: 'the legacy msalCdnUrl alias without SRI',
    extra: { msalCdnUrl: 'https://msal-mirror.invalid/lib/msal-browser.min.js' },
  },
];

for (const scenario of badSources) {
  test(`rejects ${scenario.label} before any network request`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/');

    const requests = [];
    page.on('request', (request) => requests.push(request.url()));

    const outcome = await page.evaluate(async ({ cfg, extra }) => {
      const { createMsalAuth } = await import('/src/adapters/auth-msal.js');
      try {
        await createMsalAuth({
          ...cfg,
          ...extra,
          redirectUri: location.href.split('#')[0],
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, name: error.name, message: error.message };
      }
    }, { cfg: config, extra: scenario.extra });

    expect(outcome.ok).toBe(false);
    expect(outcome.name).toBe('AuthError');
    expect(outcome.message).toMatch(/SRI|msalUmdSri/);
    expect(
      requests.filter(
        (url) => url.includes('msal-mirror.invalid') || url.includes('msal-browser'),
      ),
    ).toHaveLength(0);
  });
}
