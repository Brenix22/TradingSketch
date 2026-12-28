import { translate as uiText, localizedMarkup as uiMarkup, phrase as uiPhrase } from './i18n.ts';
import type { MarketApi } from './model.ts';
import type { SyncTransport } from './sync-model.ts';
import { accountStorage } from './web-profile.ts';
import { syncWorkspace } from './sync-client.ts';

export function mountAccountSync(api: MarketApi, drain: () => Promise<void>, transport?: SyncTransport & { createCode?(): Promise<string> }, uid?:string) {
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
  let timer=0, idleUntil=0,dirty=false;
  const pointers=new Set<number>();
  const canApply=()=>!document.hidden && !dialog.open && !pointers.size && Date.now()>=idleUntil &&
    !document.querySelector('dialog[open],input:focus,textarea:focus,[contenteditable=true]:focus');
  function schedule(delay=1600){
    clearTimeout(timer);
    timer=window.setTimeout(auto,delay);
  }
  function auto(){
    if(!uid || reloadRequested || !navigator.onLine || ['unlinked','signed-out','different-account'].includes(lastCheck))return;
    if(document.hidden&&!dirty)return;
    if(busy||dialog.open){schedule(2000);return}
    if(Date.now()<retryAfter){schedule(retryAfter-Date.now()+100);return}
    // A pending download needs an idle editor, not another network poll.
    // Local saves still upload while the user is editing.
    if(lastCheck==='incoming' && !dirty && !canApply()){schedule(2000);return}
    dirty=false;
    void check({apply:true,auto:true,canApply});
  }
  let retryAfter=0;
  let failures=0;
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
    busy = true;
    if (options.apply) dialog.querySelector<HTMLButtonElement>('[value=close]')!.disabled = true;
    try {
      await drain();
      const result = await syncWorkspace(api,transport!,uid?accountStorage(localStorage,uid):localStorage,options);
      failures=0;retryAfter=0;
      lastCheck = result.state;
      if(lastCheck!=='retry')retries=0;
      if(uid){
        document.getElementById('web-profile')?.toggleAttribute('data-sync-conflict',lastCheck==='conflict');
        if(options.auto && lastCheck==='incoming')schedule(2000);
        if(options.auto && lastCheck==='retry'){
          // A stale remote revision can persist. Cap retries at the regular poll rate.
          const delay=Math.min(90000,5000*3**retries++);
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
          status(uiPhrase`${result.account.email} · Синхронизировано`);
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
    } catch {
      if(options.auto)dirty=true;
      retryAfter=Date.now()+Math.min(900000,90000*2**failures++);
      status(uiText('Синхронизация недоступна. Локальные правки сохранены. Повторим после восстановления связи.'));
      actions.replaceChildren();
      action(uiText('Повторить'),()=>check());
    } finally {
      busy = false;
      dialog.querySelector<HTMLButtonElement>('[value=close]')!.disabled = false;
    }
  }
  dialog.addEventListener('cancel',event=>{ if (busy) event.preventDefault(); });
  dialog.querySelector<HTMLButtonElement>('[value=close]')!.onclick = ()=>dialog.close();
  entry.onclick = () => { dialog.showModal(); void check(); };
  if(uid){
    window.addEventListener('ts-workspace-change',()=>{dirty=true;schedule()});
    window.addEventListener('pointerdown',e=>{pointers.add(e.pointerId);idleUntil=Date.now()+2000},true);
    for(const name of ['pointerup','pointercancel'] as const)window.addEventListener(name,e=>{pointers.delete(e.pointerId);idleUntil=Date.now()+2000},true);
    for(const name of ['keydown','wheel'])window.addEventListener(name,()=>{idleUntil=Date.now()+2000},true);
    window.addEventListener('blur',()=>pointers.clear());
    window.addEventListener('focus',()=>schedule(500));
    window.addEventListener('online',()=>schedule(1200));
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){pointers.clear();if(dirty)auto()}
      else schedule(400);
    });
    window.setInterval(()=>{if(!document.hidden&&!dialog.open)auto()},90000);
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
