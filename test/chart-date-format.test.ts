import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chartAxisDate, crosshairDate} from '../src/chart-date-format.mts';

test('higher timeframe dates are compact and use the configured chart timezone', () => {
  const stamp = Date.UTC(2026,9,15,23,30);
  assert.equal(crosshairDate(stamp,'UTC',false),"чт 15 Окт '26");
  assert.equal(crosshairDate(stamp,'Europe/Moscow',false),"пт 16 Окт '26");
});

test('intraday crosshair dates pad the day and use chart-local 24-hour time', () => {
  const stamp = Date.UTC(2026,11,7,21);
  assert.equal(crosshairDate(stamp,'UTC',true),"пн 07 Дек '26 21:00");
  assert.equal(crosshairDate(stamp,'Europe/Moscow',true),"вт 08 Дек '26 00:00");
});

test('ordinary date ticks show a Russian month or a day number', () => {
  const stamp = Date.UTC(2026,11,7,21);
  assert.equal(chartAxisDate(stamp,'Europe/Moscow','YYYY-MM'),'Дек');
  assert.equal(chartAxisDate(stamp,'Europe/Moscow','MM-DD'),'8');
  assert.equal(chartAxisDate(stamp,'Europe/Moscow','YYYY-MM-DD'),'8');
  assert.equal(chartAxisDate(stamp,'Europe/Moscow','MM-DD HH:mm'),'8 Дек 00:00');
  assert.equal(chartAxisDate(stamp,'Europe/Moscow','HH:mm'),undefined);
});
