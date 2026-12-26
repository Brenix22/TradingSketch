const months = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
const englishMonths = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dates = new Map<string, Intl.DateTimeFormat>();

function dateParts(timestamp: number, timeZone: string, locale: string) {
  const key = locale+':'+timeZone;
  let formatter = dates.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      timeZone, weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    dates.set(key, formatter);
  }
  return new Map(formatter.formatToParts(timestamp).map(({ type, value }) => [type, value]));
}

export function crosshairDate(timestamp: number, timeZone: string, showTime: boolean, locale='ru-RU'): string {
  const parts = dateParts(timestamp, timeZone,locale);
  const month = (locale.startsWith('ru') ? months : englishMonths)[Number(parts.get('month')) - 1];
  const date = `${parts.get('weekday')} ${parts.get('day')} ${month} '${parts.get('year')}`;
  return showTime ? `${date} ${parts.get('hour')}:${parts.get('minute')}` : date;
}

export function chartAxisDate(timestamp: number, timeZone: string, template: string, locale='ru-RU'): string | undefined {
  if (!['MM-DD', 'MM-DD HH:mm', 'YYYY-MM', 'YYYY-MM-DD'].includes(template)) return undefined;
  const parts = dateParts(timestamp, timeZone,locale);
  const month = (locale.startsWith('ru') ? months : englishMonths)[Number(parts.get('month')) - 1];
  const day = Number(parts.get('day'));
  if (template === 'YYYY-MM') return month;
  if (template === 'MM-DD HH:mm') return `${day} ${month} ${parts.get('hour')}:${parts.get('minute')}`;
  return String(day);
}
