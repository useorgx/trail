// One self-contained page for `trail rules --open`. No scripts from anywhere else, no network: it can be opened offline.
import { clientLabel } from './clients.mjs';
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const day = (ts) => (ts ? new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'unknown date');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const VIA = { brief: 'a brief to another agent', message: 'a message to another agent', file: 'a file agents read' };

/** The sentence that says where a rule came from, in plain words. Shared by the terminal and the page. */
export function originLine(r) {
  const p = r.person; const said = p && `“${p.text}”`;
  if (r.verdict === 'widened') return `You said ${said} on ${day(p.ts)}. The limit “${r.limits.join('”, “')}” was lost.`;
  if (r.verdict === 'yours') return p.how === 'agreed' ? `You agreed to it on ${day(p.ts)}${p.words ? ` (“${p.words}”)` : ''}.` : p.before ? `You said ${said} on ${day(p.ts)}.` : `Agents had it first. You said ${said} later, on ${day(p.ts)}.`;
  if (r.verdict === 'maybe') return `You said ${said} on ${day(p.ts)}. It is close, but trail cannot tell if you meant this.`;
  if (r.verdict === 'unseen') return `Not from your messages. It was in ${r.from}.`;
  return `${r.saysYouSaid ? 'It claims a person asked for it. No message of yours does. ' : ''}${p ? `The closest thing you said: ${said} (${day(p.ts)}).` : 'Nothing you said comes close.'}`;
}
export function spreadLine(r) {
  const files = [...new Set(r.files.map((f) => `${f.file.split(/[\\/]/).slice(-2).join('/')}${f.line ? `:${f.line}` : ''}`))];
  return [plural(r.sessions, 'session'), r.projects > 1 && plural(r.projects, 'project'), r.clients.map(clientLabel).join(' and '), `first seen ${day(r.first.ts)} in ${VIA[r.first.via]}`, files.length && `now in ${files.slice(0, 2).join(', ')}${files.length > 2 ? ` and ${files.length - 2} more` : ''}`].filter(Boolean).join(' · ');
}
const GROUPS = [['nobody', 'Nobody gave these', 'No message of yours asks for them.'], ['widened', 'You said less than this', 'You set a limit. It was lost on the way.'], ['maybe', 'Close to something you said', 'Words alone cannot settle these.'], ['unseen', 'From a file or a skill', 'They were already there when these sessions began.'], ['yours', 'Yours', 'Traced to your own words.']];

export function rulesPage(d, { demo = false } = {}) {
  const stamps = d.rules.flatMap((r) => [r.first.ts, r.last, r.person?.ts]).filter(Boolean).map((t) => +new Date(t)); const lo = Math.min(...stamps), hi = Math.max(...stamps, lo + 864e5); const x = (ts) => 30 + ((+new Date(ts) - lo) / (hi - lo)) * 560;
  const strip = (r) => {
    const a = x(r.first.ts), b = x(r.last); let p = r.person && x(r.person.ts); if (p != null && Math.abs(p - a) < 16) p = r.person.before ? a - 16 : a + 16; const from = r.verdict === 'nobody' || r.verdict === 'unseen' ? null : p;
    const seen = new Map(); for (const c of r.carries) { const k = `${c.session}${c.via}`; if (!seen.has(k)) seen.set(k, c); }
    return `<svg viewBox="0 0 600 34" role="img" aria-label="${esc(`${from == null ? 'No person at the start. ' : `You, ${day(r.person.ts)}. `}Passed on in ${plural(r.sessions, 'session')}, ${day(r.first.ts)} to ${day(r.last)}.`)}"><line x1="10" x2="590" y1="17" y2="17" class="axis"/><line x1="${a}" x2="${b}" y1="17" y2="17" class="run"/>${from != null ? `<line x1="${Math.min(from, a)}" x2="${Math.max(from, a)}" y1="17" y2="17" class="${r.verdict === 'yours' ? 'run' : 'loose'}"/><circle cx="${from}" cy="17" r="7" class="you"/>` : ''}${[...seen.values()].map((c) => (c.via === 'file' ? `<rect x="${x(c.ts) - 4.5}" y="12.5" width="9" height="9" class="carry"><title>${esc(day(c.ts))}: ${esc(c.where)}</title></rect>` : `<line x1="${x(c.ts)}" x2="${x(c.ts)}" y1="9" y2="25" class="carry"><title>${esc(day(c.ts))}: ${esc(VIA[c.via])}</title></line>`)).join('')}</svg>`;
  };
  const cmd = (r, what) => `<button type="button" data-copy="trail rules ${what} ${r.id}">${what === 'keep' ? 'Make it mine' : 'Stop it'}</button>`;
  const rule = (r) => `<article><div><h3>${esc(r.text)}</h3>${strip(r)}<p class="spread">${esc(spreadLine(r))}</p></div><div class="why"><p>${esc(originLine(r))}</p>${r.decision ? `<p class="done">${r.decision.state === 'kept' ? 'You made this yours' : 'You stopped this'} on ${day(r.decision.at)}.${r.decision.back ? ` It came back ${plural(r.decision.back, 'time')}.` : ''}</p>` : ''}${r.verdict === 'yours' || (r.decision && !r.decision.back) ? '' : `<p class="act">${cmd(r, 'keep')}${cmd(r, 'stop')}</p>`}${r.wordings.length > 1 ? `<details><summary>${plural(r.wordings.length, 'wording')}</summary><ul>${r.wordings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}</div></article>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>Rules nobody gave</title><style>
:root{--bg:#0B0C0E;--ink:#ECEDEE;--mid:#A7ACB3;--dim:#7A8089;--line:#25282D;--lime:#BFFF00;--teal:#2DD4BF}*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:1120px;margin:0 auto;padding:64px 24px 96px}
h1{font-size:clamp(34px,6vw,64px);line-height:1.04;letter-spacing:-.025em;margin:0 0 16px;max-width:17ch;text-wrap:balance}.lede{color:var(--mid);max-width:62ch;margin:0}
.key{display:flex;flex-wrap:wrap;gap:8px 24px;margin:28px 0 0;color:var(--mid);font-size:14px}.key span{display:inline-flex;align-items:center;gap:8px}.key svg{width:18px;height:18px}
section{margin-top:64px}h2{font-size:22px;letter-spacing:-.01em;margin:0}h2 b{font-variant-numeric:tabular-nums}h2+p{color:var(--mid);margin:2px 0 0}
article{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:16px 48px;padding:26px 0;border-top:1px solid var(--line)}section>article:first-of-type{margin-top:18px}
h3{font-size:20px;line-height:1.35;font-weight:600;margin:0;overflow-wrap:anywhere;text-wrap:pretty}article svg{display:block;width:100%;height:auto;margin:14px 0 6px}
.axis{stroke:var(--line);stroke-width:1}.run{stroke:var(--mid);stroke-width:1.5}.loose{stroke:var(--lime);stroke-width:1.5;stroke-dasharray:3 4}.carry{stroke:var(--ink);stroke-width:2;fill:var(--ink)}.you{fill:var(--bg);stroke:var(--lime);stroke-width:3}
.spread,details{color:var(--dim);font-size:14px;margin:0;overflow-wrap:anywhere}.why p{margin:0 0 14px;overflow-wrap:anywhere}.why .done{color:var(--teal)}.act{display:flex;gap:10px;flex-wrap:wrap}
button{font:inherit;font-size:14px;font-weight:600;padding:9px 14px;min-height:40px;border-radius:6px;border:1px solid var(--mid);background:none;color:var(--ink);cursor:pointer}button:hover{border-color:var(--lime)}button:focus-visible,summary:focus-visible{outline:2px solid var(--lime);outline-offset:3px}
summary{cursor:pointer;padding:4px 0}ul{margin:6px 0 0;padding-left:18px}section>details>summary{color:var(--ink);font-size:22px;font-weight:700}
#say{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:6px;font:14px/1.4 ui-monospace,Menlo,monospace;max-width:calc(100vw - 32px)}#say:empty{display:none}
@media(max-width:760px){main{padding-top:40px}article{grid-template-columns:1fr}}</style><main>
<h1>${d.counts.nobody ? `Your agents follow ${plural(d.counts.nobody, 'rule')} nobody gave` : d.counts.widened ? `Your agents took ${plural(d.counts.widened, 'rule')} further than you said` : 'No rule here is without a source'}</h1>
${demo ? '<p class="lede"><b>This is a made-up example.</b></p>' : ''}<p class="lede">Read from ${plural(d.sessions, 'session')} on this computer${d.since ? ` since ${day(d.since)}` : ''}, against ${d.personSentences.toLocaleString('en-US')} sentences you typed. Nothing was sent anywhere. What you said out loud, in another app, or before then is not in here.</p>
<div class="key"><span><svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="6.5" class="you"/></svg>you said it</span><span><svg viewBox="0 0 18 18"><line x1="9" x2="9" y1="1" y2="17" class="carry"/></svg>an agent told another agent</span><span><svg viewBox="0 0 18 18"><rect x="4.5" y="4.5" width="9" height="9" class="carry"/></svg>an agent wrote it in a file</span></div>
${GROUPS.map(([k, title, sub]) => { const list = d.rules.filter((r) => r.verdict === k); if (!list.length) return ''; const body = list.map(rule).join(''); return k === 'yours' || k === 'unseen' ? `<section><details><summary>${title} · ${list.length}</summary>${body}</details></section>` : `<section><h2>${title} · <b>${list.length}</b></h2><p>${sub}</p>${body}</section>`; }).join('')}
</main><div id="say" role="status"></div><script>
let t;document.addEventListener('click',async(e)=>{const b=e.target.closest('[data-copy]');if(!b)return;const c=b.dataset.copy;let ok=true;try{await navigator.clipboard.writeText(c)}catch{ok=false}const s=document.getElementById('say');s.textContent=(ok?'Copied. Paste in your terminal: ':'Run in your terminal: ')+c;clearTimeout(t);t=setTimeout(()=>s.textContent='',9000)});
</script></html>`;
}
