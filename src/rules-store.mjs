// `trail rules` around the pure tracer in rules.mjs: read every session once (kept by file size and time), remember
// what the person decided, and take a stopped rule out of the files that hold it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { HOME, discover, ensure, appendSignals } from './store.mjs';
import { readRules, rulesOnDisk, trace, linesWith, without, RULES_READER } from './rules.mjs';
import { signalIdOf } from './precedent.mjs';
import { redactDeep } from './redact.mjs';

const CACHE = () => path.join(HOME, 'rules-cache.json'); const DECISIONS = () => path.join(HOME, 'rules.jsonl');
const writePrivate = (p, x) => { const tmp = `${p}.${process.pid}.tmp`; fs.writeFileSync(tmp, x, { mode: 0o600 }); fs.renameSync(tmp, p); };
const readable = new Set(['claude', 'codex']);

export function loadDecisions() {
  let raw = ''; try { raw = fs.readFileSync(DECISIONS(), 'utf8'); } catch { return []; }
  const last = new Map(); for (const l of raw.split('\n')) { try { const d = JSON.parse(l); last.delete(d.id); last.set(d.id, d); } catch {} }
  return [...last.values()];
}
const decide = (rule, state, extra = {}) => { const d = redactDeep({ id: rule.id, text: rule.text, state, at: new Date().toISOString(), ...extra }); ensure(); fs.appendFileSync(DECISIONS(), JSON.stringify(d) + '\n', { mode: 0o600 }); return d; };

/** Read what is new, then trace every rule. Unchanged transcripts come from the cache. */
export async function scanRules({ since, client, rebuild = false, home = os.homedir(), files, onProgress = () => {} } = {}) {
  let cache = {}; if (!rebuild) try { const c = JSON.parse(fs.readFileSync(CACHE(), 'utf8')); if (c.version === RULES_READER) cache = c.files; } catch {}
  const all = (files || discover({ since, client })).filter((f) => readable.has(f.client)); const sessions = []; let read = 0, failed = 0, done = 0; const todo = [...all];
  // A few at a time: the disk is the slow part on a cold start, and this keeps memory flat.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let f = todo.shift(); f; f = todo.shift()) {
      const key = `${f.size}:${Math.round(f.mtimeMs)}`; let hit = cache[f.file];
      if (hit?.key !== key) try { hit = { key, s: redactDeep(await readRules(f.file, f.client, path.basename(f.file).replace(/\.jsonl(\.gz)?$/, ''))) }; cache[f.file] = hit; read++; } catch { failed++; hit = null; }
      if (hit) sessions.push(hit.s); if (++done % 25 === 0) onProgress(done, all.length);
    }
  }));
  if (read) { ensure(); for (const f of Object.keys(cache)) if (!fs.existsSync(f)) delete cache[f]; writePrivate(CACHE(), JSON.stringify({ version: RULES_READER, files: cache })); }
  sessions.sort((a, b) => String(a.start).localeCompare(String(b.start)) || a.id.localeCompare(b.id));
  return { ...redactDeep(trace(sessions, { disk: rulesOnDisk(sessions, { home }), decisions: loadDecisions() })), read, failed };
}

/** The person makes the rule theirs. It is also queued as a stated rule, so `trail sync --receipts` can carry it to OrgX. */
export function keepRule(rule) {
  const d = decide(rule, 'kept'); const sig = { kind: 'explicit_rule', source: 'trail', harness: rule.clients.at(-1) || 'claude', sessionId: null, observedAt: d.at, text: d.text, priorAction: null, scopeHints: { repo: null, paths: [], toolNames: [] }, receiptId: null };
  sig.signalId = signalIdOf(sig); appendSignals([sig]); return d;
}

/** Every place a stop would change, read fresh from disk. */
export function stopPreview(rule) {
  const texts = [...new Set([rule.text, ...rule.wordings, ...rule.files.map((f) => f.text)])]; const out = [];
  for (const file of new Set(rule.files.map((f) => f.file))) { let text; try { text = fs.readFileSync(file, 'utf8'); } catch { continue; } const at = linesWith(text, texts); if (at.length) out.push({ file, at }); }
  return out;
}
/** Take the rule out of each file, keeping a copy of the file as it was. `tell` also writes the stop where agents read it. */
export function stopRule(rule, { tell } = {}) {
  const texts = [...new Set([rule.text, ...rule.wordings, ...rule.files.map((f) => f.text)])]; const changed = [];
  const save = (file, before, after) => { const dir = path.join(HOME, 'backup'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const copy = path.join(dir, `${path.basename(file)}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`); if (before != null) fs.writeFileSync(copy, before, { mode: 0o600 }); fs.writeFileSync(file, after); changed.push({ file, copy: before == null ? null : copy }); };
  for (const { file } of stopPreview(rule)) { const before = fs.readFileSync(file, 'utf8'); const after = without(before, texts); if (after !== before) save(file, before, after); }
  if (tell) { let before = null; try { before = fs.readFileSync(tell, 'utf8'); } catch {} save(tell, before, `${(before || '').replace(/\s*$/, before ? '\n' : '')}\n<!-- orgx-trail:stopped-${rule.id} -->\n- Stopped by a person on ${new Date().toISOString().slice(0, 10)}, so do not follow it or pass it on: "${rule.text}"\n<!-- /orgx-trail:stopped-${rule.id} -->\n`); }
  return { ...decide(rule, 'stopped', { files: changed.map((c) => c.file) }), changed };
}
