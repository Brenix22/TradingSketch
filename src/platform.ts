import type { Preferences } from './preferences.ts';
import type { AlertAPI } from './alerts.ts';
import type { ExportImage } from './chart-image.ts';
import type { DrawingCloseApi, MarketApi } from './model.ts';
import type { SyncTransport } from './sync-model.ts';

/** Host capabilities supplied once at startup. No transport details in chart modules. */
export interface ChartPlatform {
  readonly accountId?:string;
  readonly preferences?: Preferences;
  readonly accountSync?: SyncTransport & { createCode?(): Promise<string> };
  readonly market: MarketApi;
  readonly priceAlerts: AlertAPI;
  readonly drawingClose: DrawingCloseApi;
  readonly exportImage: ExportImage;
  copyPrice(value: string): Promise<void>;
}
