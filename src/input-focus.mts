// A touch opening a menu is not a request to type. Keep keyboard navigation
// on desktop and let the next direct tap focus the desired field on mobile.
export function touchWeb() {
  return document.documentElement.hasAttribute('data-web') && matchMedia('(pointer:coarse)').matches;
}

export function openDialog(dialog:HTMLDialogElement) {
  if (!touchWeb()) return dialog.showModal();
  // showModal can focus the first field before any later focus() call.
  const initial=dialog.autofocus;
  const fields=Array.from(dialog.querySelectorAll<HTMLElement>('[autofocus]'));
  fields.forEach(field=>field.autofocus=false);
  dialog.autofocus=true;
  try { dialog.showModal(); }
  finally {
    dialog.autofocus=initial;
    fields.forEach(field=>field.autofocus=true);
  }
}
