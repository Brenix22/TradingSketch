export function mountCompactHeader(headerLayout?: (compact: () => void) => void) {
  const header = document.querySelector<HTMLElement>('.app-header')!;
  const menu = document.getElementById('header-menu')!;
  const more = document.getElementById('header-more')!;
  const sidebar = document.getElementById('sidebar-toggle')!;
  const chartTools = header.querySelector('.chart-toolbar')!;
  const options = header.querySelector('.chart-options')!;
  const history = header.querySelector('.chart-history-actions')!;
  const upload = document.getElementById('import')!;
  const quote = header.querySelector('.quote')!;
  const instrument = header.querySelector('.instrument')!;
  const compact = matchMedia('(max-width: 1100px)');
  const phone = matchMedia(headerLayout ? '(max-width: 599px)' : '(max-width: 510px)');
  function layout() {
    menu.hidePopover();
    more.hidden = !compact.matches;
    if (compact.matches) menu.append(options, upload);
    else { chartTools.append(options); sidebar.before(upload); }
    if (phone.matches) menu.append(history);
    else chartTools.append(history);
    if (phone.matches) menu.prepend(quote);
    else instrument.append(quote);
  }
  if (!headerLayout) {
    compact.addEventListener('change', layout);
    phone.addEventListener('change', layout);
  }
  menu.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('#latest, #average, #import')) {
      menu.hidePopover();
      more.focus();
    }
  });
  document.addEventListener('close', event => {
    if (compact.matches && event.target instanceof HTMLDialogElement &&
        !document.querySelector('dialog[open]') && (menu.contains(document.activeElement) || document.activeElement === document.body)) {
      more.focus();
    }
  }, true);
  if (headerLayout) headerLayout(layout);
  else layout();
}
