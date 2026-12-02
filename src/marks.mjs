// `trail mark`: your verdict on a finding, kept beside the findings in the trail folder and applied at once.
// Nothing here uses the network. `expected` and `wrong` take a wall out of the headline counts and the Next block
// (it stays listed on a "marked" line); `real` and `missing-context` are recorded and change no count.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, loadSessions, loadAdoptions } from './store.mjs';
import { corpus } from './metrics.mjs';
import { wallById } from './walls.mjs';
import { wallId } from './actions.mjs';

export const MARKS = path.join(HOME, 'marks.json');
export const VERDICTS = ['real', 'expected', 'wrong', 'missing-context'];
const MUTING = new Set(['expected', 'wrong']);
// Findings that are not walls: the kinds of closing sentence a scan can end on (src/headline.mjs).
export const FINDINGS = { unchecked: 'finished work that changed code with no check after the last change', backtracks: 'changes of course across pieces of work' };

export function loadMarks() { try { const m = JSON.parse(fs.readFileSync(MARKS, 'utf8')); return m && typeof m.marks === 'object' && !Array.isArray(m.marks) ? m.marks : {}; } catch { return {}; } }
function saveMarks(marks) {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const tmp = `${MARKS}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ version: 1, marks }, null, 1), { mode: 0o600 }); fs.renameSync(tmp, MARKS);
}
/** Wall signatures and finding kinds marked expected or wrong. */
export const mutedSigs = (marks = loadMarks()) => new Set(Object.values(marks).filter((m) => MUTING.has(m.verdict)).map((m) => m.sig));
/** The corpus every screen reads, with the person's marks applied. */
export const readCorpus = (sessions = loadSessions()) => corpus(sessions, loadAdoptions(), { muted: mutedSigs() });

/** A wall id (or its start), a named wall from the catalog, or a finding kind. @returns {{id:string, sig:string, name:string}|null} */
export function resolveTarget(arg, K = readCorpus()) {
  const a = String(arg || '').trim(); if (!a) return null;
  if (FINDINGS[a]) return { id: a, sig: a, name: FINDINGS[a] };
  const all = [...K.walls, ...(K.marked || [])];
  const w = all.find((x) => wallId(x.sig) === a) || all.find((x) => wallId(x.sig).startsWith(a));
  if (w) return { id: wallId(w.sig), sig: w.sig, name: w.name };
  const c = wallById(a); return c ? { id: wallId(c.id), sig: c.id, name: c.name } : null;
}
export function setMark(target, verdict, note = '') {
  if (!VERDICTS.includes(verdict)) throw new Error(`Verdict must be one of: ${VERDICTS.join(', ')}.`);
  const marks = loadMarks(); const text = String(note).replace(/\s+/g, ' ').trim().slice(0, 300);
  marks[target.id] = { id: target.id, sig: target.sig, name: target.name, verdict, ...(text ? { note: text } : {}), at: new Date().toISOString() };
  saveMarks(marks); return marks[target.id];
}
export function clearMark(id) { const marks = loadMarks(); const had = marks[id]; if (had) { delete marks[id]; saveMarks(marks); } return had || null; }
export const listMarks = () => Object.values(loadMarks()).sort((a, b) => String(a.at).localeCompare(String(b.at)));
/** What a verdict changes, in plain words. */
export const effectOf = (verdict) => (MUTING.has(verdict) ? 'left out of the headline counts and the Next block; still listed under "marked"' : 'recorded; counts are unchanged');
/** One line for the walls a person muted, or '' when there are none. */
export function markedLine(K, marks = loadMarks()) {
  const rows = (K.marked || []).map((w) => `${w.name} (${marks[wallId(w.sig)]?.verdict || 'marked'})`);
  return rows.length ? `marked  ${rows.length} wall${rows.length === 1 ? '' : 's'} not counted: ${rows.join(', ')} · trail mark --list` : '';
}

/** `trail mark ...`. @returns {{out:string, code:number, json?:any}} */
export function markCommand(args, { json = false } = {}) {
  const pos = args.filter((a) => !a.startsWith('--')); const has = (k) => args.includes('--' + k);
  if (has('list') || !pos.length) {
    const rows = listMarks(); if (json) return { code: 0, out: JSON.stringify(rows, null, 1) };
    if (!rows.length) return { code: 0, out: `No marks yet. Mark a wall or finding: trail mark <wall-id|${Object.keys(FINDINGS).join('|')}> <${VERDICTS.join('|')}> [note]\nWall ids: trail walls` };
    return { code: 0, out: rows.map((m) => `  ${m.id.padEnd(28)} ${m.verdict.padEnd(16)} ${String(m.at).slice(0, 10)}  ${m.name}${m.note ? `\n  ${' '.repeat(28)} note: ${m.note}` : ''}`).join('\n') + `\n\n  ${rows.length} mark${rows.length === 1 ? '' : 's'}, kept in ${MARKS}. Remove one: trail mark <id> --clear` };
  }
  const target = resolveTarget(pos[0]);
  if (has('clear')) { const had = clearMark(target?.id || pos[0]); return had ? { code: 0, out: `Cleared the mark on “${had.name}”. It counts again.` } : { code: 1, out: `No mark on "${pos[0]}". See: trail mark --list` }; }
  if (!target) return { code: 1, out: `No wall or finding matches "${pos[0]}". Wall ids: trail walls · findings: ${Object.keys(FINDINGS).join(', ')}` };
  if (!VERDICTS.includes(pos[1])) return { code: 1, out: `Usage: trail mark ${target.id} <${VERDICTS.join('|')}> [note]` };
  const m = setMark(target, pos[1], pos.slice(2).join(' '));
  return { code: 0, out: `Marked “${target.name}” as ${m.verdict}: ${effectOf(m.verdict)}.${m.note ? `\nNote: ${m.note}` : ''}\nKept on this machine only. Undo: trail mark ${target.id} --clear` };
}
