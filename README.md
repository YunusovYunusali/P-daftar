# Qarz Daftari

Qarz Daftari is a Node.js and PostgreSQL web app. The shop owner and invited helpers use the same server-side ledger.

## Run locally

1. Install Node.js 20 or newer and PostgreSQL.
2. Create a PostgreSQL database.
3. Set `DATABASE_URL` to its connection string and `SESSION_SECRET` to a random secret of at least 32 characters.
4. Run `npm install`, then `npm start`.
5. Open `http://localhost:3000`. The provided `login.html` design is served first and offers sign-in and shop registration. Registration creates an isolated shop and owner account; only the first shop can import saved browser data automatically.

On Windows PowerShell, environment variables can be set for the current terminal with:

```powershell
$env:DATABASE_URL = "postgres://user:password@localhost:5432/qarzdaftari"
$env:SESSION_SECRET = "replace-with-a-random-secret-of-at-least-32-characters"
npm start
```

The owner and helpers receive a five-digit login. The phone number is the account's permanent password. Passwords are stored as salted scrypt hashes.

Because the phone number is the permanent password, only invite people you trust and tell them to keep their login private. The server limits repeated login attempts.

## Deploy to Render

The `render.yaml` blueprint describes a free Oregon Node web service and PostgreSQL database. It runs `npm install` / `npm run start`, checks `/healthz`, and deploys on commits. Create a new Blueprint from a dedicated Git repository containing this project. Keep `SESSION_SECRET` private and do not commit `.env` files.

Free Render resources may sleep or have limited/temporary database storage. Check Render's current plan limits and arrange backups before using this for important business records.
