![Market Lens — Desktop charting for Windows](docs/media/banner.svg)

**Explore price action across crypto markets.** Compare spot and perpetual charts, mark levels and save your analysis locally. Built with TypeScript, Electron, KLineChart and SQLite.

[![Download Market Lens for Windows x64](https://img.shields.io/badge/Download_Windows_x64-v0.4.0-116856?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Brenix22/market-lens/releases/download/v0.4.0/Market-Lens-0.4.0-Windows-x64.zip)

[Quick start](#quick-start) · [Chart examples](#chart-examples) · [Build from source](#build-and-test) · [Workspace guide](#workspace-guide) · [Roadmap](#roadmap)

![BTCUSDT demo chart with a marked resistance zone, volume and RSI](docs/media/price-action.png)

*BTCUSDT · 5 minutes · Simulated data. The highlighted zone marks several prior highs before a breakout.*

## What you can do

| Task | In Market Lens |
| --- | --- |
| Compare prices | Open chart tabs or split the workspace. Link the crosshair and time range while keeping each market’s drawings separate. |
| Study a setup | Mark zones, snap lines to candles, and adjust entry, stop and target levels on the chart. |
| Follow a market | Organize watchlists, set price alerts and browse older candles while the latest quote updates. |
| Revisit an idea | Save workspaces, import OHLCV files and inspect locally cached history. |

## Quick start

**Portable Windows build** · Download the ZIP above, extract the entire folder and open **Market Lens.exe**. The interface opens in English by default. To switch to Russian, click **EN** in the title bar and select **Русский (Russian)**.

**From source** · Use **Windows**, **Node.js 24** and **npm**. From the repository directory, run the following commands.

```powershell
npm ci
npm start
```

Click the chart symbol and choose **Local → Demo** to explore simulated candles without an exchange account.

## Chart examples

### Mark a resistance zone

Select the rectangle tool, click the first corner and extend the zone across the highs. Click again to finish.

![Drawing a resistance zone on simulated Bitcoin candles](docs/media/mark-zone.gif)

### Compare markets side by side

![Split workspace with BTC demo candles and ETH perpetual candles from Binance](docs/media/split-view.png)

*Left: BTCUSDT demo. Right: ETHUSDT on Binance Futures. Each chart has its own price scale and annotations.*

### Compare two Bitcoin markets

1. Open **BTCUSDT** on **Binance Futures**.
2. Use the layout button next to **Workspaces** to split the chart side by side.
3. Select the second pane and choose **BTCUSDT** on **Binance Spot**. Keep market linking off.
4. Link the crosshair and time range to inspect the same move on both markets. Draw a zone on one chart and switch between them to see how each keeps its own annotations.

| Source | Available data |
| --- | --- |
| Binance Futures | USDT perpetuals with live candle updates and historical backfill |
| Binance Spot, Bybit Spot, OKX Spot | Public spot candles where listed |
| Local | Simulated candles and imported CSV files |

## Build and test

| Command | Result |
| --- | --- |
| `npm test` | Run the automated tests |
| `npm run build` | Compile TypeScript and bundle the chart interface |
| `node scripts/smoke.mjs` | Exercise the Electron interface after building |
| `npm run package` | Create a Windows application folder under `release` |

Keep **Market Lens.exe** together with the other files in its packaged folder.

## Workspace guide

- Click the layout icon immediately before **Workspaces**. The second row splits the chart side by side or top to bottom. Drag the divider to adjust the split or double-click it to restore equal sizes. Click a panel to activate its blue frame before using the watchlist, interval picker, drawing tools or indicators. Switching to one chart shows the first panel and retains the other markets for later.
- The layout menu can link the market, interval, crosshair, time and visible date range. Only the crosshair is linked initially. Time aligns the rightmost visible candle while keeping each zoom level. Date range also adjusts bar spacing within the chart engine’s limits. Drawings still belong to their exchange and symbol and respect their interval visibility. Each tab and named workspace keeps its layout.

- Click **+** in the title bar or press **Ctrl+T** and choose a symbol to open another chart. Drag a tab to reorder it. **Ctrl+Tab** and **Ctrl+Shift+Tab** switch charts. **×** or **Ctrl+W** closes a tab when several are open. Each tab remembers its symbol, feed, interval, chart type, zoom, and indicators. The active tab shows the latest candle price and its change from the previous close.
- Use the two icons on the far right to open **Watchlist** or **Object Tree**. Click the open panel’s icon again to collapse it. Drag the divider along the panel’s left edge to resize it. Drag a watchlist row to reorder it or move it to another section. Manual moves return the list to manual ordering. Click a column to sort within each section. With the chart or a watchlist row focused, press **Space** or **↓** for the next symbol and **↑** or **Shift+Space** for the previous one. Navigation wraps at both ends and skips collapsed sections. Market Lens remembers the panel width and watchlist order.
- Select a symbol in **Watchlist**, click the chart symbol, or type a letter when focus is outside an editor. Type a number or press comma to open the interval picker. Choose candles, OHLC bars, line, or area from the chart type selector. Drag or use **Shift+wheel** to pan, and use the wheel over the plot to zoom around the pointer. Use the right price scale wheel to change the vertical range and double-click to reset it. **Latest** returns to the newest candle and retries an unavailable live feed.
- **Alt+R** resets the chart view. **Ctrl+Up** and **Ctrl+Down** zoom time, and **Ctrl+Left** and **Ctrl+Right** pan. Focus the plot and use Left or Right to inspect adjacent candles. **Ctrl+Z** undoes panning, zooming, price scale adjustments, view resets, timeframe and symbol switches, and drawing edits in the order you made them. A drag or a quick burst of wheel ticks counts as one step. **Ctrl+Y** and **Ctrl+Shift+Z** redo the action. The two toolbar arrows use the same history. Each tab tracks its own navigation for the current session. Add, configure, or remove SMA, EMA, RSI, and Volume in **Indicators**. The chart type and indicator settings persist locally.
- Choose an icon in the favorites toolbar, or open **Drawing tools** to see all tools and pin or unpin favorites. Drag the grip to float the toolbar over the chart. Drag it back to the drawing strip or click **Dock** to return it. The star toggles toolbar visibility. Market Lens remembers its position and visibility.
- **Snap nearby** attracts anchors near a candle. **Snap OHLC** chooses the nearest candle open, high, low, or close. Hold **Ctrl** to toggle snapping temporarily. Use the drawing visibility control or **Ctrl+Alt+H** to temporarily hide the drawing layer. For **Curve**, place at least two points, then right-click or press **Esc** to save those points and return to the pointer. You can also double-click the final point. **Esc** cancels other unfinished drawings.
- Click a drawing or find it in **Object Tree**. Hold **Ctrl** to select several drawings, press **Ctrl+A** to select all, or hold **Ctrl** and drag from empty chart space to select intersecting drawings. Use the tree toolbar to group, hide, or remove the selection. Drag a row into a folder or to another position in the tree.
- Open **Drawing properties** to preview style and coordinate edits. Colors can be set from the swatch palette or entered as hex, and position bands have independent opacity. New drawings reuse the last saved style for their tool. Named templates appear in the menu for the tool they were saved from. Arrow keys nudge an unlocked drawing, **Ctrl+D** duplicates it, Delete removes the selection, and Esc clears it.
- Choose **Long Position** or **Short Position** in the drawing strip. Set the entry and end on the chart, then drag the entry, stop, target, or end handle. **Place and edit levels** opens the numeric editor from the keyboard. Configure fixed or percentage risk, quantity mode, and fees in **Properties**. The summary estimates quantity, risk, profit, and reward-to-risk for the plan. Drawings and their settings persist with their data source and symbol.
- Drawing shortcuts include **Alt+T** for Trend, **Alt+H** for Horizontal line, **Alt+V** for Vertical line, **Alt+C** for Cross line, **Alt+F** for Fibonacci retracement, and **Alt+Shift+R** for Rectangle.
- Open **Appearance** to adjust candles, background, grid, axes, and chart display settings.
- Choose **Binance Futures** for public futures candles. Watchlist rows keep their own venue and market, including when you switch chart tabs. Each exchange listing shows its change from the open of the current daily candle at 00:00 UTC. The active futures chart streams candle prices and volume over the public USD-M WebSocket. It reconnects automatically and uses REST for initial history, older candles, and reconnect backfill. Panning away from the latest candle keeps the historical view in place while the quote updates. **Download history** saves older bars for the active symbol and interval and resumes from the saved cursor.
- Click the chart ticker to see the current coin’s listings on **Binance Spot**, **Bybit Spot**, **OKX Spot**, and **Binance Futures** where available. Type over the ticker to find another coin, or choose **Local** for Demo and CSV charts. **+** on the tab strip opens a new chart with recent listings at the top. Candles, drawings, and Object Tree groups are saved separately by market. Spot candles refresh every 10 seconds on the active chart using public market data.
- For a local file, select its intended symbol and interval and click **Import CSV**. The first six comma-separated columns must be timestamp, open, high, low, close, and volume. A matching header is optional. Timestamps can be Unix seconds, milliseconds, microseconds, ISO date-times with a UTC offset, or UTC dates. Use candle-open timestamps on UTC boundaries, including Mondays for weekly files. Coarser intervals can be derived when a finer CSV is available.

Candles and drawings live in `market.sqlite` in Electron’s legacy Analogue user data folder under `%APPDATA%`. Demo, imports, and Binance each have their own drawings. Upgrading from 0.1 keeps existing drawings and uses a separate futures candle cache for BTC, ETH, and SOL. Binance access and permitted data use depend on where you connect and the applicable provider terms. The public REST feed requires no API key.


## Roadmap

Planned work includes a browser edition, touch controls for iPhone and direct links from a trading journal to a chart at a specific time.
