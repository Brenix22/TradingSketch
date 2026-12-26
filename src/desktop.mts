import { copyPrice } from './clipboard.ts';
import type { ChartPlatform } from './platform.ts';
import { startChart } from './renderer.mts';
import type { SyncTransport } from './sync-model.ts';
import { appLanguage, type AppLanguage } from './i18n.ts';

import type { DesktopDrawingCloseApi } from './model.ts';

type DesktopBridge = Omit<ChartPlatform, 'copyPrice' | 'drawingClose' | 'preferences'> & { drawingClose: DesktopDrawingCloseApi };
declare global { interface Window extends DesktopBridge {
  account?: SyncTransport & { enabled():Promise<boolean> };
  setNativeLanguage?(language:AppLanguage):Promise<void>;
} }

// Only this entry point reads the isolated preload bridge.
const { market, priceAlerts, drawingClose, exportImage } = window;
if (!market || !priceAlerts || !drawingClose || !exportImage) {
  throw new Error('Desktop bridge unavailable');
}
const account = window.account;
void window.setNativeLanguage?.(appLanguage).catch(()=>{});
const platform = { market, priceAlerts, drawingClose, exportImage, copyPrice };
if (account) void account.enabled().then(
  enabled=>startChart({...platform,accountSync:enabled ? account : undefined}),
  ()=>startChart(platform)
);
else startChart(platform);
