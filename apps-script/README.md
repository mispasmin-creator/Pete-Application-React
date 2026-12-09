# Deploying the approval save fix

Deploy the backend and frontend together for the faster HOD save:

1. Replace the Apps Script project's code with `Code.gs` from this folder.
2. In Apps Script, use **Deploy > Manage deployments > Edit > New version > Deploy** for the existing web app deployment. Keep the same `/exec` URL and web app access settings.
3. Build and deploy the React app using the existing frontend deployment process.
4. Reload the app and verify an approval on a designated test entry. Confirm the amount, HOD Name, Remark 1, Actual 1 and Status, and that Planned/Delay formulas remain intact.

The updated backend accepts `updateCells`, which validates all supplied workflow columns before writing and flushes once. The frontend sends one batch instead of four or five sequential cell requests. An older backend that explicitly returns `Unknown action: updateCells` falls back to the existing sequential saves; it will not receive the speed improvement until updated.

Requests time out after 45 seconds. Timeout or invalid responses leave the save unconfirmed; refresh and check the entry before resubmitting. These errors do not trigger automatic retries, because the server may already have saved the request.
