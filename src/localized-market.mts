import { SOURCE_LABELS as marketSources, marketLabel as sourceLabel, type Source } from './model.ts';
import { translate } from './i18n.ts';

export const SOURCE_LABELS = Object.fromEntries(Object.entries(marketSources).map(([id,label])=>[id,translate(label)])) as Record<Source,string>;
export const marketLabel = (source: Source) => translate(sourceLabel(source));
