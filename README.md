# Qarz Daftari

Qarz Daftari is a Node.js web app that stores shop accounts and ledger data in Firebase Cloud Firestore. The shop owner and invited helpers use the same server-side ledger.

## Run locally

1. Install Node.js 20 or newer and create a Firebase project with Cloud Firestore enabled.
2. In Firebase project settings, create a service-account key and save its JSON securely.
3. Set `FIREBASE_SERVICE_ACCOUNT` to the complete service-account JSON and `SESSION_SECRET` to a random secret of at least 32 characters.
4. Run `npm install`, then `npm start`.
5. Open `http://localhost:3000`. The provided `login.html` design is served first and offers sign-in and shop registration. Registration creates an isolated shop and owner account; only the first shop can import saved browser data automatically.

On Windows PowerShell, environment variables can be set for the current terminal with:

```powershell
$env:SESSION_SECRET = "replace-with-a-random-secret-of-at-least-32-characters"
$env:FIREBASE_SERVICE_ACCOUNT = Get-Content -Raw "C:\path\to\firebase-service-account.json"
npm start
```

The owner and helpers receive a five-digit login. The phone number is the account's permanent password. Passwords are stored as salted scrypt hashes.

Because the phone number is the permanent password, only invite people you trust and tell them to keep their login private. The server limits repeated login attempts.

## Deploy to Render

The `render.yaml` blueprint describes a free Oregon Node web service. It runs `npm install` / `npm run start`, checks `/healthz`, and deploys on commits. For a manual Web Service, use the same commands and add `NODE_ENV=production`, `FIREBASE_SERVICE_ACCOUNT` (the complete Firebase service-account JSON), and a random `SESSION_SECRET` of at least 32 characters. The Blueprint generates `SESSION_SECRET` automatically, but you still need to provide `FIREBASE_SERVICE_ACCOUNT`.

The server uses the Firebase Admin SDK, so Firestore security rules do not protect requests made by this backend. Keep the service-account key secret and do not grant client-side Firestore access unless it is intentionally secured. Arrange backups before using this for important business records.
