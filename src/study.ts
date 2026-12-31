import {compileBlocks, type Statement} from './study-blocks.ts';
import {eventHistory,supertrend,trueRange,weighted} from './study-series.ts';
// Deliberately small indicator language. Expressions compile to a sequence of
// series operations. No JS evaluation, host objects, recursion or user loops.
type Candle = { open:number; high:number; low:number; close:number; volume?:number; timestamp:number };
type Series = Float64Array;
type Run = (bars:Candle[], values:Series[])=>Series;
export type Parameter={name:string;title:string;kind:'int'|'float'|'bool'|'source'|'color'|'string';group?:string;tooltip?:string;options?:string[];value:number|string;min:number;max:number};
type Paint={color:string;choice?:number};
export type Settings=Record<string,string|number>;
export const sources=['open','high','low','close','volume','time','hl2','hlc3','ohlc4','bar_index'];
const colors:Record<string,string>={blue:'#2962ff',red:'#f23645',green:'#4caf50',lime:'#00e676',yellow:'#ffeb3b',
  teal:'#089981',orange:'#ff9800',purple:'#9c27b0',white:'#ffffff',black:'#000000',gray:'#787b86',aqua:'#00bcd4',fuchsia:'#e040fb',maroon:'#880e4f',navy:'#311b92',olive:'#808000',silver:'#b2b5be'};
const precedence=['or','and','== != > < >= <=','+ -','* / %'];
const binary:Record<string,(a:number,b:number)=>number>={
  '+':(a,b)=>a+b,'-':(a,b)=>a-b,'*':(a,b)=>a*b,'/':(a,b)=>b===0?NaN:a/b,'%':(a,b)=>a%b,
  '==':(a,b)=>+(a===b),'!=':(a,b)=>+(a!==b),'>':(a,b)=>+(a>b),'<':(a,b)=>+(a<b),
  '>=':(a,b)=>+(a>=b),'<=':(a,b)=>+(a<=b),and:(a,b)=>+(!!a&&!!b),or:(a,b)=>+(!!a||!!b)
};
const average=['ta.sma','ta.ema','ta.rma','ta.rsi','ta.highest','ta.lowest','ta.stdev','ta.wma','ta.vwma','ta.hma','math.sum','ta.mom','ta.roc'];
const unary=new Map<string,(x:number)=>number>([
  ['math.floor',Math.floor],['math.ceil',Math.ceil],['math.round',Math.round],['math.sign',Math.sign],
  ['math.log',Math.log],['math.log10',Math.log10],['math.exp',Math.exp],['math.abs',Math.abs],['math.sqrt',Math.sqrt]
]);
const signatures=new Map<string,string[]>([
  ['ta.vwap',['source','anchor','stdev_mult']],['ta.bbw',['series','length','mult']],
  ...[...average,'ta.change'].map((fn):[string,string[]]=>[fn,['source','length']]),
  ['ta.macd',['source','fastlen','slowlen','siglen']],['ta.bb',['series','length','mult']],
  ['ta.supertrend',['factor','atrPeriod']],['ta.atr',['length']],['ta.tr',['handle_na']],
  ['ta.stoch',['source','peak','valley','period']],['ta.valuewhen',['condition','source','occurrence']],
  ['ta.barssince',['condition']],['ta.cum',['source']]
]);
export const suggestions=['indicator','input','input.int','input.float','input.bool','input.source','input.color','input.string','ta.pivothigh','ta.pivotlow','label.new','line.new','line.delete','alertcondition','plot','hline',...signatures.keys(),
  ...unary.keys(),'math.pow','math.avg','color.new','color.rgb',
  'ta.crossover','ta.crossunder','ta.cross','math.max','math.min','nz','na',...sources,
  ...Object.keys(colors).map(k=>'color.'+k)];
function rolling(x:Series,n:number,fn:string):Series {
  const out=new Float64Array(x.length).fill(NaN);
  let count=0,sum=0,square=0,avg=0,loss=0;
  const deque:number[]=[];
  let head=0;
  for(let i=0;i<x.length;i++){
    const v=x[i];
    if(!Number.isFinite(v)){count=sum=square=avg=loss=head=0;deque.length=0;continue;}
    count++;
    if(fn==='ta.ema') {
      avg=count===1?v:avg+(v-avg)*2/(n+1);
      out[i]=avg;
    } else if(fn==='ta.rsi'){
      if(count===1) continue;
      const change=v-x[i-1], up=Math.max(0,change),down=Math.max(0,-change);
      avg=count<=n+1?avg+up/n:avg+(up-avg)/n;
      loss=count<=n+1?loss+down/n:loss+(down-loss)/n;
      if(count>n) out[i]=loss===0?(avg===0?NaN:100):100*avg/(avg+loss);
    } else if(fn==='ta.highest'||fn==='ta.lowest'){
      while(head<deque.length && deque[head]<=i-n) head++;
      while(head<deque.length && (fn==='ta.highest'?x[deque.at(-1)!]<=v:x[deque.at(-1)!]>=v)) deque.pop();
      deque.push(i);
      if(count>=n) out[i]=x[deque[head]];
    } else if(fn==='ta.rma'){
      avg=count<=n?avg+v/n:avg+(v-avg)/n;
      if(count>=n) out[i]=avg;
    } else if(fn==='ta.stdev'){
      // Sliding centred second moment avoids losing narrow bands at large prices.
      if(n===1){out[i]=0;continue;}
      if(count>n){
        const old=x[i-n],delta=old-avg;
        avg-=delta/(n-1);
        square-=delta*(old-avg);
      }
      const delta=v-avg;
      avg+=delta/Math.min(count,n);
      square+=delta*(v-avg);
      if(count>=n)out[i]=Math.sqrt(Math.max(0,square/n));
    } else {
      const prev=count>n?x[i-n]:0;
      sum+=v-prev;
      if(count>=n)out[i]=fn==='math.sum'?sum:sum/n;
    }
  }
  return out;
}

export function compileStudy(code:string, settings:Settings={}, palette:string[]=[]){
  const blocks:Statement[]=[];
  const strings=new Map<string,string>();
  const colorOf=(key:string)=>key.startsWith('color.')&&Object.hasOwn(colors,key.slice(6))?colors[key.slice(6)]:undefined;
  const limits={lines:50,labels:50};
  let line=1, title='', overlay=false;
  const fail=(reason:string):never=>{throw new Error('Строка '+line+' · '+reason);};
  if(code.length>64000) fail('Слишком большой текст индикатора');
  const params:Parameter[]=[];
  const plots:(Paint&{name:string;index:number;width:number;style:string})[]=[];
  const paints=new Map<string,Paint>();
  const shades:string[]=[];
  const vars=new Map<string,number>(), constants=new Map<number,number>();
  // Cache instruction IDs only, never the values from a previous chart update.
  const literals=new Map<number,number>();
  const windows=new Map<string,number>();
  const ops:Run[]=[];
  let cost=0;
  function charge(){
    if(++cost>512)fail('Слишком сложная формула');
  }
  function op(run:Run){
    charge();
    return ops.push(run)-1;
  }
  function constant(v:number){
    const existing=literals.get(v);
    if(existing!==undefined){charge();return existing;}
    const id=op(b=>new Float64Array(b.length).fill(v));
    literals.set(v,id);
    constants.set(id,v);
    return id;
  }
  function source(name:string):number{
    const known=vars.get(name);
    if(known!==undefined)return known;
    if(name==='ta.vwap')return call(name,[source('hlc3')]);
    if(name==='ta.tr')return op(bars=>trueRange(bars,false));
    if(!sources.includes(name)) return fail('Неизвестная переменная «'+name+'»');
    const id=op(b=>{
      const out=new Float64Array(b.length);
      for(let i=0;i<b.length;i++){
        const c=b[i];
        switch(name){
          case 'hl2':out[i]=(c.high+c.low)/2;break;
          case 'hlc3':out[i]=(c.high+c.low+c.close)/3;break;
          case 'ohlc4':out[i]=(c.open+c.high+c.low+c.close)/4;break;
          case 'bar_index':out[i]=i;break;
          case 'time':out[i]=c.timestamp;break;
          default:out[i]=c[name as keyof Candle]??NaN;
        }
      }
      return out;
    });
    vars.set(name,id);
    return id;
  }
  function integer(id:number,min=1){
    const value=constants.get(id);
    return value!==undefined&&Number.isInteger(value)&&value>=min&&value<=100000?value:fail('Ожидается целое число от '+min+' до 100000');
  }
  function call(fn:string,ids:number[]):number{
    if(!average.includes(fn)&&fn!=='ta.atr')return compileCall(fn,ids);
    const key=fn+':'+ids.join(',');
    const prior=windows.get(key);
    if(prior!==undefined){charge();return prior;}
    const id=compileCall(fn,ids);
    windows.set(key,id);
    return id;
  }
  function vwap(ids:number[],sign:number){
    const [src,anchor,mult]=ids;
    return op((bars,v)=>{
      let total=0,mean=0,m2=0,started=false;
      return v[src].map((x,i)=>{
        const day=(n:number)=>Math.floor(bars[n].timestamp/86400000);
        const reset=anchor===undefined ? !i||day(i)!==day(i-1) : !!v[anchor][i];
        if(reset){started=true;total=mean=m2=0;}
        if(!started)return NaN;
        const weight=bars[i].volume??0;
        if(weight>0&&Number.isFinite(weight)&&Number.isFinite(x)){
          total+=weight;
          const delta=x-mean;
          mean+=delta*(weight/total);
          m2+=weight*delta*(x-mean);
        }
        if(!total)return NaN;
        return sign ? mean+sign*v[mult][i]*Math.sqrt(Math.max(0,m2/total)) : mean;
      });
    });
  }
  function compileCall(fn:string,ids:number[]){
    if(fn==='ta.vwap'&&(ids.length===1||ids.length===2))return vwap(ids,0);
    if(fn==='ta.bbw'&&ids.length===3){
      const [mid,upper,lower]=tuple('ta.bb',ids);
      return op((_,v)=>v[mid].map((x,i)=>x?(v[upper][i]-v[lower][i])/x:NaN));
    }
    const [a,b]=ids;
    if(fn==='ta.tr'&&ids.length===1)return op((bars,v)=>{
      const ranges=trueRange(bars,true);
      if(bars.length&&!v[a][0])ranges[0]=NaN;
      return ranges;
    });
    if(fn==='ta.atr'&&ids.length===1){
      const n=integer(a);
      return op(bars=>rolling(trueRange(bars,true),n,'ta.rma'));
    }
    if(fn==='ta.cum'&&ids.length===1)return op((_,v)=>{
      let sum=0;
      return v[a].map(x=>Number.isFinite(x)?sum+=x:NaN);
    });
    if(fn==='ta.valuewhen'&&ids.length===3){
      const occurrence=integer(ids[2],0);
      return op((_,v)=>eventHistory(v[a],v[b],occurrence));
    }
    if(fn==='ta.barssince'&&ids.length===1)return op((_,v)=>eventHistory(v[a]));
    if(fn==='ta.stoch'&&ids.length===4){
      const n=integer(ids[3]);
      return op((_,v)=>{
        const hi=rolling(v[b],n,'ta.highest'),lo=rolling(v[ids[2]],n,'ta.lowest');
        return v[a].map((x,i)=>hi[i]===lo[i]?NaN:100*(x-lo[i])/(hi[i]-lo[i]));
      });
    }
    if((fn==='ta.highest'||fn==='ta.lowest')&&ids.length===1){
      const n=integer(a),src=source(fn==='ta.highest'?'high':'low');
      return op((_,v)=>rolling(v[src],n,fn));
    }
    if((fn==='ta.change'||fn==='ta.mom'||fn==='ta.roc')&&ids.length===2){
      const n=integer(b);
      return op((_,v)=>v[a].map((x,i)=>{
        const old=v[a][i-n];
        return fn==='ta.roc'?(old===0?NaN:100*(x-old)/old):x-old;
      }));
    }
    if((fn==='ta.pivothigh'||fn==='ta.pivotlow')&&[2,3].includes(ids.length)){
      const high=fn==='ta.pivothigh';
      const index=ids.length===3?a:source(high?'high':'low');
      const left=integer(ids.at(-2)!),right=integer(ids.at(-1)!);
      return op((_,v)=>{
        const x=v[index],out=new Float64Array(x.length).fill(NaN);
        // Keep the most recent equal extreme. Only expose a pivot on the
        // confirmation bar, with the original price and no lookahead.
        const queue:number[]=[];
        let head=0,count=0;
        for(let i=0;i<x.length;i++){
          if(!Number.isFinite(x[i])){count=head=queue.length=0;continue;}
          count++;
          while(head<queue.length&&queue[head]<i-left-right)head++;
          while(head<queue.length&&(high?x[queue.at(-1)!]<=x[i]:x[queue.at(-1)!]>=x[i]))queue.pop();
          queue.push(i);
          if(count>left+right&&queue[head]===i-right)out[i]=x[i-right];
        }
        return out;
      });
    }
    if(average.includes(fn)&&ids.length===2){
      const n=integer(b);
      if(fn==='ta.wma')return op((_,v)=>weighted(v[a],n));
      if(fn==='ta.vwma'){
        const vol=source('volume');
        return op((_,v)=>weighted(v[a],n,v[vol]));
      }
      if(fn==='ta.hma')return op((_,v)=>{
        const half=weighted(v[a],Math.max(1,Math.floor(n/2))),full=weighted(v[a],n);
        return weighted(half.map((x,i)=>2*x-full[i]),Math.round(Math.sqrt(n)));
      });
      return op((_,v)=>rolling(v[a],n,fn));
    }
    if(['ta.cross','ta.crossover','ta.crossunder'].includes(fn)&&ids.length===2){
      return op((_,v)=>v[a].map((x,i)=>+((fn!=='ta.crossunder'&&x>v[b][i]&&v[a][i-1]<=v[b][i-1])||
        (fn!=='ta.crossover'&&x<v[b][i]&&v[a][i-1]>=v[b][i-1]))));
    }
    if(fn==='ta.change'&&ids.length===1)return op((_,v)=>v[a].map((x,i)=>x-v[a][i-1]));
    const transform=unary.get(fn);
    if(transform&&ids.length===1)return op((_,v)=>v[a].map(transform));
    if(fn==='na'&&ids.length===1)return op((_,v)=>v[a].map(x=>+Number.isNaN(x)));
    if(fn==='math.pow'&&ids.length===2)return op((_,v)=>v[a].map((x,i)=>x**v[b][i]));
    if(['math.min','math.max','math.avg'].includes(fn)&&ids.length>=2)
      return op((_,v)=>v[a].map((x,i)=>{
        for(let j=1;j<ids.length;j++){
          const y=v[ids[j]][i];
          x=fn==='math.min'?Math.min(x,y):fn==='math.max'?Math.max(x,y):x+y;
        }
        return fn==='math.avg'?x/ids.length:x;
      }));
    if(fn==='nz'&&[1,2].includes(ids.length))return op((_,v)=>v[a].map((x,i)=>Number.isNaN(x)?(ids.length===1?0:v[b][i]):x));
    return fail('Не поддерживается вызов '+fn+' с таким числом аргументов');
  }

  let tokens:string[]=[],pos=0,depth=0;
  const peek=()=>tokens[pos]??'';
  const take=()=>tokens[pos++]??fail('Не закончено выражение');
  function accept(t:string){if(peek()!==t)return false;pos++;return true;}
  function expect(t:string){if(!accept(t))fail('Ожидается «'+t+'»');}
  const stringValue=(t:string)=>/^(['"]).*\1$/.test(t)?t.slice(1,-1):fail('Ожидается текст в кавычках');
  function argumentsOf(fn:string){
    const args:number[]=[];
    let named=false;
    if(accept(')'))return args;
    do{
      let index=args.length;
      if(tokens[pos+1]==='='){
        named=true;
        const key=take();expect('=');
        index=signatures.get(fn)?.indexOf(key)??-1;
        if(index<0||args[index]!==undefined)fail('Неизвестный или повторный аргумент «'+key+'»');
      }else if(named)fail('После именованного аргумента укажите имя параметра');
      args[index]=expression();
    }while(accept(','));
    expect(')');
    if(Object.keys(args).length!==args.length){
      if(args.length===2&&args[0]===undefined&&['ta.highest','ta.lowest'].includes(fn))return [args[1]];
      fail('Пропущен аргумент '+fn);
    }
    return args;
  }
  function tuple(fn:string,ids:number[]):number[]{
    if(fn==='ta.vwap'&&ids.length===3)return [0,1,-1].map(sign=>vwap(ids,sign));
    const [a,b,c,d]=ids;
    if(fn==='ta.macd'&&ids.length===4){
      const fast=call('ta.ema',[a,b]),slow=call('ta.ema',[a,c]);
      const macd=op((_,v)=>v[fast].map((x,i)=>x-v[slow][i]));
      const signal=call('ta.ema',[macd,d]);
      return [macd,signal,op((_,v)=>v[macd].map((x,i)=>x-v[signal][i]))];
    }
    if(fn==='ta.bb'&&ids.length===3){
      const mid=call('ta.sma',[a,b]),dev=call('ta.stdev',[a,b]);
      const band=(sign:number)=>op((_,v)=>v[mid].map((x,i)=>x+sign*v[c][i]*v[dev][i]));
      return [mid,band(1),band(-1)];
    }
    if(fn==='ta.supertrend'&&ids.length===2){
      const atr=call('ta.atr',[b]);
      // Both outputs belong to the same evaluation. Consume the pair in
      // adjacent operations without retaining it across live updates.
      const pairs=new WeakMap<Series,Series>();
      const trend=op((bars,v)=>{
        const [line,direction]=supertrend(bars,v[a],v[atr]);
        pairs.set(line,direction);
        return line;
      });
      return [trend,op((_,v)=>pairs.get(v[trend])!)];
    }
    return fail('Не поддерживается распаковка результата '+fn+' с такими аргументами');
  }
  function expression(min=0,conditionOnly=false):number{
    if(++depth>48)fail('Слишком много вложенных выражений');
    let id:number;
    const t=take();
    if(t==='('){id=expression();expect(')');}
    else if(t==='-'||t==='not'||t==='+'){
      const a=expression(5);
      id=op((_,v)=>v[a].map(x=>t==='not'?+!x:t==='-'?-x:x));
    }
    else if(strings.has(t)&&['==','!='].includes(peek())&&min<=2){
      const equal=take()==='==',other=take();
      id=constant(+((strings.get(t)===(strings.get(other)??stringValue(other)))===equal));
    }
    else if(/^[.\d]/.test(t))id=constant(Number(t));
    else if(t==='true'||t==='false')id=constant(+(t==='true'));
    else if(accept('(')){
      id=call(t,argumentsOf(t));
    }else if(t==='na')id=constant(NaN);
    else id=vars.get(t)??source(t);
    while(accept('[')){
      const a=id,n=integer(expression(),0);expect(']');
      id=op((_,v)=>v[a].map((_,i)=>v[a][i-n]??NaN));
    }
    while(peek()){
      const rank=precedence.findIndex(row=>row.split(' ').includes(peek()));
      if(rank<min)break;
      const operation=binary[take()],left=id,right=expression(rank+1);
      id=op((_,v)=>v[left].map((x,i)=>operation(x,v[right][i])));
    }
    if(!min&&!conditionOnly&&accept('?')){
      const cond=id,yes=expression();expect(':');const no=expression();
      id=op((_,v)=>v[cond].map((x,i)=>x?v[yes][i]:v[no][i]));
    }
    depth--;
    return id;
  }

  function colorToken():string{
    const t=take();
    if(t!=='color.new'&&t!=='color.rgb')return strings.get(t)??colorOf(t)??t;
    expect('(');
    function component(max:number){
      const word=take();
      const n=vars.has(word)?constants.get(vars.get(word)!):Number(word);
      if(n===undefined||!Number.isFinite(n)||n<0||n>max)return fail('Компонент цвета должен быть от 0 до '+max);
      return n;
    }
    const hex=(v:number)=>Math.round(v).toString(16).padStart(2,'0');
    let base:string;
    if(t==='color.new'){
      if(depth++>=48)fail('Слишком много вложенных выражений');
      base=colorToken();depth--;
      if(!/^#[\da-f]{6}([\da-f]{2})?$/i.test(base))fail('Неизвестный цвет '+base);
    }else{
      const red=component(255);expect(',');const green=component(255);expect(',');
      base='#'+hex(red)+hex(green)+hex(component(255));
      if(accept(')'))return base;
    }
    expect(',');
    const transparency=component(100);expect(')');
    return base.slice(0,7)+hex(255*(100-transparency)/100);
  }
  function plotPaint():Paint{
    const word=peek();
    // Distinguish (condition) ? a : b from (condition ? a : b).
    if(word==='('){
      let level=1;
      for(let i=pos+1;i<tokens.length&&level;i++){
        if(tokens[i]==='(')level++;
        if(tokens[i]===')')level--;
        if(level===1&&tokens[i]==='?'){
          take();const result=plotPaint();expect(')');return result;
        }
      }
    }
    if(paints.has(word)){take();return paints.get(word)!;}
    if(word==='na'&&tokens[pos+1]!=='('){take();return {color:'#00000000'};}
    if(word.startsWith('color.')||word.startsWith('#')||(strings.has(word)&&!['==','!='].includes(tokens[pos+1]))){
      const color=colorToken();
      if(!/^#[\da-f]{6}([\da-f]{2})?$/i.test(color))fail('Неизвестный цвет '+color);
      return {color};
    }
    if(depth++>=48)fail('Слишком много вложенных условий цвета');
    const condition=expression(0,true);
    expect('?');const yes=plotPaint();expect(':');const no=plotPaint();
    depth--;
    // Keep colours out of the numerical price series used for autoscaling.
    const a=shades.push(yes.color)-1,b=shades.push(no.color)-1;
    const choice=op((_,v)=>v[condition].map((hit,i)=>hit?
      (yes.choice===undefined?a:v[yes.choice][i]):(no.choice===undefined?b:v[no.choice][i])));
    return {color:yes.color,choice};
  }
  function options(keys:string[],paint?:Paint){
    const data=new Map<string,string>();
    let index=0;
    while(!accept(')')){
      expect(',');
      let key=keys[index++];
      if(tokens[pos+1]==='='){key=take();expect('=');}
      if(!keys.includes(key)||data.has(key))fail('Неизвестный или повторный аргумент «'+key+'»');
      if(key==='color'&&paint){
        Object.assign(paint,plotPaint());
        data.set(key,paint.color);continue;
      }
      if(key==='options'){
        expect('[');const values:string[]=[];
        do{values.push(stringValue(take()));}while(accept(','));
        expect(']');data.set(key,JSON.stringify(values));continue;
      }
      const sign=accept('-')?'-':'';
      data.set(key,sign+take());
    }
    return data;
  }
  function statement(){
    const first=take();
    if(first==='['){
      const names:string[]=[];
      do{names.push(take());}while(accept(','));
      expect(']');expect('=');
      const fn=take();expect('(');
      const results=tuple(fn,argumentsOf(fn));
      if(results.length!==names.length)fail(fn+' возвращает значений: '+results.length);
      names.forEach((name,i)=>{
        if(name==='_')return;
        if(!/^[a-zA-Z_]\w*$/.test(name)||vars.has(name)||strings.has(name)||paints.has(name)||sources.includes(name))
          fail('Недопустимое или повторное имя «'+name+'»');
        vars.set(name,results[i]);
      });
    }else if(first==='indicator'){
      if(title)fail('Повторное объявление индикатора');
      expect('(');
      if(accept('title'))expect('=');
      title=stringValue(take()).trim();
      if(!title)fail('Укажите название индикатора');
      const args=options(['shorttitle','overlay','max_lines_count','max_labels_count','timeframe','timeframe_gaps']);
      if(args.has('timeframe')&&stringValue(args.get('timeframe')!))fail('Поддерживается только текущий таймфрейм графика');
      if(args.has('timeframe_gaps')&&!['true','false'].includes(args.get('timeframe_gaps')!))fail('timeframe_gaps должен быть true или false');
      for(const field of ['lines','labels'] as const){
        const value=Number(args.get('max_'+field+'_count')??50);
        if(!Number.isInteger(value)||value<1||value>500)fail('Количество линий и меток должно быть от 1 до 500');
        limits[field]=value;
      }
      if(args.has('overlay')&&!['true','false'].includes(args.get('overlay')!))fail('overlay должен быть true или false');
      overlay=args.get('overlay')==='true';
    } else if(first==='plot'||first==='hline'){
      expect('(');
      if(accept(first==='plot'?'series':'price'))expect('=');
      const index=expression();
      const paint:Paint={color:colors.blue};
      const args=options(['title','color','linewidth','style'],paint);
      const name=args.has('title')?stringValue(args.get('title')!):'Линия '+(plots.length+1);
      const color=paint.choice===undefined?palette[plots.length]??paint.color:paint.color;
      const width=Number(args.get('linewidth')??1);
      if(!Number.isInteger(width)||width<1||width>10)fail('Толщина линии от 1 до 10');
      const style=args.get('style')??'plot.style_line';
      if(!['plot.style_line','plot.style_linebr','plot.style_histogram','plot.style_columns','plot.style_circles'].includes(style)) fail('Неизвестный стиль '+style);
      plots.push({index,name,color,choice:paint.choice,width,style});
    } else {
      const name=['int','float','bool','color','string'].includes(first)&&peek()!=='='?take():first;
      if(!/^[a-zA-Z_]\w*$/.test(name)||vars.has(name)||strings.has(name)||paints.has(name)||sources.includes(name))fail('Недопустимое или повторное имя «'+name+'»');
      expect('=');
      if(/^input(?:\.(int|float|bool|source|color|string))?$/.test(peek())){
        let kind=take().slice(6) as Parameter['kind'];
        expect('(');
        if(accept('defval'))expect('=');
        if(!kind)kind=sources.includes(peek())?'source':/^(true|false)$/.test(peek())?'bool':
          /^(color\.|#)/.test(peek())?'color':/^['"]/.test(peek())?'string':
          tokens[pos+Number(peek()==='-')]?.includes('.')?'float':'int';
        const initial=kind==='color'?colorToken():(accept('-')?'-':'')+take();
        const args=options(['title','minval','maxval','step','group','options','tooltip','inline']);
        const group=args.has('group')?stringValue(args.get('group')!):undefined;
        const tooltip=args.has('tooltip')?stringValue(args.get('tooltip')!):undefined;
        const min=Number(args.get('minval')??-1e10),max=Number(args.get('maxval')??1e10);
        const label=args.has('title')?stringValue(args.get('title')!):name;
        if(kind==='color'||kind==='string'){
          const fallback=kind==='color'?colorOf(initial)??initial:stringValue(initial);
          const choices:string[]|undefined=args.has('options')?JSON.parse(args.get('options')!):undefined;
          const value=Object.hasOwn(settings,name)?settings[name]:fallback;
          for(const v of [fallback,value]){
            if(typeof v!=='string'||(kind==='color'&&!/^#[a-f\d]{6}([a-f\d]{2})?$/i.test(v))||
                (choices&&!choices.includes(v)))fail('Проверьте значение «'+label+'»');
          }
          if(peek())fail('Лишний символ «'+peek()+'»');
          params.push({name,title:label,group,tooltip,options:choices,kind,value,min,max});
          strings.set(name,String(value));return;
        }
        const fallback=kind==='source'?initial:kind==='bool'&&['true','false'].includes(initial)?+(initial==='true'):Number(initial);
        const value=Object.hasOwn(settings,name)?settings[name]:fallback;
        if(!Number.isFinite(min)||!Number.isFinite(max)||min>max)fail('Проверьте границы параметра '+label);
        for(const v of [fallback,value]){
          if(kind==='source'? !sources.includes(String(v)) : typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||
            (kind==='int'&&!Number.isInteger(v))||(kind==='bool'&&v!==0&&v!==1))fail('Проверьте значение «'+label+'»');
        }
        params.push({name,title:label,group,tooltip,kind,value,min,max});
        vars.set(name,kind==='source'?source(String(value)):constant(Number(value)));
      }else if(first==='color'||tokens.slice(pos).some(t=>t.startsWith('color.')||t.startsWith('#')||paints.has(t)||strings.get(t)?.startsWith('#'))){
        const paint=plotPaint();
        paints.set(name,paint);
        if(paint.choice===undefined)strings.set(name,paint.color);
      }else vars.set(name,expression());
    }
    if(peek())fail('Лишний символ «'+peek()+'»');
  }
  const lines=code.split(/\r?\n/);
  let balance=0;
  for(let i=0;i<lines.length;i++){
    if(!tokens.length)line=i+1;
    const chunks=lines[i].match(/\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[a-zA-Z_][\w.]*|#[a-fA-F0-9]+|\d+(?:\.\d*)?|\.\d+|:=|>=|<=|==|!=|\S/g)??[];
    for(const t of chunks){
      if(t.startsWith('//'))break;
      if(t==='(')balance++;
      if(t===')')balance--;
      tokens.push(t);
    }
    if(!tokens.length||balance>0)continue;
    const indent=lines[line-1].match(/^\s*/)![0].replaceAll('\t','    ').length;
    const input=tokens.some(t=>t==='input'||t.startsWith('input.'));
    const calculation=tokens.some(t=>t.startsWith('ta.'));
    const stateful=['var','if','else','line.new','line.delete','label.new','label.delete','alertcondition'].includes(tokens[0])||
      tokens.some(t=>t===':='||t==='line.new'||t==='label.new'||t.startsWith('line.style_'));
    if(stateful||indent&&blocks.length||blocks.length&&!input&&!calculation&&!['plot','hline'].includes(tokens[0])){
      blocks.push({line,indent,tokens});
    }else{
      pos=0;statement();
    }
    tokens=[];
  }
  if(balance)fail('Проверьте парные скобки');
  const runtime=compileBlocks(blocks,key=>vars.get(key)??(sources.includes(key)?source(key):undefined),strings,colorOf,limits);
  if(!title||(!plots.length&&!runtime.draws))fail('Нужны indicator("Название") и plot, label.new или line.new');
  function evaluate(bars:Candle[]){
    const values:Series[]=[];
    for(const run of ops)values.push(run(bars,values));
    const rows:Record<string,number>[]=bars.map(()=>({}));
    plots.forEach(({index,choice},j)=>{
      const series=values[index],key='v'+j,shade='shade'+j;
      const colors=choice===undefined?undefined:values[choice];
      for(let i=0;i<rows.length;i++){
        const value=series[i];
        if(Number.isFinite(value))rows[i][key]=value;
        if(colors)rows[i][shade]=colors[i];
      }
    });
    const drawings=blocks.length?runtime.execute(values,rows):undefined;
    return {rows,drawings};
  }
  const calculate=(bars:Candle[])=>evaluate(bars).rows;
  return {title,overlay,params,plots,shades,calculate,evaluate,conditions:runtime.conditions};
}
