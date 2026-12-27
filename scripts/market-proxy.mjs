// Only public market reads. Never forward browser credentials or follow redirects.
const paths = new Set([
  'fapi.binance.com/fapi/v1/klines','fapi.binance.com/fapi/v1/exchangeInfo',
  'data-api.binance.vision/api/v3/klines','data-api.binance.vision/api/v3/exchangeInfo',
  'api.bybit.com/v5/market/kline','api.bybit.com/v5/market/instruments-info',
  'www.okx.com/api/v5/public/instruments','www.okx.com/api/v5/market/candles',
  'www.okx.com/api/v5/market/history-candles'
]);
export async function marketResponse(path,method,site,request=fetch) {
  const target=path.slice('/api/market/'.length);
  if(method!=='GET'||(site && site!=='same-origin')||path.length>2048||
     !path.startsWith('/api/market/')||!paths.has(target.split('?')[0]))
    return new Response(null,{status:403});
  try {
    const r=await request('https://'+target,{redirect:'error',signal:AbortSignal.timeout(9000)});
    const headers={'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
    if(r.headers.has('retry-after')) headers['Retry-After']=r.headers.get('retry-after');
    return new Response(await r.arrayBuffer(),{status:r.status,headers});
  } catch { return new Response(null,{status:502}); }
}
