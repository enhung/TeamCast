# Create the TeamCast list — manual steps

If you prefer the SharePoint UI over `scripts/create-list.mjs`, follow these steps.

1. Open the target site, e.g. `https://contoso.sharepoint.com/sites/PM`.
2. **New → List → Blank list**.
   - Name: `TeamCast`
   - Description: `Team attendance forecast (TeamCast)`
3. Open the list → **+ Add column** and create these columns. Rename each column immediately
   so the internal name has no spaces (SharePoint derives the internal name from the first
   name you give it; renaming later does not change the internal name).

   | Display name | Internal name | Type | Settings |
   |---|---|---|---|
   | Member UPN | `MemberUPN` | Single line of text | Required |
   | Member name | `MemberName` | Single line of text | |
   | Date | `Date` | Single line of text | Required; format `YYYY-MM-DD` |
   | Code | `Code` | Choice | `O`, `H`, `B`, `N`, `P`; no free text |
   | Location | `Location` | Single line of text | |
   | Leave type | `LeaveType` | Choice | `annual`, `sick`, `other`; no free text |
   | Note | `Note` | Multiple lines of text | Plain text |

4. Leave the default **Title** column in place. TeamCast stores `{MemberUPN}|{YYYY-MM-DD}`
   there as the unique key.
5. **Settings → List settings → Indexed columns**: add indexes for `Date` and `MemberUPN`.
   Without indexes Graph may emit `nonIndexedQueriesWarningMayFailRandomly` and slow down.
6. Optional: **Settings → Advanced settings → Item-level permissions**
   - Read access: all users
   - Create/edit access: only their own items
   Note that this blocks managers from editing others' rows unless they are list owners
   (see `docs/M365-SETUP.md`, "Permission model").
7. Put the site ID, client ID and tenant ID into `config.js`, then open TeamCast and sign in.

## Column values written by the app

| Field | Example |
|---|---|
| `Title` | `alice@contoso.com\|2026-12-01` |
| `MemberUPN` | `alice@contoso.com` |
| `MemberName` | `王小明` |
| `Date` | `2026-12-01` |
| `Code` | `B` |
| `Location` | `Tokyo` (only for `B`) |
| `LeaveType` | `annual` (only for `P`) |
| `Note` | `kickoff meeting` |

Blank cells are deleted from the list (not stored as empty rows).
