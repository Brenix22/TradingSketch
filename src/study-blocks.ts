// Stateful part of a study. Compile the indented blocks once. Each evaluation
// replays the current bars from a fresh state, including the unclosed bar.
type Value=number|string;
export type Statement={line:number;indent:number;tokens:string[]};
export type Segment={x:number;y:number;end:number;price:number;extend:boolean;color:string;width:number;style:string};
export type Tag={x:number;y:number;text:string;down:boolean;color:string;ink:string;size:string};
export type DrawingSet={lines:Map<number,Segment>;labels:Map<number,Tag>};
export type Condition={title:string;message:string};
type Frame=DrawingSet & {
  bar:number;serial:number;values:Value[];history:Map<number,Value[]>;
  series:Float64Array[];row:Record<string,number>;
};
type Expr=(f:Frame)=>Value;
type Action=(f:Frame)=>void;
type Slot={index:number;depth:number};
const missing=(v:Value)=>typeof v==='number'&&!Number.isFinite(v);
const styles=new Set(['line.style_solid','line.style_dashed','line.style_dotted','label.style_label_down','label.style_label_up',
  'size.small','size.normal','size.tiny','size.large','extend.right','extend.none']);
const validHex=/^#[\da-f]{6}([\da-f]{2})?$/i;
const priority=['or','and','== != > < >= <=','+ -','* / %'];
const binary:Record<string,(a:Value,b:Value)=>Value>={
  '+':(x,y)=>Number(x)+Number(y),'-':(x,y)=>Number(x)-Number(y),'*':(x,y)=>Number(x)*Number(y),
  '/':(x,y)=>Number(y)?Number(x)/Number(y):NaN,'%':(x,y)=>Number(x)%Number(y),
  '>':(x,y)=>+(x>y),'<':(x,y)=>+(x<y),'>=':(x,y)=>+(x>=y),'<=':(x,y)=>+(x<=y),
  '==':(x,y)=>+(x===y),'!=':(x,y)=>+(!missing(x)&&!missing(y)&&x!==y),
  and:(x,y)=>+(!!x&&!!y),or:(x,y)=>+(!!x||!!y)
};
function append<T>(map:Map<number,T>,id:number,item:T,limit:number){
  map.set(id,item);
  if(map.size>limit)map.delete(map.keys().next().value!);
}
export function compileBlocks(rows:Statement[], series:(key:string)=>number|undefined, strings:Map<string,string>,
  colorOf:(key:string)=>string|undefined, limits:{lines:number;labels:number}){
  let pos=0,cursor=0,line=1,depth=0,steps=0,nextSlot=0,draws=false;
  let tokens:string[]=[];
  const conditions:Condition[]=[];
  const history=new Map<number,number>();
  const fail=(why:string):never=>{throw Error('Строка '+line+' · '+why);};
  const peek=()=>tokens[pos]??'';
  const take=()=>tokens[pos++]??fail('Не закончено выражение');
  function accept(t:string){if(peek()!==t)return false;pos++;return true;}
  function expect(t:string){if(!accept(t))fail('Ожидается «'+t+'»');}
  const literal=(t:string)=>/^(['"]).*\1$/.test(t)?t.slice(1,-1):fail('Ожидается строка в кавычках');
  let scope=new Map<string,Slot>();

  function expression(min=0):Expr{
    if(++depth>48||++steps>1024)fail('Слишком сложное выражение');
    const t=take();
    let result:Expr;
    if(t==='('){result=expression();expect(')');}
    else if(t==='not'||t==='-'||t==='+'){
      const a=expression(5);
      result=t==='not'?f=>+!a(f):t==='-'?f=>-Number(a(f)):f=>Number(a(f));
    }else if(t==='na'&&accept('(')){
      const a=expression();expect(')');result=f=>+missing(a(f));
    }else if(t==='line.new' || t==='label.new'){
      result=drawCall(t);
    }else if(t==='na'||t==='true'||t==='false'||/^[.\d]/.test(t)){
      const n=t==='true'?1:t==='false'?0:Number(t);result=()=>n;
    }else if(/^['"]/.test(t)){
      const v=literal(t);result=()=>v;
    }else if(styles.has(t)||validHex.test(t))result=()=>t;
    else if(strings.has(t)||colorOf(t)){
      const value=strings.get(t)??colorOf(t)!;result=()=>value;
    }else{
      let back=0;
      if(accept('[')){
        back=Number(take());expect(']');
        if(!Number.isInteger(back)||back<0||back>5000)fail('Неверное смещение по истории');
      }
      const slot=scope.get(t);
      if(slot){
        if(back)history.set(slot.index,Math.max(back,history.get(slot.index)??0));
        result=back?f=>f.bar<back?NaN:f.history.get(slot.index)![(f.bar-back)%history.get(slot.index)!]:f=>f.values[slot.index]??NaN;
      }else{
        const id=series(t)??fail('Неизвестная переменная или функция «'+t+'»');
        result=f=>f.series[id][f.bar-back]??NaN;
      }
    }
    while(peek()){
      const rank=priority.findIndex(p=>p.split(' ').includes(peek()));
      if(rank<min)break;
      const fn=binary[take()],left:Expr=result,right=expression(rank+1);
      result=f=>fn(left(f),right(f));
    }
    if(!min&&accept('?')){
      const cond:Expr=result,yes=expression();expect(':');const no=expression();
      result=f=>cond(f)?yes(f):no(f);
    }
    depth--;
    return result;
  }

  function drawCall(name:string):Expr{
    draws=true;
    const label=name==='label.new';
    const keys=label?['x','y','text']:['x1','y1','x2','y2'];
    const optional=label?['style','color','textcolor','size']:['extend','color','width','style'];
    const args=new Map<string,Expr>();
    expect('(');
    do{
      let key=keys[args.size];
      if(tokens[pos+1]==='='){key=take();expect('=');}
      if(!key||args.has(key)||(!keys.includes(key)&&!optional.includes(key)))fail('Проверьте аргумент '+key+' в '+name);
      args.set(key,expression());
    }while(accept(','));
    expect(')');
    const [x,y,a,b]=keys.map(k=>args.get(k)??fail('Не указан '+k+' в '+name));
    const color=args.get('color'),style=args.get('style'),size=args.get('size'),ink=args.get('textcolor');
    const width=args.get('width'),extend=args.get('extend');
    return f=>{
      const id=++f.serial;
      const point={x:Number(x(f)),y:Number(y(f)),color:String(color?.(f)??'#2962ff')};
      if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||!validHex.test(point.color))return id;
      if(label){
        append(f.labels,id,{...point,text:String(a(f)),down:style?.(f)!=='label.style_label_up',
          ink:String(ink?.(f)??'#ffffff'),size:String(size?.(f)??'size.normal')},limits.labels);
      }else{
        const end=Number(a(f)),price=Number(b(f));
        if(Number.isFinite(end)&&Number.isFinite(price))append(f.lines,id,{...point,end,price,
          extend:extend?.(f)==='extend.right',width:Math.max(1,Math.min(20,Number(width?.(f))||1)),
          style:String(style?.(f)??'line.style_solid')},limits.lines);
      }
      return id;
    };
  }
  function action(level:number):Action{
    if(peek()==='line.new'||peek()==='label.new')return drawCall(take());
    if(peek()==='line.delete'||peek()==='label.delete'){
      const label=take()==='label.delete';
      expect('(');const id=expression();expect(')');
      return f=>{(label?f.labels:f.lines).delete(Number(id(f)));};
    }
    if(accept('alertcondition')){
      expect('(');const test=expression();expect(',');const title=literal(take());
      expect(',');const message=literal(take());expect(')');
      const key='signal'+conditions.length;
      conditions.push({title,message});
      return f=>{if(test(f))f.row[key]=1;};
    }
    const persistent=accept('var');
    if(['int','float','line','label','bool','color','string'].includes(peek()))take();
    const name=take();
    if(!/^[a-zA-Z_]\w*$/.test(name))fail('Ожидается имя переменной');
    const assign=accept(':=');
    if(!assign)expect('=');
    const value=expression();
    const current=scope.get(name);
    if(assign){
      const slot=current??fail('Переменная «'+name+'» не объявлена');
      return f=>{f.values[slot.index]=value(f);};
    }
    if(current?.depth===level||strings.has(name)||series(name)!==undefined)fail('Повторное имя «'+name+'»');
    const index=nextSlot++;
    scope.set(name,{index,depth:level});
    return f=>{if(!persistent||f.values[index]===undefined)f.values[index]=value(f);};
  }
  function block(indent:number,level:number):Action{
    const parent=scope;
    scope=new Map(parent);
    const commands:Action[]=[];
    const child=():Action=>{
      const next=rows[cursor];
      if(!next||next.indent<=indent)fail('Ожидается блок с отступом');
      return block(next.indent,level+1);
    };
    while(cursor<rows.length&&rows[cursor].indent>=indent){
      const row=rows[cursor++];
      line=row.line;tokens=row.tokens;pos=0;
      if(row.indent!==indent||level>32)fail('Проверьте отступы');
      if(accept('if')){
        const test=expression();
        if(peek())fail('Лишний символ «'+peek()+'»');
        const yes=child();
        let no:Action|undefined;
        if(rows[cursor]?.indent===indent&&rows[cursor].tokens[0]==='else'){
          const other=rows[cursor++];line=other.line;
          if(other.tokens.length!==1)fail('После else ожидается новая строка');
          no=child();
        }
        commands.push(f=>{if(test(f))yes(f);else no?.(f);});
      }else{
        commands.push(action(level));
        if(peek())fail('Лишний символ «'+peek()+'»');
      }
    }
    scope=parent;
    return f=>{for(const run of commands)run(f);};
  }
  const run=block(0,0);
  function execute(series:Float64Array[],result:Record<string,number>[]):DrawingSet{
    const frame:Frame={values:[],history:new Map(),bar:0,serial:0,lines:new Map(),labels:new Map(),series,row:{}};
    for(const [index] of history)frame.history.set(index,[]);
    for(let i=0;i<result.length;i++){
      frame.bar=i;frame.row=result[i];run(frame);
      for(const [index,length] of history)frame.history.get(index)![i%length]=frame.values[index]??NaN;
    }
    return {lines:frame.lines,labels:frame.labels};
  }
  return {execute,draws,conditions};
}
