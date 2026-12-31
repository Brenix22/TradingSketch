![TradingSketch — Desktop charting for Windows](docs/media/banner.svg)

**[Launch TradingSketch Web](https://tradingsketch.web.app)** · Desktop, tablet and phone · No installation required

[What changed in 0.4.33](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.33) · [Cloud sync guide](#take-your-charts-from-desktop-to-phone)

### Take your charts from desktop to phone

Open the website on a computer, tablet or phone. The browser tab shows the active symbol, live price and daily change. Perpetual contracts use the .P suffix. You can follow a price while working in another tab.

1. On the device with your drawings, sign in and open **Profile → Data**. Download a JSON copy for your records.
2. Select **Cloud sync → Enable sync** and wait for **Synced**.
3. Sign in with the same account on your other device and connect once there. If you want the first device's version of conflicting items, select **Keep cloud versions**.

Drawings, templates, watchlists, favorites and chart settings sync automatically after setup. Offline edits stay local until the app reconnects. Reopen the app if you closed it before upload. Conflicting edits require a choice. Independent changes can still sync.

**Try it.** Open the same exchange, symbol and market type on both devices. Draw a rectangle, move it and then delete it. Spot and perpetual charts keep separate drawings.

Saved drawings upload automatically. Open clients listen for changes and update the drawing layer in place, keeping the visible range and zoom. Switching markets or timeframes, returning to a tab and reconnecting also trigger checks. The periodic check remains as a fallback. Finish an active edit to let pending changes appear.

Indicator settings, alert rules and uploaded profile pictures also sync. Some preferences take effect on the next view load. **Alert delivery is device-specific.** After adding, editing or deleting an alert elsewhere, open TradingSketch on the receiving phone and let it sync before relying on background notifications. Existing registered rules can run while the site is closed.

**One symbol, two markets, separate drawings.** Line up Bitcoin spot and perpetual candles, mark a level on either chart and return to your saved workspace. Start with simulated data or follow public exchange feeds.

[![Download TradingSketch for Windows x64](https://img.shields.io/badge/Download_Windows_x64-v0.4.33-116856?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.33/TradingSketch-0.4.33-Windows-x64.zip)

[Latest release](https://github.com/Brenix22/TradingSketch/releases/latest) · [Quick start](#quick-start) · [Chart guide](docs/charts.md) · [What's new](CHANGELOG.md) · [Security](SECURITY.md)

Download the **Windows x64 ZIP**, extract the **entire folder** and open **TradingSketch.exe**. Keep the executable alongside its files. The source archives on GitHub are for developers.

![BTCUSDT demo showing a breakout above a marked resistance zone, volume and RSI](docs/media/price-action.png)

## Quick start

1. Click the chart symbol and choose **Local → Demo**. Explore simulated candles without an exchange account.
2. Select **Rectangle**. Click one corner, extend across the recent highs and click again. **Ctrl+Z** undoes the last action. **Ctrl+Y** restores it.
3. For live data, open BTCUSDT on Binance Futures. Split the chart next to **Workspaces**, select the second pane and choose Binance Spot with market linking off. [See the split view](docs/charts.md#compare-markets-side-by-side).

New profiles start in **English**. Click **EN** in the title bar and select **Russian** to change languages. Your choice is saved locally.

<details>
<summary>Check the v0.4.33 download in PowerShell</summary>

Open PowerShell in the folder containing the ZIP and run

```powershell
(Get-FileHash '.\TradingSketch-0.4.33-Windows-x64.zip' -Algorithm SHA256).Hash
```

Expected SHA-256 from the [release](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.33)

`7853c2b04d755249e31bb8b5ba5453a5ccf69fd6fd0b9a3a2c3286a83b9cfb3f`

Ignore letter case. If the values differ, stop and download the matching version again.

</details>

<details>
<summary>Update and keep your drawings</summary>

1. Fully quit TradingSketch, including the tray icon. In File Explorer, open `%APPDATA%` and copy the entire **Analogue** folder to a private backup location. TradingSketch retains this profile name for compatibility.
2. Extract the new ZIP into a fresh application folder. Keep the previous folder until you have checked your workspace.
3. Launch the executable from the new folder under the same Windows account. Check the same exchange, symbol and workspace for your drawings. If anything is missing, quit and keep your backup intact.

</details>

## Explore TradingSketch

[Chart examples](#chart-examples) · [Workspace guide](#workspace-guide) · [Keyboard shortcuts](#keyboard-shortcuts) · [Market data](#market-data) · [Build and test](#build-and-test)

| Task | In TradingSketch |
| --- | --- |
| Compare prices | Open chart tabs or split the workspace. Link the crosshair and time range while keeping each market’s drawings separate. |
| Study a setup | Mark zones, snap lines to candles, and adjust entry, stop and target levels on the chart. |
| Follow a market | Organize watchlists, set price alerts and browse older candles while the latest quote updates. |
| Revisit an idea | Save workspaces, import OHLCV files and inspect locally cached history. |

[Drawing examples and shortcuts](docs/charts.md) · [Build and test](docs/build.md) · [Report a bug or suggest a feature](CONTRIBUTING.md) · [Report a vulnerability privately](https://github.com/Brenix22/TradingSketch/security/advisories/new)

## Chart examples

### Mark a resistance zone

On the BTCUSDT demo chart, find several candles whose highs cluster around the same price. Select **Rectangle** with **Alt+Shift+R**, click the first corner and extend the zone across the highs. Click again to finish.

![Animation showing a rectangle drawn across repeated highs on the Bitcoin demo chart](docs/media/mark-zone.gif)

To check the candles underneath, press **Ctrl+Alt+H** to hide the drawings. Press it again to bring them back. You can also save the rectangle's style as a named template for the next zone.

### Compare markets side by side

![BTCUSDT Demo on the left and ETHUSDT on Binance Futures on the right, with independent price scales](docs/media/split-view.png)

The example above pairs a simulated Bitcoin chart with an Ether perpetual chart. To compare **the same symbol** on two markets instead, try this setup.

1. Open **BTCUSDT** on **Binance Futures**. In the layout menu next to **Workspaces**, choose the side-by-side split.
2. Leave market linking off. Click the right pane so its blue outline appears, then select **BTCUSDT** on **Binance Spot**.
3. Link the crosshair and visible date range. Move across a candle to compare both charts at the same time.
4. Draw a level on the futures chart. The spot chart keeps its own drawings, even though both tickers read BTCUSDT.

**Time** aligns the rightmost candle while preserving each pane's zoom. **Date range** also adjusts candle spacing to match the visible period. Drag the divider to give one chart more room or double-click it to restore equal widths.

## Workspace guide

### Follow a market or revisit an earlier move

Click the symbol or start typing a letter on the chart to search. Type a number to open the interval picker. Switch between candles, OHLC bars, line and area using the chart type selector.

Drag the chart to explore history. The wheel zooms around the pointer over the plot and changes the vertical range over the price scale. Double-click the price scale to reset it. **Latest** returns to the newest candle and retries an interrupted live feed.

Open another tab to keep a second setup available. Each tab remembers its market, timeframe, chart type, zoom and indicators. Drag tabs to reorder them. Named workspaces also remember the chart layout.

### Draw, snap and organize

| Task | How to do it |
| --- | --- |
| Keep frequently used tools nearby | Star tools in **Drawing tools** and drag the favorites bar by its grip. Click a group icon to reuse its last tool. |
| Place an anchor precisely | Use **Snap nearby** near a candle or **Snap OHLC** for the nearest open, high, low or close. Hold **Ctrl** to temporarily toggle snapping. |
| Finish a curve | Place at least two points, then right-click or press **Esc** to keep the curve and return to the pointer. |
| Move several drawings together in the tree | Select rows with **Ctrl**, or hold **Ctrl** and drag from empty chart space to select intersecting drawings. Group them in **Object Tree**, then drag the folder to reorder it. |
| Reuse a style | Preview changes in **Drawing properties**, set colors and opacity, then save a template for that tool. |

### Plan a long or short position

Choose **Long Position** or **Short Position**. Place the entry and end point, then drag the stop and target handles. For exact prices, open **Place and edit levels**.

In **Properties**, choose fixed or percentage risk, set the quantity mode and enter fees. Move the stop while keeping the entry and target fixed to see how the estimated quantity, risk, potential profit and reward-to-risk ratio change.

### Read indicators alongside price

Open **Indicators** to add SMA, EMA, RSI, Volume, MACD, VWAP or Bollinger Bands. For example, put an EMA on the candles and RSI below them, then move the crosshair across the marked zone. Chart type and indicator settings are saved locally. Use **Appearance** to adjust the candles, grid, background and axes.

## Keyboard shortcuts

Use these with the chart focused and the text editor closed.

| Action | Shortcut |
| --- | --- |
| Open / close a chart tab | **Ctrl+T** / **Ctrl+W** |
| Next / previous tab | **Ctrl+Tab** / **Ctrl+Shift+Tab** |
| Change interval | **Comma** or type a number |
| Pan / zoom the time axis | **Ctrl+← / →** or **Ctrl+↑ / ↓** |
| Reset the view | **Alt+R** |
| Trend / horizontal / vertical line | **Alt+T** / **Alt+H** / **Alt+V** |
| Cross line / Fibonacci retracement | **Alt+C** / **Alt+F** |
| Rectangle | **Alt+Shift+R** |
| Duplicate / delete a selected drawing | **Ctrl+D** / **Delete** |
| Hide or restore the drawing layer | **Ctrl+Alt+H** |
| Undo / redo | **Ctrl+Z** / **Ctrl+Y** or **Ctrl+Shift+Z** |

Undo follows the order of your actions within the current tab. If you draw a line and switch symbols, the first undo returns to the previous symbol. The next one removes the line.

## Market data

| Source | Available data |
| --- | --- |
| Binance Futures | USDT perpetuals with live candle updates and historical backfill |
| Binance Spot, Bybit Spot, OKX Spot | Public spot candles where listed |
| Local | Simulated candles and imported CSV files |

Each watchlist entry keeps its exchange and market. Choosing a different listing for the active chart leaves the other entries unchanged.

<details>
<summary>Import your own candles from CSV</summary>

Choose the symbol and interval first, then click **Import CSV**. The first six columns must follow this order. The header is optional.

```csv
timestamp,open,high,low,close,volume
2026-01-05T00:00:00Z,100,104,99,103,1250
2026-01-05T00:05:00Z,103,105,101,102,980
```

These are simulated five-minute candles. Use candle opening times aligned to UTC interval boundaries. Weekly candles start on Monday. You can also use Unix timestamps in seconds, milliseconds or microseconds.

</details>

<details>
<summary>Where drawings and candles are stored</summary>

The Windows app keeps candles and drawings in `%APPDATA%\Analogue\market.sqlite`. Demo, CSV and exchange charts have separate drawings. If a level seems to be missing, check the source, symbol and interval visibility first. For a backup, close the app fully and copy the whole profile as described in [Quick start](#quick-start).

</details>

## Build and test

TradingSketch uses TypeScript, Electron, KLineChart and SQLite. On Windows with Node.js 24 and npm installed, run these commands from the repository root.

```powershell
npm ci
npm start
```

| Command | Purpose |
| --- | --- |
| `npm test` | Run the automated tests |
| `npm run build` | Compile TypeScript and bundle the chart interface |
| `node scripts/smoke.mjs` | Check the Electron interface after building |
| `npm run package` | Create the Windows application folder under `release` |

[Build instructions](docs/build.md) · [Release checklist](docs/releasing.md)

## Roadmap

### Run the web edition

With Node.js 24 installed, run `npm ci` and `npm run start:web`, then open http://127.0.0.1:4173. Use `npm run build:web` to build static assets. The development server also provides a fallback for public market requests.

The official Windows ZIP supports Google and email sign-in with the same account as TradingSketch Web. Local builds run as a guest by default. Use `npm run package:official` to require Firebase settings when packaging Windows. To enable sign-in, register your own Firebase web app, enable Google and email/password authentication, authorize your hostname and set these build environment variables: `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN` (your project.firebaseapp.com hostname), `FIREBASE_PROJECT_ID` and `FIREBASE_APP_ID`. These client values are visible in the resulting browser bundle. Never supply admin keys or private credentials.

Signing in does not migrate guest drawings. Background push requires permission and registration on each receiving device. After editing a rule elsewhere, open the receiving app to update its registration. For self-hosted sync, create a default Firestore database and review [the owner-only rules](firestore.rules) before deploying them to your own project.

## License

Copyright © 2026 [Brenix22](https://github.com/Brenix22). TradingSketch is licensed under the [GNU GPL version 3 only](LICENSE) (`GPL-3.0-only`).

You may use, modify and sell copies. When distributing a derived work, keep the [original attribution](NOTICE), identify your changes and their dates, and license the covered work under GPLv3. If you distribute binaries, provide recipients with access to the corresponding source as described in section 6. Private edits do not require publication.

Third-party components retain their own licenses.
