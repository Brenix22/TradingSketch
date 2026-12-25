type Series=Float64Array;
type Bar={high:number;low:number;close:number};

export function trueRange(bars:Bar[],fallback:boolean){
  const out=new Float64Array(bars.length);
  for(let i=0;i<bars.length;i++){
    const {high,low}=bars[i];
    const prev=bars[i-1]?.close;
    out[i]=Number.isFinite(prev)?Math.max(high-low,Math.abs(high-prev),Math.abs(low-prev)):(fallback?high-low:NaN);
  }
  return out;
}

// Keep both sums so changing the period never adds an inner loop over bars.
export function weighted(src:Series,n:number,volume?:Series){
  let total=0,weightedSum=0,count=0;
  return src.map((v,i)=>{
    const weight=volume?volume[i]:1;
    if(!Number.isFinite(v)||!Number.isFinite(weight)){
      total=weightedSum=count=0;
      return NaN;
    }
    count++;
    const old=count>n?src[i-n]:0;
    if(volume){
      const expired=count>n?volume[i-n]:0;
      weightedSum+=v*weight-old*expired;
      total+=weight-expired;
      return count>=n&&total>0?weightedSum/total:NaN;
    }
    weightedSum+=Math.min(n,count)*v-(count>n?total:0);
    total+=v-old;
    return count>=n?weightedSum/(n*(n+1)/2):NaN;
  });
}

export function supertrend(bars:Bar[],factor:Series,atr:Series){
  let upper=NaN,lower=NaN,direction=1;
  const directions=new Float64Array(bars.length);
  const trend=atr.map((range,i)=>{
    const {high,low,close}=bars[i];
    const middle=(high+low)/2,offset=factor[i]*range;
    const prev=bars[i-1]?.close;
    if(!Number.isFinite(offset)){
      upper=lower=NaN;
      directions[i]=direction=1;
      return NaN;
    }
    const initial=!Number.isFinite(upper);
    upper=initial||prev>upper?middle+offset:Math.min(upper,middle+offset);
    lower=initial||prev<lower?middle-offset:Math.max(lower,middle-offset);
    if(!initial){
      if(direction===1&&close>upper)direction=-1;
      else if(direction===-1&&close<lower)direction=1;
    }
    directions[i]=direction;
    return direction===1?upper:lower;
  });
  return [trend,directions] as const;
}

export function eventHistory(condition:Series,source?:Series,occurrence=0){
  const hits:number[]=[];
  return condition.map((hit,i)=>{
    if(hit)hits.push(i);
    const index=hits[hits.length-1-occurrence];
    if(index===undefined)return NaN;
    return source?source[index]:i-index;
  });
}
