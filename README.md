# TeamCast — 團隊出勤預報

用一格一狀態，讓團隊在未來幾週「誰在哪裡」一眼看懂。
Team attendance forecast: **O** 進辦公室 · **H** 在家工作 · **B@地點** 出差 · **N** 國定假日 · **P** 休假。

- 純靜態網站（HTML / CSS / ES modules，**無 build step**），可直接部署 GitHub Pages。
- 預設 **zh-TW**，可切換 EN。
- 預設 **示範模式**：資料存在瀏覽器 `localStorage`，開箱即用、完全離線。
- 生產模式：**Microsoft 365**（MSAL.js SPA + PKCE）＋ **SharePoint List**（Microsoft Graph）。
- 手機可用（底部彈出編輯器、可橫向捲動、固定成員欄）。
- 主管檢視：每日／每週統計、成員篩選、未填高亮、國定假日批次套用、CSV 匯出、列印。

![TeamCast 主畫面](docs/screenshot.png)

<p align="center">
  <img src="docs/screenshot-mobile.png" alt="手機版" width="320" />
</p>

---

## 目錄

- [快速開始（示範模式）](#快速開始示範模式)
- [狀態碼](#狀態碼)
- [功能](#功能)
- [Microsoft 365 / SharePoint 模式](#microsoft-365--sharepoint-模式)
- [嵌入 Teams 分頁 / 貼到 Loop](#嵌入-teams-分頁--貼到-loop)
- [執行測試](#執行測試)
- [部署到 GitHub Pages](#部署到-github-pages)
- [專案結構](#專案結構)
- [資料模型與 Adapter 介面](#資料模型與-adapter-介面)
- [國定假日 preset](#國定假日-preset)
- [安全性與隱私](#安全性與隱私)
- [已知限制](#已知限制)
- [授權](#授權)

---

## 快速開始（示範模式）

需求：Node.js 20+（只用來跑本機靜態伺服器與測試；網站本身不需要 Node）。

```bash
git clone https://github.com/enhung/TeamCast.git
cd TeamCast
npm install
npm start          # http://127.0.0.1:4173/ （只綁 loopback）
```

`serve.mjs` 只監聽 `127.0.0.1`，並對非 loopback 的 `remoteAddress` 回 403。若你在遠端容器／VM
開發，請用連接埠轉送到本機，不要改成 `0.0.0.0`。

不需要 build。任何靜態伺服器都可以，例如 `python3 -m http.server 4173`。

第一次開啟會自動建立 6 位示範成員與 4 週的範例資料：

1. 上方會出現 **「示範模式」** 徽章。
2. 以「王小明」的身分，點自己那一列的格子 → 選 O / H / B / N / P、填地點／假別／備註 → **儲存**。
3. 切到 **主管**（角色切換）→ 看到每日統計列、每週統計、國定假日設定。
4. **批次填寫** 可一次套用一整週；按住 **Shift 點另一格** 可帶入日期區間。
5. **設定** 裡可新增／改名／移除成員、切換角色、以此身分檢視、**重設示範資料**。

示範資料只存在這個瀏覽器（`localStorage` key `teamcast.demo.v1`），不會上傳。

### 鍵盤操作

| 按鍵 | 動作 |
|---|---|
| `Tab` / `Shift+Tab` | 在格子間移動 |
| `↑ ↓ ← →` | 在格子間移動焦點 |
| `O` `H` `B` `N` `P` | 直接套用狀態（有權限的列） |
| `Delete` / `Backspace` | 清除該格 |
| `Enter` / `Space` | 開啟編輯器 |

---

## 狀態碼

| Code | 意義 | 顯示 | 額外欄位 |
|---|---|---|---|
| `O` | 進辦公室 In office | `O` | – |
| `H` | 在家工作 Home office | `H` | – |
| `B` | 出差 Business trip | `B@Tokyo`（地點可留空，顯示 `B`） | `location` |
| `N` | 國定假日 National holiday | `N` | – |
| `P` | 休假 Personal leave | `P·特休` / `P` | `leaveType`: `annual` 特休、`sick` 病假、`other` 其他 |
| （空白） | 未填 | 虛線框 | – |

每一格都可以加 **備註**（有備註時右上角顯示小圓點）。顏色之外一定有字母，符合無障礙與黑白列印需求。

解析規則（`src/codes.js`，有單元測試）：

```
parseCode("O")        → {code:"O"}
parseCode("b@ Tokyo ")→ {code:"B", location:"Tokyo"}
parseCode("B")        → {code:"B", location:""}
parseCode("")         → {code:null}
parseCode("X")        → throws InvalidCodeError（不會被默默存起來）
```

---

## 功能

### 出勤表（主畫面）
- 列＝成員，欄＝週一至週五；預設 **本週 + 後 3 週**（4 週 = 20 個工作日）。
- 週數可選 1 / 2 / 4 / 6 / 8 週；**上一週 / 本週 / 下一週**，可回看過去。
- 週標題 `W49 11/30–12/04`，日期 `11/30 (一)`；今天那一欄有黃色標記。
- 自己的列固定在**最上面**並標示「我的」；成員欄在橫向捲動時固定。
- 手機（< 640px）預設 2 週、欄位縮窄，一週可完整顯示。

### 編輯與權限
- 成員只能編輯自己的列；`config.js` 的 `managers` 名單可編輯所有人。
- 點格子開啟編輯器（手機為底部彈出）：狀態、地點（B）、假別（P）、備註。
- **批次填寫**：日期區間＋一個狀態，套用到自己的列；主管可勾「套用到全隊」。
  - 「跳過已填寫的格子」、「跳過國定假日 (N)」可選。
- 儲存採樂觀更新，失敗會回滾並顯示錯誤 toast。
- 唯讀的格子會提示「只能編輯自己的列」。

### 主管檢視
- 每日統計列：O / H / B / N / P / 未填 的人數（只計算目前篩選出的成員）。
- 每週統計表：各狀態總數、未填數、填寫率（含進度條）。
- 成員多選篩選、**只顯示未填**（加強標示）、**隱藏已填滿的成員**。
- 篩選會同步影響統計數字。

![主管檢視](docs/screenshot-manager.png)

### 國定假日
- 主管可把某一天設為 **全隊 N**；預設只覆蓋空白／O／H，**保留 B 與 P**，可勾選「同時覆蓋」。
- 可取消某天的全隊假日（只刪 N）。
- 內建台灣 **2026–2027** 假日 preset，可依年份＋「只套用目前檢視範圍」批次套用。
- 假日名稱顯示在欄位標題（紅色小字＋ tooltip）。

### 匯出與列印
- **匯出 CSV**（UTF-8 **BOM**，Excel 中文不亂碼）：
  - 逐筆格式：`Member,UPN,Date,Weekday,Code,Location,LeaveType,Note`，每人每天一列、含空白。
  - 矩陣格式：成員 × 日期，格子是 `B@Tokyo` / `P·特休` 這種顯示字串。
  - 匯出範圍＝目前可見週數與成員篩選。
- **列印**：`@media print` 隱藏工具列、A4 橫式、保留顏色（`print-color-adjust: exact`）與字母。

### 其他
- 預設 zh-TW，右上角 **EN / 中** 切換（所有主要字串集中在 `src/i18n.js`）。
- 無任何第三方分析或追蹤；示範模式完全不連網。
- 編輯器與對話框使用原生 `<dialog>`，有 focus 管理與 ARIA 標籤。

---

## Microsoft 365 / SharePoint 模式

完整步驟（Entra App 註冊、SPA redirect URI、`User.Read` + `Sites.ReadWrite.All`
或 `Sites.Selected`、admin consent、siteId、建立 List、權限模型、疑難排解）請看
**[docs/M365-SETUP.md](docs/M365-SETUP.md)**。

摘要：

1. Entra ID → App registration → 平台選 **Single-page application**，redirect URI 指到
   `https://<org>.github.io/TeamCast/`（開發時再加 `http://127.0.0.1:4173/`）。**不要建 client secret。**
2. Delegated 權限 `User.Read` + `Sites.ReadWrite.All`（或 `Sites.Selected` + 單一 site 授權），**grant admin consent**。
3. 建立 SharePoint List `TeamCast`，欄位：`Title`（key）、`MemberUPN`、`MemberName`、`Date`、`Code`、`Location`、`LeaveType`、`Note`。
   可用 [`scripts/create-list.mjs`](scripts/create-list.mjs) 或照 [`scripts/create-list.md`](scripts/create-list.md) 手動建立。
   建議把 `Date`、`MemberUPN` 設為 indexed columns。
4. 編輯 `config.js`（只放公開識別碼）：

```js
window.TEAMCAST_CONFIG = {
  mode: 'm365',
  tenantId: '<tenant GUID>',
  clientId: '<app registration client ID>',
  siteId: '<site id>',            // 或 siteUrl: 'https://contoso.sharepoint.com/sites/PM'
  listName: 'TeamCast',
  managers: ['manager@contoso.com'],
  roster: [{ upn: 'alice@contoso.com', name: '王小明' }],  // 選填
  defaultWeeks: 4,
  locale: 'zh-TW',
};
```

`config.js` 與 `config.example.js` 都**不得**包含 secret、密碼或 token。`config.local.js` 已被 `.gitignore` 忽略。

M365 名單＝`roster`＋清單中出現過的成員＋**目前登入者**（即使首次登入、沒有任何紀錄也會出現）。
其他尚未填過任何資料的新成員，請先放進 `roster`，或等他們第一次填寫後自動出現。

驗證方式：登入 → 編輯一格 → 到 SharePoint List 確認出現 `Title = upn|date` 的項目；以 `managers` 名單中的帳號登入可看到統計與假日工具。

---

## 嵌入 Teams 分頁 / 貼到 Loop

**Teams 分頁（Website tab）**

1. 先把網站部署到 GitHub Pages（見下節），確認可在瀏覽器開啟並登入。
2. Teams 頻道 → **＋新增分頁** → **網站** → 貼上 Pages URL → 儲存。
3. 若租戶封鎖第三方網站分頁，請改用 Teams 的「網站」App 或請 IT 允許該網域。

**Loop**

- 直接把 Pages URL 貼到 Loop 頁面，Loop 會顯示連結卡片；點開即在瀏覽器使用。
- 也可以在 Loop 用「連結預覽」方式嵌入；TeamCast 沒有針對 Loop 的特別整合。

**iframe 注意事項**

- Teams 分頁與 Loop 都在 iframe 中。MSAL 的 **popup 登入常被封鎖**，TeamCast 會自動改用
  **redirect 登入**；若仍失敗，請在瀏覽器另開分頁登入（畫面會提示）。
- 建議主管第一次使用時先在瀏覽器完成登入與 consent，再把連結貼進 Teams/Loop。

---

## 執行測試

```bash
npm test        # 115 個單元測試（node --test）
npm run test:serve  # 6 個 serve 專項測試（CI 另外單獨跑，log 可見）
npm run test:e2e  # 24 個 Playwright smoke tests（需要瀏覽器）
```

單元測試涵蓋：

| 檔案 | 內容 |
|---|---|
| `tests/codes.test.js` | 狀態碼解析／格式化、地點、假別、非法輸入 |
| `tests/dates.test.js` | 週一制週範圍、工作日、ISO 週數、跨年（2026-12-28 → 2027-01-08）、時區安全 |
| `tests/summary.test.js` | 每日／每週統計、篩選、空白、填寫率 |
| `tests/holidays.test.js` | 全隊假日套用／取消、覆蓋規則、preset 逐日核對與篩選 |
| `tests/csv.test.js` | BOM、欄位順序、跳脫（逗號／引號／換行）、矩陣格式 |
| `tests/local-adapter.test.js` | localStorage CRUD、upsert key、seed、reset、名單管理、QuotaExceededError 時保留上次成功寫入 |
| `tests/graph-adapter.test.js` | mock fetch：filter／paging／create vs update／batch／429 retry／錯誤 |
| `tests/auth-msal.test.js` | MSAL 建構子解析（ESM／default export／UMD global）、登入與 token |
| `tests/team-actions.test.js` | 全隊假日計畫、寫入成功、失敗時只回滾本次 diff、批次部分成功後重新同步 |
| `tests/serve.test.js` | dev server 路徑穿越（編碼／雙重編碼／反斜線／NUL）、symlink、loopback 綁定與非 loopback 拒絕 |

Playwright smoke（`tests/e2e/smoke.spec.js`、`tests/e2e/msal.spec.js`、`tests/e2e/security-and-concurrency.spec.js`）：載入示範模式、編輯自己的格子並重新載入、
B@地點、唯讀權限、主管統計與格子一致、全隊假日、批次填寫、2027 preset（含 2/4、2/10 調整放假）、
CSV 下載（BOM）、語言切換、列印樣式、手機寬度無頁面溢出、預設 CDN 的 MSAL UMD+SRI 載入與 PCA 建構、SRI 失敗即中止、自訂鏡像缺 SRI／格式錯誤／舊別名皆在連網前拒絕、M365 啟動直達登入畫面、localStorage 配額失敗不留幽靈假日、兩個分頁同格衝突不覆蓋、批次部分失敗保留成功並列出原因、Enter 儲存、切換主管後批次選人解鎖。

首次跑 e2e 需安裝瀏覽器：

```bash
npx playwright install --with-deps chromium
```

本機若已有系統 Chromium，會自動使用 `/usr/bin/chromium`；也可用
`PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chrome` 指定。

---

## 部署到 GitHub Pages

本 repo 已附 `.github/workflows/pages.yml`：

1. Repo → **Settings → Pages → Source: GitHub Actions**（由 Jensen／repo 管理者設定）。
2. Push 到 `main` 後 workflow 會把整個靜態站台部署到
   `https://<owner>.github.io/TeamCast/`。
3. 所有資源都用相對路徑，放在 `/TeamCast/` 子路徑也沒問題。
4. 若要使用 M365 模式，請把填好的 `config.js` 一起 commit（只含公開 ID），或在 CI 中產生。

`test.yml` 會在 PR／分支 push 時跑單元測試與 Playwright smoke。

---

## 專案結構

```
index.html               # 單一入口，含所有對話框骨架
styles/app.css           # 版面、顏色、響應式、列印樣式
src/
  app.js                 # 控制器：狀態、載入、儲存、權限、匯出
  codes.js               # 狀態碼解析／格式化
  dates.js               # 日期與週範圍（local date，不用 toISOString）
  entries.js             # Entry 正規化、key、索引
  summary.js             # 每日／每週統計
  holidays.js            # 全隊假日、preset
  csv.js                 # CSV（BOM、跳脫、矩陣）
  i18n.js                # zh-TW / en 字典
  adapters/
    local-adapter.js     # 示範模式（localStorage）
    graph-adapter.js     # SharePoint List via Graph
    auth-msal.js         # MSAL.js SPA + PKCE
    factory.js           # 依 config 選擇 adapter
  ui/
    grid.js              # 表格與統計表渲染
    editor.js            # 單格編輯器
    dialogs.js           # 批次／假日／匯出／設定
    code-picker.js       # 狀態選擇器
    dom.js               # 小工具
data/holidays-tw-2026-2027.json
config.js                # 目前設定（預設 demo）
config.example.js        # M365 範例
scripts/serve.mjs        # 本機靜態伺服器
scripts/create-list.mjs  # 用 Graph 建 List（token 由環境變數提供）
scripts/create-list.md   # 手動建 List 步驟
docs/M365-SETUP.md       # IT 設定指南
docs/SPEC.md             # 規格
tests/                   # node --test
tests/e2e/               # Playwright smoke
```

---

## 資料模型與 Adapter 介面

一筆資料 = 一位成員 × 一個工作日：

```js
{
  memberUpn: "alice@contoso.com",
  memberName: "王小明",
  date: "2026-12-01",          // ISO，local date
  code: "B",                   // O | H | B | N | P
  location: "Tokyo",           // 只有 B
  leaveType: "annual",         // 只有 P：annual | sick | other
  note: "kickoff"
}
```

Adapter 介面（`src/adapters/`）：

```js
init(): Promise<void>
getCurrentUser(): Promise<{upn, name}>
listMembers(): Promise<{upn, name}[]>
listEntries(fromDate, toDate): Promise<Entry[]>
upsertEntry(entry): Promise<Entry>
upsertEntries(entries): Promise<Entry[]>   // Graph：$batch，每批 ≤ 20
deleteEntry(memberUpn, date): Promise<void>
```

- **示範模式**：`LocalStorageAdapter`，額外提供名單編輯、角色切換、重設。
- **M365**：`GraphAdapter` 以 `/sites/{siteId}/lists/{listName}/items?expand=fields` 讀寫，
  自動跟隨 `@odata.nextLink`、處理 429/503（尊重 `Retry-After`）、用 `Title = upn|date` 當唯一鍵。
- 查詢時送 `Prefer: HonorNonIndexedQueriesWarningMayFailRandomly`；正式環境仍建議索引 `Date`。

---

## 國定假日 preset

`data/holidays-tw-2026-2027.json` 內含 2026（民國115年）與 2027（民國116年）**週一至週五**
的台灣國定假日與名稱，欄位 `date`、`name`，並附官方來源。

- 已逐日核對行政院人事行政總處
  [115 年](https://www.dgpa.gov.tw/information?pid=12685&uid=41)與
  [116 年](https://www.dgpa.gov.tw/information?pid=12982&uid=30)辦公日曆表（`verified: true`），
  包含 2027/2/4 小年夜、2/10 春節補假、4/6 兒童節補假、12/31 開國紀念日補假。
- **只列週一至週五**的放假日；週六日、例假日不列。現行規定已取消「調整上班日」補班，
  因此沒有補班日。
- 原住民族歲時祭儀、縣市差異與民間企業（勞基法）另行規定，未納入；需要時可自行編輯 JSON
  或用手動「設為全隊假日」。

---

## 安全性與隱私

- `config.js` 只放 tenant ID、client ID、site ID、list 名稱、主管 UPN 等**公開識別碼**；
  沒有 client secret（SPA + PKCE 不需要）。
- 存取權杖由 MSAL 在瀏覽器取得，存在 `sessionStorage`，TeamCast 不儲存、不記錄、不上傳。
- 示範模式完全離線，無 analytics、無追蹤、無第三方請求。
- 開發用的 `scripts/serve.mjs` 只綁 `127.0.0.1`、拒絕非 loopback 連線；請求路徑會反覆解碼、拒絕 `..`／NUL／反斜線，並用 `realpath` 確認檔案仍在公開目錄內。
- 在瀏覽器端「只能編輯自己的列」是 **UX 層**的檢查；真正強制需搭配 SharePoint
  項目權限（詳見 `docs/M365-SETUP.md` 的 Permission model）。
- 匯出的 CSV 只在瀏覽器產生並下載，不經過伺服器。

---

## 已知限制

- 沒有請假簽核、假別額度、Outlook 行事曆同步或提醒（v2 可加 Teams/Power Automate 提醒）。
- 假日 preset 需每年人工更新（目前涵蓋 2026–2027）；原住民族歲時祭儀與縣市差異未納入。
- Teams/Loop iframe 中的登入受瀏覽器彈窗政策影響，必要時請另開瀏覽器。
- 成員篩選與週數偏好存在瀏覽器，不同裝置不共享。
- 一次載入 8 週 × 30 人約 1,200 格；Graph 模式會分批寫入，仍建議錯開大量批次操作。

---

## 授權

[MIT](LICENSE)。本專案從零實作；UI 靈感來自內部需求與
[11ways/where-is-everyone](https://github.com/11ways/where-is-everyone)（未使用其程式碼）。
