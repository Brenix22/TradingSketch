import { appLanguage,translateDiagnostic, type AppLanguage } from './i18n.ts';

const messages: Readonly<Record<string, string>> = {
  "Unknown timeframe.": "Неизвестный интервал.",
  "Unknown instrument.": "Неизвестный инструмент.",
  "Invalid history boundary.": "Некорректная граница исторических данных.",
  "Binance Futures returned no candles. Showing any available cache.": "Binance Futures не вернула свечи. Отображаются ранее загруженные данные, если они есть.",
  "Choose Binance Futures to download history.": "Чтобы скачать историю, выберите Binance Futures.",
  "History is already downloading.": "История уже загружается.",
  "Binance Futures history has a gap. Retry from the same range.": "В истории Binance Futures есть пропуск. Повторите запрос за тот же период.",
  "Binance Futures history is incomplete at this boundary. Retry to resume.": "История Binance Futures в этом месте неполная. Повторите запрос, чтобы продолжить загрузку.",
  "Invalid drawing.": "Некорректный рисунок.",
  "Invalid drawing style.": "Некорректные настройки оформления рисунка.",
  "Position settings are required.": "Укажите параметры позиции.",
  "Position levels must align with the instrument tick and time span.": "Проверьте шаг цены и временные границы позиции.",
  "Position settings require a Long Position or Short Position drawing.": "Эти параметры применяются только к рисункам «Длинная позиция» и «Короткая позиция».",
  "Binance Futures returned no candles. Showing last available data.": "Binance Futures не вернула свечи. Отображаются последние доступные данные.",
  "Binance Futures returned an incomplete live span. Showing last available data.": "Binance Futures вернула неполный ряд свечей. Отображаются последние доступные данные.",
  "Choose a CSV smaller than 100 MB.": "Выберите CSV-файл размером менее 100 МБ.",
  "Invalid drawing ID.": "Некорректный идентификатор рисунка.",
  "Invalid drawing batch.": "Некорректное групповое изменение рисунков.",
  "The local data worker is unavailable. Restart TradingSketch.": "Локальный модуль данных недоступен. Перезапустите TradingSketch.",
  "The local data worker stopped. Restart TradingSketch.": "Локальный модуль данных остановлен. Перезапустите TradingSketch.",
  "Invalid window.": "Недопустимое окно приложения.",
  "Invalid timestamp": "Некорректная дата или время",
  "Expected six OHLCV fields": "Ожидаются шесть полей: время, открытие, максимум, минимум, закрытие и объём",
  "Invalid OHLCV values": "Некорректные цены или объём свечи",
  "The first six CSV columns must be timestamp, open, high, low, close, volume.": "Первые шесть столбцов CSV должны иметь заголовки timestamp, open, high, low, close, volume.",
  "The CSV contains no candles.": "В CSV-файле нет свечей.",
  "Binance Futures rate limit reached. Try again later.": "Достигнут лимит запросов Binance Futures. Повторите попытку позже.",
  "Binance Futures is unreachable. Cached candles are available where previously loaded.": "Нет связи с Binance Futures. Доступны ранее загруженные свечи.",
  "Binance Futures returned unexpected candles.": "Binance Futures вернула свечи в неизвестном формате.",
  "Binance Futures returned a candle outside the requested UTC boundaries.": "Binance Futures вернула свечу за пределами запрошенного интервала UTC.",
  "Binance Futures returned conflicting candles for the same open time.": "Binance Futures вернула противоречивые данные свечей с одинаковым временем открытия.",
  "Value is too large for this instrument increment.": "Значение слишком велико для шага данного инструмента.",
  "A position needs four chart handles.": "Для позиции нужны четыре опорные точки.",
  "The position end must be after its start.": "Конец позиции должен быть позже её начала.",
  "Instrument price increment must be positive.": "Шаг цены инструмента должен быть больше нуля.",
  "Entry, stop and target prices must be positive.": "Цены входа, стопа и цели должны быть больше нуля.",
  "Prices must be at least one instrument tick.": "Цена должна составлять не менее одного шага цены.",
  "The stop price must be below entry.": "Стоп должен быть ниже цены входа.",
  "The stop price must be above entry.": "Стоп должен быть выше цены входа.",
  "The target price must be below entry.": "Цель должна быть ниже цены входа.",
  "The target price must be above entry.": "Цель должна быть выше цены входа.",
  "Instrument quantity increment and multiplier must be positive.": "Шаг количества и множитель инструмента должны быть больше нуля.",
  "Account balance must be positive.": "Баланс счёта должен быть больше нуля.",
  "Choose percentage or fixed risk.": "Выберите риск в процентах или фиксированную сумму.",
  "Risk percent must be greater than 0 and at most 100.": "Риск в процентах должен быть больше 0 и не превышать 100.",
  "Fixed risk amount must be positive.": "Фиксированная сумма риска должна быть больше нуля.",
  "Choose manual or risk-based sizing.": "Выберите ручной расчёт объёма или расчёт по риску.",
  "Manual quantity must be positive.": "Количество должно быть больше нуля.",
  "Fee percent per fill must be between 0 and 100.": "Комиссия за исполнение должна быть от 0 до 100 %.",
  "Calculated size is below the instrument quantity increment.": "Расчётный объём меньше минимального шага количества.",
  "The position estimates exceed the supported numeric range.": "Расчётные параметры позиции превышают допустимый диапазон.",
};

/** Translate service diagnostics at the presentation boundary, preserving tickers and CSV column names. */
export function marketError(raw: string, language: AppLanguage = 'ru'): string {
  const http=/^(Binance Spot|Binance Futures|Bybit Spot|OKX Spot)(?: returned|:) HTTP (\d{3})\b/.exec(raw);
  if(http){
    const denied=http[2]==='403'||http[2]==='451';
    return http[1]+' · HTTP '+http[2]+(denied?(language==='ru'?' · Биржа отклонила запрос с этой сети.':' · The exchange denied this request from your network.'):'');
  }
  return translateDiagnostic(russianMarketError(raw),language);
}
export const displayedMarketError = (raw:string) => marketError(raw,appLanguage);

function russianMarketError(raw: string): string {
  const message = raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  if (Object.hasOwn(messages, message)) return messages[message];
  let match = /^CSV lines (\d+) and (\d+) have conflicting OHLCV for (\S+)\.$/.exec(message);
  if (match) return `В строках ${match[1]} и ${match[2]} CSV указаны разные значения для свечи ${match[3]}. Оставьте одну верную запись и повторите импорт.`;
  match = /^CSV line (\d+): (.+)\.$/.exec(message);
  if (match) return `Строка ${match[1]} CSV: ${marketError(match[2])}.`;
  match = /^A timestamp falls outside the UTC (\w+) candle boundaries\./.exec(message);
  if (match) return `Время свечи не совпадает с границей интервала ${formatInterval(match[1])} по UTC. Выберите интервал файла и повторите попытку.`;
  match = /^The file may use a different timeframe from (\w+)\./.exec(message);
  if (match) return `Интервал файла может отличаться от ${formatInterval(match[1])}. Выберите интервал файла и повторите попытку.`;
  match = /^Omitted (\d+) incomplete (\w+) candles? from CSV history\./.exec(message);
  if (match) return `Неполных свечей пропущено: ${match[1]}. Добавьте недостающие свечи или импортируйте полный файл с интервалом ${formatInterval(match[2])}.`;
  match = /^Binance Futures returned HTTP (\d+) for (\w+)\.$/.exec(message);
  if (match) return `Binance Futures вернула ошибку HTTP ${match[1]} для ${match[2]}.`;
  match = /^Binance Futures returned an (unexpected|incomplete) quote for (\w+)\.$/.exec(message);
  if (match) return match[1] === 'incomplete'
    ? `Binance Futures вернула неполную котировку для ${match[2]}.`
    : `Binance Futures вернула котировку ${match[2]} в неизвестном формате.`;
  if (message.startsWith('ENOENT:')) return 'Файл не найден. Проверьте путь к файлу.';
  if (/^(?:EACCES|EPERM):/.test(message)) return 'Доступ к файлу запрещён. Проверьте права доступа.';
  if (/^ENOSPC:|database or disk is full/i.test(message)) return 'Недостаточно свободного места на диске.';
  if (/database is locked/i.test(message)) return 'База данных занята. Повторите попытку.';
  if (/[А-Яа-яЁё]/.test(message)) return message;
  console.error(raw);
  return 'Не удалось выполнить операцию. Подробности записаны в журнал приложения.';
}

export function formatInterval(value: string, language:AppLanguage='ru'): string {
  if (language==='en') return value;
  const units: Record<string, string> = { m: 'мин', h: 'ч', d: 'дн.', w: 'нед.' };
  return value.replace(/^(\d+)([mhdw])$/, (_, count: string, unit: string) => `${count} ${units[unit]}`);
}

