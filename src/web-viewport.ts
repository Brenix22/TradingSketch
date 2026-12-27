import type { Viewport } from './chart-panel.mts' with { 'resolution-mode': 'import' };

type Views = Map<string,Map<string,Viewport>>;
export const webViewKey='workspace-viewports-v1';

export function encodeViews(views:Views):string {
  return JSON.stringify([...views].map(([tab,entries])=>[tab,[...entries].slice(-48)]));
}

function validRange(value:unknown):boolean {
  if (!value || typeof value!=='object') return false;
  const range=value as Record<string,unknown>;
  return ['from','to','range','realFrom','realTo','realRange','displayFrom','displayTo','displayRange']
    .every(key=>Number.isFinite(range[key])) && Number(range.range)>0;
}

export function decodeViews(raw:string):Views {
  const views:Views=new Map();
  let parsed:unknown;
  try { parsed=JSON.parse(raw); } catch { return views; }
  if (!Array.isArray(parsed)) return views;
  for (const pair of parsed) {
    if (!Array.isArray(pair) || typeof pair[0]!=='string' || !Array.isArray(pair[1])) continue;
    const entries=new Map<string,Viewport>();
    for (const item of pair[1].slice(-48)) {
      if (!Array.isArray(item) || typeof item[0]!=='string') continue;
      const v=item[1];
      if (!v || !Number.isSafeInteger(v.anchor) || typeof v.following!=='boolean' ||
          !Number.isFinite(v.zoom) || v.zoom<=0 || !Number.isFinite(v.rightInset) ||
          (v.axisWidth!==undefined && (!Number.isFinite(v.axisWidth)||v.axisWidth<0)) ||
          (v.priceRange!==undefined && !validRange(v.priceRange)) ||
          (v.indicatorRanges!==undefined && (!v.indicatorRanges || typeof v.indicatorRanges!=='object' ||
            !Object.values(v.indicatorRanges).every(validRange)))) continue;
      entries.set(item[0],v);
    }
    if(entries.size) views.set(pair[0],entries);
  }
  return views;
}
