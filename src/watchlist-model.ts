import { instrumentParts, isKnownSymbol, type Instrument } from './model.ts';
type WatchlistPreferences = { order: Instrument[][]; visible: Instrument[] };
export function isWatchInstrument(value: unknown): value is Instrument {
  if (typeof value !== 'string') return false;
  try { instrumentParts(value as Instrument); return true; }
  catch { return false; }
}

function restoreInstrument(value: unknown): Instrument | undefined {
  if (isKnownSymbol(value)) return `binance:${value}`;
  if (isWatchInstrument(value)) return value;
}

function knownIn(saved: unknown, instruments: readonly Instrument[]): Instrument[] {
  if (!Array.isArray(saved)) return [];
  return [...new Set(saved.map(restoreInstrument).filter((item): item is Instrument => item !== undefined && instruments.includes(item)))];
}

export function normalizeWatchlist(groups: readonly (readonly Instrument[])[], raw: unknown): WatchlistPreferences {
  const saved = raw && typeof raw === 'object' ? raw as { order?: unknown; visible?: unknown } : undefined;
  const order = Array.isArray(saved?.order) ? saved.order : [];
  const symbols = groups.flat();
  return {
    order: groups.map((group, index) => [...new Set([...knownIn(order[index], group), ...group])]),
    visible: Array.isArray(saved?.visible) ? knownIn(saved.visible, symbols) : symbols
  };
}

export type Section = { id: string; name: string; symbols: Instrument[]; collapsed?: true };
export type ListState = { sections: Section[]; visible: Instrument[] };
export type DropPosition = { section: string; anchor?: Instrument; after?: boolean };

export function moveWatchlistSymbol(state: ListState, symbol: Instrument, drop: DropPosition,
  displayed?: ReadonlyMap<string, readonly Instrument[]>): ListState {
  const visible = new Set(state.visible);
  const origin = state.sections.find(section => section.symbols.includes(symbol));
  const destination = state.sections.find(section => section.id === drop.section);
  if (!origin || !destination || !visible.has(symbol) || drop.anchor === symbol ||
      (drop.anchor && (!visible.has(drop.anchor) || !destination.symbols.includes(drop.anchor)))) return state;

  const sections = state.sections.map(section => {
    // A manual drop leaves sort mode. Preserve the displayed order while retaining hidden rows.
    const shown = displayed?.get(section.id);
    const visibleInSection = new Set(section.symbols.filter(item => visible.has(item)));
    const sorted = shown && shown.length === visibleInSection.size && new Set(shown).size === shown.length &&
      shown.every(item => visibleInSection.has(item)) ? shown : undefined;
    let index = 0;
    const symbols = section.symbols.map(item => sorted && visible.has(item) ? sorted[index++] : item).filter(item => item !== symbol);
    if (section === destination) {
      const at = drop.anchor ? symbols.indexOf(drop.anchor) + Number(Boolean(drop.after)) : symbols.length;
      symbols.splice(at, 0, symbol);
    }
    return { ...section, symbols };
  });
  const changed = sections.some((section, index) => {
    const previous = state.sections[index].symbols;
    return section.symbols.length !== previous.length || section.symbols.some((item, position) => item !== previous[position]);
  });
  return changed ? { ...state, sections } : state;
}

export function readList(defaults: Section[], raw: unknown): ListState {
  if (raw && typeof raw === 'object' && 'sections' in raw && Array.isArray(raw.sections)) {
    const seen = new Set<Instrument>();
    const ids = new Set<string>();
    const sections: Section[] = [];
    for (const item of raw.sections) {
      if (!item || typeof item.id !== 'string' || ids.has(item.id) || typeof item.name !== 'string' || !item.name.trim() || !Array.isArray(item.symbols)) continue;
      ids.add(item.id);
      const symbols: Instrument[] = [];
      for (const value of item.symbols) {
        const instrument = restoreInstrument(value);
        if (!instrument || seen.has(instrument)) continue;
        seen.add(instrument); symbols.push(instrument);
      }
      const section: Section = { id: item.id, name: item.name.trim().slice(0, 80), symbols };
      if (item.collapsed === true) section.collapsed = true;
      sections.push(section);
    }
    return { sections, visible: 'visible' in raw && Array.isArray(raw.visible) ? knownIn(raw.visible, [...seen]) : [...seen] };
  }
  const previous = normalizeWatchlist(defaults.map(group => group.symbols), raw);
  return { sections: defaults.map((group,i) => ({ ...group, symbols: previous.order[i] })), visible: previous.visible };
}
