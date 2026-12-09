# Deploying the approval save fix

Deploy the backend and frontend together for the faster HOD save:

1. Replace the Apps Script project's code with `Code.gs` from this folder.
2. In Apps Script, use **Deploy > Manage deployments > Edit > New version > Deploy** for the existing web app deployment. Keep the same `/exec` URL and web app access settings.
3. After updating Apps Script, set `VITE_FMS_BATCH_UPDATES=true` in the frontend build environment, then build and deploy the React app using the existing frontend deployment process. Leave this variable unset to use compatible `updateCell` saves with the existing backend.
4. Reload the app and verify an approval on a designated test entry. Confirm the amount, HOD Name, Remark 1, Actual 1 and Status, and that Planned/Delay formulas remain intact.

The frontend defaults to `updateCell` saves so existing deployments keep working without a backend update. With `VITE_FMS_BATCH_UPDATES=true`, the updated backend accepts `updateCells`, validates all supplied workflow columns before writing and flushes once. The frontend then sends one batch instead of four or five sequential cell requests. An older backend that explicitly returns `Unknown action: updateCells` (including the `Error:` prefix) falls back to sequential saves.

Requests time out after 45 seconds. For an unconfirmed workflow save, the frontend reads FMS once and checks the entry identity and every requested workflow value. It reports success only if the entire action is present; partial or unreadable saves remain unconfirmed. These errors do not trigger automatic write retries, because the server may already have saved the request. Legacy full-amount approvals skip the redundant amount write after checking the current sheet amount.
