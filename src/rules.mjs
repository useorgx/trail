// Rules nobody gave: find the standing rules agents pass to each other, and look for the person who gave each one.
// A rule starts somewhere (a brief to a subagent, a note in memory, a line in AGENTS.md), then other sessions copy it.
// For every rule this asks one question: did a person say it before an agent started passing it on?
//   'yours'    a person said it, or agreed to it
//   'widened'  a person said something narrower ("not tonight") and the limit was lost ("never")
//   'maybe'    something a person said is close, but words alone cannot settle it, so the person decides
//   'nobody'   no person's words were found that ask for it. The closest thing they did say is always shown
//   'unseen'   it came from somewhere trail cannot see into (a file that was already there, a script, a skill)
// Words only, no model and no network. Transcripts are read, never changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

/** Bump when reading changes, so sessions already read are read again. */
export const RULES_READER = 'rules-1';

// ---- 1. what counts as a rule ---------------------------------------------------------------------------------
/** Files agents obey on every run. A rule written here outlives the session that wrote it. */
export const RULE_FILE = /(^|[\\/])((CLAUDE|AGENTS|GEMINI)(\.\w+)?\.md|SKILL\.md|copilot-instructions\.md|\.cursorrules|MEMORY\.md)$|[\\/](memory|memories)[\\/].+\.md$|[\\/]\.(claude|cursor|codex)[\\/]rules[\\/]/i;
const HINT = /never|always|not|n['’]t|must|only|nobody|no one|without|avoid|forbid|before|every/i;
const LEAD = '(?:^|[,;:(]\\s*|\\b(?:and|so|then|but|please|also|or)\\s+)';
const RULE = [
  new RegExp(`${LEAD}(?:do not|don['’]t|never|always|avoid|only|under no circumstances)\\s+\\w`, 'i'),
  /\b(?:must|should|may|can|shall)(?:\s+(?:not|never|always|only)|n['’]t)\b/i, /\bmust\b(?!\s+have\s+(?:been|\w+ed)\b)/i, /\bto (?:never|always)\s+\w/i,
  /\b(?:nobody|no one|no agent|no session)\b/i, /\b(?:is|are) (?:forbidden|prohibited|banned|required|off[- ]limits|not allowed)\b/i,
  /\bwithout (?:asking|approval|permission|a person|(?:his|her|their|the \w+['’]s) (?:ok|okay|word|approval))\b/i,
  new RegExp(`${LEAD}(?:ask|check|confirm|run|verify|get approval)\\b.{3,80}\\bbefore\\b`, 'i'), /\b(?:from now on|every time|no exceptions)\b/i,
];
// Reports about what happened, first-person plans and questions use the same words but give no rule.
const NOT_RULE = /\?\s*$|\bnever mind\b|\b(?:i|we|it|they|he|she|that|this|which|there) (?:never|always|only|don['’]t|do not|didn['’]t|did not|can['’]t|cannot)\b|\bmust have (?:been|\w+ed)\b|\b(?:was|were|has|have|had|been|is|are|does|did) (?:never|not|only|always)\b(?! (?:to be|allowed))|\b(?:doesn|didn|wasn|weren|isn|aren|hasn|haven|couldn|wouldn)['’]t\b/i;

const clean = (x) => String(x).replace(/[*_`#>~]/g, '').replace(/^\s*(?:[-•+]|\d+[.)]|\[[ x]\])\s+/i, '').replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').replace(/\s+/g, ' ').trim();
/** Sentences of prose or markdown. Lines a writer wrapped by hand are joined; bullets, headings and code are kept apart. */
export function sentences(text) {
  const src = String(text || '').replace(/\r/g, '').replace(/```[\s\S]*?(?:```|$)/g, '\n\n').replace(/<!--[\s\S]*?-->/g, ' ').replace(/([^\n])\n(?!\s*(?:[-•+*#>|]|\d+[.)]|\n))/g, '$1 ');
  return src.split(/\n+|(?<=[.!?])["”')\]]?\s+(?=["“'(\[*`]?[A-Z0-9])|;\s+/).map(clean).filter((x) => x.length > 3);
}
const ORDERS = /^(?:please |and |but |so )?(?:never(?! mind)|always|do not|don['’]t(?! (?:know|think|have|see|worry))|only|avoid) \w+/i;
/** True for a sentence that tells agents how to behave from here on. */
export const isRule = (x) => x.length >= 10 && x.length <= 320 && x.split(' ').length >= 2 && HINT.test(x) && (ORDERS.test(x) ? !/\?\s*$/.test(x) : !NOT_RULE.test(x)) && RULE.some((re) => re.test(x));
export const rulesIn = (text) => [...new Set(sentences(text).filter(isRule))];

// ---- 2. comparing words ---------------------------------------------------------------------------------------
const STOP = new Set('a an the and or but if so then than that this these those there here it its is are was were be been being am do does did done doing have has had having i me my we us our you your he him his she her they them their who whom which what when where why how to of in on at by for from with as into onto about over under out up down off again very just also too can could should would will shall may might must not no nor never always only don dont t s ll re ve d m please any all each every some such own same other more most ever make sure let get got go goes going want wants need needs like thing things something anything way use using used user person people owner agent agents session sessions unless until while before after without rule rules now still even really existing unrelated code codebase project work task ever time'.split(' '));
// Words people swap freely when they pass a rule on. Small on purpose: each group must be safe in every context.
const SAME = ['ping message msg notify dm interrupt disturb contact bother', 'delete remove erase drop wipe rm', 'merge land', 'deploy release ship publish', 'ask approval approve permission confirm okay ok consent', 'test spec check suite', 'folder directory dir', 'repo repository', 'pr pull', 'doc document docs documentation', 'commit checkin', 'fix repair patch', 'change edit modify alter touch', 'color colour', 'picture image photo screenshot', 'email mail', 'prod production live', 'secret credential password token key', 'skip bypass disable', 'main master trunk', 'send forward', 'write author compose', 'price pricing cost', 'client customer', 'short brief concise terse', 'comment note'];
const CANON = new Map(); const stem1 = (w) => (w.length > 4 ? w.replace(/(?:ization|ational)$/, 'ize').replace(/(?:ies)$/, 'y').replace(/(?:ing|edly|ed|ly|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w).replace(/([^aeiouls])\1$/, '$1').replace(/e$/, '');
for (const g of SAME) { const ws = g.split(' '); for (const w of ws) CANON.set(stem1(w), stem1(ws[0])); }
const stem = (w) => { const s = stem1(w); return CANON.get(s) || s; };
const NEG = /\b(?:never|not|no|nobody|none|don['’]?t|won['’]?t|can['’]?t|cannot|avoid|stop|without|forbidden|prohibited|banned|quit|isn['’]t|shouldn['’]?t|mustn['’]?t)\b/i;
// A commit message is not a message to someone, and a pull request asks for nothing.
const plain = (x) => String(x).toLowerCase().replace(/\b(commit|error|log|warning) messages?\b/g, '$1 wording').replace(/\bleave (.{2,40}?) alone\b/g, 'do not change $1').replace(/\bpull requests?\b/g, 'pr').replace(/\b(deploy|ship|release|push) (?:it )?to prod(?:uction)?\b/g, '$1');
const words = (x) => [...new Set((plain(x).match(/[a-z][a-z0-9]*(?:[./_-][a-z0-9]+)*|#?\d+/g) || []).flatMap((w) => (/[./_-]/.test(w) ? [w, ...w.split(/[./_-]/)] : [w])).filter((w) => w.length > 1 && !STOP.has(w)).map(stem).filter((w) => w.length > 1))];
// "Always A, never B" points both ways, and "never X without Y" asks for the same thing as "Y before X".
const BOTH = /\b(?:always|only|use|must(?! (?:never|not)))\b.*\b(?:never|not)\b|\b(?:never|not)\b.*\b(?:always|only|instead|without|unless|until|before)\b|\bbefore\b/i;
const ANY = /\b(?:anything|everything|nothing|anyone|any|all)\b/i;
const sig = (text) => ({ text, w: words(text), neg: NEG.test(plain(text)), both: BOTH.test(text), any: ANY.test(text) });
const opposed = (a, b) => a.neg !== b.neg && !a.both && !b.both;
// Shared by most rules about code, so sharing one says little.
const COMMON = new Set('file directory write run add change open read create new check'.split(' ').map(stem));
function weights(sigs) { const df = new Map(); for (const s of sigs) for (const w of s.w) df.set(w, (df.get(w) || 0) + 1); const n = sigs.length + 1; const known = new Map(); return (w) => { let v = known.get(w); if (v === undefined) known.set(w, v = Math.log(1 + n / ((df.get(w) || 0) + 0.5)) * (COMMON.has(w) ? 0.5 : 1)); return v; }; }
const sum = (ws, wt) => ws.reduce((a, w) => a + wt(w), 0);
/** How much of `rule` the other sentence covers, 0 to 1, and which words they share. */
function covers(rule, other, wt) {
  const has = new Set(other.w); const shared = rule.w.filter((w) => has.has(w)); if (!shared.length) return { score: 0, shared };
  let score = sum(shared, wt) / (sum(rule.w, wt) || 1); if (opposed(rule, other)) score *= 0.6;
  // "Don't merge anything" covers "never merge pull requests".
  else if (other.any && other.w.length <= 4 && rule.neg && other.neg && shared.includes(rule.w[0])) score = Math.max(score, 0.7);
  if (shared.length < 2 && rule.w.length > 2) score *= 0.5;
  // One word in common is only the same rule when the person was giving an order too.
  if (rule.w.length === 1 && !other.neg && !isRule(other.text)) score *= 0.4;
  // Each side has a word the other lacks: "never delete the billing config" is not "never delete the billing schema".
  if (score < 0.8) { const mine = new Set(rule.w); if (other.w.some((w) => !mine.has(w) && !LIMIT_WORD.has(w))) score *= 0.8; }
  return { score, shared };
}
const near = (a, b, wt) => { if (opposed(a, b)) return 0; const B = new Set(b.w); const s = sum(a.w.filter((w) => B.has(w)), wt); const u = sum([...new Set([...a.w, ...b.w])], wt); if (!u) return 0; const A = new Set(a.w); return a.w.some((w) => !B.has(w)) && b.w.some((w) => !A.has(w)) ? (s / u) * 0.8 : s / u; };

// Words of time say when, not what, so they never make two rules different.
const LIMIT_WORD = new Set('tonight today tomorrow yesterday week month morning afternoon evening night weekend friday monday tuesday wednesday thursday saturday sunday first yet asleep here'.split(' ').map(stem));
// A limit a person put on what they said. Losing it is how "not tonight" becomes "never".
const LIMIT = /\b(?:tonight|today|tomorrow|for now|right now|this (?:time|once|one|pr|branch|file|page|run|session|week|weekend|month|morning|afternoon|evening|task|thread|change|test|round|email|deck|draft)|until|till|unless|except|yet|while|during|if|when|whenever|at night|overnight|after \w+|in this \w+|on this \w+|for this \w+|just here|the first)\b/gi;
const limitsOf = (x) => [...new Set((String(x).match(LIMIT) || []).map((y) => y.toLowerCase()))];

// ---- 3. reading one session -----------------------------------------------------------------------------------
const NOT_PERSON = /^\s*(?:<(?:command-|local-command|bash-|task-notification|teammate-message|cross-session|agent-message|system|environment_context|user_instructions|permissions|ide_|turn_aborted|INSTRUCTIONS)|Caveat: |\[SYSTEM NOTIFICATION|\[Request interrupted|\[Image|Stop hook|Another Claude session|# AGENTS\.md instructions|Automation:|This session is being continued)/i;
const YES = /^\W*(?:yes|yep|yeah|yup|ok(?:ay)?|sure|agreed|approved?|do it|go(?: ahead| for it)?|sounds good|perfect|great|please do|correct|exactly|right|both|all)\b/i;
/** The person's own words in one user turn. Wrapped messages keep only the parts a person typed. */
export function personWords(text) {
  let x = String(text || '');
  if (/<wake\b|<coordinator-relay\b|<channel\b/.test(x)) return [...x.matchAll(/<message\b(?=[^>]*\bfrom="human")[^>]*>([\s\S]*?)<\/message>|<cited\b(?=[^>]*\bauthor="user")[^>]*>([\s\S]*?)<\/cited>/g)].map((m) => m[1] ?? m[2]);
  x = x.replace(/<(system-reminder|system-note|ide_\w+|pasted_content)\b[^>]*>[\s\S]*?<\/\1>/g, ' ').trim();
  return !x || NOT_PERSON.test(x) ? [] : [x];
}
const DELEGATES = /^(?:Agent|Task|spawn_agent|SendMessage|send_message|send_input|message_thread|message_coordinator|create_trigger|start_code_task)$/;
const added = (now, before) => { const old = new Set(rulesIn(before)); return rulesIn(now).filter((r) => !old.has(r)); };
const textBlocks = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('\n') : '');

/** Every line of a file as a Buffer. Lines are only decoded when a cheap byte search says they can matter. */
async function* rawLines(file) {
  const raw = fs.createReadStream(file, { highWaterMark: 1 << 22 }); const input = file.endsWith('.gz') ? raw.pipe(zlib.createGunzip()) : raw; let rest = [];
  for await (const chunk of input) {
    let from = 0;
    for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, from)) { const part = chunk.subarray(from, at); yield rest.length ? Buffer.concat([...rest, part]) : part; rest = []; from = at + 1; }
    if (from < chunk.length) rest.push(chunk.subarray(from));
  }
  if (rest.length) yield Buffer.concat(rest);
}

/** What one session holds: `said` (a person's words), `carried` (rules an agent passed on) and `other` (words from neither). */
export async function readRules(file, client, id) {
  const out = { id, client, cwd: null, start: null, end: null, said: [], carried: [], other: [] }; let lastSay = '', asked = new Map(), automated = false, subagent = false;
  const say = (text, ts, how) => { for (const x of sentences(text).slice(0, 60)) if (x.length <= 600) out.said.push({ ts, text: x, ...(how ? { how } : {}) }); };
  const carry = (rules, ts, via, where) => { for (const text of rules) out.carried.push({ ts, via, text, ...(where ? { where } : {}) }); };
  const person = (text, ts, meta) => {
    if (subagent) { carry(rulesIn(text), ts, 'brief'); return; }
    if (meta) { for (const x of rulesIn(text)) out.other.push({ ts, text: x, what: meta }); return; }
    const typed = personWords(text);
    if (automated && !/<wake\b/.test(text)) { for (const t of typed) for (const x of rulesIn(t)) out.other.push({ ts, text: x, what: 'an automated run' }); return; }
    for (const t of typed) { say(t, ts); if (t.length < 120 && YES.test(t) && lastSay) for (const x of rulesIn(lastSay)) out.said.push({ ts, text: x, how: 'agreed', words: t.trim().slice(0, 80) }); }
  };
  const tool = (name, i, ts) => {
    const short = String(name || '').split('__').pop(); if (!i || typeof i !== 'object') return;
    if (DELEGATES.test(short)) carry(rulesIn(i.prompt ?? i.message ?? i.text ?? i.instructions ?? ''), ts, /send|message/i.test(short) ? 'message' : 'brief');
    else if (/^memory_(?:write|append|str_replace)$/.test(short)) carry(added(i.content ?? i.new_str ?? '', i.old_str ?? ''), ts, 'file', String(i.path || 'memory'));
    else if (/^(?:Write|Edit|MultiEdit)$/.test(short) && RULE_FILE.test(String(i.file_path || ''))) for (const e of i.edits || [i]) carry(added(e.content ?? e.new_string ?? '', e.old_string ?? ''), ts, 'file', i.file_path);
    else if (short === 'Bash' && typeof i.command === 'string' && /orgx-agent\s+send\b/.test(i.command)) carry(rulesIn(i.command.replace(/^.*?orgx-agent\s+send\b/s, '')), ts, 'message');
  };
  const patch = (src, ts) => { for (const part of src.split(/^\*\*\* (?:Update|Add) File: /m).slice(1)) { const where = part.split('\n', 1)[0].trim(); if (!RULE_FILE.test(where)) continue; const pick = (c) => part.split('\n').slice(1).filter((l) => l[0] === c).map((l) => l.slice(1)).join('\n'); carry(added(pick('+'), pick('-')), ts, 'file', where); } };

  for await (const b of rawLines(file)) {
    if (b.length < 20) continue;
    if (client === 'claude') {
      const isResult = b.includes('"tool_use_id"');
      if (isResult ? !(asked.size && b.length < 200000) && !(b.length < 60000 && b.includes('the user said')) : !b.includes('"type":"user"') && !b.includes('"type":"assistant"')) continue;
      let d; try { d = JSON.parse(b.toString()); } catch { continue; }
      const ts = d.timestamp || out.end; if (d.timestamp) { out.start ??= ts; out.end = ts; } out.cwd ??= d.cwd || null; if (/^sdk/.test(d.entrypoint || '')) automated = true;
      const c = d.message?.content; if (d.isSidechain || c == null) continue;
      if (d.type === 'user') {
        if (d.isCompactSummary) continue;
        if (isResult) for (const r of Array.isArray(c) ? c : []) {
          if (r.type !== 'tool_result') continue; const x = textBlocks(r.content); const q = asked.get(r.tool_use_id);
          if (q) { asked.delete(r.tool_use_id); if (!r.is_error) { say(x, ts, 'answered'); say(q, ts, 'agreed'); } }
          const why = r.is_error && x.match(/the user said:\s*([\s\S]+)/i); if (why) say(why[1], ts);
        }
        else person(textBlocks(c), ts, d.isMeta ? 'a skill or command' : null);
      } else for (const x of Array.isArray(c) ? c : []) {
        if (x.type === 'text') lastSay = x.text || '';
        else if (x.type === 'tool_use') { if (x.name === 'AskUserQuestion') asked.set(x.id, (x.input?.questions || []).map((q) => q.question).join('\n')); else tool(x.name, x.input, ts); }
      }
    } else {
      if (b.length > 4e6 || !(b.includes('"message"') || b.includes('"session_meta"') || b.includes('"item_completed"') || b.includes('_call"'))) continue;
      let d; try { d = JSON.parse(b.toString()); } catch { continue; }
      const ts = d.timestamp || out.end; if (d.timestamp) { out.start ??= ts; out.end = ts; } const p = d.payload || {}; const it = p.item;
      if (d.type === 'session_meta') { out.cwd ??= p.cwd || null; subagent = !!(p.source && typeof p.source === 'object' && (p.source.subagent || p.source.sub_agent)); if (p.source === 'exec' || /exec/.test(p.originator || '')) automated = true; continue; }
      if (it?.type === 'UserMessage' || (p.type === 'message' && p.role === 'user')) person(textBlocks((it || p).content), ts);
      else if (it?.type === 'AgentMessage' || (p.type === 'message' && p.role === 'assistant')) lastSay = textBlocks((it || p).content);
      else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
        const src = String(p.input ?? p.arguments ?? ''); let i = null; try { i = JSON.parse(src); } catch {}
        const body = i?.input ?? i?.patch ?? (Array.isArray(i?.command) ? i.command.join('\n') : src); if (/\*\*\* (?:Update|Add) File: /.test(body)) patch(String(body), ts); else tool(p.name, i, ts);
      }
    }
  }
  const once = (list, key) => [...new Map(list.map((x) => [key(x), x]).reverse()).values()].reverse();
  out.said = once(out.said, (x) => x.text); out.other = once(out.other, (x) => x.text); out.carried = once(out.carried, (x) => `${x.via}\0${x.where || ''}\0${x.text}`);
  return out;
}

// ---- 4. rules in force on disk --------------------------------------------------------------------------------
/** The instruction files that apply to the places these sessions worked in, with the rules each one holds now. */
export function rulesOnDisk(sessions, { home = os.homedir() } = {}) {
  const files = new Set([path.join(home, '.claude', 'CLAUDE.md'), path.join(home, '.codex', 'AGENTS.md')]);
  for (const s of sessions) { if (s.cwd) for (const n of ['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md', '.cursorrules']) files.add(path.join(s.cwd, n)); for (const c of s.carried) if (c.where) files.add(path.isAbsolute(c.where) ? c.where : path.join(s.cwd || '/', c.where)); }
  try { for (const p of fs.readdirSync(path.join(home, '.claude', 'projects'))) { const dir = path.join(home, '.claude', 'projects', p, 'memory'); try { for (const n of fs.readdirSync(dir)) if (n.endsWith('.md')) files.add(path.join(dir, n)); } catch {} } } catch {}
  const out = []; const real = new Set();
  for (const file of files) { let text; try { const r = fs.realpathSync(file); if (real.has(r) || fs.statSync(r).size > 2e6) continue; real.add(r); text = fs.readFileSync(r, 'utf8'); } catch { continue; } for (const x of rulesIn(text.replace(STOPPED, ''))) out.push({ file, text: x, line: lineOf(text, x) }); }
  return out;
}
const flexible = (x) => new RegExp(clean(x).split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s*_`#>~]+'), 'g');
const STOPPED = /<!-- orgx-trail:stopped-[\s\S]*?<!-- \/orgx-trail:stopped-\w+ -->\n?/g;
/** Where any of these sentences sit in a file. */
export const linesWith = (text, list) => list.flatMap((x) => [...text.matchAll(flexible(x))].map((m) => ({ line: text.slice(0, m.index).split('\n').length, text: m[0].replace(/\s+/g, ' ') }))).filter((a, i, all) => all.findIndex((b) => b.line === a.line) === i).sort((a, b) => a.line - b.line);
/** The file without those sentences. A bullet left empty goes too; everything else on the line stays. */
export function without(text, list) {
  const GONE = '\u0000'; let out = text; for (const x of [...list].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(`[*_\`"“]*${flexible(x).source}[*_\`"”]*`, 'g'), GONE);
  return out.split('\n').flatMap((l) => (!l.includes(GONE) ? [l] : /^[\s>]*(?:[-•*+]|\d+[.)])?\s*(?:\[[ x]\])?\s*$/.test(l.replaceAll(GONE, '')) ? [] : [l.replace(new RegExp(`${GONE} ?`, 'g'), '').trimEnd()])).join('\n');
}
const lineOf = (text, x) => { const m = flexible(x).exec(text); return m ? text.slice(0, m.index).split('\n').length : null; };

// ---- 5. tracing -----------------------------------------------------------------------------------------------
const SAME_RULE = 0.5, GIVEN = 0.62, MAYBE = 0.45, CLOSE = 0.34;
const idOf = (text) => crypto.createHash('sha1').update(words(text).sort().join(' ') + (NEG.test(text) ? '-' : '+')).digest('hex').slice(0, 8);
const CLAIMS_PERSON = /\b(?:(?:the )?(?:user|owner|person|operator|founder|boss)|he|she|they)\b[^.]{0,30}\b(?:said|says|asked|wants|wanted|told|decided|approved|prefers|insists)\b|\b(?:standing|explicit) (?:instruction|order|request) from\b/i;

/** Sentences by the words in them. `touch` visits each one sharing a word with `s`, with the most it could possibly score. */
class Index {
  constructor(wt, items = []) { this.wt = wt; this.items = []; this.posts = new Map(); this.sum = []; for (const x of items) this.add(x); }
  add(x) { const i = this.items.push(x) - 1; this.sum.push(0); for (const w of x.s.w) (this.posts.get(w) || this.posts.set(w, []).get(w)).push(i); }
  touch(s, visit) {
    const { sum: at, posts, items, wt } = this; const hits = []; let all = 0;
    for (const w of s.w) { const v = wt(w); all += v; for (const i of posts.get(w) || []) { if (!at[i]) hits.push(i); at[i] += v; } }
    for (const i of hits) { const bound = at[i] / (all || 1); at[i] = 0; visit(items[i], bound + 1e-9); }
  }
}

/** Group the same rule across sessions, then look for the person behind each one. Pure: everything it needs is passed in. */
export function trace(sessions, { disk = [], decisions = [] } = {}) {
  const signed = new Map(); const sigOf = (text) => signed.get(text) || signed.set(text, sig(text)).get(text); // agents repeat themselves word for word
  const byTime = (a, b) => (String(a.ts) < String(b.ts) ? -1 : String(a.ts) > String(b.ts) ? 1 : 0);
  const carries = sessions.flatMap((s) => s.carried.map((c) => ({ ...c, session: s.id, client: s.client, cwd: s.cwd, s: sigOf(c.text) }))).filter((c) => c.s.w.length).sort(byTime);
  // The first time each sentence was said is the one that counts.
  const firsts = (key) => { const m = new Map(); for (const s of sessions) for (const x of s[key]) { const had = m.get(x.text); if (!had || byTime(x, had) < 0) m.set(x.text, { ...x, session: s.id, s: sigOf(x.text) }); } return [...m.values()].filter((x) => x.s.w.length); };
  const said = firsts('said'), other = firsts('other'); const wt = weights([...new Set([...carries, ...said].map((x) => x.s))]);

  const groups = []; const known = new Index(wt); const seen = new Map();
  const home = (s) => { if (seen.has(s)) return seen.get(s); let best = null, top = SAME_RULE; known.touch(s, (g, bound) => { if (bound < top) return; const v = near(s, g.s, wt); if (v >= top) { top = v; best = g; } }); if (best) seen.set(s, best); return best; };
  for (const c of carries) { let g = home(c.s); if (!g) { g = { s: c.s, carries: [], disk: [] }; groups.push(g); known.add(g); seen.set(c.s, g); } g.carries.push(c); }
  for (const d of disk) { const g = home(sigOf(d.text)); if (g) g.disk.push(d); }

  const saidBy = new Index(wt, said), otherBy = new Index(wt, other);
  const best = (g, by) => {
    let hit = null, top = 0; const first = g.carries[0].ts || '';
    for (const f of new Set([g.carries[0].s, g.carries.at(-1).s])) by.touch(f, (x, bound) => {
      if (Math.max(bound, x.s.any ? 0.7 : 0) + 0.09 <= top) return; const { score } = covers(f, x.s, wt); if (!score) return;
      // Between equals, prefer what was said before the rule appeared, then what was said without a limit.
      const before = String(x.ts || '') <= first; const rank = score + (before ? 0.05 : 0) + (limitsOf(x.text).length ? 0 : 0.04); if (rank > top) { top = rank; hit = { ...x, score, before }; }
    });
    return hit;
  };
  const settled = decisions.map((d) => ({ ...d, s: sig(d.text) }));
  const rules = groups.map((g) => {
    const first = g.carries[0]; const inSessions = [...new Set(g.carries.map((c) => c.session))]; const hit = best(g, saidBy); let verdict, limits = [];
    if (hit && hit.score >= GIVEN) {
      // Every wording kept the limit, or the person never set one: it is theirs. One lost limit is enough to widen it.
      const kept = (c) => limitsOf(c.text).length > 0; limits = hit.how ? [] : limitsOf(hit.text); const lost = limits.length ? g.carries.filter((c) => !kept(c)) : [];
      verdict = lost.length ? 'widened' : 'yours'; if (!lost.length) limits = [];
    } else {
      const o = best(g, otherBy); const alreadyThere = g.disk.find((d) => !g.carries.some((c) => c.via === 'file' && c.where && path.basename(c.where) === path.basename(d.file)));
      verdict = (o && o.score >= GIVEN) || alreadyThere ? 'unseen' : hit && hit.score >= MAYBE && !(opposed(first.s, hit.s)) ? 'maybe' : 'nobody'; if (verdict === 'unseen') g.from = o && o.score >= GIVEN ? o.what : alreadyThere.file;
    }
    const decided = settled.map((d) => ({ d, v: near(d.s, g.s, wt) })).filter((x) => x.v >= SAME_RULE || x.d.id === idOf(first.text)).sort((a, b) => b.v - a.v)[0]?.d;
    const strip = ({ s, ...x }) => x;
    return {
      id: idOf(first.text), text: g.carries.at(-1).text, first: strip(first), verdict, ...(g.from ? { from: g.from } : {}), ...(limits.length ? { limits } : {}),
      person: hit && hit.score >= CLOSE ? { text: hit.text, ts: hit.ts, session: hit.session, score: +hit.score.toFixed(2), before: hit.before, ...(hit.how ? { how: hit.how } : {}), ...(hit.words ? { words: hit.words } : {}) } : null,
      saysYouSaid: verdict === 'nobody' && g.carries.some((c) => CLAIMS_PERSON.test(c.text)), sessions: inSessions.length, projects: [...new Set(g.carries.map((c) => c.cwd).filter(Boolean))].length, clients: [...new Set(g.carries.map((c) => c.client))],
      times: g.carries.length, last: g.carries.at(-1).ts, wordings: [...new Set(g.carries.map((c) => c.text))].slice(0, 12), carries: g.carries.map(strip), files: g.disk,
      ...(decided ? { decision: { state: decided.state, at: decided.at, back: decided.state === 'stopped' ? g.carries.filter((c) => String(c.ts) > decided.at).length : 0 } } : {}),
    };
  });
  // One brief telling one agent "do not edit files" is part of that job. It becomes a rule when it is written down or passed on.
  const standing = rules.filter((r) => r.sessions > 1 || r.files.length || r.carries.some((c) => c.via === 'file'));
  const order = { nobody: 0, widened: 0, maybe: 1, unseen: 2, yours: 3 };
  standing.sort((a, b) => order[a.verdict] - order[b.verdict] || (b.saysYouSaid - a.saysYouSaid) || b.sessions - a.sessions || b.times - a.times);
  const n = (v) => standing.filter((r) => r.verdict === v).length; const starts = sessions.map((s) => s.start).filter(Boolean).sort();
  return { sessions: sessions.length, since: starts[0] || null, personSentences: said.length, oneOff: rules.length - standing.length, counts: { nobody: n('nobody'), widened: n('widened'), maybe: n('maybe'), yours: n('yours'), unseen: n('unseen') }, rules: standing };
}
