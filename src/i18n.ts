import { englishUi } from './ui-en.ts';

export type AppLanguage = 'en' | 'ru';
export const languagePreference = 'market-lens-language';
type ReadStorage = Pick<Storage,'getItem'>;

export function readLanguage(storage?: ReadStorage): AppLanguage {
  try { return (storage ?? globalThis.localStorage)?.getItem(languagePreference)==='ru' ? 'ru' : 'en'; }
  catch { return 'en'; }
}

export let appLanguage = readLanguage();
export let appLocale = appLanguage === 'ru' ? 'ru-RU' : 'en-US';
export function useUiLanguage(language: AppLanguage) {
  appLanguage = language;
  appLocale = language === 'ru' ? 'ru-RU' : 'en-US';
}

export function translate(message: string, language = appLanguage): string {
  if (language === 'ru' || !message) return message;
  const trimmed = message.trim();
  const localized = englishUi.get(trimmed) ?? (/^\d+ пкс$/.test(trimmed) ? trimmed.replace('пкс','px') : undefined);
  return localized === undefined ? message : message.replace(trimmed,()=>localized);
}

export function wording(inRussian: string, inEnglish: string) {
  return appLanguage === 'ru' ? inRussian : inEnglish;
}

export function phrase(strings: TemplateStringsArray, ...values: unknown[]): string {
  const key = strings.reduce((message,part,index)=>message+(index ? '{'+(index-1)+'}' : '')+part,'');
  return translate(key).replace(/\{(\d+)\}/g,(_match,index)=>String(values[Number(index)] ?? ''));
}

const diagnosticPatterns = [...englishUi].filter(([key])=>/\{\d+\}/.test(key))
  .map(([source,target])=>{
    const indexes: number[] = [];
    const escape = (literal:string) => literal.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    let pattern = '^', end = 0;
    for (const match of source.matchAll(/\{(\d+)\}/g)) {
      pattern += escape(source.slice(end,match.index))+'(.+?)';
      indexes.push(Number(match[1]));
      end = match.index+match[0].length;
    }
    return {match:new RegExp(pattern+escape(source.slice(end))+'$'),target,indexes};
  });

/** Translate known diagnostics from the worker or Electron IPC. Leave unknown text intact. */
export function translateDiagnostic(message: string, language = appLanguage): string {
  if (language === 'ru') return message;
  const exact = englishUi.get(message);
  if (exact !== undefined) return exact;
  for (const pattern of diagnosticPatterns) {
    const result = pattern.match.exec(message);
    if (!result) continue;
    const values = new Map(pattern.indexes.map((index,i)=>[index,translateDiagnosticPart(result[i+1])]));
    return pattern.target.replace(/\{(\d+)\}/g,(_match,index)=>values.get(Number(index)) ?? '');
  }
  return message;
}

function translateDiagnosticPart(value:string) {
  return englishUi.get(value) ?? value.replace(/^(\d+) (мин|ч|дн\.|нед\.)$/,(_,count,unit)=>
    String(count)+({мин:'m',ч:'h','дн.':'d','нед.':'w'} as Record<string,string>)[unit]);
}

const localizedAttributes = ['title','aria-label','placeholder','alt'] as const;
export function translateMarkup(root: ParentNode & Node) {
  if (appLanguage === 'ru') return;
  for (const option of root.querySelectorAll('option:not([value])')) {
    if (option instanceof HTMLOptionElement) option.setAttribute('value',option.value);
  }
  const clearText = (node: Text) => { node.data = translate(node.data); };
  const walk = document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{
    acceptNode:node=>node.parentElement?.closest('style,script,textarea,code,[translate=no]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  });
  let node: Node | null;
  while ((node=walk.nextNode())) clearText(node as Text);
  for (const element of root.querySelectorAll('[title],[aria-label],[placeholder],[alt]')) {
    if (element.closest('[translate=no]')) continue;
    for (const name of localizedAttributes) {
      const original = element.getAttribute(name);
      if (original !== null) element.setAttribute(name,translate(original));
    }
  }
}

// Use only with application-owned HTML. User content is appended as text by its caller.
export function localizedMarkup(html: string): string {
  if (appLanguage === 'ru') return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  translateMarkup(template.content);
  return template.innerHTML;
}
