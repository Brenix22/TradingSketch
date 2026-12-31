import type {AlertAPI} from './alerts.ts';
import {syncProfileItems} from './sync-profile-items.mts';
import { translate as uiText, localizedMarkup as uiMarkup, phrase as uiPhrase } from './i18n.ts';
import type { MarketApi } from './model.ts';
import type { SyncTransport } from './sync-model.ts';
import { accountStorage } from './web-profile.ts';
import { syncWorkspace,type LiveDrawings } from './sync-client.ts';

export function mountAccountSync(api: MarketApi, drain: () => Promise<void>, transport?: SyncTransport & { createCode?(): Promise<string> }, uid?:string, alerts?:AlertAPI,live?:LiveDrawings) {
  if (!transport) return;
  const entry = document.createElement('button');
  entry.type = 'button';
  entry.id = 'workspace-account';
  entry.textContent = uiText('Аккаунт');
  if(uid){
    entry.hidden=true;
    document.body.append(entry);
  }else document.getElementById('chart-shortcuts-button')?.after(entry);
  const dialog = document.createElement('dialog');
  dialog.className = 'context-name-dialog';
  dialog.setAttribute('aria-labelledby','account-heading');
  dialog.innerHTML = uiMarkup(`
    <h2 id="account-heading">TradingSketch</h2>
    <p role="status"></p>
    <label hidden>Код для ПК <input type="text" autocomplete="off" spellcheck="false" maxlength="64"></label>
    <div class="sync-actions"></div>
    <footer><button type="button" value="close">Закрыть</button></footer>`);
  document.body.append(dialog);
  const detail = dialog.querySelector('p')!;
  const codeInput = dialog.querySelector('input')!;
  const actions = dialog.querySelector('.sync-actions')!;
  let busy = false;
  let reloadRequested = false;
  let lastCheck = '';
  let timer=0, due=Infinity, idleUntil=0,dirty=false,queued=false;
  let unsubscribe:(()=>void)|undefined;
  function watch(){
    if(!uid || unsubscribe || !transport?.listen || !lastCheck || ['unlinked','signed-out','different-account'].includes(lastCheck))return;
    unsubscribe=transport.listen(()=>schedule(0),()=>{unsubscribe=undefined;});
  }
  const pointers=new Set<number>();
  const canApply=()=>live?.ready()!==false && !document.hidden && !dialog.open && !pointers.size && Date.now()>=idleUntil &&
    !document.querySelector('dialog[open],input:focus,textarea:focus,[contenteditable=true]:focus');
  function schedule(delay=800){
    if(due<=Date.now()+delay)return;
    clearTimeout(timer);
    due=Date.now()+delay;
    timer=window.setTimeout(()=>{due=Infinity;auto()},delay);
  }
  function auto(){
    if(!uid || reloadRequested || !navigator.onLine || ['unlinked','signed-out','different-account'].includes(lastCheck))return;
    if(document.hidden&&!dirty)return;
    if(busy){queued=true;return}
    if(dialog.open){schedule(500);return}
    if(Date.now()<retryAfter){schedule(retryAfter-Date.now()+100);return}
    // A pending download needs an idle editor, not another network poll.
    // Local saves still upload while the user is editing.
    if(lastCheck==='incoming' && !dirty && !canApply()){schedule(250);return}
    dirty=false;
    void check({apply:true,auto:true,canApply});
  }
  let retryAfter=0;
  let failures=0;
  let itemsBusy=false,itemsDirty=false,itemsTimer=0,itemsFailed=false;
  function scheduleItems(delay=850){
    itemsDirty=true;
    clearTimeout(itemsTimer);
    itemsTimer=window.setTimeout(()=>void items(),delay);
  }
  async function items(){
    if(!uid||!alerts||!navigator.onLine||itemsBusy)return;
    const saved=accountStorage(localStorage,uid).getItem('sync-checkpoint');
    if(!saved)return;
    try{if(JSON.parse(saved)?.account!==uid)return;}catch{itemsFailed=true;return;}
    itemsBusy=true;itemsDirty=false;
    try{
      await syncProfileItems(uid,alerts);
      itemsFailed=false;
    }catch{
      itemsFailed=true;
    }finally{
      itemsBusy=false;
      if(itemsDirty)scheduleItems();
    }
  }
  let retries=0;
  function status(message: string) {
    detail.textContent = message;
    entry.title = message;
  }
  function action(label: string, run: () => void | Promise<void>) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => {
      button.disabled = true;
      void Promise.resolve().then(run).catch(error=>status(String(error.message ?? error)))
        .finally(()=>{ button.disabled = false; });
    };
    actions.append(button);
  }

  async function check(options: Parameters<typeof syncWorkspace>[3] = {apply:false}) {
    if (busy || reloadRequested) return;
    let stage='local';
    busy = true;
    if (options.apply) dialog.querySelector<HTMLButtonElement>('[value=close]')!.disabled = true;
    try {
      const pending=uid&&!options.connect&&(!options.auto||!lastCheck)?items():undefined;
      await drain();
      const storage=uid?accountStorage(localStorage,uid):localStorage;
      stage='profile';
      const result = await syncWorkspace(api,transport!,storage,{...options,live,stage:name=>{stage=name}});
      stage='display';
      await pending;
      if(options.connect && result.state==='current')await items();
      failures=0;retryAfter=0;
      lastCheck = result.state;
      watch();
      if(lastCheck!=='retry')retries=0;
      if(uid){
        document.getElementById('web-profile')?.toggleAttribute('data-sync-conflict',lastCheck==='conflict');
        if(options.auto && lastCheck==='incoming')schedule(250);
        if(options.auto && lastCheck==='retry'){
          // A stale remote revision can persist. Cap retries at the regular poll rate.
          const delay=Math.min(45000,250*3**retries++);
          retryAfter=Date.now()+delay;
          schedule(delay);
        }
      }
      actions.replaceChildren();
      codeInput.parentElement!.hidden = true;
      switch (result.state) {
        case 'signed-out':
          status(uiText('Войдите в Google, чтобы синхронизировать рисунки и рабочие пространства.'));
          action(uiText('Войти через Google'),()=>transport!.openLogin());
          if (transport!.claim) {
            codeInput.parentElement!.hidden = false;
            action(uiText('Подключить ПК'),async()=>{
              await transport!.claim!(codeInput.value.trim());
              codeInput.value = '';
              await check();
            });
          }
          break;
        case 'unlinked':
          status(uiPhrase`${result.account.email} · Подключить текущие локальные рисунки и настройки к аккаунту?`);
          action(uiText('Подключить синхронизацию'),()=>check({apply:true,connect:true}));
          break;
        case 'different-account':
          status(uiText('Этот профиль приложения привязан к другому аккаунту. Войдите в исходный аккаунт или используйте отдельный профиль.'));
          break;
        case 'incoming':
          status(uiPhrase`Из облака доступно изменений: ${result.count}. Примените их, когда закончите редактирование графика.`);
          action(uiText('Применить изменения'),()=>check({apply:true}));
          break;
        case 'conflict':
          status(uiPhrase`Одни и те же записи изменены на двух устройствах: ${result.conflicts.length}. Выбор действует только на конфликтующие записи.`);
          action(uiText('Сохранить версии с этого устройства'),()=>check({apply:true,conflict:{side:'local',revision:result.revision}}));
          action(uiText('Сохранить версии из облака'),()=>check({apply:true,conflict:{side:'remote',revision:result.revision}}));
          break;
        case 'retry':
          status(uiText('Данные изменились во время синхронизации. Обновите состояние и повторите.'));
          action(uiText('Повторить'),()=>check());
          break;
        case 'current':
          status(itemsFailed?uiText('Не удалось обновить оповещения и фото. Повторим автоматически.'):uiPhrase`${result.account.email} · Синхронизировано`);
          if (result.reload) {
            reloadRequested = true;
            document.documentElement.setAttribute('data-sync-reload','');
            location.reload();
            return;
          }
          action(uiText('Синхронизировать сейчас'),()=>check());
      }
      if (!uid && result.state !== 'signed-out') {
        if (transport!.createCode) action(uiText('Создать код для ПК'),async()=>{
          const code = await transport!.createCode!();
          status(uiPhrase`Одноразовый код для ПК: ${code}`);
        });
        action(uiText('Выйти'),async()=>{ await transport!.logout(); await check(); });
      }
    } catch (error) {
      if(options.auto)dirty=true;
      const code=(error as {code?:string})?.code;
      const reason=error instanceof Error?error.message:'';
      const name=(error as {name?:string})?.name;
      const kind=name==='QuotaExceededError'?'storage-full':
        reason==='Workspace too large'?'too-large':
        reason==='Workspace changed'?'changed':
        reason==='Workspace unavailable' && !navigator.onLine?'offline':
        reason==='Workspace unavailable'?'unauthenticated':
        name==='SyntaxError'||reason.startsWith('Некорректн')||reason==='Invalid workspace'?'invalid-data':
        typeof code==='string' && ['unauthenticated','permission-denied','unavailable','resource-exhausted','deadline-exceeded','aborted','internal','failed-precondition'].includes(code)?code:
        name && ['SecurityError','InvalidStateError','TypeError','DataError','UnknownError','AbortError'].includes(name)?name:'failed';
      const message=kind==='storage-full'?uiText('Недостаточно места в хранилище браузера.'):
        kind==='permission-denied'?uiText('Облако отклонило доступ к данным.'):
        kind==='unauthenticated'?uiText('Не удалось подтвердить вход в аккаунт.'):
        kind==='resource-exhausted'?uiText('Исчерпана квота облачного сервиса.'):
        kind==='offline'?uiText('Браузер сообщает об отсутствии сети.'):
        kind==='invalid-data'?uiText('Не удалось прочитать формат сохранённых данных.'):
        kind==='too-large'?uiText('Объём данных превышает лимит синхронизации.'):
        kind==='changed'?uiText('Данные изменились во время синхронизации. Обновите состояние и повторите.'):
        uiText('Не удалось завершить синхронизацию.');

      retryAfter=Date.now()+Math.min(900000,10000*2**failures++);
      status(message+' ('+stage+'/'+kind+')');
      if(uid)schedule(retryAfter-Date.now()+100);
      actions.replaceChildren();
      action(uiText('Повторить'),()=>check({apply:options.apply,connect:options.connect}));
    } finally {
      busy = false;
      if(queued){queued=false;schedule(0)}
      dialog.querySelector<HTMLButtonElement>('[value=close]')!.disabled = false;
    }
  }
  dialog.addEventListener('cancel',event=>{ if (busy) event.preventDefault(); });
  dialog.querySelector<HTMLButtonElement>('[value=close]')!.onclick = ()=>dialog.close();
  entry.onclick = () => { dialog.showModal(); void check(); };
  if(uid){
    window.addEventListener('ts-rule-change',()=>scheduleItems());
    window.addEventListener('ts-drawing-saved',()=>{dirty=true;schedule(0)});
    window.addEventListener('ts-series-change',()=>{schedule(0);scheduleItems(600)});
    window.addEventListener('ts-workspace-change',()=>{dirty=true;schedule()});
    window.addEventListener('pointerdown',e=>{pointers.add(e.pointerId);idleUntil=Date.now()+2000},true);
    for(const name of ['pointerup','pointercancel'] as const)window.addEventListener(name,e=>{pointers.delete(e.pointerId);idleUntil=Date.now()+2000},true);
    for(const name of ['keydown','wheel'])window.addEventListener(name,()=>{idleUntil=Date.now()+2000},true);
    window.addEventListener('blur',()=>pointers.clear());
    window.addEventListener('focus',()=>{schedule(0);scheduleItems(350)});
    window.addEventListener('online',()=>{retryAfter=0;schedule(0);scheduleItems(400)});
    window.addEventListener('pagehide',()=>{unsubscribe?.();unsubscribe=undefined});
    window.addEventListener('pageshow',()=>{watch();schedule(0)});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){pointers.clear();if(dirty)auto();if(itemsDirty)void items()}
      else {schedule(0);scheduleItems(200);}
    });
    window.setInterval(()=>{if(!document.hidden&&!dialog.open)auto()},45000);
    window.setInterval(()=>{if(!document.hidden)void items()},30000);
    auto();
    return;
  }
  window.addEventListener('online',()=>{ if (!dialog.open && Date.now()>=retryAfter && lastCheck==='current') void check(); });
  window.setInterval(()=>{
    // Keep an active dialog stable while the user is pairing or choosing conflict resolution.
    if (Date.now()>=retryAfter && !document.hidden && navigator.onLine && !dialog.open && !reloadRequested && !['signed-out','different-account','unlinked'].includes(lastCheck)) void check();
  },15000);
  void check();
}
