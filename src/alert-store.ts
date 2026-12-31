import {receiveRule} from './alert-record.ts';
import { DatabaseSync } from 'node:sqlite';
import {drawingTarget,bounds} from './drawing-alert.ts';
import { shiftBucket,type DrawingBatch,type Instrument } from './model.ts';
import { evaluateAlert, feedKey, rearm, reviseAlert, type PriceAlert, type Tick, type Trigger, type Command } from './alerts.ts';

export class AlertStore {
  readonly items=new Map<string,PriceAlert>();
  readonly db:DatabaseSync;
  constructor(path:string) {
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS history(n INTEGER PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS prefs(k TEXT PRIMARY KEY, v TEXT, audio BLOB);`);
    for (const row of this.db.prepare('SELECT body FROM rules').all()) {
      const a=JSON.parse(String(row.body)) as PriceAlert;
      this.items.set(a.id,a);
    }
  }

  pref(key:string) { return String(this.db.prepare('SELECT v FROM prefs WHERE k=?').get(key)?.v??''); }
  audio() { return this.db.prepare("SELECT audio FROM prefs WHERE k='sound'").get()?.audio??null; }
  history() { return this.db.prepare('SELECT body FROM history ORDER BY n DESC LIMIT 500').all().map(row=>JSON.parse(String(row.body)) as Trigger); }

  private write(a:PriceAlert) {
    this.db.prepare('INSERT OR REPLACE INTO rules VALUES(?,?)').run(a.id,JSON.stringify(a));
  }
  command(c:Command,now=Date.now()) {
    if(c.op==='sync-rule'){
      const rule=receiveRule(this.items.get(c.id),c,now);
      if(rule){this.write(rule);this.items.set(rule.id,rule);}
      else{this.db.prepare('DELETE FROM rules WHERE id=?').run(c.id);this.items.delete(c.id);}
      return;
    }
    if (c.op==='tray' && typeof c.value==='boolean') {
      this.db.prepare("INSERT OR REPLACE INTO prefs(k,v) VALUES('tray',?)").run(String(c.value));
      return;
    }
    if (c.op==='import' && c.bytes instanceof Uint8Array && c.bytes.length>0 && c.bytes.length<=5242880 &&
        typeof c.name==='string' && c.name.length<=255) {
      this.db.prepare("INSERT OR REPLACE INTO prefs VALUES('sound',?,?)").run(c.name,c.bytes);
      return;
    }
    if (!('id' in c) && c.op!=='save') throw Error('Неверная команда');
    const old=c.id?this.items.get(c.id):undefined;
    if (!old && (c.op!=='save'||c.id!==undefined)) throw Error('Оповещение не найдено.');
    if (c.op==='delete') {
      this.db.prepare('DELETE FROM rules WHERE id=?').run(c.id);
      this.items.delete(c.id);
      return;
    }
    let a:PriceAlert;
    if (c.op==='save') a=reviseAlert(c.input,now,old);
    else if (c.op==='pause' && old?.status==='active') a={...old,status:'paused'};
    else if (c.op==='resume' && old) a=rearm(old,now);
    else throw Error('Действие недоступно.');
    if (a.sound==='custom'&&!this.pref('sound')) throw Error('Сначала импортируйте звук.');
    this.write(a);
    this.items.set(a.id,a);
  }

  updateDrawings(instrument:Instrument,batch:DrawingBatch,now=Date.now()) {
    let changed=false;
    for(const a of this.items.values()){
      if(a.instrument!==instrument||!a.target||a.status==='expired')continue;
      const d=batch.upserts.find(d=>d.id===a.target!.id);
      let next:PriceAlert;
      if(d){
        let target;
        try{target=drawingTarget(d,a.target.spec);}catch{target=undefined;}
        if(target&&target.kind===a.target.kind){
          if(!a.detached&&JSON.stringify(target)===JSON.stringify(a.target))continue;
          const sameGeometry=JSON.stringify(target.anchors)===JSON.stringify(a.target.anchors);
          next={...a,target,price:target.anchors[0].value,status:a.detached??a.status,detached:undefined};
          if(!sameGeometry||a.detached){
            next={...next,armed:now,previous:undefined,seen:undefined,sequence:undefined,firedBar:undefined,
              entered:sameGeometry||target.anchors[0].value===a.target.anchors[0].value?a.entered:undefined};
          }
        }else next={...a,status:'paused',detached:a.detached??a.status};
      }else if(!a.detached&&batch.removals.includes(a.target.id)){
        next={...a,status:'paused',detached:a.status};
      }else continue;
      this.write(next);this.items.set(a.id,next);changed=true;
    }
    return changed;
  }

  expire(now:number) {
    let changed=false;
    for (const a of this.items.values()) {
      if ((a.status==='active'||a.status==='paused') && a.expires!==null && a.expires<=now) {
        const expired={...a,status:'expired' as const};
        this.write(expired);
        this.items.set(a.id,expired);
        changed=true;
      }
    }
    return changed;
  }

  tick(key:string,t:Tick) {
    const pending:{a:PriceAlert;event?:Trigger}[]=[];
    for (const old of this.items.values()) {
      if (old.status!=='active'||feedKey(old)!==key) continue;
      const a={...old};
      // A completed candle from before arming can seed the first comparison only.
      if (a.frequency==='close' && (t.time<a.armed || (a.seen!==undefined && t.time>=shiftBucket(a.seen+1,a.interval))) && (a.seen===undefined||a.seen<t.time)) {
        a.previous=t.price;
        a.seen=t.time;
        a.sequence=t.sequence;
      }
      const event=evaluateAlert(a,t);
      if (a.seen===old.seen && a.sequence===old.sequence) continue;
      // Only a side change can affect the next crossing. Avoid a disk write per trade.
      if (!event && a.frequency!=='close' && old.previous!==undefined &&
          bounds(a,t.time).every((v,i)=>Math.sign(old.previous!-bounds(old,old.seen??t.time)[i])===Math.sign(a.previous!-v))) {
        this.items.set(a.id,a);
      } else pending.push({a,event});
    }
    if (!pending.length) return [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const {a,event} of pending) {
        this.write(a);
        if (event) this.db.prepare('INSERT INTO history(body) VALUES(?)').run(JSON.stringify(event));
      }
      if (pending.some(p=>p.event)) this.db.exec('DELETE FROM history WHERE n <= (SELECT MAX(n)-500 FROM history)');
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    for (const {a} of pending) this.items.set(a.id,a);
    return pending;
  }
}
