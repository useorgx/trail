// The first-run moment: your whole agent history landing, session by session.
import { palette, clip, braid, bar, fmt, originMark } from './term.mjs';
import { scan } from '../scan.mjs';
import { wallById } from '../walls.mjs';
import { loadSessions, loadAdoptions, discover } from '../store.mjs';
import { readCorpus, mutedSigs, markedLine } from '../marks.mjs';
import { ratchet, ratchetLine, loadLastRun, saveLastRun } from '../ratchet.mjs';
import { wallId } from '../actions.mjs';
import { buildGuard } from '../guard.mjs';
import { ruleFor } from '../adopt.mjs';
import { headline, expiringSoon } from '../headline.mjs';
import { findingLines, nextFix, passed } from '../first.mjs';
import { claudeRetention } from '../privacy.mjs';
import { CLIENTS, CLIENT_NAMES } from '../clients.mjs';
import { coverage } from '../cost.mjs';

/** The longest a replay of already read work may take. */
const REPLAY_MS = 2800;

export async function scanView(opts) {
  const C = palette(opts.plain); const out = process.stdout; const live = !C.plain && out.isTTY;
  const stats = { sessions: 0, threads: 0, discovery: 0, recovered: 0, walled: 0, backs: 0, denied: 0, by: {} };
  const wallSessions = new Map(); const recent = []; let st = { bytes: 0, doneBytes: 0, streamed: 0, t0: Date.now(), todo: 0 };
  const onSession = (s, s2) => {
    st = s2; stats.sessions++; stats.by[s.client] = (stats.by[s.client] || 0) + 1; stats.threads += s.threads.length; stats.denied += s.denied;
    for (const t of s.threads) { if (t.origin === 'surprise') t.kind === 'wall' ? stats.walled++ : t.kind === 'found' ? stats.discovery++ : stats.recovered++; stats.backs += t.backs.length; }
    for (const w of s.walls) wallSessions.set(w.sig, (wallSessions.get(w.sig) || 0) + 1);
    recent.push(s); if (recent.length > 12) recent.shift();
  };
  let replay = null; // set while already read sessions are shown again: nothing is being read then, so no MB/s
  const frame = () => {
    const W = Math.min(out.columns || 100, 118); const H = out.rows || 40;
    const el = ((Date.now() - st.t0) / 1000).toFixed(1); const got = st.doneBytes + st.streamed; const f = st.bytes ? Math.min(1, got / st.bytes) : 1;
    const L = [];
    L.push(`${C.b}${C.lime}■${C.r}${C.b} orgx trail${C.r}  ${C.mid}${replay ? 'your agents’ work so far, on this machine' : 'reading your agents’ work, on this machine'}${C.r}`);
    L.push(`${C.dim}${'─'.repeat(W)}${C.r}`);
    if (replay) L.push(`  ${bar(C, stats.sessions / replay.total, 24)}  ${C.ink}${fmt(stats.sessions)}${C.mid} / ${fmt(replay.total)} sessions${replay.fresh ? ` · ${C.lime}${fmt(replay.fresh)} new since last time${C.mid}` : ''} · any key skips${C.r}`);
    else L.push(`  ${bar(C, f, 24)}  ${C.ink}${fmt(got / 1e6)}${C.mid} / ${fmt(st.bytes / 1e6)} MB · ${fmt(got / 1e6 / Math.max(0.1, (Date.now() - st.t0) / 1000))} MB/s · ${el}s${C.r}`);
    L.push('');
    L.push(`  ${C.ink}${C.b}${fmt(stats.sessions).padStart(6)}${C.r}${C.mid} sessions  ${C.dim}${Object.keys(CLIENTS).filter((k) => stats.by[k]).map((k) => `${k} ${fmt(stats.by[k])}`).join(' · ')}${C.r}`);
    L.push(`  ${C.ink}${C.b}${fmt(stats.threads).padStart(6)}${C.r}${C.mid} work sequences${C.r}`);
    L.push(`  ${C.iris}${C.b}${fmt(stats.discovery).padStart(6)}${C.r}${C.mid} unrequested problems agents found${C.r}`);
    L.push(`  ${C.ink}${C.b}${fmt(stats.recovered).padStart(6)}${C.r}${C.mid} recoveries from repeated failures${C.r}`);
    L.push(`  ${C.coral}${C.b}${fmt(stats.walled).padStart(6)}${C.r}${C.mid} permission failures  ·  ${C.coral}${fmt(stats.backs)}${C.mid} changes of course${C.r}`);
    L.push('');
    const nRecent = Math.max(3, Math.min(10, H - 20));
    L.push(`  ${C.dim}landing now${C.r}`);
    for (const s of recent.slice(-nRecent)) {
      const lbl = `${(s.start || '').slice(5, 10)} ${String(s.client).slice(0, 6).padEnd(6)} ${String(s.project).slice(0, 14).padEnd(14)}`;
      let row = ''; for (const t of s.threads.slice(0, 6)) row += originMark(C, t) + braid(C, t.moves, Math.max(3, Math.floor((W - 34) / Math.min(6, s.threads.length)) - 2)) + ' ';
      L.push(`  ${C.dim}${lbl}${C.r} ${row}`);
    }
    for (let k = Math.min(recent.length, nRecent); k < nRecent; k++) L.push('');
    L.push('');
    L.push(`  ${C.dim}failures repeated across separate sessions${C.r}`);
    const top = [...wallSessions.entries()].filter(([k, v]) => wallById(k) || v >= 3).sort((a, b) => b[1] - a[1]).slice(0, 4); const mx = top[0]?.[1] || 1;
    for (const [k, v] of top) L.push(`  ${C.coral}${String(v).padStart(5)}${C.r} ${bar(C, v / mx, 12, 'coral')}  ${C.ink}${wallById(k)?.name || k.replace(/^\w+: /, '')}${C.r}`);
    for (let k = top.length; k < 4; k++) L.push('');
    out.write('\x1b[H' + L.map((l) => clip(l, W) + '\x1b[K').join('\n') + '\x1b[J');
  };
  const play = async (past) => {
    Object.assign(stats, { sessions: 0, threads: 0, discovery: 0, recovered: 0, walled: 0, backs: 0, denied: 0, by: {} }); wallSessions.clear(); recent.length = 0;
    const took = Math.min(REPLAY_MS, 1200 + past.length * 40); const t0 = Date.now(); let i = 0; let skipped = false;
    const key = (b) => { if (b[0] === 3) { process.stdin.setRawMode(false); restore(); process.exit(130); } skipped = true; };
    const keys = !!process.stdin.isTTY; if (keys) { process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on('data', key); }
    try {
      while (i < past.length) {
        const upTo = skipped ? past.length : Math.min(past.length, Math.ceil((past.length * (Date.now() - t0)) / took) || 1);
        for (; i < upTo; i++) onSession(past[i], st);
        if (i < past.length) await new Promise((r) => setTimeout(r, 25));
      }
    } finally { if (keys) { process.stdin.off('data', key); process.stdin.setRawMode(false); process.stdin.pause(); } }
  };
  if (live) out.write('\x1b[?1049h\x1b[?25l');
  const restore = () => { if (live) out.write('\x1b[?25h\x1b[?1049l'); };
  process.once('SIGINT', () => { restore(); process.exit(130); });
  const timer = live ? setInterval(frame, 60) : null;
  const res = await scan({ ...opts, onSession, onProgress: (s) => { st = s; } });
  const all = loadSessions();
  // Every run gets the moment, not only the first: what was read before plays again, oldest to newest, so the last
  // thing on screen is the newest work. A run that just read most of the history has already shown it.
  if (live && opts.lead && !process.env.CI) {
    const past = [...all].sort((a, b) => String(a.start).localeCompare(String(b.start)));
    if (past.length > stats.sessions * 2) { replay = { total: past.length, fresh: res.todo ? stats.sessions : 0 }; await play(past); }
  }
  if (timer) { clearInterval(timer); frame(); await new Promise((r) => setTimeout(r, 450)); }
  restore();
  // Refresh prevention rules from everything read so far.
  const K2 = readCorpus(all); const h = headline(all, mutedSigs());
  try { buildGuard(K2.walls.map((w) => ({ ...w, rule: ruleFor(w) }))); } catch {}
  const say = (s) => out.write(s + '\n');
  say('');
  if (!res.todo && !all.length) {
    // A first run with no history is not "up to date": say where trail looked and offer the demo.
    say(`  ${C.b}${res.files ? `Found ${fmt(res.files)} history files, but none with agent work in them.` : 'No agent sessions found on this machine.'}${C.r}`);
    say(`  ${C.mid}Looked in ~/.claude/projects, ~/.codex/sessions and the local stores for ${CLIENT_NAMES.slice(2, -1).join(', ')} and ${CLIENT_NAMES.at(-1)}${opts.client ? ` (limited to --client ${opts.client})` : ''}${opts.since ? ' (limited by --since)' : ''}.${C.r}`);
    say(`  ${C.mid}See it on a made-up history: ${C.lime}trail --demo${C.r}${C.mid}  ·  Something missing? ${C.lime}trail feedback${C.r}`);
    return res;
  }
  const adoptions = loadAdoptions();
  // Plain `trail` leads with one finding from this history; `trail scan` keeps its summary first.
  const fix = nextFix(K2.walls, adoptions, opts.lead ? passed() : undefined); const lead = opts.lead ? fix : null;
  // When a question follows, the finding goes last so the rule sits right above it.
  const found = lead ? findingLines(C, lead, out.columns || 100) : [];
  if (lead && !opts.ask) { found.forEach(say); say(''); }
  // The ratchet: what held, what came back, what is new since the last run (src/ratchet.mjs).
  const rl = ratchetLine(ratchet(K2, adoptions, loadLastRun()));
  if (rl) say(`  ${C.mid}${rl}${C.r}`);
  try { saveLastRun(K2); } catch {}
  say(`  ${C.b}${res.todo ? `Read ${fmt(res.todo)} sessions (${fmt(res.bytes / 1e6)} MB) in ${res.secs.toFixed(1)}s` : 'Up to date. Nothing new since the last read.'}${C.r}${C.mid} · $0.00 · nothing left this machine${C.r}`);
  if (K2.tot.pricedSessions) say(`  ${C.mid}Estimated spend at list prices: ${C.ink}$${fmt(Math.round(K2.tot.costUsd))}${C.mid}, ${coverage(K2.tot.pricedSessions, K2.tot.sessions)}; ${C.coral}$${fmt(Math.round(K2.tot.detourUsd))}${C.mid} of it on recoveries and repeated failures. (Your plan may bill differently.)${C.r}`);
  const unlisted = Object.values(K2.tot.unpricedModels).reduce((a, n) => a + n, 0);
  if (K2.tot.pricedSessions && (K2.tot.noTokenSessions || unlisted)) say(`  ${C.dim}Not priced: ${[K2.tot.noTokenSessions ? `${fmt(K2.tot.noTokenSessions)} sessions whose logs carry no token counts` : '', unlisted ? `${fmt(unlisted)} on models with no list price yet` : ''].filter(Boolean).join(', ')}.${C.r}`);
  if (h) say(`  ${C.ink}${h.text}${C.r}`);
  // Claude Code deletes transcripts after cleanupPeriodDays (default 30). Say so while it can still be changed.
  const soon = expiringSoon(all);
  if (soon) say(`  ${C.amber}${fmt(soon)} Claude Code transcripts will be deleted by Claude Code within 7 days (it keeps ${claudeRetention()} days).${C.r}${C.mid} trail keeps their outlines; \`trail archive\` keeps the transcripts too.${C.r}`);
  if (res.failures.length) say(`  ${C.dim}${res.failures.length} files could not be read.${C.r}`);
  if (discover.unreadable) say(`  ${C.dim}${fmt(discover.unreadable)} compressed Codex sessions were not read: this Node cannot read zstd. Node 22.15 or later can.${C.r}`);
  const ml = markedLine(K2); if (ml) say(`  ${C.dim}${ml}${C.r}`);
  if (all.length && !(opts.ask && lead)) {
    say('');
    // A local wall that matches a named fix in the catalog (src/walls.mjs) is offered first, with the rule it would
    // write. No adopter count is shown: a default scan is offline, and a count is only ever shown when the server
    // reports it as measured (5 or more adopters).
    if (lead) say(`  ${C.dim}next  ${C.lime}trail adopt ${wallId(lead.sig)}${C.dim}  shows where the rule goes and asks before it writes${C.r}`);
    else if (fix) {
      const W = Math.min(out.columns || 100, 118);
      say(`  ${C.dim}next  ${C.lime}trail adopt ${wallId(fix.sig)}${C.dim}  ${wallById(fix.sig) ? 'the named fix' : 'a rule'} for “${fix.name}”, hit in ${fmt(fix.sessions)} sessions${C.r}`);
      const rule = ruleFor(fix); const room = W - 14;
      say(`  ${C.dim}        + ${rule.length > room ? rule.slice(0, room - 1).replace(/\s+\S*$/, '') + '…' : rule}${C.r}`);
      say(`  ${C.dim}        shows the full rule and asks before it writes · remove with trail unadopt ${wallId(fix.sig)}${C.r}`);
    }
    say(`  ${C.dim}${fix ? '    ' : 'next'}  ${C.lime}trail card${C.dim}      a shareable image and link of this${C.r}`);
    say(`  ${C.dim}      ${C.lime}trail walls${C.dim}     the failures worth fixing${C.r}`);
    say(`  ${C.dim}      ${C.lime}trail feedback${C.dim}  tell us what was wrong or missing${C.r}`);
  }
  if (lead && opts.ask) { say(''); found.forEach(say); }
  return { ...res, lead };
}
