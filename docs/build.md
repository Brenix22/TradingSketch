# Build TradingSketch on Windows

Use Node.js 24 and npm. Run these commands from the repository root in PowerShell. Use a separate Windows test account to keep your usual profile untouched.

```powershell
npm ci
npm start
```

## Build and test

| Command | Result |
| --- | --- |
| `npm test` | Run the automated tests |
| `npm run build` | Compile TypeScript and bundle the chart interface |
| `node scripts/smoke.mjs` | Exercise the Electron interface after building |
| `npm run package` | Create a Windows application folder under `release` |

Keep **TradingSketch.exe** together with the other files in its packaged folder.

Run the build before the smoke test. Packaging replaces the output for the same version. Keep any archive you intend to distribute outside that output directory.

[Release checklist](releasing.md)

## Optional authentication

Local builds default to guest mode. Set the four public Firebase client variables listed in the README before building to enable authentication. These values are visible in the client. Never use service account credentials. For a self-hosted Google login, replace the TradingSketch origin in src/desktop-google.ts and src/desktop-login.mts with your own HTTPS origin, authorize it in Firebase, and deploy the matching web build including desktop-login.html. The Windows package includes only runtime files and license notices.

## Optional background web alerts

For an independent deployment, configure your own service origin in src/background-alerts.mts and scripts/web.mjs. Update the site origin and Firebase project placeholder in cloud/alerts/worker.mjs. In cloud/alerts, run npm ci, copy wrangler.example.json to wrangler.json, supply your D1 database ID and apply schema.sql. Configure VAPID as a Worker secret containing the private JWK. Keep private keys and deployment configuration out of Git. The web client obtains the public key from the Worker. Set the Firebase authorized domain and Google redirect URI for your own host before enabling mobile redirect sign-in in src/web-login.mts.
