import { translate as uiText, localizedMarkup as uiMarkup, phrase as uiPhrase } from './i18n.ts';
import type { MarketApi } from './model.ts';
import type { SyncTransport } from './sync-model.ts';
import { syncWorkspace } from './sync-client.ts';

export function mountAccountSync(api: MarketApi, drain: () => Promise<void>, transport?: SyncTransport & { createCode?(): Promise<string> }) {
  if (!transport) return;
  const entry = document.createElement('button');
  entry.type = 'button';
  entry.id = 'workspace-account';
  entry.textContent = uiText('Аккаунт');
  document.getElementById('chart-shortcuts-button')?.after(entry);
  const dialog = document.createElement('dialog');
  dialog.className = 'context-name-dialog';
  dialog.setAttribute('aria-labelledby','account-heading');
  dialog.innerHTML = uiMarkup(`
    <h2 id="account-heading">Аккаунт TradingSketch</h2>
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
    if (busy) return;
    busy = true;
    if (options.apply) dialog.querySelector<HTMLButtonElement>('[value=close]')!.disabled = true;
    try {
      await drain();
      const result = await syncWorkspace(api,transport!,localStorage,options);
      lastCheck = result.state;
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
            location.reload();
            return;
          }
          action(uiText('Синхронизировать сейчас'),()=>check());
      }
      if (result.state !== 'signed-out') {
        if (transport!.createCode) action(uiText('Создать код для ПК'),async()=>{
          const code = await transport!.createCode!();
          status(uiPhrase`Одноразовый код для ПК: ${code}`);
        });
        action(uiText('Выйти'),async()=>{ await transport!.logout(); await check(); });
      }
    } catch {
      status(uiText('Синхронизация недоступна. Локальные правки сохранены. Повторим после восстановления связи.'));
      if (!actions.childElementCount) action(uiText('Повторить'),()=>check());
    } finally {
      busy = false;
      dialog.querySelector<HTMLButtonElement>('[value=close]')!.disabled = false;
    }
  }
  dialog.addEventListener('cancel',event=>{ if (busy) event.preventDefault(); });
  dialog.querySelector<HTMLButtonElement>('[value=close]')!.onclick = ()=>dialog.close();
  entry.onclick = () => { dialog.showModal(); void check(); };
  window.addEventListener('online',()=>{ if (lastCheck !== 'signed-out') void check(); });
  window.setInterval(()=>{
    // Keep an active dialog stable while the user is pairing or choosing conflict resolution.
    if (!dialog.open && !reloadRequested && !['signed-out','different-account','unlinked'].includes(lastCheck)) void check();
  },15000);
  void check();
}
