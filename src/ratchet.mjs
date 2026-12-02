// The ratchet line at the top of each scan result: did the adopted rules hold, did any wall come back, and what
// is new since the last run. "Held" is only said of a like-for-like comparison: when the client or permission mode
// changed around a rule (the confound flag from src/metrics.mjs), that rule is reported as not judged, never as held.
// The last run is remembered in one small file in the trail folder; a first run has nothing to compare and says so
// by leaving the new-walls part out.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './store.mjs';

export const LAST_RUN = path.join(HOME, 'last-run.json');
export function loadLastRun() { try { const m = JSON.parse(fs.readFileSync(LAST_RUN, 'utf8')); return m && Array.isArray(m.walls) ? m : null; } catch { return null; } }
export function saveLastRun(K, at = new Date().toISOString()) {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.writeFileSync(LAST_RUN, JSON.stringify({ version: 1, at, walls: [...K.walls, ...(K.marked || [])].map((w) => w.sig) }), { mode: 0o600 });
}

/** @param K corpus with marks applied · @param adoptions the adoptions ledger · @param last loadLastRun() */
export function ratchet(K, adoptions, last) {
  const bySig = new Map([...K.walls, ...(K.marked || [])].map((w) => [w.sig, w])); const r = { rules: 0, held: 0, recurred: 0, unjudged: 0, newWalls: null, since: last?.at || null };
  for (const sig of new Set(adoptions.map((a) => a.sig))) {
    r.rules++; const e = bySig.get(sig)?.adopted;
    if (!e || e.confounded || !e.after.sessions) r.unjudged++; // never seen here, client or mode changed, or no comparable session yet
    else if (e.after.hit > 0) r.recurred++;
    else r.held++;
  }
  if (last) { const before = new Set(last.walls); r.newWalls = K.walls.filter((w) => !before.has(w.sig)).length; }
  return r;
}

const n = (k, one, many = one + 's') => `${k} ${k === 1 ? one : many}`;
/** One line, or '' when there is nothing true to say yet (first run with no adopted rules). */
export function ratchetLine(r) {
  if (!r.rules && r.newWalls == null) return '';
  const parts = [];
  if (r.rules) {
    parts.push(`${n(r.held, 'adopted rule')} held (no recurrence since adoption)`, `${n(r.recurred, 'recurrence')}`);
    if (r.unjudged) parts.push(`${r.unjudged} not judged yet (no comparable sessions, or the client or permission mode changed)`);
  } else parts.push('no adopted rules yet');
  if (r.newWalls != null) parts.push(`${n(r.newWalls, 'new wall')} since the last run (${String(r.since).slice(0, 10)})`);
  return `ratchet  ${parts.join(' · ')}`;
}
