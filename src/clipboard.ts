export async function copyPrice(value: string): Promise<void> {
  // Copy only the chosen price. The app's renderer has no clipboard-read permission.
  const focus = document.activeElement;
  const field = document.createElement('textarea');
  field.value = value;
  field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(field);
  let copied = false;
  try { field.focus({preventScroll:true}); field.select(); copied = document.execCommand('copy'); }
  finally {
    field.remove();
    if (focus instanceof HTMLElement) focus.focus({preventScroll:true});
  }
  if (!copied) {
    if (!navigator.clipboard) throw new Error('Буфер обмена недоступен.');
    await navigator.clipboard.writeText(value);
  }
}
