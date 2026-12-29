import { openDialog, touchWeb } from './input-focus.mts';
import { SOURCE_LABELS } from './localized-market.mts';
import { translate as uiText, phrase as uiPhrase, appLocale, localizedMarkup as uiMarkup } from './i18n.ts';
import { preferences } from './preferences.ts';
import { positionSpec } from './position.ts';
import {  instrumentParts, type Bar, type Instrument } from './model.ts';

type Side = 'buy' | 'sell';
type OrderKind = 'limit' | 'stop';
type OrderStatus = 'pending' | 'triggered' | 'canceled';
type Terms = {side:Side; kind:OrderKind};
type Trigger = {source:'live' | 'recovered'; timestamp:number; price:number};
type PriceBar = Pick<Bar, 'close' | 'timestamp'>;
type Gap = {from:number; to:number; kind:'quotes' | 'candles'};
type FeedState = {verified?:number; interrupted?:number; gaps:Gap[]};
type PaperOrder = Terms & {
  id:string; instrument:Instrument; price:number; quantity:number; status:OrderStatus;
  createdAt?:number; trigger?:Trigger;
};
const store = 'paper-orders-v1';
const format = new Intl.NumberFormat(appLocale,{maximumFractionDigits:8});
const triggerTime = new Intl.DateTimeFormat(appLocale,{dateStyle:'short',timeStyle:'medium',timeZone:'UTC'});
const utc = (timestamp: number) => `${triggerTime.format(timestamp)} UTC`;
const triggerRule = 'Симулятор проверяет новые котировки активного инструмента и цены закрытия свечей, восстановленных после разрыва. Свеча учитывается, если она закрылась после создания заявки. Для заявок без даты создания используются только новые котировки.';
const validTime = (time: unknown): time is number => typeof time === 'number' && Number.isSafeInteger(time) && time > 0 && time <= 8.64e15;

export function paperOrderTerms(price: number, market: number): Terms[] {
  if (![price,market].every(value => Number.isFinite(value) && value > 0)) return [];
  return price < market ? [{side:'buy',kind:'limit'},{side:'sell',kind:'stop'}]
    : price > market ? [{side:'sell',kind:'limit'},{side:'buy',kind:'stop'}]
    : [{side:'buy',kind:'limit'},{side:'sell',kind:'limit'}];
}

export function paperOrderTriggered(order: Terms & {price:number}, market: number): boolean {
  if (!Number.isFinite(market) || market <= 0) return false;
  return (order.side === 'buy') === (order.kind === 'limit') ? market <= order.price : market >= order.price;
}

const orderName = ({side,kind}: Terms) => `${side === 'buy' ? uiText('Купить') : uiText('Продать')} · ${kind === 'limit' ? uiText('Лимит') : uiText('Стоп')}`;

function load(): PaperOrder[] {
  try {
    const records: unknown = JSON.parse(preferences.getItem(store) ?? '[]');
    if (!Array.isArray(records)) return [];
    return records.filter(order => {
      if (!order || typeof order.id !== 'string' || !['buy','sell'].includes(order.side) || !['limit','stop'].includes(order.kind) ||
          !['pending','triggered','canceled'].includes(order.status) || ![order.price,order.quantity].every(value => Number.isFinite(value) && value > 0)) return false;
      try { instrumentParts(order.instrument); return true; } catch { return false; }
    });
  } catch { return []; }
}

export function mountPaperOrders(instrument: () => Instrument) {
  let records = load();
  const feeds = new Map<Instrument, FeedState>();
  const save = (next: PaperOrder[]) => { preferences.setItem(store,JSON.stringify(next)); records = next; };
  const ticket = document.createElement('dialog');
  ticket.id = 'paper-order-ticket';
  ticket.className = 'context-name-dialog';
  ticket.setAttribute('aria-labelledby','paper-ticket-title');
  ticket.innerHTML = uiMarkup(`<form><h2 id="paper-ticket-title">Бумажная заявка</h2><p id="paper-ticket-terms"></p><p>${triggerRule}</p><label>Количество<input type="number" required></label><footer><button type="button">Отмена</button><button class="dialog-save" type="submit">Создать заявку</button></footer></form>`);
  const quantity = ticket.querySelector('input')!;
  ticket.querySelector('button')!.onclick = () => ticket.close();
  const journal = document.createElement('dialog');
  journal.id = 'paper-order-journal';
  journal.className = 'chart-data-dialog';
  journal.setAttribute('aria-labelledby','paper-journal-title');
  journal.innerHTML = uiMarkup(`<header><h2 id="paper-journal-title">Бумажные заявки</h2><button type="button" aria-label="Закрыть журнал">×</button></header><p>${triggerRule}</p>
    <p id="paper-order-feed"></p><details id="paper-order-gaps" hidden><summary>Непроверенные интервалы за этот сеанс</summary><ul></ul></details>
    <div class="chart-data-table" tabindex="0" aria-label="Список бумажных заявок"><table><thead><tr><th>Инструмент</th><th>Заявка</th><th>Цена</th><th>Кол-во</th><th>Статус</th><th></th></tr></thead><tbody></tbody></table></div>`);
  journal.querySelector('button')!.onclick = () => journal.close();
  document.body.append(ticket,journal);
  const feedLabel = journal.querySelector('#paper-order-feed')!;
  const gapDetails = journal.querySelector('details')!;
  const gapHeading = gapDetails.querySelector('summary')!;
  const gapList = gapDetails.querySelector('ul')!;

  function feedState(current: Instrument): FeedState {
    let feed = feeds.get(current);
    if (!feed) feeds.set(current,feed = {gaps:[]});
    return feed;
  }

  function renderFeed(current: Instrument, showGaps = false): void {
    if (!journal.open || instrument() !== current) return;
    const feed = feeds.get(current);
    const [source,symbol] = instrumentParts(current);
    const stamp = feed?.verified === undefined ? uiText('нет данных за этот сеанс') : utc(feed.verified);
    const warning = feed?.interrupted === undefined ? '' : uiText(' · Связь прервана, новые котировки не проверены');
    feedLabel.textContent = uiPhrase`${symbol} · ${SOURCE_LABELS[source]} · Последняя проверенная котировка · ${stamp}${warning}`;
    if (!showGaps) return;
    const gaps = feed?.gaps ?? [];
    gapDetails.hidden = !gaps.length;
    gapHeading.textContent = uiPhrase`Непроверенные интервалы за этот сеанс (${gaps.length})`;
    gapList.replaceChildren(...gaps.map(gap => {
      const item = document.createElement('li');
      const reason = gap.kind === 'candles' ? uiText('Свечи недоступны') : uiText('Котировки за время разрыва не проверены');
      item.textContent = uiPhrase`${reason} · с ${utc(gap.from)} до ${utc(gap.to)}`;
      return item;
    }));
  }

  function recordGap(feed: FeedState, from: number, to: number, kind: Gap['kind']): void {
    if (to <= from) return;
    feed.gaps.unshift({from,to,kind});
    if (feed.gaps.length > 10) feed.gaps.pop();
  }

  function verify(current: Instrument, feed = feedState(current), checkedHistory = false): number {
    const now = Date.now();
    if (feed.interrupted !== undefined && !checkedHistory) recordGap(feed,feed.interrupted,now,'quotes');
    const showGaps = checkedHistory || feed.interrupted !== undefined;
    feed.interrupted = undefined;
    feed.verified = now;
    renderFeed(current,showGaps);
    return now;
  }

  function renderJournal() {
    const body = journal.querySelector('tbody')!;
    body.replaceChildren();
    if (!records.length) body.insertRow().insertCell().textContent = uiText('Нет бумажных заявок.');
    for (const order of [...records].reverse()) {
      const row = body.insertRow();
      const status = {pending:uiText('Ожидает'),triggered:uiText('Сработала'),canceled:uiText('Отменена')}[order.status];
      const [source,symbol] = instrumentParts(order.instrument);
      const feed = SOURCE_LABELS[source];
      for (const value of [`${symbol} · ${feed}`,orderName(order),format.format(order.price),format.format(order.quantity)]) {
        row.insertCell().textContent = value;
      }
      const state = row.insertCell();
      state.textContent = status;
      const trigger = order.trigger;
      if (order.status === 'triggered' && trigger && (trigger.source === 'live' || trigger.source === 'recovered') &&
          validTime(trigger.timestamp) && Number.isFinite(trigger.price)) {
        const detail = document.createElement('small');
        detail.className = 'paper-order-trigger';
        const source = trigger.source === 'recovered' ? uiText('Восстановленное закрытие') : uiText('Новая котировка');
        detail.textContent = `${source} · ${format.format(trigger.price)} · ${utc(trigger.timestamp)}`;
        state.append(detail);
      }
      const action = row.insertCell();
      if (order.status === 'pending') {
        const cancel = document.createElement('button');
        cancel.type = 'button'; cancel.textContent = uiText('Отменить');
        cancel.onclick = () => {
          save(records.map(item => item.id === order.id && item.status === 'pending' ? {...item,status:'canceled'} : item));
          renderJournal();
          journal.querySelector('button')?.focus();
        };
        action.append(cancel);
      }
    }
  }

  function openJournal(): void {
    renderJournal();
    if (!journal.open) openDialog(journal);
    renderFeed(instrument(),true);
  }

  function openTicket(terms: Terms, price: number) {
    const current = instrument();
    const step = positionSpec(current).quantityStep;
    quantity.min = quantity.step = String(step);
    quantity.value = String(Math.max(1,step));
    ticket.querySelector('#paper-ticket-terms')!.textContent = `${instrumentParts(current)[1]} · ${orderName(terms)} · ${format.format(price)}`;
    ticket.querySelector('form')!.onsubmit = event => {
      event.preventDefault();
      const size = quantity.valueAsNumber;
      if (!Number.isFinite(size) || size < step) return;
      save([...records,{...terms,id:crypto.randomUUID(),instrument:current,price,quantity:size,status:'pending',createdAt:Date.now()}]);
      ticket.close();
      openJournal();
    };
    openDialog(ticket); if (!touchWeb()) quantity.select();
  }

  return {
    openTicket,
    choices(price: number, market: number) {
      return paperOrderTerms(price,market).map(terms => ({label:`${orderName(terms)} ${format.format(price)}`,run:() => openTicket(terms,price)}));
    },
    open: openJournal,
    verify(current: Instrument) { verify(current); },
    interrupt(current: Instrument) {
      const feed = feedState(current);
      feed.interrupted ??= feed.verified ?? Date.now();
      renderFeed(current);
    },
    update(current: Instrument, latest: PriceBar, previous: PriceBar | undefined, history: readonly PriceBar[], shift:(start:number,count:number)=>number) {
      const feed = feedState(current);
      const recovered = history.filter(bar => bar.timestamp >= (previous?.timestamp ?? 0) && bar.timestamp < latest.timestamp)
        .map<Trigger>(bar => ({source:'recovered',timestamp:shift(bar.timestamp,1),price:bar.close}))
        .sort((a,b) => a.timestamp - b.timestamp);
      const nextBucket = shift(previous?.timestamp ?? latest.timestamp,1);
      let expected = nextBucket;
      for (const quote of recovered) {
        if (quote.timestamp <= expected) continue;
        recordGap(feed,expected,shift(quote.timestamp,-1),'candles');
        expected = quote.timestamp;
      }
      recordGap(feed,expected,latest.timestamp,'candles');
      const verified = verify(current,feed,recovered.length > 0 || nextBucket < latest.timestamp);
      const newQuote = !previous || latest.timestamp > previous.timestamp || latest.close !== previous.close;
      if (!recovered.length && !newQuote) return;
      const live: Trigger | undefined = newQuote ? {source:'live',timestamp:verified,price:latest.close} : undefined;
      let changed = false;
      const next = records.map(order => {
        if (order.instrument !== current || order.status !== 'pending') return order;
        const createdAt = order.createdAt;
        // A historical close qualifies only if the order already existed at that candle boundary.
        const first = validTime(createdAt) ? recovered.find(quote => quote.timestamp > createdAt && paperOrderTriggered(order,quote.price)) : undefined;
        const trigger = first ?? (live && paperOrderTriggered(order,live.price) ? live : undefined);
        if (!trigger) return order;
        changed = true;
        return {...order,status:'triggered' as const,trigger};
      });
      if (changed) { save(next); if (journal.open) renderJournal(); }
    }
  };
}
