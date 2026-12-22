<div align="center">

<a href="https://github.com/mdalauddin1234"><img src="./docs/assets/author.svg" alt="Developed by Md Alauddin (click here)" width="360" /></a>

<img src="./docs/assets/hero.svg" alt="Pete Cash Management: coins dropping into a cash box and a receipt being stamped approved" width="100%" />

<br />

**A petty-cash workflow app for a multi-firm business.** Staff record cash-in and cash-out entries, a Head of Department (HOD) approves them, and the accounts team verifies them in Tally. **Google Sheets is the database**, reached through a small Google Apps Script web app, and the front end is a React single-page app hosted on Vercel.

![React 19](https://img.shields.io/badge/React-19-3b4bd8?style=for-the-badge&logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-0f1b3d?style=for-the-badge&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-3b4bd8?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Apps Script](https://img.shields.io/badge/Google_Apps_Script-0f1b3d?style=for-the-badge&logo=google&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)

[Features](#-features) · [Workflow](#-workflow) · [Roles](#-roles-and-access) · [Setup](#-getting-started) · [Sheet](#-google-sheet-layout) · [Deploy](#-deploying-the-apps-script-backend) · [Security](#-security-notes) · [Troubleshooting](#-troubleshooting)

</div>

<img src="./docs/assets/divider.svg" alt="" width="100%" />

## 🏗️ Architecture

<img src="./docs/assets/architecture.svg" alt="Browser talks to Google Apps Script, which reads Google Sheets and stores photos in Google Drive" width="100%" />

```text
Browser (React + Vite)  ──►  Google Apps Script web app (apps-script/Code.gs)  ──►  Google Sheet (FMS · Login · Master)
                                                                                └─►  Google Drive (receipt photos)
```

## ✨ Features

| | Feature | What it does |
| :--- | :--- | :--- |
| 📝 | **Create Entry** | Record a cash-in (credit) or cash-out (debit) with firm, department, group head, reason, person paid and receipt photos or PDFs. The app generates a unique, sequential **PT number** (`PT-0001`, `PT-0002`, …) for every entry, and the backend rejects duplicates. |
| ✅ | **HOD Approval** | Approve or reject pending entries one by one or in bulk. The HOD can approve a smaller amount than requested (the difference is closed and noted in the remark), and each approval records the HOD's name. |
| 🧾 | **Tally Entry** | Verify HOD-approved entries for accounting. |
| 📒 | **Pete Record** | Searchable, filterable list of approved entries with a running balance and CSV export. |
| 📊 | **Dashboard** | Totals, firm-wise and group-head breakdowns, approval and verification counts, and recent transactions. |
| 👥 | **User Management** | Add users, assign firms, roles and page access (admin only). |

Also included:

- Pagination on every table, cached sheet reads, and a "show last data first, refresh in the background" loading pattern.
- Dates are shown and stored as `MM-DD-YYYY`; submitted timestamps use `MM-DD-YYYY HH:mm:ss`.

## 🔄 Workflow

<img src="./docs/assets/workflow.svg" alt="Workflow: Create Entry, HOD Approval, Tally Entry" width="100%" />

| Step | Page | Who | Sheet columns written |
| :--- | :--- | :--- | :--- |
| 1. Entry created | Create Entry | Any user | Timestamp, Name, Date, Department, Debit/Credit, Group Head, Firm Name, Reason, Person, Photo, PT No |
| 2. Approved or rejected | HOD Approval | HOD / Admin | HOD Name, Remark 1, Actual 1, Status (and the approved amount) |
| 3. Verified | Tally Entry | Tally operator / Admin | Actual 2, Remark 2 |

> [!NOTE]
> `Planned 1`, `Planned 2` and the `Delay` columns are **formulas in the sheet**. The app never writes to them; `Planned 2` fills itself in when `Actual 1` is filled.

<img src="./docs/assets/divider.svg" alt="" width="100%" />

## 🔐 Roles and access

Access is controlled from the **Login** sheet.

| Column | Meaning |
| :--- | :--- |
| **Page Access** | Comma-separated pages a user may open (`Dashboard`, `Create Entry`, `Pete Record`, `HOD Approval`, `Tally Entry`, `User Management`) or `All`. |
| **Role** | `Admin`, `HOD`, `User`, `Tally Operator`, … |
| **Firm name** | Firms a user can work with (comma-separated, or `All`). |

What each page shows:

| Page | Admin | Everyone else |
| :--- | :--- | :--- |
| Dashboard, Pete Record | All entries | Only entries made under their own name |
| Create Entry (balance preview) | Total of all approved entries | Their own approved entries |
| HOD Approval, Tally Entry | All firms | Entries of the firms assigned to them |

## 🧰 Tech stack

| Layer | Technology |
| :--- | :--- |
| Front end | React 19, Vite, React Router 7, Tailwind CSS 4, Recharts, Lucide icons |
| Backend | Google Apps Script (web app) with `SpreadsheetApp`, `LockService`, `CacheService`, `DriveApp` |
| Storage | Google Sheets (data), Google Drive (files) |
| Hosting | Vercel |
| Quality | Oxlint, Node's built-in test runner |

<details>
<summary><b>📁 Project structure</b> (click to expand)</summary>

```text
.
├── apps-script/
│   ├── Code.gs            # Apps Script backend (doGet / doPost and maintenance functions)
│   └── Code.test.js       # Tests for the backend, run in a Node sandbox
├── src/
│   ├── pages/             # Dashboard, CreateEntry, PeteRecord, HODApproval, TallyEntry, UserManagement, Login
│   ├── components/        # Layout, Pagination, DateInputMDY
│   ├── context/           # AuthContext (login session)
│   ├── services/api.js    # All backend calls, sheet caching, row ↔ entry mapping
│   └── utils/             # entryAccess, pageAccess, fmsLayout, dateFormat, driveUrl, entryStatus
├── public/
├── vercel.json            # SPA rewrite to index.html
└── vite.config.js
```

</details>

## 🚀 Getting started

**Requirements:** a current Node.js LTS (20.19+ or 22.12+, required by Vite 8) and a deployed Apps Script web app (see below).

```bash
npm install
# create a .env file in the project root (see below)
npm run dev               # http://localhost:5173
```

`.env`:

```env
VITE_APPSCRIPT_URL=https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec
# Optional: set to "false" to save approvals cell by cell (for an old backend)
VITE_FMS_BATCH_UPDATES=true
```

Other scripts:

```bash
npm run build     # production build in dist/
npm run preview   # serve the production build locally
npm run lint      # Oxlint
```

<img src="./docs/assets/divider.svg" alt="" width="100%" />

## 📋 Google Sheet layout

The spreadsheet has three tabs.

**`FMS`** holds the entries. The header is on **row 6** and entries start on row 7. The app finds columns **by header name**, so columns can be inserted, but headers must not be renamed or duplicated.

```text
Timestamp · Name · Date · Department · Debit Amount (Outgoing) · Credit Amount (Incoming) · Group Head · Firm Name · Reason · Name Of The Person Amount Given · Photo · Planned 1 · Actual 1 · Delay 1 · HOD Name · Status · Remark 1 · Planned 2 · Actual 2 · Delay 2 · Remark 2 · PT No
```

| Tab | Columns |
| :--- | :--- |
| **`Login`** | `Name · User name · Password · Firm name · Assign Role · Page Acess` |
| **`Master`** | Dropdown values: `Department · Group Head · Firm name` |

## 🚢 Deploying the Apps Script backend

1. Open the spreadsheet → **Extensions → Apps Script**, and paste [`apps-script/Code.gs`](apps-script/Code.gs). Set `SPREADSHEET_ID` at the top of the file, and replace the default receipt folder ID (the `1wyuY…` value in `handleFileUpload` and `uploadFileToDrive`) with your own Drive folder.
2. **Deploy → New deployment → Web app**. Execute as **Me**; access **Anyone**. Copy the `/exec` URL into `VITE_APPSCRIPT_URL`.
3. **To update later:** paste the new code, then **Deploy → Manage deployments → ✏️ Edit → Version: _New version_ → Deploy**.

> [!IMPORTANT]
> Saving the script does **not** update the live web app, and choosing **New deployment** creates a *different* URL. Always edit the existing deployment and pick **New version**, otherwise the app keeps calling the old code.

Check which version is live. This sends an invalid request that writes nothing:

```bash
curl -sL --data-urlencode 'cells=[]' "$VITE_APPSCRIPT_URL?action=updateCellsChecked&sheetName=FMS&rowIndex=x"
# new code: {"success":false,"error":"Error: Invalid workflow cell update"}
# old code: {"success":false,"error":"Error: Unknown action: updateCellsChecked"}
```

## 🌐 Deploying the front end

The repository is connected to Vercel, and every push to `main` deploys. `VITE_APPSCRIPT_URL` is read at **build time**, so after changing it you must redeploy. Users should hard-refresh (**Ctrl+F5**) to pick up a new build.

## 🛠️ One-time maintenance functions

Run these from the Apps Script editor (select the function → **Run**). Take a copy of the sheet first.

| Function | Purpose |
| :--- | :--- |
| _Generate Missing PT Numbers_ (button on the HOD Approval page) | Not a script function: numbers any old entries that have no PT No yet, continuing the `PT-0001…` sequence. |
| `fixOldDatesDryRun` → `fixOldDatesApply` | Repair old dates that were saved with day and month swapped. Run the dry run first and read the log. |
| `movePhotosToDrive` | Move receipt photos stored as base64 inside cells to Drive and replace the cell with a link. A single embedded photo can be several MB and slows every load. |

## 🧪 Testing

```bash
node --test apps-script/Code.test.js src/services/api.test.js src/utils/*.test.js
```

The suite covers the Apps Script write rules, approval and balance logic, access filtering, and page permissions.

<img src="./docs/assets/divider.svg" alt="" width="100%" />

## ⚡ Performance notes

Google Apps Script takes roughly 2 seconds per request regardless of size, so the app is built around making fewer requests:

- Approving or verifying is **one request**. The backend re-checks the row's PT No and the column headers, so the app does not download the sheet first (`updateCellsChecked`).
- Sheet reads are cached in memory for 60 seconds, and concurrent reads share one request. The backend also caches reads for 5 minutes and clears the cache on every write.
- Pages draw the last loaded data immediately and replace it when fresh data arrives.
- Receipt photos are uploaded to Drive in parallel and stored as links, not as base64 in cells.

## 🔒 Security notes

> [!WARNING]
> Please read before using this with real data.

- The app downloads whole sheets to the browser and filters them there. Per-user and per-firm views are a **display filter, not a security boundary**; a technical user can read the raw responses.
- The **Login** sheet, including the **Password** column, is readable through the same endpoint. Do not reuse real passwords, and consider moving authentication to a server that hashes passwords before production use.
- The web app is deployed as "Anyone", so treat the `/exec` URL as sensitive.
- Do not commit credentials. `.env` currently holds only the public web-app URL.

## 🧯 Troubleshooting

| Symptom | Likely cause |
| :--- | :--- |
| Approval takes about 10 seconds | The live Apps Script is an old version, or the app points to a different deployment. See [Deploying the Apps Script backend](#-deploying-the-apps-script-backend). |
| Every page loads slowly | A very large cell (usually a base64 photo). Run `movePhotosToDrive`. |
| `Unknown action: …` | The deployed script does not have that action; deploy a **New version**. |
| `The sheet has changed. Refresh and try again.` | Rows or columns moved after the page loaded. Refresh and retry. |
| `PT_NUMBER_CONFLICT` | Two users submitted at the same moment; the app retries automatically. |
| Dates look swapped on old entries | Run `fixOldDatesDryRun`, then `fixOldDatesApply`. |
| Page is missing from the sidebar | Add the page to the user's **Page Access** cell in the Login sheet. |

<img src="./docs/assets/divider.svg" alt="" width="100%" />
