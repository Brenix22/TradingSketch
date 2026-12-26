import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { browserPlatform, exportPng, protectBrowserWrite, type BrowserServices } from '../src/browser-platform.ts';

test('chart and web adapter bundle without the desktop entry, privileged APIs or preload globals', async () => {
  const bundle = await build({
    entryPoints: ['src/renderer.mts', 'src/browser-platform.ts', 'src/browser-market.ts', 'src/browser-worker.mts'], outdir: 'dist',
    bundle: true, platform: 'browser', format: 'esm', write: false, metafile: true
  });
  assert.equal(bundle.outputFiles.length, 4);
  assert.ok(bundle.metafile.inputs['src/renderer.mts']);
  for (const path of Object.keys(bundle.metafile.inputs)) {
    assert.doesNotMatch(path, /src\/(desktop|main|preload|worker|alert-service|alert-store|data|save-chart|market-network)\./);
  }
  for (const file of bundle.outputFiles)
    assert.doesNotMatch(file.text, /window\.(market|priceAlerts|drawingClose|exportImage)\b/);
});

const series = { instrument: 'demo:BTCUSDT', interval: '5m' } as const;

test('web CSV picker cancellation never starts import', async () => {
  const services = { importFile: () => assert.fail('unexpected import') } as unknown as BrowserServices;
  assert.equal(await browserPlatform(services, async () => null).market.importCsv(series), null);
});

test('web import sends the selected File and original series to the importer', async () => {
  const file = new File(['timestamp,open,high,low,close,volume'], 'test.csv');
  const services = {
    async importFile(request, chosen) {
      assert.equal(request, series);
      assert.equal(chosen, file);
      return { count: 0, intervals: [] };
    }
  } satisfies Pick<BrowserServices, 'importFile'>;
  const api = browserPlatform(services as BrowserServices, async () => file);
  assert.deepEqual(await api.market.importCsv(series), { count: 0, intervals: [] });
});

test('web adapter preserves chart slots, subscriptions, store receiver and alert service', async () => {
  let subscribed = false;
  const services = {
    data: {
      async startLive(...args: unknown[]) { assert.deepEqual(args, [71, series, 123, 2]); },
      onLive() { subscribed = true; return () => { subscribed = false; }; }
    },
    drawings: {
      async applyDrawings(instrument: string, batch: unknown) {
        assert.equal(this, services.drawings);
        assert.equal(instrument, series.instrument);
        assert.deepEqual(batch, { upserts: [], removals: ['old'] });
      }
    },
    priceAlerts: {}
  };
  const host = browserPlatform(services as unknown as BrowserServices);
  const off = host.market.onLive(() => {});
  assert.equal(subscribed, true);
  await host.market.startLive(71, series, 123, 2);
  off();
  assert.equal(subscribed, false);
  await host.market.applyDrawings(series.instrument, { upserts: [], removals: ['old'] });
  assert.equal(host.priceAlerts, services.priceAlerts);
});

test('navigation guard lasts until the last concurrent write settles', () => {
  const tab = new EventTarget();
  const canLeave = () => tab.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  assert.ok(canLeave());
  const first = protectBrowserWrite(tab);
  const second = protectBrowserWrite(tab);
  assert.equal(canLeave(), false);
  first();
  assert.equal(canLeave(), false);
  second();
  assert.ok(canLeave());
});

test('web export rejects invalid bytes before accessing download or clipboard', async () => {
  for (const action of ['save', 'copy'] as const)
    await assert.rejects(exportPng(action, 'BTC', new Uint8Array(5)), /Invalid chart image/);
});
