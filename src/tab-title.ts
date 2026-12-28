export function chartTicker(symbol:string,futures:boolean){
  return symbol+(futures?'.P':'');
}

export function tabTitle(symbol:string,futures:boolean,format:Intl.NumberFormat,last?:number,open?:number){
  const name=chartTicker(symbol,futures);
  if(last===undefined||!Number.isFinite(last))return name;
  const title=name+' '+format.format(last).replace(/[\u00a0\u202f]/g,' ');
  if(!open||open<=0||!Number.isFinite(open))return title;
  const pct=(last-open)/open*100;
  const sign=pct>0?'▲ +':pct<0?'▼ −':'';
  return title+' '+sign+Math.abs(pct).toFixed(2)+'%';
}
