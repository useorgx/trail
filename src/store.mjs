// Where trail keeps what it learned. Everything stays under ~/.orgx/trail unless TRAIL_HOME is set.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { discoverOpenCode, discoverCursor, discoverCursorIDE } from './adapters-sqlite.mjs';
import { redactDeep } from './redact.mjs';
import { archivedOnly } from './archive.mjs';
import { discoverCopilot, discoverGemini, discoverDroid } from './adapters-json.mjs';
import { withIntegrity } from './integrity.mjs';
import { canReadZstd } from './adapters.mjs';

export const VERSION = 'trail-2.3';
export const HOME = process.env.TRAIL_HOME || path.join(os.homedir(), '.orgx', 'trail');
export const P = {
  index: path.join(HOME, 'index.json'),
  sessions: path.join(HOME, 'sessions'),
  adoptions: path.join(HOME, 'adoptions.json'),
  labels: path.join(HOME, 'labels.jsonl'),
  summary: path.join(HOME, 'summary.json'),
  language: path.join(HOME, 'language'),
  receipts: path.join(HOME, 'receipts'),
  checkpoints: path.join(HOME, 'receipt-checkpoints'),
  // Judgment signals (corrections, rejections, denials, stated rules): local precedent candidates, append-only JSONL.
  signals: path.join(HOME, 'precedent-candidates.jsonl'),
  // Optional: which OrgX precedents governed a session or receipt, keyed by session id or receipt id.
  governed: path.join(HOME, 'precedents-governed.json'),
};
// What trail keeps quotes your prompts and your agents' words: readable by you only.
const DIR_MODE = 0o700, FILE_MODE = 0o600;
export function ensure() { for (const d of [HOME, P.sessions, P.language]) { fs.mkdirSync(d, { recursive: true, mode: DIR_MODE }); try { fs.chmodSync(d, DIR_MODE); } catch {} } }
const writePrivate = (p, data) => { fs.writeFileSync(p, data, { mode: FILE_MODE }); try { fs.chmodSync(p, FILE_MODE); } catch {} };
const readJSON = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
export function loadIndex(rebuild) { const i = rebuild ? null : readJSON(P.index, null); return i && i.version === VERSION ? i : { version: VERSION, files: {} }; }
export function saveIndex(i) { fs.writeFileSync(P.index, JSON.stringify(i)); }
export function writeSession(s) { writePrivate(path.join(P.sessions, s.id + '.json'), JSON.stringify(redactDeep(s))); }
/**
 * The language the session record leaves out: reasoning (Claude thinking, Codex summaries) and full agent messages.
 * Kept per session beside the record so the explorer never loads it; step tagging and deep views read it on demand.
 * `reasoning[].i` is the event the reasoning precedes; `full` is [eventIndex, text] for messages longer than the cut.
 */
export function writeLanguage(id, lang) { fs.mkdirSync(P.language, { recursive: true, mode: DIR_MODE }); writePrivate(path.join(P.language, id + '.json'), JSON.stringify(redactDeep(lang))); }
/**
 * One pass over everything already stored: redact secrets and make files private. Runs when the store version
 * changes, because records whose transcripts are gone (Claude Code deletes them after 30 days) are never re-read.
 */
export function hardenStore() {
  ensure(); let files = 0, changed = 0;
  for (const dir of [P.sessions, P.language]) for (const n of fs.readdirSync(dir)) {
    if (!n.endsWith('.json')) continue; const p = path.join(dir, n); files++;
    const before = fs.readFileSync(p, 'utf8'); let after = before;
    try { after = JSON.stringify(redactDeep(JSON.parse(before))); } catch { continue; }
    if (after !== before) { changed++; writePrivate(p, after); } else { try { fs.chmodSync(p, FILE_MODE); } catch {} }
  }
  for (const p of [P.index, P.adoptions, P.labels, P.summary, P.signals]) { try { fs.chmodSync(p, FILE_MODE); } catch {} }
  return { files, changed };
}
/** Agent Work Receipts for one session's pieces of work (src/receipt.mjs), redacted like everything stored. */
export function writeReceipts(id, receipts) { fs.mkdirSync(P.receipts, { recursive: true, mode: DIR_MODE }); writePrivate(path.join(P.receipts, id + '.json'), JSON.stringify(redactDeep(receipts).map(withIntegrity))); }
const checkpointKey = (value) => crypto.createHash('sha256').update(value).digest('hex');
const checkpointId = (id) => typeof id === 'string' && id.length > 0 && !/[\/\\\0]/.test(id) && id !== '.' && id !== '..';
/** Only generated checkpoint basenames are accepted; manifests are never deletion targets. */
export function checkpointName(id, start) {
  if (!checkpointId(id) || !Number.isSafeInteger(start) || start < 0) throw new Error('Invalid live checkpoint identity.');
  return `${id}--checkpoint-${start}`;
}
const checkpointSource = (file, client) => path.join(P.checkpoints, `source-${checkpointKey(JSON.stringify([client, path.resolve(file)]))}.json`);
export function checkpointSession(file, client) {
  const id = readJSON(checkpointSource(file, client), null)?.session_id;
  return checkpointId(id) ? id : null;
}
const writeCheckpointState = (file, state) => {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try { writePrivate(temporary, JSON.stringify(state)); fs.renameSync(temporary, file); }
  finally { try { fs.unlinkSync(temporary); } catch {} }
};
/** Publish a rebuilt session's active shards, retaining superseded files as local history. */
export function reconcileCheckpoints(file, client, id, starts) {
  const active = starts.map((start) => `${checkpointName(id, start)}.json`);
  fs.mkdirSync(P.checkpoints, { recursive: true, mode: DIR_MODE });
  writeCheckpointState(path.join(P.checkpoints, `session-${checkpointKey(id)}.json`), { version: 1, session_id: id, active });
  if (checkpointSession(file, client) !== id) writeCheckpointState(checkpointSource(file, client), { session_id: id });
}
function activeCheckpoints() {
  let names; try { names = fs.readdirSync(P.checkpoints); } catch { return new Map(); }
  const active = new Map();
  for (const name of names) {
    if (!/^session-[a-f0-9]{64}\.json$/.test(name)) continue;
    const state = readJSON(path.join(P.checkpoints, name), null); const id = state?.session_id;
    if (state?.version !== 1 || !checkpointId(id) || name !== `session-${checkpointKey(id)}.json` || !Array.isArray(state.active)) continue;
    if (state.active.some((n) => typeof n !== 'string' || !n.startsWith(`${id}--checkpoint-`) || !/--checkpoint-(0|[1-9]\d*)\.json$/.test(n))) continue;
    active.set(id, new Set(state.active));
  }
  return active;
}
const CALIBRATION = '92–100% correct on approximately 13% of goals in the lab comparison with Codex labels; reads share Jev step tags.';
function upgradeReceipt(receipt) {
  const extension = receipt.extensions?.['org.orgx.trail/v1'];
  if (!extension || !Object.hasOwn(extension, 'verified_by_two_reads')) return receipt;
  const { verified_by_two_reads, ...rest } = extension;
  return withIntegrity({ ...receipt, extensions: { ...receipt.extensions, 'org.orgx.trail/v1': { ...rest, corroborated_by_two_reads: !!verified_by_two_reads, corroboration: { independent: false, calibration: CALIBRATION } } } });
}
export const loadReceipts = (id) => readJSON(path.join(P.receipts, id + '.json'), []).map(upgradeReceipt);
export const P_WORKSTREAMS = () => path.join(HOME, 'workstreams.json');
export function allReceipts() {
  let names = []; try { names = fs.readdirSync(P.receipts); } catch { return []; }
  const active = activeCheckpoints();
  names = names.filter((name) => {
    const checkpoint = name.match(/^(.*)--checkpoint-(0|[1-9]\d*)\.json$/);
    return !checkpoint || !active.has(checkpoint[1]) || active.get(checkpoint[1]).has(name);
  });
  // A live goal is persisted independently; a later full scan supersedes its revision by file modification time.
  const latest = new Map();
  for (const name of names.filter((f) => f.endsWith('.json')).sort((a, b) => fs.statSync(path.join(P.receipts, a)).mtimeMs - fs.statSync(path.join(P.receipts, b)).mtimeMs)) {
    for (const receipt of readJSON(path.join(P.receipts, name), [])) latest.set(receipt.receipt_id, receipt);
  }
  return [...latest.values()].map(upgradeReceipt);
}
export const loadLanguage = (id) => readJSON(path.join(P.language, id + '.json'), { reasoning: [], full: [] });
export function loadSessions() {
  let names = []; try { names = fs.readdirSync(P.sessions); } catch { return []; }
  const out = [];
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const s = readJSON(path.join(P.sessions, n), null);
    if (s) {
      if (s.goals) s.goals = s.goals.map((goal) => {
        if (!Object.hasOwn(goal, 'verified')) return goal;
        const { verified, ...rest } = goal;
        return { ...rest, corroborated: !!verified, corroboration: { independent: false, calibration: CALIBRATION } };
      });
      out.push(s);
    }
  }
  return out.sort((a, b) => String(a.start).localeCompare(String(b.start)));
}
export const loadAdoptions = () => readJSON(P.adoptions, []);
export const saveAdoptions = (a) => { fs.mkdirSync(HOME, { recursive: true, mode: DIR_MODE }); fs.writeFileSync(P.adoptions, JSON.stringify(a, null, 1)); };
export function loadLabels() { try { return fs.readFileSync(P.labels, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } }
export const appendLabel = (l) => fs.appendFileSync(P.labels, JSON.stringify(l) + '\n');

/** Every stored judgment signal, one per signalId (the first written wins; the file is append-only). */
export function loadSignals() {
  let raw = ''; try { raw = fs.readFileSync(P.signals, 'utf8'); } catch { return []; }
  const seen = new Set(); const out = [];
  for (const l of raw.split('\n')) { if (!l) continue; let x; try { x = JSON.parse(l); } catch { continue; } if (x?.signalId && !seen.has(x.signalId)) { seen.add(x.signalId); out.push(x); } }
  return out;
}
/** Append signals not already in the file (idempotent on signalId), redacted like everything stored. Returns how many were new. */
export function appendSignals(signals) {
  if (!signals?.length) return 0;
  fs.mkdirSync(HOME, { recursive: true, mode: DIR_MODE });
  const have = new Set(loadSignals().map((x) => x.signalId)); const fresh = [];
  for (const x of signals) if (x?.signalId && !have.has(x.signalId)) { have.add(x.signalId); fresh.push(JSON.stringify(redactDeep(x))); }
  if (fresh.length) { fs.appendFileSync(P.signals, fresh.join('\n') + '\n', { mode: FILE_MODE }); try { fs.chmodSync(P.signals, FILE_MODE); } catch {} }
  return fresh.length;
}
/**
 * Precedents that governed a piece of work, until OrgX returns them in the brief: an optional local file mapping a
 * session id or receipt id to [{ claimId, version }]. Missing or unreadable means none are known.
 */
export function loadGoverned() { const g = readJSON(P.governed, null); return g && typeof g === 'object' && !Array.isArray(g) ? g : {}; }

/** Find transcripts written by each supported client. */
export function discover({ since, client } = {}) {
  const out = []; const H = os.homedir();
  const walk = (dir, pred, cl) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'subagents' && e.name !== 'tool-results') walk(p, pred, cl); }
      else if (pred(e.name)) { const st = fs.statSync(p); if (!since || st.mtime >= since) out.push({ file: p, client: cl, size: st.size, mtimeMs: st.mtimeMs }); }
    }
  };
  if (!client || client === 'claude') walk(path.join(H, '.claude', 'projects'), (n) => n.endsWith('.jsonl'), 'claude');
  // Codex compresses finished rollouts (rollout-*.jsonl.zst) and moves archived ones to ~/.codex/archived_sessions.
  if (!client || client === 'codex') { const zst = canReadZstd(); const before = out.length; let skipped = 0;
    const isRollout = (n) => n.startsWith('rollout-') && (n.endsWith('.jsonl') || (n.endsWith('.jsonl.zst') && (zst || !++skipped)));
    for (const d of ['sessions', 'archived_sessions']) walk(path.join(H, '.codex', d), isRollout, 'codex');
    // The same rollout can exist plain and compressed, or live and archived: read the plain or live one.
    const seen = new Set(); const mine = out.splice(before).sort((a, b) => a.file.endsWith('.zst') - b.file.endsWith('.zst'));
    for (const f of mine) { const k = path.basename(f.file).replace(/\.zst$/, ''); if (!seen.has(k)) { seen.add(k); out.push(f); } }
    discover.unreadable = skipped; }
  if (!client || client === 'opencode') out.push(...discoverOpenCode(since));
  if (!client || client === 'cursor') out.push(...discoverCursor(since));
  if (!client || client === 'copilot') out.push(...discoverCopilot(since));
  if (!client || client === 'gemini') out.push(...discoverGemini(since));
  if (!client || client === 'droid') out.push(...discoverDroid(since));
  // Transcripts their client has deleted, kept by `trail archive`.
  out.push(...archivedOnly({ since }).filter((f) => !client || f.client === client));
  if (!client || client === 'cursor-ide') out.push(...discoverCursorIDE(since, path.join(HOME, 'cursor-ide-index.json')));
  return out;
}
