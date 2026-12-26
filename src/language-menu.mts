import { appLanguage, languagePreference, translate } from './i18n.ts';

export function mountLanguageMenu(beforeReload: () => Promise<void>) {
  const button = document.querySelector<HTMLButtonElement>('#language-button')!;
  const dialog = document.querySelector<HTMLDialogElement>('#language-settings')!;
  const form = dialog.querySelector('form')!;
  const select = dialog.querySelector('select')!;
  const apply = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const status = dialog.querySelector('p')!;
  button.textContent = appLanguage.toUpperCase();
  button.onclick = () => {
    select.value = appLanguage;
    status.textContent = '';
    dialog.showModal();
  };
  dialog.querySelector<HTMLButtonElement>('[data-language-cancel]')!.onclick = ()=>dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    const next = select.value;
    if (next === appLanguage) { dialog.close(); return; }
    if (next !== 'en' && next !== 'ru') return;
    apply.disabled = true;
    try {
      await beforeReload();
      localStorage.setItem(languagePreference,next);
      location.reload();
    } catch {
      status.textContent = translate('Не удалось изменить язык интерфейса. Повторите попытку.');
      apply.disabled = false;
    }
  };
}
