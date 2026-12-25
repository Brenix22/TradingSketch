import { marketError } from './market-errors.ts';
import type { DrawingCloseApi } from './model.ts';

type Recovery = { message: string; decide: (retry: boolean) => void };

export function mountDrawingSaves(status: HTMLElement, closeApi: DrawingCloseApi, report: (error: unknown) => void) {
  const dialog = document.createElement('dialog');
  dialog.id = 'drawing-save-dialog';
  dialog.className = 'context-name-dialog drawing-save-dialog';
  dialog.setAttribute('aria-labelledby', 'drawing-save-heading');
  dialog.innerHTML = `
    <h2 id="drawing-save-heading"></h2>
    <p role="status"></p>
    <footer>
      <button type="button" value="keep-open">Продолжить работу</button>
      <button type="button" value="discard">Отменить изменение</button>
      <button type="button" value="retry" class="dialog-save">Повторить</button>
    </footer>`;
  document.body.append(dialog);
  const heading = dialog.querySelector('h2')!;
  const detail = dialog.querySelector('p')!;
  const keepOpen = dialog.querySelector<HTMLButtonElement>('[value=keep-open]')!;
  const discard = dialog.querySelector<HTMLButtonElement>('[value=discard]')!;
  const retry = dialog.querySelector<HTMLButtonElement>('[value=retry]')!;
  let recovery: Recovery | undefined;
  let closeAttempt: object | undefined;

  function renderDialog(): void {
    if (!closeAttempt && !recovery) {
      if (dialog.open) dialog.close();
      return;
    }
    heading.textContent = recovery ? 'Не удалось сохранить рисунки' : 'Сохранение рисунков';
    detail.textContent = recovery?.message ?? 'Дождитесь сохранения изменений. После этого Market Lens закроется.';
    keepOpen.hidden = !closeAttempt;
    retry.hidden = discard.hidden = !recovery;
    if (!dialog.open) dialog.showModal();
    if (recovery) retry.focus();
  }

  function setStatus(message: string): void {
    status.hidden = false;
    status.textContent = message;
  }

  function settleRecovery(again: boolean): void {
    const failed = recovery;
    recovery = undefined;
    renderDialog();
    if (closeAttempt) keepOpen.focus();
    failed?.decide(again);
  }
  retry.onclick = () => settleRecovery(true);
  discard.onclick = () => settleRecovery(false);
  function keepWindowOpen(): void {
    if (!closeAttempt) return;
    closeAttempt = undefined;
    renderDialog();
    void closeApi.respond(false).catch(report);
  }
  keepOpen.onclick = keepWindowOpen;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    keepWindowOpen();
  });

  return {
    async persist(write: () => Promise<void>): Promise<void> {
      for (;;) {
        setStatus('Рисунки сохраняются…');
        try {
          await write();
          setStatus('Рисунки сохранены');
          return;
        } catch (error) {
          setStatus('Изменение не сохранено');
          const again = await new Promise<boolean>(decide => {
            recovery = { message: marketError((error as Error).message), decide };
            renderDialog();
          });
          if (!again) {
            setStatus('Изменение отменено');
            throw error;
          }
        }
      }
    },
    watch(drain: () => Promise<void>): Promise<void> {
      return closeApi.watch(() => {
        const attempt = closeAttempt = {};
        renderDialog();
        void drain().then(() => {
          if (closeAttempt !== attempt) return;
          keepOpen.disabled = true;
          return closeApi.respond(true);
        }).catch(error => {
          keepOpen.disabled = false;
          if (closeAttempt === attempt) keepWindowOpen();
          report(error);
        });
      });
    }
  };
}
