import { initializeApp } from 'firebase/app';
import { browserPopupRedirectResolver, GoogleAuthProvider, initializeAuth, inMemoryPersistence, signInWithPopup, signOut } from 'firebase/auth';
declare const WEB_AUTH_CONFIG:{apiKey:string;authDomain:string;projectId:string;appId:string};
const config=WEB_AUTH_CONFIG;

const args = new URLSearchParams(location.hash.slice(1));
history.replaceState(null, '', location.pathname);
const port = args.get('port') ?? '';
const state = args.get('state') ?? '';
const ru = (args.get('lang') ?? navigator.language).toLowerCase().startsWith('ru');
const msg = (en: string, russian: string) => ru ? russian : en;
document.documentElement.lang = ru ? 'ru' : 'en';
const title = document.querySelector('h1')!;
const status = document.querySelector('p')!;
const action = document.querySelector('button')!;
title.textContent = msg('Sign in to the desktop app', 'Вход в приложение на ПК');
const expired = msg('Open TradingSketch on this computer and start sign-in again.', 'Открой TradingSketch на этом компьютере и начни вход заново.');
if (location.origin !== 'https://tradingsketch.web.app' || window.top !== window ||
    !/^[1-9]\d{3,4}$/.test(port) || Number(port) < 1024 || Number(port) > 65535 ||
    !/^[a-f0-9]{64}$/.test(state)) {
  status.textContent = expired;
} else {
  const auth = initializeAuth(initializeApp(config, 'desktop-login'), { persistence: inMemoryPersistence });
  const google = new GoogleAuthProvider();
  google.setCustomParameters({ prompt: 'select_account' });
  status.textContent = msg(
    'Continue only if you just started sign-in from TradingSketch on this computer. If prompted, allow access to the local network to return to the app.',
    'Продолжай, только если сам начал вход из TradingSketch на этом ПК. Если браузер запросит доступ к локальной сети, разреши его для связи с приложением.'
  );
  action.textContent = msg('Continue with Google', 'Продолжить с Google');
  action.hidden = false;
  action.onclick = async () => {
    action.disabled = true;
    status.textContent = msg('Choose your Google account in the pop-up.', 'Выбери аккаунт Google во всплывающем окне.');
    let sending = false;
    try {
      const result = await signInWithPopup(auth, google, browserPopupRedirectResolver);
      const idToken = GoogleAuthProvider.credentialFromResult(result)?.idToken;
      if (!idToken) throw new Error('Missing credential');
      sending = true;
      status.textContent = msg('Connecting to TradingSketch…', 'Подключение к TradingSketch…');
      const response = await fetch('http://127.0.0.1:' + port + '/callback', {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state, idToken }),
        signal: AbortSignal.timeout(30000)
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error('Callback failed');
      action.hidden = true;
      title.textContent = msg('Return to TradingSketch', 'Вернись в TradingSketch');
      status.textContent = msg('Check the desktop app to confirm sign-in. You can close this tab.', 'Проверь результат входа в приложении. Эту вкладку можно закрыть.');
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : '';
      if (sending) {
        action.hidden = true;
        status.textContent = msg('Could not reach the app. ', 'Нет связи с приложением. ') + expired;
      } else {
        status.textContent = code === 'auth/popup-blocked'
          ? msg('Allow pop-ups and try again.', 'Разреши всплывающие окна и попробуй ещё раз.')
          : msg('Sign-in was interrupted. Try again.', 'Вход прерван. Попробуй ещё раз.');
        action.disabled = false;
      }
    } finally {
      await signOut(auth).catch(() => {});
    }
  };
}
