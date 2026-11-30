/**
 * TeamCast configuration — copy this file to `config.js` and fill in your IDs.
 *
 * NEVER put a client secret, password or token in this file. Everything here is
 * public: the tenant ID and client ID of a SPA app registration are visible in
 * the browser anyway.
 *
 * Without config.js the app runs in demo mode (localStorage) automatically.
 */
window.TEAMCAST_CONFIG = {
  // "demo" (default, no backend) or "m365" (SharePoint list via Microsoft Graph)
  mode: 'demo',

  // --- Microsoft 365 mode (ignored in demo) -------------------------------
  tenantId: '<tenant GUID>',
  clientId: '<app registration client ID>',

  // Use one of these to point at the SharePoint site:
  siteId: '<site id>', // e.g. contoso.sharepoint.com,1234...,5678...
  // siteUrl: 'https://contoso.sharepoint.com/sites/PM',

  listName: 'TeamCast',

  // UPNs / emails of managers (case-insensitive)
  managers: ['manager@contoso.com'],

  // Optional roster: gives order and covers members with no entries yet
  roster: [
    // { upn: 'alice@contoso.com', name: '王小明' },
  ],

  // UI
  defaultWeeks: 4,
  locale: 'zh-TW',

  // Optional: point at a pinned UMD build (classic script). A custom URL
  // REQUIRES a well-formed msalUmdSri (`sha384-<64 base64 chars>`); missing or
  // malformed SRI aborts before any request. The legacy msalCdnUrl alias
  // follows the same rule. Default: @azure/msal-browser 3.30.0 UMD + fixed SRI.
  // msalUmdUrl: 'https://cdn.jsdelivr.net/npm/@azure/msal-browser@3.30.0/lib/msal-browser.min.js',
  // msalUmdSri: 'sha384-...',
};
