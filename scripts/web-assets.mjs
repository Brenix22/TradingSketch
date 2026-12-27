import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

export function webAsset(data,type) {
  const compressed=type.startsWith('text/') && data.length>512 ? gzipSync(data) : null;
  const tag=createHash('sha256').update(data).digest('hex');
  return headers=>{
    const gzip=compressed && (headers['accept-encoding']??'').split(',').some(entry=>
      /^gzip(\s*;\s*q=(1(\.0+)?|0\.\d*[1-9]\d*))?$/i.test(entry.trim()));
    const ETag='W/"'+tag+(gzip?'-gzip':'')+'"';
    const common={ETag,Vary:'Accept-Encoding','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'};
    if(headers['if-none-match']===ETag) return {status:304,headers:common};
    const body=gzip?compressed:data;
    return {status:200,body,headers:{...common,'Content-Type':type,'Content-Length':body.length,
      ...(gzip?{'Content-Encoding':'gzip'}:{})}};
  };
}
