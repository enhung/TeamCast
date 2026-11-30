# TeamCast — Specification (v1)

> Team attendance forecast tool. 團隊出勤預報小工具。

## 1. Purpose

Team members register their **attendance forecast for the coming weeks** (in office, home office, business trip, holiday, leave).
The data is used for:

- **Planning** — who will be where, next week and the weeks after.
- **Retrospective review** — what actually happened in past weeks (export to CSV).
- **Management** — the manager sees team status at a glance (daily/weekly counts, unfilled cells).

Primary users: a team of PMs (≈5–30 people) and their manager. Company runs Microsoft 365.

## 2. Status codes (one per person per workday)

| Code | Meaning (EN) | UI label (zh-TW) | Display | Extra fields |
|------|--------------|------------------|---------|--------------|
| `O` | In office | 進辦公室 | `O` | – |
| `H` | Home office | 在家工作 | `H` | – |
| `B` | Business trip | 出差 | `B@<Location>` e.g. `B@Tokyo` | `location` (free text, required for B; if empty display just `B`) |
| `N` | National holiday | 國定假日 | `N` | – |
| `P` | Personal leave | 休假 | `P` (optionally `P·特休`) | `leaveType`: `annual` 特休 / `sick` 病假 / `other` 其他 (optional) |
| *(blank)* | Not filled | 未填 | empty, highlighted in manager view | – |

Every cell may also carry an optional free-text `note` (備註).

Each code has a **distinct color** (also distinguishable without color: the letter is always shown; colors must have sufficient contrast, WCAG AA). Suggested: O green, H blue, B orange, N gray, P purple, blank white/dashed.

### Parsing / formatting rules (must be unit-tested)

- `parseCode("O")` → `{code:"O"}`; case-insensitive input (`"o"` → `O`).
- `parseCode("B@Tokyo")`, `"B @ Tokyo"`, `"b@ Tokyo "` → `{code:"B", location:"Tokyo"}` (trim whitespace).
- `parseCode("B")` → `{code:"B", location:""}`.
- `parseCode("")` / `null` → blank.
- Invalid input (e.g. `"X"`) → error / `null`, never silently stored.
- `formatCode({code:"B", location:"Tokyo"})` → `"B@Tokyo"`; `formatCode(blank)` → `""`.

## 3. UI language

- Default UI language: **Traditional Chinese (zh-TW)**. All labels below are the zh-TW strings to use.
- Nice-to-have: EN toggle (語言 / Language), strings kept in one i18n dictionary.
- Week starts Monday. Date format in headers: `11/30 (一)`; ISO `YYYY-MM-DD` in data and CSV.

Key labels: 出勤預報 (app subtitle), 上一週 / 下一週 / 本週, 週數 (range length), 成員 (member), 我的 (me), 批次填寫 (bulk fill), 匯出 CSV, 列印, 國定假日設定, 每日統計, 每週統計, 只顯示未填, 篩選成員, 登入 / 登出, 示範模式, 設定.

## 4. Features & acceptance criteria

### 4.1 Grid view (主畫面)
- Rows = team members; columns = workdays (Mon–Fri) for the selected range.
- Default range: **current week + next 3 weeks** (4 weeks). Range length selectable (1/2/4/6/8 weeks).
- Navigate 上一週 / 下一週 / 本週; past weeks are reachable (for review).
- Week separators / week headers (e.g. `W49 11/30–12/04`). Today's column highlighted.
- Each cell shows the code with its color; B shows location (`B@Tokyo`, truncated with tooltip if long); a small marker if a note exists.
- The signed-in user's row is pinned at top and marked 我的.
- **AC:** Opening the app on 2026-11-30 shows 2026-11-30 … 2026-12-25 (20 workdays). Clicking 下一週 shifts by 7 days.

### 4.2 Editing
- A member can edit **only their own row** (in M365 mode identity = signed-in user's UPN). Managers can edit anyone's row.
- Click a cell → small editor (popover / bottom sheet on phone) with buttons O / H / B / N / P / 清除, a location input (shown for B), leave sub-type (shown for P: 特休 / 病假 / 其他), note input.
- Quick path: keyboard shortcuts O/H/B/N/P/Delete when a cell is focused (nice-to-have).
- **Bulk fill (批次填寫):** select a date range (from–to, or drag/shift-click across cells) and apply one code to all workdays in that range for the member; option "skip cells already filled" and "skip holidays (N)".
- Saving is optimistic with clear error feedback (toast) and rollback on failure.
- **AC:** Non-manager clicking another member's cell gets no editor (read-only tooltip). Bulk fill of Mon–Fri with H writes 5 entries.

### 4.3 Manager view (主管檢視)
- Summary row under the grid: per-day counts of O / H / B / N / P / 未填.
- Per-week summary (每週統計): totals per code per week, and % filled.
- Filter by member (multi-select) and toggle 只顯示未填 (highlight unfilled cells strongly; optionally hide fully-filled rows).
- Manager role = configurable list of emails/UPNs in config (`managers`). In demo mode a role switch lets you try both views.
- **AC:** Summary counts equal the visible cells; filtering members updates counts.

### 4.4 Holidays (國定假日)
- Manager/admin can set a date as national holiday for **the whole team at once** → sets `N` for all members on that date (does not overwrite cells with B or P unless "overwrite" is chosen — default: overwrite only blank/O/H cells).
- Can remove a team holiday (clears those N cells).
- Ship preset **`data/holidays-tw-2026-2027.json`** (Taiwan national holidays 2026–2027, weekdays only, with zh-TW names, source noted — verify against 行政院人事行政總處 official calendar), with an "Apply preset" action for a selected year/range.
- Holiday names shown as column header tooltip / small label.
- **AC:** Applying a holiday to 2027-01-01 creates N for every member; unit tests cover the overwrite rules.

### 4.5 Export & print
- **匯出 CSV** of the visible range and filter: columns `Member,UPN,Date,Weekday,Code,Location,LeaveType,Note` (one row per member per day, blanks included) — UTF-8 with BOM so Excel shows Chinese correctly; proper CSV escaping (commas, quotes, newlines).
- Optional second format: matrix CSV (members × dates with formatted codes).
- **Print-friendly:** `@media print` stylesheet — hides toolbar/buttons, fits grid to landscape page, keeps colors (`print-color-adjust: exact`) plus letters.

### 4.6 Data backend — pluggable adapter
Define one adapter interface (JS, JSDoc-typed), e.g.:

```js
/** @typedef {{memberUpn:string, memberName:string, date:string /*YYYY-MM-DD*/, code:'O'|'H'|'B'|'N'|'P', location?:string, leaveType?:'annual'|'sick'|'other', note?:string}} Entry */
interface StorageAdapter {
  init(): Promise<void>
  getCurrentUser(): Promise<{upn:string, name:string}>
  listMembers(): Promise<{upn:string, name:string}[]>
  listEntries(fromDate, toDate): Promise<Entry[]>
  upsertEntry(entry): Promise<Entry>        // key = memberUpn + date
  upsertEntries(entries): Promise<Entry[]>   // bulk (Graph: $batch, ≤20 per request)
  deleteEntry(memberUpn, date): Promise<void>
}
```

**a. Demo mode (示範模式)** — default when no config (or `mode: "demo"`):
- `localStorage` adapter, seeded with ~6 sample members and sample data for the default range; works fully offline.
- Clear badge **「示範模式」** in the header + "重設示範資料" (reset demo data) button.
- Editable roster (add/rename/remove member) in 設定.
- Role switcher (成員 / 主管) and "act as" member selector to demo permissions.

**b. Microsoft 365 mode** — when `config.js` has M365 values:
- Auth: **MSAL.js (`@azure/msal-browser`)**, SPA authorization code flow with PKCE, company account sign-in (popup, fallback to redirect; silent token acquisition).
- Data: a **SharePoint List** accessed via **Microsoft Graph** (`/sites/{siteId}/lists/{listName}/items?expand=fields`).
- List columns: `MemberUPN` (text, indexed), `MemberName` (text), `Date` (text `YYYY-MM-DD` or date-only, indexed), `Code` (choice O/H/B/N/P), `Location` (text), `LeaveType` (choice annual/sick/other), `Note` (multi-line text). `Title` may hold `"{UPN}|{Date}"` as a unique key.
- Range queries filter on Date with `Prefer: HonorNonIndexedQueriesWarningMayFailRandomly` header (and indexed columns documented); handle paging (`@odata.nextLink`) and 429 throttling (respect `Retry-After`).
- Identity = signed-in user (`/me` → `userPrincipalName`, `displayName`). Client-side permission enforcement is UX only — document that real enforcement needs SharePoint list permissions (e.g. item-level permissions "users can edit only their own items", which also blocks managers unless they're list owners) and that this is acceptable for a trust-based team tool.
- Config file **`config.js`** (copy from `config.example.js`) holds only public identifiers — **no secrets**:

```js
window.TEAMCAST_CONFIG = {
  mode: "m365",                       // "demo" | "m365"
  tenantId: "<tenant GUID>",
  clientId: "<app registration client ID>",
  siteId: "<site id>",                // or siteUrl: "https://contoso.sharepoint.com/sites/PM"
  listName: "TeamCast",
  managers: ["manager@contoso.com"],
  roster: [{ upn: "a@contoso.com", name: "王小明" }],   // optional
  defaultWeeks: 4,
  locale: "zh-TW"
};
```

- **List setup:** provide `scripts/create-list.md` (manual steps in SharePoint UI) **and** a helper (`scripts/create-list.mjs` using Graph with a user-provided delegated token, or an in-app "建立清單" admin button) that creates the list and columns via `POST /sites/{siteId}/lists`.
- **IT setup guide** (`docs/M365-SETUP.md`): Entra ID app registration → platform **Single-page application**, redirect URI = GitHub Pages URL (and `http://localhost:xxxx` for dev); delegated permissions **User.Read** + **Sites.ReadWrite.All** (or **Sites.Selected** + per-site grant, preferred for least privilege); admin consent; how to find siteId (`GET /sites/{host}:/sites/{path}`); no client secret needed.

**c. Members list**
- M365: union of members seen in list entries + optional `roster` in config (roster gives order and names of people who haven't filled anything yet).
- Demo: editable roster stored in localStorage.

## 5. Non-functional

- **Static, GitHub Pages-ready.** Preferred: plain HTML/CSS/ES modules with no build step (MSAL loaded from a pinned CDN URL with SRI, or vendored). Acceptable: simple Vite build outputting to `dist/` deployed by a GitHub Actions Pages workflow. Relative paths so it works under `/TeamCast/`.
- **Responsive**, usable on phone: sticky member column + horizontally scrollable grid; on narrow screens default to "my row / 1–2 weeks" view; tap targets ≥ 40px.
- Works embedded in a **Teams tab** (Website tab) and linked from a **Loop** page; MSAL popup flow must be considered for iframes (document limitations / "open in browser" fallback).
- Accessibility: keyboard navigation of cells, ARIA labels (e.g. "王小明 12/01 在家工作").
- No third-party analytics/tracking.
- **No secrets** anywhere in code, commits, issues or messages. `config.js` contains only public IDs; `.gitignore` may exclude a local `config.local.js`.

## 6. Tests

`npm test` must pass (e.g. Vitest or `node --test`; jsdom/happy-dom where DOM is needed). Unit tests required for:

1. Status-code parsing/formatting (all cases in §2).
2. Summary counting (per day, per week, with filters, blanks).
3. Date/week range logic (Monday start, workdays only, prev/next, ISO week numbers, year boundary e.g. 2026-12-28 → 2027-01-08, timezone safety — use local dates, never `toISOString()` for day keys).
4. Holiday application (team-wide set/unset, overwrite rules, preset loading).
5. CSV export (BOM, escaping, column order, blanks).
6. localStorage adapter (CRUD, upsert key, seeding, reset).
7. Graph adapter with **mocked `fetch`** (list query with filter & paging, create vs update upsert, delete, batch, 429 retry, error surfacing).

Optional: Playwright smoke test of demo mode (load, edit own cell, bulk fill, export).

## 7. Deliverables (repo layout suggestion)

```
index.html
src/            app.js, grid.js, editor.js, codes.js, dates.js, summary.js, holidays.js, csv.js, i18n.js
src/adapters/   local-adapter.js, graph-adapter.js, auth-msal.js
data/           holidays-tw-2026-2027.json
config.example.js
scripts/        create-list.mjs, create-list.md
docs/           SPEC.md, M365-SETUP.md
tests/          *.test.js
.github/workflows/  test.yml, pages.yml
README.md
LICENSE (MIT)
```

README must cover: what it is, screenshots/description, demo mode usage, M365 setup (IT steps, link to docs/M365-SETUP.md), embedding in a Teams tab / pasting the link into a Loop page, running tests, deploying to GitHub Pages.

## 8. Open-source base

Researched briefly (2026-11-30): no clearly suitable MIT/Apache static app found. Closest, [11ways/where-is-everyone](https://github.com/11ways/where-is-everyone) (work-location badges from Google Calendar), has no license file GitHub can detect and is tied to Google Calendar — **do not copy code from it**; use only as UI inspiration. Build from scratch.

## 9. Out of scope (v1)

Approval workflows for leave, HR leave balance, Outlook calendar sync, notifications/reminders (possible v2: Teams/Power Automate reminder for unfilled next week).
