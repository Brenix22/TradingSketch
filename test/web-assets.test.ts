import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {webAsset} from '../scripts/web-assets.mjs';

test('compress scripts once and revalidate the negotiated representation',()=>{
  const body=Buffer.from('const symbol = "BTCUSDT";'.repeat(1000));
  const get=webAsset(body,'text/javascript');
  const first=get({'accept-encoding':'br, gzip'});
  assert.equal(first.status,200);
  assert.ok(first.body.length<body.length);
  assert.deepEqual(gunzipSync(first.body),body);
  const cached=get({'accept-encoding':'gzip','if-none-match':first.headers.ETag});
  assert.equal(cached.status,304);
  assert.equal(cached.body,undefined);
  assert.equal(get({'accept-encoding':'gzip;q=0'}).body,body);
  assert.notEqual(webAsset(Buffer.from('new'),'text/javascript')({}).headers.ETag,first.headers.ETag);
});
