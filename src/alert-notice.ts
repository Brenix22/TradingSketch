type NoticeEvent={instrument:string;price:number;actual:number;detail?:string;name?:string;message?:string};
export const presentationCache='ts-alert-display-v1';
export const presentationKey='/__alert-display';

export function alertNotice(event:NoticeEvent,condition:string|undefined,language:string){
  const ru=language==='ru';
  const [feed,symbol]=event.instrument.split(':');
  const ticker=(symbol||feed)+(feed==='binance'?'.P':'');
  const price=new Intl.NumberFormat(ru?'ru-RU':'en-US',{maximumFractionDigits:15,useGrouping:false})
    .format(event.price);
  const title=(ru?'Оповещение для ':'Alert for ')+ticker;
  const label=condition||event.detail||(ru?'Уровень':'Level');
  const body=[ticker,label,price].join(' ');
  return {title,body:[body,event.name,event.message].filter(Boolean).join(' · ')};
}
