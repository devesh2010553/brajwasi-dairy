# MilkBook

A single-dairy ledger for monthly billing in India. Node.js 24 LTS, Express, SQLite, Firebase Authentication and Cloud Messaging, PDFKit and Brevo. Run one server process with durable local storage.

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
2. Create the dairy administrator in Firebase Authentication, copy the exact UID into ADMIN_UID and protect the admin account. Never use a customer's UID. The server checks Firebase tokens and looks up the UID on every request. Unregistered UIDs cannot read records even if Firebase lets them sign in. Create customers inside MilkBook before they first use Google. Existing Firebase accounts are rejected to avoid accidentally linking the wrong account.
3. Supply Firebase Admin credentials via Application Default Credentials or a service account JSON file outside the project. For a file, set GOOGLE_APPLICATION_CREDENTIALS to its absolute path. Restrict access to the app service user. Never put the private key in the public directory or Git. For managed identity remove that variable.
4. Generate a Web Push certificate key pair in Firebase Cloud Messaging. Set VAPID_PUBLIC_KEY to the public key and enable the FCM Registration API if required. Customers can tap the bell on HTTPS to opt in. Entry changes and bill sends trigger best-effort notifications. Use a personal device and sign out before sharing it.
5. Verify a sender in Brevo. Set BREVO_SENDER to that address and BREVO_API_KEY to a transactional API key. Use a test customer you control for the first live send. Password reset links are sent by Firebase.
6. Set DB_PATH to an absolute writable path on a persistent disk, outside public and the source tree. Run npm start from the project root. Place an HTTPS reverse proxy in front of 127.0.0.1:3000. Use a process manager, restrict file permissions, and back up the SQLite database with its online backup utility. The default request limit is shared per connection IP, including a reverse proxy. Adjust it for expected traffic. Do not run on ephemeral disk hosting or GitHub Pages.

## Daily use

- Customers → Add customer. Share the generated password privately once. It stays valid until reset. Customers can use Forgot password, Account → Email password reset link, or Google with the same registered email. Keep the registered email fixed. To suspend a lost account, disable its UID in Firebase.
- Pricing sets default rates. A blank customer rate follows the default. Entries store integer millilitres and paise per litre. Each day rounds to the nearest paise. Rates are captured on first save, including when adding a past date. Editing quantities keeps the saved rates. To correct a rate, review the original entry, remove the day and re-enter it at the correct rate.
- Enter 0.5 for 500 mL. A blank day has no entry. Save zeros to record no delivery. Select a name to see the full calendar, then a day for details. Dates follow India time. PDF names use Latin characters. Use a transliterated name for the PDF.
- At month end choose the month in Bills, review PDFs and select Send or Send bills to everyone. Keep the tab open. Each request uses one recipient and one PDF. Empty and already submitted statements are skipped. Edits create a new bill version. Sent means Brevo accepted the request. Check Brevo logs for actual delivery.
- If the server loses contact during a send, Pending prevents automatic duplicate emails. Check Brevo's logs before a database operator marks that exact mail hash Sent or deletes its Pending record for a confirmed failed send. Resuming a batch skips sent and pending bills.
- Test with two separate customer accounts before going live. Verify Google and password reset, customer isolation, a sample email attachment, background alerts and backups.

## Private GitHub repository

With GitHub CLI installed and signed in, run the following from the extracted directory before adding any credentials. Review git status before committing.

```sh
git init -b main
git add .
git status
git commit -m "Build MilkBook dairy ledger"
gh repo create MilkBook --private --source=. --remote=origin --push
```
