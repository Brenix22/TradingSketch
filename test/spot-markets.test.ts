import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spotBars, spotCatalog, spotQuotes } from '../src/spot-markets.ts';
import { MarketStore } from '../src/data.ts';
import { candleCacheKey, dailySessionStart, SPOT_SOURCES } from '../src/model.ts';

const day = Date.UTC(2026,10,30);
const row = (timestamp: number, close = 80) => [String(timestamp),'80','85','60',String(close),'27'];

test('spot feeds request exclusive UTC history and preserve provider OHLCV in ascending order',async () => {
  for (const feed of SPOT_SOURCES) {
    const request = async (target: URL | RequestInfo) => {
      const {pathname,searchParams:params} = new URL(String(target));
      const rows = [row(day),row(day-86_400_000,68)];
      if (feed === 'okx-spot') {
        assert.equal(pathname,'/api/v5/market/history-candles');
        assert.equal(params.get('instId'),'BTC-USDT');
        assert.equal(params.get('bar'),'1Dutc');
        assert.equal(params.get('after'),String(day+86_400_000));
        return Response.json({code:'0',data:rows});
      }
      if (feed === 'bybit-spot') {
        assert.equal(params.get('category'),'spot');
        assert.equal(params.get('interval'),'D');
        assert.equal(params.get('end'),String(day+86_400_000-1));
        return Response.json({retCode:0,result:{symbol:'BTCUSDT',category:'spot',list:rows}});
      }
      assert.equal(pathname,'/api/v3/klines');
      assert.equal(params.get('interval'),'1d');
      assert.equal(params.get('endTime'),String(day+86_400_000-1));
      return Response.json(rows);
    };
    const result = await spotBars(feed,'BTCUSDT','1d',{limit:100,before:day+86_400_000},request);
    assert.deepEqual(result.map(bar => [bar.timestamp,bar.open,bar.high,bar.low,bar.close,bar.volume]),
      [[day-86_400_000,80,85,60,68,27],[day,80,85,60,80,27]]);
  }
});

test('rejects invalid spot candles and computes negative daily quotes from the spot open', async () => {
  const timestamp = dailySessionStart();
  await assert.rejects(spotBars('bybit-spot','BTCUSDT','1w',{limit:1},
    async () => Response.json({retCode:0,result:{symbol:'ETHUSDT',category:'spot',list:[row(day)]}})),/unexpected candles/);
  await assert.rejects(spotBars('okx-spot','BTCUSDT','1w',{limit:1},
    async () => Response.json({code:'0',data:[row(day+1)]})),/UTC boundaries/);
  assert.deepEqual(await spotQuotes('binance-spot',['SOLUSDT'],async () => Response.json([row(timestamp,68)])),
    [{symbol:'SOLUSDT',timestamp,price:68,change:-12,percent:-15}]);
});

test('catalog accepts live spot USDT pairs and does not invent a futures or inactive market',async () => {
  const market = {instId:'BTC-USDT',baseCcy:'BTC',quoteCcy:'USDT',state:'live',tickSz:'0.1',lotSz:'0.00000001'};
  const items = await spotCatalog('okx-spot',async () => Response.json({code:'0',data:[
    market,{...market,instId:'BTC-USDT-SWAP'},{...market,instId:'ETH-USDT',baseCcy:'ETH',state:'suspend'}
  ]}));
  assert.deepEqual(items,[{instrument:'okx-spot:BTCUSDT',name:'BTC',tickSize:0.1,quantityStep:0.00000001}]);
});

test('cached spot metadata, candles and drawings stay isolated across equal tickers and Futures', () => {
  const store = new MarketStore(':memory:');
  try {
    const feeds = ['binance',...SPOT_SOURCES] as const;
    for (const [index, feed] of feeds.entries()) {
      const instrument = `${feed}:BTCUSDT` as const;
      store.putBars(candleCacheKey(instrument),'1d',[{timestamp:day,open:80,high:85,low:60,close:80+index,volume:27}]);
      store.saveDrawing(instrument,{id:'same-id',kind:'level',text:feed,anchors:[{timestamp:day,value:80+index}]});
    }
    store.putSpotMarkets('okx-spot',[{instrument:'okx-spot:BTCUSDT',name:'BTC',tickSize:0.1,quantityStep:0.00001}]);
    store.putContracts([{symbol:'BTCUSDT',name:'Bitcoin',start:day,tickSize:0.1,quantityStep:0.001}]);
    assert.equal(store.spotMarkets('okx-spot',true).length,1);
    assert.equal(store.contracts(true).length,1);
    for (const [index, feed] of feeds.entries()) {
      const instrument = `${feed}:BTCUSDT` as const;
      assert.equal(store.bars(candleCacheKey(instrument),'1d')[0].close,80+index);
      assert.equal(store.drawings(instrument)[0].text,feed);
    }
  } finally { store.close(); }
});
