import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { desktopGoogle } from '../src/desktop-google.ts';

const origin = 'https://tradingsketch.web.app';
const idToken = 'header.payload.signature';

test('Desktop Google accepts only the expected origin, JSON, endpoint and one-time state', async () => {
  let url = '';
  let checked!: Promise<void>;
  const result = desktopGoogle(async link => {
    checked = (async () => {
      const target = new URL(link);
      assert.equal(target.origin + target.pathname, origin + '/desktop-login.html');
      assert.equal(target.search, '');
      const params = new URLSearchParams(target.hash.slice(1));
      const state = params.get('state')!;
      assert.match(state, /^[a-f0-9]{64}$/);
      url = 'http://127.0.0.1:' + params.get('port') + '/callback';
      const preflight = await fetch(url, {method:'OPTIONS', headers:{origin,
        'access-control-request-method':'POST','access-control-request-headers':'content-type',
        'access-control-request-private-network':'true'}});
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
      assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');
      const post = (state:string, site=origin, type='application/json', path='') =>
        fetch(url+path, {method:'POST', headers:{origin:site,'content-type':type},
          body:JSON.stringify({state,idToken})});
      const denied = await post(state, origin+'.example.com');
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get('access-control-allow-origin'), null);
      assert.equal((await post(state, origin, 'text/plain')).ok, false);
      assert.equal((await post(state, origin, undefined, '/other')).ok, false);
      assert.equal((await post('bad')).ok, false);
      assert.equal((await post(state)).status, 200);
    })();
    await checked;
  });
  await assert.rejects(desktopGoogle(async () => {}), /busy/);
  assert.equal(await result, idToken);
  await checked;
  await assert.rejects(fetch(url));
});

test('Desktop Google releases listener on timeout or browser startup failure', async () => {
  await assert.rejects(desktopGoogle(async () => {}, 30), /timeout/);
  await assert.rejects(desktopGoogle(async () => { throw Error('private info'); }), /browser/);
});
