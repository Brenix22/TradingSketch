import { translate as uiText } from './i18n.ts';
import type { Indicator } from './indicators.mts';
import type { Interval } from './model.ts';
import {intervalPreset} from './indicator-view.ts';
const icons:Record<string,string>={
  alert:'M5 4 2 7m17-3 3 3M12 5a8 8 0 1 0 0 16M12 8v5l-3 2m9-7v10m-5-5h10',
  add:'M3 19v-5m5 5V9m5 10v-8M2 9l5-5 5 3 6-5m1 9v9m-4-4h8',
  star:'m12 2 3 7 7 .3-5.5 5 2 7-6.5-4-6.5 4 2-7-5.5-5L9 9Z',
  stack:'m2 8 10-5 10 5-10 5zM2 13l10 5 10-5M2 17l10 5 10-5',
  move:'M2 11h20M2 14h20M6 8l6-6 6 6M6 17l6 5 6-5',
  scale:'M5 21V3l-3 4m3-4 3 4M2 18h20l-4-3m4 3-4 3',
  hide:'M2 12Q12 -2 22 12Q12 26 2 12M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 21 21 3',
  delete:'M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15',
  settings:'m7 4-5 8 5 8h10l5-8-5-8Zm2 8a3 3 0 1 0 6 0 3 3 0 1 0-6 0'
};
type Action=()=>void;
type Option=[string,Action?,string?];
type Context={
  name:string;target:Indicator;interval:Interval;separate:boolean;favorite:boolean;
  toggleFavorite?:Action;settings:Action;visibility:Action;source?:Action;info:Action;
  toggle:Action;remove:Action;copy:Action;tree:Action;alert?:Action;
  change:(item:Indicator)=>void;layer:(mode:number)=>void;move:(place:'chart'|'up'|'down')=>void;
};
export function mountIndicatorMenu(){
  const root=document.createElement('div');
  root.id='indicator-menu';root.popover='auto';document.body.append(root);
  let submenu:HTMLElement|undefined,active:HTMLButtonElement|undefined;
  const close=()=>root.hidePopover();
  function open(anchor:HTMLElement,c:Context){
    const item=c.target;
    root.replaceChildren();
    const main=document.createElement('div');main.setAttribute('role','menu');root.append(main);
    function place(panel:HTMLElement,x:number,y:number){
      panel.style.left=Math.max(4,Math.min(innerWidth-panel.offsetWidth-5,x))+'px';
      panel.style.top=Math.max(4,Math.min(innerHeight-panel.offsetHeight-5,y))+'px';
    }
    function hideSub(){
      submenu?.remove();submenu=undefined;active?.removeAttribute('aria-expanded');active=undefined;
    }
    function option(panel:HTMLElement,[label,run,tip]:Option,icon='',children?:Option[]){
      const button=document.createElement('button');
      button.type='button';button.setAttribute('role','menuitem');
      const name=document.createElement('span');name.textContent=label;
      const hint=document.createElement('small');hint.textContent=children?'›':run&&tip?.length&&tip.length<12?tip:'';
      if(panel===main)button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="'+(icons[icon]??'')+'"/></svg>';
      button.append(name,hint);panel.append(button);
      if(!run&&!children){button.disabled=true;button.title=tip??uiText('Недоступно для этого индикатора');}
      const reveal=()=>{
        if(panel!==main||button===active)return;
        hideSub();
        if(!children)return;
        active=button;button.setAttribute('aria-expanded','true');
        submenu=document.createElement('div');submenu.setAttribute('role','menu');
        root.append(submenu);
        for(const entry of children)option(submenu,entry);
        const box=button.getBoundingClientRect();
        place(submenu,box.right+submenu.offsetWidth>innerWidth?box.left-submenu.offsetWidth:box.right-1,box.top-6);
      };
      if(children)button.setAttribute('aria-haspopup','menu');
      button.onpointerenter=reveal;
      button.onclick=()=>{if(run){close();run();}else reveal();};
      return button;
    }
    const add=(label:string,run?:Action,icon='',tip?:string)=>option(main,[label,run,tip],icon);
    const group=(label:string,icon:string,children:Option[])=>option(main,[label],icon,children);
    const rule=()=>main.append(document.createElement('hr'));
    const range=(mode:Parameters<typeof intervalPreset>[1])=>()=>c.change({...item,hidden:false,view:{...item.view,ranges:intervalPreset(c.interval,mode)}});
    add(c.alert?uiText('Оповещение на текущем значении · ')+c.name:uiText('Добавить оповещение для ')+c.name,c.alert,'alert',
      c.alert?'':uiText('Условия индикаторов пока не подключены к оповещениям'));
    add(uiText('Добавить индикатор на ')+c.name,undefined,'add',uiText('Расчёт по другому индикатору пока недоступен'));
    add(c.favorite?uiText('Удалить этот индикатор из Избранного'):uiText('Добавить этот индикатор в Избранное'),c.toggleFavorite,'star',uiText('Сначала сохраните индикатор в библиотеке'));
    rule();
    group(uiText('Порядок слоёв'),'stack',[
      [uiText('Перенести поверх'),()=>c.layer(Infinity)],[uiText('Отправить назад'),()=>c.layer(-Infinity)],
      [uiText('На один слой вперёд'),()=>c.layer(1)],[uiText('На один слой назад'),()=>c.layer(-1)]
    ]);
    group(uiText('Видимость на интервалах'),'',[
      [uiText('Все интервалы'),range('all')],[uiText('Только текущий интервал'),range('only')],
      [uiText('Текущий интервал и выше'),range('above')],[uiText('Текущий интервал и ниже'),range('below')],[uiText('Настроить…'),c.visibility]
    ]);
    group(uiText('Переместить'),'move',[
      [uiText('На панель выше'),()=>c.move('up')],[uiText('На панель ниже'),()=>c.move('down')],
      [uiText('На основной график'),c.separate?()=>c.move('chart'):undefined]
    ]);
    const left=item.view?.side==='left';
    const side=(where:'left'|'right')=>()=>c.change({...item,view:{...item.view,side:where}});
    group(uiText('Закрепить на шкале (сейчас ')+(left?uiText('слева'):uiText('справа'))+')','scale',[
      [(left?'':'✓ ')+uiText('Справа'),side('right')],[(left?'✓ ':'')+uiText('Слева'),side('left')]
    ]);
    rule();
    add(uiText('Об индикаторе…'),c.info);add(uiText('Исходный код'),c.source);
    rule();
    add(uiText('Копировать'),c.copy,'','Ctrl + C');
    add(item.hidden?uiText('Показать'):uiText('Скрыть'),c.toggle,'hide');
    add(uiText('Удалить'),c.remove,'delete','Del');
    rule();add(uiText('Дерево объектов'),c.tree);
    rule();add(uiText('Настройки…'),c.settings,'settings');
    const box=anchor.getBoundingClientRect();
    const legend=anchor.closest('.pane-indicator');
    legend?.classList.add('menu-open');
    root.ontoggle=()=>{if(!root.matches(':popover-open'))legend?.classList.remove('menu-open');};
    root.showPopover();place(main,box.left+4,box.bottom-5);
    main.onscroll=hideSub;
    root.onkeydown=e=>{
      e.stopPropagation();
      const b=e.target as HTMLButtonElement;
      if(e.key==='Escape'){e.preventDefault();close();anchor.focus();}
      if(e.key==='Delete'){close();c.remove();}
      if(e.ctrlKey&&e.code==='KeyC'){e.preventDefault();close();c.copy();}
      if(e.key==='ArrowRight'&&b.hasAttribute('aria-haspopup')){b.click();submenu?.querySelector('button')?.focus();}
      if(e.key==='ArrowLeft'&&active){active.focus();hideSub();}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();
        const list=[...(b.closest('[role=menu]')??main).querySelectorAll<HTMLButtonElement>('button:enabled')];
        list[(list.indexOf(b)+(e.key==='ArrowDown'?1:-1)+list.length)%list.length]?.focus();
      }
    };
    root.tabIndex=-1;root.focus({preventScroll:true});
  }
  window.addEventListener('resize',()=>{if(root.matches(':popover-open'))close();});
  return {open,close};
}
