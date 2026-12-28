const limit=16*480000;
export async function packWorkspace(json:string){
 const raw=new TextEncoder().encode(json);
 if(raw.length>limit)throw Error('Workspace too large');
 if(raw.length<1024||typeof CompressionStream==='undefined')return raw;
 const stream=new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
 const packed=new Uint8Array(await new Response(stream).arrayBuffer());
 return packed.length<raw.length?packed:raw;
}
export async function unpackWorkspace(chunks:Uint8Array[]){
 const blob=new Blob(chunks.map(x=>new Uint8Array(x)));
 if(blob.size>limit)throw Error('Workspace too large');
 if(chunks[0]?.[0]!==31)return blob.text();
 const reader=blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let size=0,json='';
 for(;;){
  const {done,value}=await reader.read();
  if(done)return json+decoder.decode();
  size+=value.length;
  if(size>limit){await reader.cancel();throw Error('Workspace too large')}
  json+=decoder.decode(value,{stream:true});
 }
}
