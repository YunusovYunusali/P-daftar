# Qarz Daftari

Qarz Daftari is a static web app hosted by Vercel or Firebase Hosting. Firebase Authentication handles sign-in, and Cloud Firestore stores shop accounts and ledger data. It does not use a Node.js server, Cloud Functions, or a Firebase service-account key.

## Firebase project setup

1. Create a Firebase Web app in the `p-daftar` project.
2. Copy its web configuration into `firebase-config.js`. This browser configuration is public; Firestore security rules protect the data.
3. In Firebase Authentication, enable the Email/Password provider. The app maps each five-digit login to an internal Firebase email address; users still sign in with their five-digit code and phone number.
4. Create the Cloud Firestore database in Production mode. `firestore.rules` restricts access to each shop and its owner/helpers.

## Deploy

Install Node.js 20 or newer and the Firebase command-line tool, then run these commands from the project directory:

```powershell
npm install -g firebase-tools
firebase login
firebase deploy
```

The project is configured to deploy to the Firebase project `p-daftar`. The first deployment publishes the Hosting site and Firestore security rules. No Firebase service-account JSON is needed; do not upload one to this repository or the browser.

Firebase Spark includes free Hosting, Authentication, and Firestore usage within their published limits. This app stores each shop's ledger in one Firestore document and stops saves before the document reaches Firestore's size limit; export old data regularly and remove old records if a shop's ledger grows large.

## Customer records

Open a customer's profile to edit their name or phone number. When adding or editing a customer, the app warns if the normalized name or phone number is already in use; you can cancel or confirm that the customer should remain a separate record.

## Offline use

The app caches its pages and libraries and keeps a local copy of the signed-in shop's ledger on that browser. Sign in and open the ledger while online before relying on offline use. Once the offline page has been installed by the browser, the same account can view and edit that ledger on the same device without a connection. Local edits are queued and sent to Firestore when the connection returns.

New sign-ins, registration, and helper-account changes require an internet connection. If another device changes the ledger while this device is offline, the app keeps the local copy and stops automatic synchronization rather than overwriting either version; export the local data before resolving the conflict. Do not clear the browser's site data while offline edits are waiting to sync.

The local cache contains customer information, so use offline mode only on a trusted device. Clearing that browser's site data removes its cached and not-yet-synchronized copy.
