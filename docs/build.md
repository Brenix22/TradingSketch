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
