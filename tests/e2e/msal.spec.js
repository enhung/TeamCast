import { test, expect } from '@playwright/test';

const config = {
  tenantId: 'common',
  clientId: '11111111-1111-1111-1111-111111111111',
  redirectUri: 'http://localhost:4173/',
};

test('MSAL loads from the default pinned CDN and creates a PCA', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');

  const result = await page.evaluate(async (cfg) => {
    const { createMsalAuth, MSAL_VERSION } = await import('/src/adapters/auth-msal.js');
    const auth = await createMsalAuth({ ...cfg, redirectUri: location.href.split('#')[0] });
    return {
      version: MSAL_VERSION,
      signedIn: auth.isSignedIn(),
      scopes: auth.scopes,
      hasPca: Boolean(auth.pca),
    };
  }, config);

  expect(result.version).toBe('3.30.0');
  expect(result.hasPca).toBe(true);
  expect(result.signedIn).toBe(false);
  expect(result.scopes).toContain('User.Read');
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

test('MSAL falls back to the UMD global when given the UMD URL', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');

  const result = await page.evaluate(async (cfg) => {
    const { createMsalAuth, DEFAULT_MSAL_UMD } = await import('/src/adapters/auth-msal.js');
    const auth = await createMsalAuth({
      ...cfg,
      msalCdnUrl: DEFAULT_MSAL_UMD,
      redirectUri: location.href.split('#')[0],
    });
    return { hasPca: Boolean(auth.pca), signedIn: auth.isSignedIn() };
  }, config);

  expect(result.hasPca).toBe(true);
  expect(result.signedIn).toBe(false);
});
