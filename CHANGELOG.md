# TradingSketch changelog

## [0.4.4](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.4)

[Open TradingSketch Web](https://tradingsketch.web.app) · [Download Windows x64](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.4/TradingSketch-0.4.4-Windows-x64.zip) · [Source code](https://github.com/Brenix22/TradingSketch/tree/v0.4.4)

### Five new drawing tools for Windows and web

The drawing menu now includes 92 tools.

- **Shapes and arrows** — place a left or right arrow with one click or tap to point at a candle.
- **Annotations** — pin text or a note to the chart pane. The label stays in place as you scroll through price history.
- **Icons and emoji** — choose from 48 symbols to mark a candle. Unlike pinned notes, these markers move with the chart.

This release follows v0.4.32. The version number is lower, so use the direct download above to get this build.

The Windows download continues to support Google and email sign-in. Enable cloud sync once per device to share your workspace with [TradingSketch Web](https://tradingsketch.web.app).

### Windows download

Extract the ZIP and run `TradingSketch.exe` from the extracted folder. Keep the accompanying files together.

SHA-256 for `TradingSketch-0.4.4-Windows-x64.zip`

```text
1fb4f17a967642eabeff0fc2dc5b7ebd3390a1d41ed1dff9a1302cf16c102232
```

GitHub verifies the signed release commit and tag. The Windows executable has no Authenticode signature.

[Full comparison with v0.4.32](https://github.com/Brenix22/TradingSketch/compare/v0.4.32...v0.4.4)

## [0.4.32](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.32)

[Open TradingSketch Web](https://tradingsketch.web.app) · [Download Windows x64](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.32/TradingSketch-0.4.32-Windows-x64.zip) · [Source code](https://github.com/Brenix22/TradingSketch/tree/v0.4.32)

### Faster charts and smoother touch controls

**Windows and web**

- Restore saved drawings in a single batch when opening a chart.
- Reuse Structure Mapper results when highs, lows and the candle confirmation boundary are unchanged. Changes to historical highs and lows still trigger a recalculation.
- Group indicator readout updates by animation frame and reduce unnecessary price label redraws.

**Web and touch screens**

- Load cached candles in batches, with a fallback for older browsers.
- Keep a drag on the scale or chart where it started, even when your finger crosses the edge. Adjust RSI and other indicator scales more consistently.
- Preview drawings as you place points. Opening alerts and other dialogs no longer automatically brings up the touch keyboard.

The Windows download continues to support Google and email sign-in. Enable cloud sync once per device to share your workspace with [TradingSketch Web](https://tradingsketch.web.app).

### Windows download

Extract the ZIP and run `TradingSketch.exe` from the extracted folder. Keep the accompanying files together.

SHA-256 for `TradingSketch-0.4.32-Windows-x64.zip`

```text
6d62f3cf2cd00f373f09c28874d27508851656bfc351a370225069cc6e58df7a
```

GitHub verifies the signed release commit and tag. The Windows executable has no Authenticode signature.

[Full comparison with v0.4.31](https://github.com/Brenix22/TradingSketch/compare/v0.4.31...v0.4.32)

## [0.4.31](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.31)

[Open TradingSketch Web](https://tradingsketch.web.app) · [Download Windows x64](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.31/TradingSketch-0.4.31-Windows-x64.zip) · [Source code](https://github.com/Brenix22/TradingSketch/tree/v0.4.31)

### Windows sign-in and cloud sync

The official Windows download now connects to the same accounts as [TradingSketch Web](https://tradingsketch.web.app). The previous Windows package opened in guest mode and hid sign-in.

- Sign in with Google or email and password from the profile menu.
- Open **Profile → Data → Cloud sync** and enable sync once on each device. Changes sync automatically after setup, including after reconnecting.
- Guest drawings stay separate. Back up your work before switching profiles and review any conflicts before choosing which version to keep.
- The official packaging command now stops if the Firebase web configuration is missing.

### Windows download

Extract the ZIP and run `TradingSketch.exe` from the extracted folder. Keep the accompanying files together.

SHA-256 for `TradingSketch-0.4.31-Windows-x64.zip`

```text
702b51a86a7e736cd1ba4dc0cc964d32cfeb6f3f2a875e19ee76061ad2efee92
```

GitHub verifies the signed release commit and tag. The Windows executable has no Authenticode signature.

[Full comparison with v0.4.30](https://github.com/Brenix22/TradingSketch/compare/v0.4.30...v0.4.31)

## [0.4.30](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.30)

[Open TradingSketch Web](https://tradingsketch.web.app) · [Download Windows x64](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.30/TradingSketch-0.4.30-Windows-x64.zip) · [Source code](https://github.com/Brenix22/TradingSketch/tree/v0.4.30)

### Smoother touch controls and drawing edits

Open TradingSketch Web on a phone or tablet to use the new controls. No installation is required.

- Swipe across an unselected drawing to pan the chart. Tap a drawing first to move it or resize it with the handles.
- Grab lines and handles more easily. Releasing a drawing over the price scale or another pane now finishes the edit on the original chart.
- Switch from a one-finger drag to a two-finger pinch without carrying the earlier swipe into the zoom. The chart follows the midpoint between your fingers.
- Stop closer to the intended candle with shorter, gently decelerating swipes.
- Find Undo and Redo beside the timeframe selector on touch screens. Smaller navigation buttons leave more of the chart visible.
- Keep menus within compact browser windows and group rapid trackpad gestures into fewer chart history entries.

## [0.4.22](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.22)

[Open TradingSketch Web](https://tradingsketch.web.app) · [Download Windows x64](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.22/TradingSketch-0.4.22-Windows-x64.zip) · [Source code](https://github.com/Brenix22/TradingSketch/tree/v0.4.22)

### Mobile charts and connection recovery

This release focuses on the web app. Open the link above in your phone’s browser to use the updated charts.

- Start a two-finger pinch even after dragging the chart with one finger. Touch controls and form fields also reduce accidental page zoom.
- Open the profile and sign-in menu directly from the mobile header.
- See compact price labels such as **BTCUSDT.P** for perpetual futures and **BTCUSDT** for spot. The label follows the candle color.
- Retry missing candle history after a connection failure or when returning to the browser. Avoid restoring an empty price range when following the latest candle.
- Use alternate Binance Spot and Bybit Spot endpoints on network failures and smaller Binance Futures requests after timeouts.
- Fall back to periodic price updates on the main web chart when the live stream disconnects. These snapshots do not trigger paper fills or crossing alerts.

Network restrictions can still prevent an exchange from responding. TradingSketch keeps the selected exchange and market unchanged.

## [0.4.21](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.21)

[Open TradingSketch Web](https://tradingsketch.web.app) · [Download Windows x64](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.21/TradingSketch-0.4.21-Windows-x64.zip) · [Source code](https://github.com/Brenix22/TradingSketch/tree/v0.4.21)

### Sync and session reliability

- Fixed a race that could bring back a drawing deleted during an upload when edits arrived from another device. Unrelated edits still merge.
- Restored remote sign-out monitoring when a device starts offline and reconnects.
- Fixed cleanup of pending session records during account deletion.
- Reduced repeated Firestore reads while the chart editor is busy. Automatic retries now slow down when workspace versions keep differing.

## [0.4.20](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.20)

[Open TradingSketch Web](https://tradingsketch.web.app) · [Download Windows x64](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.20/TradingSketch-0.4.20-Windows-x64.zip) · [Source code](https://github.com/Brenix22/TradingSketch/tree/v0.4.20)

### Take your charts from desktop to phone

Open the website on a computer, tablet or phone. The browser tab shows the active symbol, live price and daily change. Perpetual contracts use the .P suffix. You can follow a price while working in another tab.

1. On the device with your drawings, sign in and open **Profile → Data**. Download a JSON copy for your records.
2. Select **Cloud sync → Enable sync** and wait for **Synced**.
3. Sign in with the same account on your other device and connect once there. If you want the first device's version of conflicting items, select **Keep cloud versions**.

Drawings, templates, watchlists, favorites and chart settings sync automatically after setup. Offline edits stay local until the app reconnects. Reopen the app if you closed it before upload. Conflicting edits require a choice. Independent changes can still sync.

### Profile and drawing updates
- Edit your display name, manage sign-in settings, verify email and review registered sessions. Device photos stay local. Offline devices receive sign-out requests when they reconnect.
- Fixed avatar sizing in the profile menu. Compressed workspace transfers and limited retries after connection failures.
- Horizontal lines, horizontal rays and vertical lines appear on click. Moving the pointer before placement no longer draws a preview line.

## [0.4.2](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.2)

[Download for Windows x64](https://github.com/Brenix22/TradingSketch/releases/download/v0.4.2/TradingSketch-0.4.2-Windows-x64.zip) · [Open the web app](https://tradingsketch.web.app) · [Source and build scripts](https://github.com/Brenix22/TradingSketch/tree/v0.4.2)

### Desktop profiles
- Sign in with Google or email and password. Google sign-in opens Chrome on Windows when available. Choose your account in the browser, then return to the app.
- Switch between local profiles with separate drawings, alerts, watchlists and preferences. Use **Log out** at the bottom of the profile menu to return to guest mode.
- New profiles start on BTCUSDT at 4h with green and red candles, a light grid and empty watchlists and favorites.

### Drawing and position tools
- Place a Long or Short position with one click or tap. The stop and target start the same distance from entry. Drag the handles to adjust them.
- New rectangles use a translucent purple fill. Parallel channels have a dashed midpoint. Fibonacci tools show colored bands and price labels.
- Updated the arrow marker and Head and Shoulders pattern. Saved styles take precedence over the new defaults.

Profiles remain local. Guest drawings do not move automatically when you sign in.

## [0.4.1](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.1)

[Open TradingSketch in your browser](https://tradingsketch.web.app) · [Windows x64 download (v0.4.0)](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.0)

TradingSketch is now available on phones, tablets and desktop browsers. This release includes the web client source and build scripts.

- Explore charts in guest mode or sign in with Google or email on the hosted site.
- Start a fresh profile with BTCUSDT on 4h and an empty watchlist. Returning users open the first listed market when signing in.
- Restore chart positions and zoom across reloads. Monitor alerts while the site is open.
- Stream spot candles from Binance, Bybit and OKX alongside Binance Futures.

Profiles and drawings stay in the current browser. Cross-device sync is not included. This is a web and source release. The Windows download remains at v0.4.0.

## [0.4.0](https://github.com/Brenix22/TradingSketch/releases/tag/v0.4.0)

- New profiles open in English. Switch between English and Russian from the title bar and keep the selection across restarts.
- Drawing tool groups remember the last tool you used. Click the group icon to use it again or open its menu to choose another tool.

[All releases](https://github.com/Brenix22/TradingSketch/releases)
