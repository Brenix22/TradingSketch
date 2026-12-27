import {marketResponse} from './market-proxy.mjs';

export default {
  async fetch(request) {
    const url=new URL(request.url);
    if (!url.pathname.startsWith('/api/market/')) return new Response(null,{status:404});
    const result=await marketResponse(url.pathname+url.search,request.method,request.headers.get('sec-fetch-site'));
    result.headers.set('X-Content-Type-Options','nosniff');
    return result;
  }
};
