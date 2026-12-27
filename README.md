![Market Lens — Desktop charting for Windows](docs/media/banner.svg)

**One symbol, two markets, separate drawings.** Line up Bitcoin spot and perpetual candles, mark a level on either chart and return to your saved workspace. Start with simulated data or follow public exchange feeds.

[![Download Market Lens for Windows x64](https://img.shields.io/badge/Download_Windows_x64-v0.4.0-116856?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Brenix22/market-lens/releases/download/v0.4.0/Market-Lens-0.4.0-Windows-x64.zip)

[Latest release](https://github.com/Brenix22/market-lens/releases/latest) · [Quick start](#quick-start) · [Chart guide](docs/charts.md) · [What's new](CHANGELOG.md) · [Security](SECURITY.md)

Download the **Windows x64 ZIP**, extract the **entire folder** and open **Market Lens.exe**. Keep the executable alongside its files. The source archives on GitHub are for developers.

![BTCUSDT demo showing a breakout above a marked resistance zone, volume and RSI](docs/media/price-action.png)

## Quick start

1. Click the chart symbol and choose **Local → Demo**. Explore simulated candles without an exchange account.
2. Select **Rectangle**. Click one corner, extend across the recent highs and click again. **Ctrl+Z** undoes the last action. **Ctrl+Y** restores it.
3. For live data, open BTCUSDT on Binance Futures. Split the chart next to **Workspaces**, select the second pane and choose Binance Spot with market linking off. [See the split view](docs/charts.md#compare-markets-side-by-side).

New profiles start in **English**. Click **EN** in the title bar and select **Russian** to change languages. Your choice is saved locally.

<details>
<summary>Check the v0.4.0 download in PowerShell</summary>

Open PowerShell in the folder containing the ZIP and run

```powershell
(Get-FileHash '.\Market-Lens-0.4.0-Windows-x64.zip' -Algorithm SHA256).Hash
```

Expected SHA-256 from the [release](https://github.com/Brenix22/market-lens/releases/tag/v0.4.0)

`484ee12e643d06c5bc0303a0633d84478f06f18936de030fae1d54e0966be6cb`

Ignore letter case. If the values differ, stop and download the matching version again.

</details>

<details>
<summary>Update and keep your drawings</summary>

1. Fully quit Market Lens, including the tray icon. In File Explorer, open `%APPDATA%` and copy the entire **Analogue** folder to a private backup location. Market Lens retains this profile name for compatibility.
2. Extract the new ZIP into a fresh application folder. Keep the previous folder until you have checked your workspace.
3. Launch **Market Lens.exe** under the same Windows account. Check the same exchange, symbol and workspace for your drawings. If anything is missing, quit and keep your backup intact.

</details>

## Explore Market Lens

| Task | In Market Lens |
| --- | --- |
| Compare prices | Open chart tabs or split the workspace. Link the crosshair and time range while keeping each market’s drawings separate. |
| Study a setup | Mark zones, snap lines to candles, and adjust entry, stop and target levels on the chart. |
| Follow a market | Organize watchlists, set price alerts and browse older candles while the latest quote updates. |
| Revisit an idea | Save workspaces, import OHLCV files and inspect locally cached history. |

[Drawing examples and shortcuts](docs/charts.md) · [Build and test](docs/build.md) · [Report a bug or suggest a feature](CONTRIBUTING.md) · [Report a vulnerability privately](https://github.com/Brenix22/market-lens/security/advisories/new)

## Roadmap

A browser edition for phones, tablets and desktops is in development. The packaged download above is for Windows x64.

## License

Copyright © 2026 [Brenix22](https://github.com/Brenix22). Market Lens is licensed under the [GNU GPL version 3 only](LICENSE) (`GPL-3.0-only`).

You may use, modify and sell copies. When distributing a derived work, keep the [original attribution](NOTICE), identify your changes and their dates, and license the covered work under GPLv3. If you distribute binaries, provide recipients with access to the corresponding source as described in section 6. Private edits do not require publication.

Third-party components retain their own licenses.
