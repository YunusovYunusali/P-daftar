# Qarz Daftari

Qarz Daftari is a static web app hosted by Firebase Hosting. Firebase Authentication handles sign-in, and Cloud Firestore stores shop accounts and ledger data. It does not use a Node.js server, Cloud Functions, or a Firebase service-account key.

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
