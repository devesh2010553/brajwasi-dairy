# Brajwasi Dairy

A single-dairy ledger for monthly billing in India. Node.js 24 LTS, Express, MongoDB, Firebase Authentication and Cloud Messaging, PDFKit and Brevo. Production uses an external MongoDB database. Demo data stays in memory.

## Try it locally on Windows or Linux

Install Node.js 24, open a terminal inside the extracted folder and run

```sh
npm ci
npm test
npm run demo
```

Visit http://localhost:3000. Select a customer, record litres and open the customer view. Try the previous month for a filled card. Bills → Send bills to everyone simulates the email process. The demo is unrestricted, stays on loopback, and resets on restart. Never expose demo mode or use real personal data there.

## Set up live mode

1. Use a dedicated Firebase project. Register a web app and copy its web configuration as single-line JSON with quoted keys into FIREBASE_WEB_CONFIG in a local copy of .env.example named .env. Use the default firebaseapp.com auth domain. Enable Email/Password and Google in Authentication. Add your website hostname to the authorized domains.
2. Create the dairy administrator in Firebase Authentication, copy the exact UID into ADMIN_UID and protect the admin account. Never use a customer's UID. The server checks Firebase tokens and looks up the UID on every request. Unregistered UIDs cannot read records even if Firebase lets them sign in. Create customers inside Brajwasi Dairy before they first use Google. Existing Firebase accounts are rejected to avoid accidentally linking the wrong account.
3. In this app GOOGLE_APPLICATION_CREDENTIALS accepts either the full Firebase Admin service account JSON object pasted directly as a private environment variable or the path to a secret file. Choose only one. Firebase and Google Sheets share the same credentials. Only the separate FIREBASE_WEB_CONFIG values are sent to the browser. Never put a private key in Git or a public file. Managed application default credentials are also supported if both the variable and secret file are absent.
4. Generate a Web Push certificate key pair in Firebase Cloud Messaging. Set VAPID_PUBLIC_KEY to the public key and enable the FCM Registration API if required. Customers can tap the bell on HTTPS to opt in. Entry changes and bill sends trigger best-effort notifications. Use a personal device and sign out before sharing it.
5. Verify a sender in Brevo. Set BREVO_SENDER to that address and BREVO_API_KEY to a transactional API key. Use a test customer you control for the first live send. Password reset links are sent by Firebase.
6. Create a MongoDB Atlas cluster. Grant a dedicated database user readWrite on brajwasi_dairy only. Allow the Render service outbound IP ranges in Atlas Network Access. Copy the driver connection string and include the database name before the query string. URL-encode special characters in credentials. Never expose the URI in frontend JavaScript or Git.
7. Set MONGODB_URI to mongodb+srv://USER:PASSWORD@CLUSTER/brajwasi_dairy?retryWrites=true&w=majority locally or in Render. Start with npm start. Keep separate backups and test restoration. Render restarts do not erase Atlas data. Database deletion or loss of access can still disrupt service.
8. For Google Sheets enable the Google Sheets API in the service account project. Create a dedicated restricted spreadsheet and give the service account client_email Editor access. Set GOOGLE_SHEET_ID to the portion between /d/ and /edit in the URL. The existing GOOGLE_APPLICATION_CREDENTIALS file is reused. No Google Docs API, extra key or SMTP credential is needed.
9. On Render select Node web service, branch main, root blank, npm ci, npm start, NODE_VERSION=24.24.0, NODE_ENV=production, HOST=0.0.0.0, default PORT, health path /health. For the file option, upload the secret file firebase-admin.json and set GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/firebase-admin.json. Use the remaining keys in .env.example. No disk or DB_PATH is required.

## Moving existing SQLite data

Before changing deployment or environment settings, stop entries and save a consistent SQLite backup using SQLite's .backup command. Keep the original Firebase project and preserve the old backup. Prior to starting the new app, configure a fresh empty Atlas database in .env, run npm ci and then run

`node --env-file=.env import-sqlite.js /path/to/backup.sqlite`

The importer uses a MongoDB transaction and refuses a nonempty destination. Review record counts and verify a previous bill before resuming. Skip this step for a new dairy.

## Monthly records and automatic Google Sheets backups

Use one Render web service instance. Each saved day belongs to the customer UID, year, month and day. Rates are stored with the entry. In India time, a new month starts at midnight. The monthly picker opens earlier records without changing other months.

- The app commits the entries and a pending sync marker in one MongoDB transaction. The worker exports the selected month's current records to MilkBook YYYY-MM in the configured private spreadsheet. It also picks up older MongoDB months on first deployment. Keep columns A–J in those tabs reserved for the app. Each sync replaces that range, including corrections and removals. No spreadsheet edits are imported.
- The worker checks every minute while the server runs. It creates the new month's tab when awake or on the first wake after midnight. A sleeping or offline server cannot run an exact midnight schedule. Pending work survives restarts. After fixing access or quotas, use Backup → Sync now or let the worker retry. Use Refresh status to check progress. This report includes names, email addresses, daily quantities, prices and monthly totals. Keep sharing restricted.
- On the last day after deliveries or any later date, select the month in Bills and confirm Send bills to everyone. The app first creates a Final YYYY-MM tab with a version suffix, named summaries and all calendar dates per person. Empty rows mean no entry. The status column reflects the review, before sending. A failed snapshot halts bulk email. A correction produces a separate version. Unchanged versions reuse their final tab. Individual Send remains available for a single current statement. No automatic emails are sent at rollover.
- Admin → Backup → select the month. Download all creates a ZIP of individually named PDFs from MongoDB. PDF next to a customer downloads one. This includes zero balances. Keep the page open during a backup or email batch.

## Cloudinary

Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET on the server. The API key alone is insufficient. Never commit these values or publish them in frontend configuration. In Backup select Back up PDFs and confirm. The app uploads authenticated raw files under public IDs of the form brajwasi-dairy/bills/YYYY-MM/<bill-version>.pdf. The identifier excludes contact details. The name and dates appear inside the document. MongoDB retains the asset reference for each version. Repeating a backup skips recorded versions and retries missing ones. Corrections create new files. The saved count reflects upload receipts, not a live inventory after external deletions. Local downloads and Sheets work independently of Cloudinary.

## Daily use

- Customers → Add customer. The app emails a login address and a private Firebase password setup link through Brevo. Use Edit → Resend setup link if needed. If submission fails, a generated initial password appears once for private handoff. It remains valid until reset. Customers can use Forgot password, Account → Email password reset link, or Google with the same registered email. Keep the registered email fixed. To suspend a lost account, disable its UID in Firebase.
- Rates sets default rates. A blank customer rate follows the default. Entries store integer millilitres and paise per litre. Each day rounds to the nearest paise. Rates are captured on first save, including when adding a past date. Editing quantities keeps the saved rates. To correct a rate, review the original entry, remove the day and re-enter it at the correct rate.
- Enter 0.5 for 500 mL. A blank day has no entry. Save zeros to record no delivery. Select a name to see the full calendar and type straight into each date through today. Save month commits the changes together on Atlas. Clear all four inputs to remove an existing day. Tap a saved date for its historical prices. Dates follow India time. PDF names use Latin characters. Use a transliterated name for the PDF.
- At month end choose the month in Bills, review PDFs and select Send or Send bills to everyone. Keep the tab open. Each request uses one recipient and one PDF. Empty and already submitted statements are skipped. Edits create a new bill version. Sent means Brevo accepted the request. Check Brevo logs for actual delivery.
- If the server loses contact during a send, Pending prevents automatic duplicate emails. Check Brevo's logs before a database operator marks that exact mail document by _id Sent or deletes its Pending record for a confirmed failed send. Resuming a batch skips sent and pending bills.
- Test with two separate customer accounts before going live. Verify Google and password reset, customer isolation, a sample email attachment, background alerts and backups.

## Login and mobile installation

Open /adminbd for the admin and / for customers over HTTPS. The server checks the Firebase UID on every authenticated request. A URL never grants administrative access. A user signing in on the other page is redirected to the correct one. Account sessions are shared across browser tabs on the same origin. Use separate profiles to test different accounts.

Use the install button or the browser's Add to Home Screen option. The two manifests have distinct app IDs and start URLs. Installation support depends on the browser. Records require a connection and are never placed in an offline service worker cache. Notification reminders appear on sign-in when push is supported and configured. After a browser blocks notifications, permission has to be changed in site settings. Admin → Announce publishes a message to all customers. Updates shows the 30 most recent posts.

Render supplies RENDER_EXTERNAL_URL for welcome emails. For a custom hostname or another host, set APP_URL to the public HTTPS origin without a path. Keep the Firebase authorized domains up to date. Google Sheets retains the original MilkBook tab names to avoid duplicate exports.

## Sign-in diagnostics

Check Render logs for the Firebase admin account verification result. If credential loading fails, check the secret file path, private key JSON and project_id against the public web config. The service account needs Firebase Auth permissions. For an unrecognized admin, compare ADMIN_UID with the Authentication user UID. The client retries a 401 once with a refreshed token. A 503 during verification indicates a server or provider problem. Never share credentials, authorization headers or reset URLs in diagnostic messages.

## Brevo diagnostics

In Admin → Bills, select Check Brevo to check the account and sender using read-only requests from the deployed server. This does not send email. Use the verified sender address alone, without its display name. A positive result cannot guarantee delivery. Check Transactional → Logs for the recipient and time before taking action on an uncertain send. Do not resend a bill that Brevo already accepted.

## Google Sheets troubleshooting

Admin → Backup → Google Sheets access shows the service account address for deployments using Firebase Admin JSON. Share a restricted spreadsheet with that address as Editor. Anyone with spreadsheet access can see every customer's ledger. Enable the Sheets API in the same project. Leave Sheet1 alone. Sync now writes the selected month. Refresh status only checks the result. If the Sheets destination changes, use Sync now for each previously synced historical month you want to copy.

The app logo SVG embeds the supplied WebP. The manifests use square PNG versions and a separate padded maskable icon.

## Individual Google workbooks

The master Google Sheet still uses the existing service account. For private customer spreadsheets the owner connects Google Drive separately. Keep the master restricted to trusted administrators and the service account. Review existing shares yourself. The app does not remove them.

### One-time setup

1. Enable the Google Drive API and Google Sheets API in the same Google Cloud project. Open Google Auth Platform and set the branding and audience. For a personal Gmail account choose External. During testing add the dairy owner's email as a test user. External Testing grants for Drive can expire in seven days. For ongoing sync use In production and follow Google's consent requirements.
2. In Data Access use openid, email and https://www.googleapis.com/auth/drive.file. In Clients create a Web application client. Use the exact authorized redirect URI https://brajwasidairy.onrender.com/adminbd with no trailing slash. For a custom domain use its HTTPS origin followed by /adminbd. Leave Firebase login settings unchanged.
3. Add DRIVE_CLIENT_ID and DRIVE_CLIENT_SECRET from that client as private Render environment variables. Generate DRIVE_TOKEN_KEY once with Render's secret generator or run the following locally and copy only the resulting value.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

4. Keep the key private and stable. It protects the Google refresh token stored in MongoDB. Keep GOOGLE_SHEET_ID and GOOGLE_APPLICATION_CREDENTIALS unchanged. APP_URL should be the HTTPS origin without /adminbd or a query. If omitted, the service uses RENDER_EXTERNAL_URL. Use one running app instance with this database. Redeploy with npm ci and npm start.
5. In a regular browser sign in as admin at /adminbd. Go to Backup → Customer workbooks → Connect Google Drive and approve the dairy owner's account. Use this same account for reconnections. The app creates the private Brajwasi Dairy folder and spreadsheets in that account's My Drive. No folder ID or manual tab names are required.

### Using the workbooks

- The first connection queues all customers for the current month and earlier months containing deliveries in MongoDB. New customers get a file automatically. The short suffix distinguishes customers with identical names.
- Each new month gets a tab when the worker next runs in India time. On sleeping hosts this may be after the next visit. Changes queue the affected customer and month. Sync runs in batches and retries failures. Use Refresh status to check progress. Sync workbooks queues the selected month for all customers, including those with blank records.
- Open a file and compare a known day and the monthly total with the app. The Google copy is one-way. Edit deliveries in the app. Renaming tabs or editing generated cells can cause duplicates or lost manual edits.
- Invite viewer sends a Google invitation to the customer's registered address after confirmation. This gives read access to all past and future months in that file. Verify the address first. Never share the parent folder. Manage or revoke existing access in Drive. Unexpected sharing blocks further writes when detected. Restore deleted files from Drive trash and retry sync.
- To disconnect, revoke the Google authorization in the owner's Google account and remove the three DRIVE variables from Render. Existing spreadsheets and their sharing permissions remain in Drive.
