import {validateAlert,type PriceAlert,type Command} from './alerts.ts';

// Price ticks and feed sequence numbers belong to a single live connection.
export function ruleRecord(a:PriceAlert){
  return JSON.stringify({...validateAlert(a,-1),id:a.id,created:a.created,armed:a.armed,status:a.status,
    detached:a.detached,entered:a.entered||undefined,firedBar:a.firedBar});
}

export function receiveRule(old:PriceAlert|undefined,cmd:Extract<Command,{op:'sync-rule'}>,now:number){
  if(!/^[a-zA-Z0-9-]{1,64}$/.test(cmd.id) || (old?ruleRecord(old):undefined)!==cmd.expected)
    throw Error('Alert changed during sync');
  const a=cmd.rule;
  if(a===undefined)return;
  if(a.id!==cmd.id||!Number.isSafeInteger(a.created)||!Number.isSafeInteger(a.armed)||
     !['active','paused','triggered','expired'].includes(a.status)||
     (a.detached!==undefined&&!['active','paused','triggered'].includes(a.detached))||
     (a.firedBar!==undefined&&!Number.isSafeInteger(a.firedBar))||
     (a.entered!==undefined&&typeof a.entered!=='boolean'))throw Error('Invalid synced alert');
  const next=JSON.parse(ruleRecord(a)) as PriceAlert;
  if(next.expires!==null&&next.expires<=now&&['active','paused'].includes(next.status))next.status='expired';
  if(old?.armed===next.armed && old.instrument===next.instrument){
    next.previous=old.previous;next.seen=old.seen;next.sequence=old.sequence;next.last=old.last;
  }
  return next;
}
