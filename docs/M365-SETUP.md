# Microsoft 365 setup (TeamCast)

TeamCast can run fully offline in **demo mode**, or use a **SharePoint List** as the shared
database through **Microsoft Graph**. This guide walks an IT admin / team owner through the
one-time setup. It takes about 15 minutes.

> **No secrets.** The browser app uses MSAL.js with the **authorization code flow + PKCE**
> for a **single-page application**. There is **no client secret**, and `config.js` contains
> only public identifiers (tenant ID, client ID, site ID, list name, manager UPNs).

---

## 1. Register the app in Microsoft Entra ID

1. Go to <https://entra.microsoft.com> → **App registrations** → **New registration**.
2. Name: `TeamCast`. Supported account types: **Accounts in this organizational directory only**
   (single tenant) unless you need guests from other tenants.
3. **Redirect URI**: platform **Single-page application (SPA)**, URI:
   - Production: `https://<org>.github.io/TeamCast/`
   - Local dev: `http://127.0.0.1:4173/`（dev server 只綁 loopback）
   - If you serve the app at another path, add that exact URL (including the trailing slash).
4. **Do not** create a client secret or certificate. SPA + PKCE does not need one.
5. Copy the **Application (client) ID** and **Directory (tenant) ID** — they go into `config.js`.
6. **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions**:
   - `User.Read` — read the signed-in user's name/UPN.
   - `Sites.ReadWrite.All` — read/write the SharePoint list.
     Least-privilege alternative: `Sites.Selected` (see below).
7. Click **Grant admin consent** for the tenant. Without consent, users see `AADSTS65001`.
8. **Authentication** → confirm **Implicit grant** and **hybrid flow** are **off**
   (SPA + PKCE only).

### Least privilege with `Sites.Selected`

`Sites.ReadWrite.All` grants the signed-in user's token access to every site the user can
already reach. If your security policy requires narrower access:

1. Use delegated **`Sites.Selected`** instead of `Sites.ReadWrite.All`, and grant admin consent.
2. Grant the app write access to the one site, for example with Graph Explorer as an admin:

   ```http
   POST https://graph.microsoft.com/v1.0/sites/{siteId}/permissions
   Content-Type: application/json

   {
     "roles": ["write"],
     "grantedToIdentities": [{
       "application": {
         "id": "<clientId>",
         "displayName": "TeamCast"
       }
     }]
   }
   ```

   The exact payload depends on whether you grant to the app or to a group; see
   [Graph permissions for a site](https://learn.microsoft.com/graph/api/site-post-permissions).
3. Keep the delegated `Sites.Selected` scope in `config.js` `scopes` if you customize it.

---

## 2. Find the SharePoint site ID

Using [Graph Explorer](https://developer.microsoft.com/graph/graph-explorer) (signed in as an
admin or site owner):

```http
GET https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com:/sites/PM
```

The response has an `id` like:

```
contoso.sharepoint.com,2c0f3f2a-...,9a7b6c5d-...
```

Put it in `config.js` as `siteId`. Alternatively set `siteUrl:
"https://contoso.sharepoint.com/sites/PM"` and TeamCast resolves the ID at runtime.

---

## 3. Create the SharePoint list

### Option A — manual (SharePoint UI)

1. Site → **New** → **List** → **Blank list**. Name it `TeamCast`.
2. Add these columns **with exactly these internal names** (rename the column right after
   creation; spaces are not allowed):

   | Display name | Internal name | Type | Notes |
   |---|---|---|---|
   | Member UPN | `MemberUPN` | Single line of text | Indexed |
   | Member name | `MemberName` | Single line of text | |
   | Date | `Date` | Single line of text | `YYYY-MM-DD`, indexed |
   | Code | `Code` | Choice | `O`, `H`, `B`, `N`, `P` |
   | Location | `Location` | Single line of text | |
   | Leave type | `LeaveType` | Choice | `annual`, `sick`, `other` |
   | Note | `Note` | Multiple lines of text | Plain text |

3. `Title` (the default column) is used as the unique key: `{MemberUPN}|{YYYY-MM-DD}`.
   Do not hide or rename it.
4. List settings → **Indexed columns** → index `Date` and `MemberUPN`. This keeps range
   queries fast and avoids Graph's "non-indexed query" warning.

### Option B — script

Get a short-lived delegated token from Graph Explorer (or your own device-code flow) with
`Sites.ReadWrite.All`, then:

```bash
GRAPH_TOKEN='eyJ0eXAi...' node scripts/create-list.mjs \
  --site-id 'contoso.sharepoint.com,2c0f3f2a-...,9a7b6c5d-...' \
  --list TeamCast
```

The script creates the list and all columns via
`POST /sites/{siteId}/lists`, prints the list id, and reminds you to add the two indexes
(Graph cannot create indexes on text columns). It never writes the token anywhere.

See also [`scripts/create-list.md`](../scripts/create-list.md).

---

## 4. Configure the app

```bash
cp config.example.js config.js
```

Edit `config.js`:

```js
window.TEAMCAST_CONFIG = {
  mode: 'm365',
  tenantId: '00000000-0000-0000-0000-000000000000',
  clientId: '11111111-1111-1111-1111-111111111111',
  siteId: 'contoso.sharepoint.com,2c0f3f2a-...,9a7b6c5d-...',
  listName: 'TeamCast',
  managers: ['manager@contoso.com'],
  roster: [
    { upn: 'alice@contoso.com', name: '王小明' },
    { upn: 'bob@contoso.com', name: '陳雅婷' },
  ],
  defaultWeeks: 4,
  locale: 'zh-TW',
};
```

- `managers` is a list of UPNs/emails; matching is case-insensitive.
- `roster` is optional. It fixes the display order and lets people who have not filled
  anything yet appear in the grid. Members seen in list entries are added automatically.
- The signed-in user is always included, even with zero entries (first login), so a new
  member can immediately fill their own row. Add other first-time members to `roster`
  until their first entry exists.
- `config.js` is public. **Never** add a secret, password, token or private key.
  `config.local.js` is git-ignored for local experiments.

Deploy `config.js` with the rest of the static site (commit it, or generate it in CI from
repository variables — it contains no secrets).

---

## 5. Verify

1. Open the Pages URL (or `npm start` → <http://127.0.0.1:4173/>).
2. Click **登入 / Sign in** → sign in with a company account.
3. The first load creates no items; fill a cell. Check the SharePoint list: one item with
   `Title = upn|date` appears.
4. Sign in as a manager (a UPN in `managers`) to see daily/weekly totals and holiday tools.
5. Export a CSV and open it in Excel — Chinese must not be garbled (UTF-8 BOM).

---

## Permission model (read this)

TeamCast enforces "members edit only their own row" **in the browser** for UX. A determined
user with the access token can call Graph directly. For a trust-based internal team tool this
is usually fine. If you need real enforcement:

- SharePoint list **advanced settings** → item-level permissions:
  - **Read access**: all users
  - **Create and edit access**: *Only their own items*
- …but note this also blocks managers from editing others' rows. Add managers as **list
  owners** or use a Power Automate flow / custom API with elevated rights for manager edits.

If that trade-off does not work for you, keep the client-side check and restrict the site's
membership to the team.

---

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `AADSTS50011` redirect URI mismatch | Add the exact URL (scheme, host, path, trailing slash) under **SPA** platform. |
| `AADSTS65001` consent required | Grant admin consent for `User.Read` + `Sites.*`. |
| `403 Forbidden` / `accessDenied` on list calls | Missing site permission (`Sites.Selected`) or the user has no access to the site. |
| `404` list not found | Wrong `listName` (display name) or `siteId`; the list must be on that site. |
| Grid empty, no error | `siteId` points to a different site than the list; check `Title` values are `upn|date`. |
| Sign-in popup blocked in Teams/Loop | The app detects iframes and uses redirect login. If it still fails, open the page in a browser tab. |
| `429 Too Many Requests` | TeamCast retries with `Retry-After`. Index `Date`/`MemberUPN`, and avoid many members bulk-filling at once. |
| `MSAL.js 載入失敗` | The CDN is blocked or the CSP forbids it. TeamCast loads the pinned UMD build as a classic script with a fixed SRI hash and **aborts on integrity failure** (no unhashed fallback). A custom `msalUmdUrl` / legacy `msalCdnUrl` **requires** a well-formed `msalUmdSri` (`sha384-<64 base64 chars>`) or startup fails before any request. |
| Chinese garbled in Excel | Use the in-app **匯出 CSV** (UTF-8 BOM); don't re-save as ANSI. |

---

## Token handling

- Access tokens are acquired per request by MSAL (`acquireTokenSilent`, falling back to a
  popup/redirect) and kept in **sessionStorage** by MSAL; TeamCast never stores them.
- No token, secret or password is written to code, commits, logs or messages.
- Scopes default to `User.Read` + `Sites.ReadWrite.All`; override with `scopes` in
  `config.js` if you use `Sites.Selected`.
