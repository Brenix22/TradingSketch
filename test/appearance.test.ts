import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppearance, normalizeAppearance } from '../src/appearance.mts';
import { opaqueColor, quoteTextColor } from '../src/chart-colors.mts';

test('quote text uses the higher-contrast foreground across the black/white crossover', () => {
  assert.equal(quoteTextColor('#66bb6a'),'#000000');
  assert.equal(quoteTextColor('#000000'),'#ffffff');
  assert.equal(quoteTextColor('#8295a8'),'#000000');
  assert.equal(quoteTextColor('#757575'),'#ffffff');
  assert.equal(quoteTextColor('#767676'),'#000000');
});

test('translucent quote colors resolve over the chart surface before text contrast is selected', () => {
  assert.equal(opaqueColor('#ffffff00','#222222'),'#222222');
  assert.equal(opaqueColor('#ff000080','#ffffff'),'#ff7f7f');
  const background = opaqueColor('#ffffff20','#14181f');
  assert.equal(background,'#31353b');
  assert.equal(quoteTextColor(background),'#ffffff');
});

test('older always-visible navigation migrates to hover while explicitly hidden controls stay hidden', () => {
  assert.equal(loadAppearance({paletteVersion:4,navigation:'always'}).navigation,'hover');
  assert.equal(loadAppearance({paletteVersion:4,navigation:'hide'}).navigation,'hide');
});

test('chart appearance preserves alpha from the shared palette', () => {
  const settings = normalizeAppearance({bodyUp:'#2962ff80',gridVerticalColor:'#22334400'});
  assert.equal(settings.bodyUp,'#2962ff80');
  assert.equal(settings.gridVerticalColor,'#22334400');
});

test('old theme colors migrate while custom colors and later palette choices survive', () => {
  const old = { background: '#121a17', gridHorizontalColor: '#abcdef', bodyUp: '#987654' };
  const migrated = loadAppearance(old);
  assert.equal(migrated.background, '#ffffff');
  assert.equal(migrated.gridHorizontalColor, old.gridHorizontalColor);
  assert.equal(migrated.bodyUp, old.bodyUp);
  assert.equal(loadAppearance({ ...old, paletteVersion: 2 }).background, old.background);
});

test('chart appearance restores settings and fills new options from defaults', () => {
  const appearance = normalizeAppearance({
    precision: '4', timezone: 'Europe/Moscow', body: false, gridHorizontal: false,
    bodyUp: '#ffa921', backgroundType: 'gradient'
  });
  assert.equal(appearance.precision, 4);
  assert.equal(appearance.timezone, 'Europe/Moscow');
  assert.equal(appearance.body, false);
  assert.equal(appearance.gridHorizontal, false);
  assert.equal(appearance.bodyUp, '#ffa921');
  assert.equal(appearance.backgroundType, 'gradient');
  assert.equal(appearance.scaleSize, 12);
});

test('the previous light chart defaults migrate while customized chart colors and scale options survive', () => {
  const old = { paletteVersion: 4, background: '#ffffff', separator: '#bbbbbb', scaleSize: 11,
    scaleLines: true, scaleLineColor: '#bbbbbb', crosshairColor: '#657386' };
  const migrated = loadAppearance(old);
  assert.equal(migrated.separator, '#262626');
  assert.equal(migrated.scaleSize, 12);
  assert.equal(migrated.scaleLines, false);
  assert.equal(migrated.crosshairColor, '#999999');
  assert.equal(migrated.reverseIndicatorScale, false);
  const custom = loadAppearance({ ...old, separator: '#323232', scaleSize: 16,
    scaleLineColor: '#202020', crosshairColor: '#0255ac', reverseIndicatorScale: false });
  assert.equal(custom.separator, '#323232');
  assert.equal(custom.scaleSize, 16);
  assert.equal(custom.scaleLines, true);
  assert.equal(custom.crosshairColor, '#0255ac');
  assert.equal(custom.reverseIndicatorScale, false);
  assert.equal(loadAppearance({ ...old, background: '#252525' }).separator, '#bbbbbb');
  assert.equal(loadAppearance({ ...old, paletteVersion: 5 }).scaleLines, true);
});

test('the Batch 3 inversion default is reset once while new opt-in settings persist', () => {
  const old = { paletteVersion: 5, reverseIndicatorScale: true, timezone: 'Europe/Moscow', separator: '#404040' };
  const migrated = loadAppearance(old);
  assert.equal(migrated.reverseIndicatorScale, false);
  assert.equal(migrated.timezone, old.timezone);
  assert.equal(migrated.separator, old.separator);
  assert.equal(loadAppearance({ ...old, paletteVersion: 6 }).reverseIndicatorScale, true);
  assert.equal(loadAppearance(null).reverseIndicatorScale, false);
});

test('chart appearance bounds numeric settings and rejects invalid preference values', () => {
  const appearance = normalizeAppearance({
    precision: 99, timezone: 'Unknown/Zone', marginTop: -25, marginBottom: 83,
    scaleSize: 100, gridVertical: 'false', background: 'url(invalid)'
  });
  assert.equal(appearance.precision, 8);
  assert.equal(appearance.timezone, 'UTC');
  assert.equal(appearance.marginTop, 0);
  assert.equal(appearance.marginBottom, 40);
  assert.equal(appearance.scaleSize, 24);
  assert.equal(appearance.gridVertical, true);
  assert.equal(normalizeAppearance({gridVertical:false}).gridVertical,false);
  assert.equal(appearance.background, '#ffffff');
});
