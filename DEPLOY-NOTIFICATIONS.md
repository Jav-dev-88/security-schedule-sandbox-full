# Activate Master Admin & Request Notifications — Sandbox

The feature code is already in `main`. This checklist publishes it to the **sandbox Worker only**, preserving the existing D1 database and all saved schedules, accounts and payroll data.

## A. Publish the Cloudflare sandbox Worker

1. Open **Cloudflare** → Workers & Pages → `security-schedule-sandbox-full`. Confirm it is the sandbox, **not** the older `securuty-operations-app`.
2. Create a Cloudflare API token restricted to this account and the minimum Workers script edit permissions required for deployment. Copy your Cloudflare account ID. Do **not** put the token or ID in source files.
3. In GitHub repository `Jav-dev-88/security-schedule-sandbox-full`, open **Settings → Secrets and variables → Actions**, and create **repository secrets**:
   - `CLOUDFLARE_API_TOKEN` — your API token
   - `CLOUDFLARE_ACCOUNT_ID` — your account ID
4. Under **Actions**, choose **Deploy Security Schedule Sandbox (manual)** → **Run workflow**. Select `main` and type `DEPLOY-SANDBOX`.
5. The action runs all tests and build checks before deploying `wrangler.jsonc`. A failed test or missing secret cancels deployment. The workflow **does not** apply destructive migrations, overwrite D1 data, change passwords, or publish the old app.
6. Open `https://security-schedule-sandbox-full.javid-r88.workers.dev/`, sign in as an admin, and visit **Staff Management Dashboard**. You should see the Master Admin card and Notification Settings. The manager header should have a bell icon. The app creates the new `notification_settings` table if missing.

**Important:** GitHub testing alone does not deploy the Worker. If the Actions workflow is missing, merge this deployment workflow first.

## B. In-app notification settings

1. While signed in as an **Admin**, open **Staff Management Dashboard**.
2. Keep **In-app request bell and pending count** enabled.
3. Select **Email alerts for newly submitted requests** and enter one or more comma-separated email addresses of people who should receive alerts. Use only trusted Admin/Manager recipients.
4. Save. An Admin may change recipient addresses. A Manager may view the notification state but not modify it.
5. Use **Requests & Switches** to approve, deny, or review missing-hours submissions. The bell counts **pending requests**, not unread messages. Existing pending requests appear in the queue.

## C. Set up optional email notifications

Email works through `integrations/EmailRelay.gs`, a separate Google Apps Script. It must be deployed or updated before email notifications can be delivered.

1. Open the Google Apps Script project containing the email relay, replace its existing relay script with the updated **`integrations/EmailRelay.gs`** from this repository and **deploy a new version**. This relay accepts text notification emails as well as the existing PDF schedule emails.
2. In the Apps Script **Project Settings → Script Properties**, set `RELAY_TOKEN` to a long unpredictable value (at least 32 random characters). Never store the token in GitHub.
3. Deploy as **Web app**, **Execute as: Me**, **Who has access: Anyone**. The relay validates the token before sending emails. Store the `/exec` deployment URL.
4. In **Cloudflare Worker → Settings → Variables and Secrets**, set:
   - `MAIL_WEBHOOK_URL` = that Apps Script `/exec` URL
   - `MAIL_RELAY_TOKEN` = the exact token from Script Properties
5. Redeploy if Cloudflare requires it. Enable email under Staff Management Dashboard and enter recipients.
6. Submit a **test missing-hours request** using an active guard account. Check the bell and the selected mailbox. Test against the sandbox only; do not approve a test request into payroll.

**Notes:** No email can be sent until the relay and its secrets are connected. Google's email quotas apply. Email delivery is best-effort; the pending requests remain in the database and are reviewable even if the relay is unavailable. Never share sensitive request notes or full payroll details by email. The Master Admin card reflects the existing primary Admin account: this release does not create a new master username/password or expose an existing password.
