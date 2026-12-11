import { summarizeJsonShape } from './shape-summary.js';

export type TrimLevel = 'L0' | 'L1' | 'L2' | 'L3';
export interface EvidenceEvent { id?: string; type?: string; status?: string | number; message?: string; protected?: boolean; linkedRequestId?: string; [key: string]: unknown }
export interface TrimResult { level: TrimLevel; events: EvidenceEvent[]; omitted: number; }

function isProtected(event: EvidenceEvent): boolean {
  return event.protected === true
    || event.type === 'audio'
    || event.type === 'voice'
    || Boolean(event.audio || event.transcript)
    || (typeof event.status === 'number' && event.status >= 400)
    || (typeof event.status === 'string' && /error|failed|500|[45]\d\d/i.test(event.status));
}

function compactPayload(event: EvidenceEvent, level: TrimLevel): EvidenceEvent {
  if (level === 'L0' || level === 'L1') return event;
  const copy: EvidenceEvent = { ...event };
  for (const [key, value] of Object.entries(copy)) {
    if (Array.isArray(value) && value.length > 5) copy[key] = summarizeJsonShape(value);
  }
  return copy;
}

export function trimEvidence(events: EvidenceEvent[], level: TrimLevel = 'L0', maxChars = 16_384): TrimResult {
  const prepared = events.map((event) => compactPayload(event, level));
  const protectedEvents = prepared.filter(isProtected);
  const protectedIds = new Set<string>();
  for (const event of protectedEvents) {
    if (event.id) protectedIds.add(event.id);
    if (event.linkedRequestId) protectedIds.add(event.linkedRequestId);
  }
  const isLinked = (event: EvidenceEvent): boolean =>
    Boolean((event.id && protectedIds.has(event.id)) || (event.linkedRequestId && protectedIds.has(event.linkedRequestId)));
  const essential = [...new Set([...protectedEvents, ...prepared.filter(isLinked)])];
  const essentialSet = new Set(essential);
  const seen = new Set<string>();
  const compact = prepared.filter((event) => {
    if (isProtected(event) || isLinked(event)) return false;
    const key = JSON.stringify(event);
    if (level !== 'L0' && seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const keep = [...essential, ...compact];
  while (keep.length && JSON.stringify({ level, events: keep, omitted: events.length - keep.length }).length > maxChars) {
    let index = -1;
    for (let candidate = keep.length - 1; candidate >= 0; candidate -= 1) {
      if (!essentialSet.has(keep[candidate]!)) { index = candidate; break; }
    }
    if (index < 0) break;
    keep.splice(index, 1);
  }
  return { level, events: keep, omitted: events.length - keep.length };
}
