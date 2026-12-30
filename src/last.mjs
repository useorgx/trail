// `trail last`: the most recent session only. What it was, how it ended, and the first step where it started
// repeating a failure. Reads one transcript (the newest across every supported client), never the whole history,
// and writes nothing. No network.
import { discover } from './store.mjs';
import { readSession, clientLabel } from './clients.mjs';
import { threadify, firstSentence } from './classify.mjs';
import { steps } from './steps.mjs';
import { buildGoals } from './goals.mjs';
import { WALLS, signature, wallById } from './walls.mjs';
import { wallId } from './actions.mjs';

const ENDED = {
  shipped_checked: 'shipped, with a check before the ship', shipped_unchecked: 'shipped, with no check after the last change',
  verified_change: 'changed code, and a check passed after the last change', reported_change: 'reported a change; no check ran after it',
  answered: 'answered with a report', handed_back: 'handed back to the person', blocked_reported: 'stopped and reported a blocker',
  blocked_wall: 'stopped on denied calls', abandoned: 'stopped after repeated failures', open: 'open: the last step was a tool call, with no closing message', unclear: 'unclear: nothing in the log shows an outcome',
};
const one = (s, n = 90) => { const x = String(s || '').replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };

/**
 * The first step that repeats an earlier failure in the same session: a named wall hit again, the same error again,
 * or the same failing call run again. A failure that comes back after the agent changed a file is iteration, not a
 * loop, so the same error or call only counts when nothing was edited in between. Named walls always count.
 * Run after threadify (it marks tool slips). @returns {null | {step:number, firstStep:number, kind:string, ...}}
 */
export function firstRepeat(ev) {
  const bySig = new Map(); const byCall = new Map(); let edits = 0;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i]; if (e.k !== 'tool') continue;
    if (!e.err) { if (e.lane === 'change') edits++; continue; }
    if (e.rejected) continue; // a person said no: a judgment, not a failure to route around
    const named = WALLS.find((w) => w.detect(e)); const sig = named ? named.id : e.slip ? null : signature(e);
    const call = e.target ? `${e.tool}\n${e.target}` : null;
    const hit = (m, k) => (k && m.has(k) && (named || m.get(k).edits === edits) ? m.get(k) : null);
    const prior = hit(bySig, sig); const again = prior ? null : hit(byCall, call);
    if (prior || again) {
      const kind = named ? 'wall' : prior ? 'same-error' : 'retry'; const first = (prior || again).i;
      return { step: i + 1, firstStep: first + 1, kind, tool: e.tool, ...(named ? { wall: { id: wallId(named.id), name: named.name } } : {}),
        pointer: kind === 'wall' ? `hit “${named.name}” again` : kind === 'same-error' ? `the same ${e.tool} error again: ${one(e.errText, 70)}` : `ran the same failing ${e.tool} call again: ${one(e.target, 70)}` };
    }
    if (sig) bySig.set(sig, { i, edits }); if (call) byCall.set(call, { i, edits });
  }
  return null;
}

/** @returns {Promise<null | object>} null when no supported client has a session with work in it. */
export async function lastSession({ client, tries = 8 } = {}) {
  let files = []; try { files = discover({ client }); } catch {}
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const f of files.slice(0, tries)) {
    let s; try { s = await readSession(f.file, f.client); } catch { continue; }
    if (!s || s.available === false || !s.ev?.length) continue;
    const r = threadify(s); const st = steps(s); const goals = buildGoals(s, r, st, { sessionId: 'last', readJev: () => null });
    const asks = s.ev.filter((e) => e.k === 'ask' && e.who !== 'hook'); const tools = s.ev.filter((e) => e.k === 'tool');
    const lastGoal = goals[goals.length - 1]; const repeat = firstRepeat(s.ev);
    const fix = repeat?.wall && wallById(repeat.wall.id) ? { id: repeat.wall.id, command: `npx -y @useorgx/trail adopt ${repeat.wall.id}`, page: `https://useorgx.com/trail/fixes/${repeat.wall.id}` } : null;
    return {
      session: { client: f.client, label: clientLabel(f.client), project: (s.cwd || '').split('/').filter(Boolean).pop() || null, start: s.start || null, end: s.end || null, steps: s.ev.length, tool_calls: tools.length, failed_calls: tools.filter((e) => e.err).length, pieces_of_work: goals.length, live: Date.now() - f.mtimeMs < 120000 },
      what: asks.length ? firstSentence(asks[0].text, 100) : r.threads[0]?.title || 'Untitled work',
      ended: lastGoal ? { kind: lastGoal.outcome.kind, text: ENDED[lastGoal.outcome.kind] || lastGoal.outcome.kind.replace(/_/g, ' '), ...(lastGoal.outcome.at != null ? { step: lastGoal.outcome.at + 1 } : {}) } : { kind: 'unclear', text: ENDED.unclear },
      repeat: repeat ? { ...repeat, of: s.ev.length, ...(fix ? { fix } : {}) } : null,
    };
  }
  return null;
}

const when = (t) => { const d = new Date(t); return isNaN(d) ? null : d; };
export function lastText(r, C = { b: '', r: '', dim: '', mid: '', lime: '', coral: '', teal: '' }) {
  if (!r) return `  No agent session with work in it was found on this machine.\n  ${C.mid}See Trail on a made-up history: trail --demo${C.r}`;
  const a = when(r.session.start), b = when(r.session.end); const mins = a && b ? Math.max(0, Math.round((b - a) / 6e4)) : null;
  const day = a ? a.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + a.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : null;
  const head = [r.session.label, r.session.project, day, mins != null ? `${mins} min` : null, r.session.live ? 'still being written' : null].filter(Boolean).join(' · ');
  const L = [
    `  ${C.dim}last session${C.r}  ${C.b}${head}${C.r}`,
    `  ${C.dim}what it was ${C.r}  ${r.what}${r.session.pieces_of_work > 1 ? `${C.dim}  (first of ${r.session.pieces_of_work} pieces of work)${C.r}` : ''}`,
    `  ${C.dim}how it ended${C.r}  ${r.ended.text}${C.dim}  (${r.session.steps} steps · ${r.session.tool_calls} tool calls · ${r.session.failed_calls} failed)${C.r}`,
  ];
  if (!r.repeat) L.push(`  ${C.dim}first repeat${C.r}  ${C.teal}no repeated failure in the last session${C.r}`);
  else {
    L.push(`  ${C.dim}first repeat${C.r}  ${C.coral}step ${r.repeat.step} of ${r.repeat.of}${C.r}: ${r.repeat.pointer} ${C.dim}(first at step ${r.repeat.firstStep})${C.r}`);
    if (r.repeat.fix) L.push(`  ${' '.repeat(12)}  a named fix exists: ${C.lime}${r.repeat.fix.command}${C.r}${C.dim}  (shows the rule before writing it)${C.r}`);
  }
  return L.join('\n');
}
