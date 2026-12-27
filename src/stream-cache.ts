type Keys = { has(key:string):boolean };

// Each series retains two live snapshots to protect them from late REST replies.
// Never discard that protection while either producer is still working.
export function trimSnapshots(cache:Map<string,unknown>,live:Keys,pending:Keys) {
  if(cache.size<=32) return;
  for(const key of cache.keys()) {
    if(!live.has(key) && !pending.has(key)) cache.delete(key);
    if(cache.size<=32) break;
  }
}
