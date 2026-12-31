// Before the first upload to OrgX from a terminal: what would go, in plain words with a real example from this
// machine, then one question. Scripts, --yes and later uploads are not asked.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './store.mjs';

const DONE = path.join(HOME, 'upload-seen.json');
const read = (file) => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };

/** Someone who already said yes, or already sent this kind of thing, is not asked again. */
export function uploadSeen(kind) {
  if (read(DONE)[kind]) return true;
  const field = { outlines: 'sessions', receipts: 'receipts' }[kind];
  const sent = read(path.join(HOME, 'sync.json'));
  return !!field && Object.values(sent.destinations || {}).some((d) => Object.keys(d?.[field] || {}).length > 0);
}
export function markUploadSeen(kind) {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.writeFileSync(DONE, JSON.stringify({ ...read(DONE), [kind]: new Date().toISOString() }), { mode: 0o600 });
}

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
// One line of the person's own text. Control characters could move the cursor and hide what follows.
const line = (s, max = 110) => { const t = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const day = (t) => String(t || '').slice(0, 10);

export function outlinePreview(r) {
  const s = r.example; const out = [`  To ${r.url}`, '', '  What goes', ...(!r.sessions ? [] : [`    ${plural(r.sessions, 'session')} from ${r.repos.slice(0, 6).map((x) => line(x, 40)).join(', ')}${r.repos.length > 6 ? ` and ${r.repos.length - 6} more` : ''}`,
    '    For each: the project folder\'s name, start and end times, counts of tool calls and failures,',
    '    the order of steps as single letters, pull request numbers and OrgX artifact ids.'])];
  if (r.privacy === 'bounded') out.push('    Thread titles too, because you asked for them with --with-titles.');
  if (r.adoptions) out.push(`    ${plural(r.adoptions, 'adopted fix', 'adopted fixes')}: which one, when, and how often the failure came back.`);
  out.push('', '  What stays here', '    Transcripts, prompts, commands, file contents, file paths and commit messages.');
  if (s) {
    const titles = s.threads.filter((t) => t.title);
    out.push('', '  One of them', `    ${line(s.repo, 60)} on ${day(s.started_at)}: ${plural(s.tool_calls, 'tool call')}, ${s.failed_calls} failed, ${plural(s.threads.length, 'thread')}`);
    if (titles.length) out.push(`    First title: ${line(titles[0].title)}`);
  }
  return out;
}

/** Receipts carry the person's own words, so the example shows them. */
export function receiptPreview(r, { automatic = null } = {}) {
  const x = r.example; const s = r.signals?.example;
  const out = [`  To ${r.url}`, '', '  What goes', automatic ? `    From now on, what you ask ${automatic} on this computer, as you work.` : `    ${plural(r.receipts, 'receipt')}${r.pending > r.receipts ? ` now, of ${r.pending.toLocaleString('en-US')} not sent yet` : ''}`,
    '    For each: what you asked, summaries, the commands that ran and short pieces of their output.'];
  if (!automatic && r.signals?.pending) out.push(`    ${plural(r.signals.pending, 'moment')} where you corrected or refused something, or stated a rule, with the words around it.`);
  out.push(`    Known secret formats are removed first. ${/masking off/.test(r.privacy) ? 'Names, emails and phone numbers are NOT masked: `trail privacy --pii on` masks them.' : 'Names, emails and phone numbers are masked first.'}`,
    '', '  What stays here', '    Full transcripts and whole files.');
  if (x) {
    const command = x.actions?.find((a) => a.summary); const seen = x.evidence?.find((e) => e.excerpt);
    out.push('', automatic ? '  One from your latest work, as it would have gone' : '  One of them');
    for (const [name, value] of [['You asked', x.intent?.summary], ['It did', command?.summary], ['It saw', seen?.excerpt], ['Outcome', x.outcome?.summary]]) if (value) out.push(`    ${`${name}:`.padEnd(11)} ${line(value)}`);
  }
  if (!automatic && s?.text) out.push(`    ${'A moment:'.padEnd(11)} ${line(s.text)}`);
  return out;
}

/**
 * True when the upload may go ahead. `preview` is only built for someone who is about to be asked, and if it fails
 * the error is the caller's to print: nothing has been sent.
 */
export async function confirmFirstUpload({ kind, preview, ask, everything, automatic = false, interactive = !!(process.stdin.isTTY && process.stdout.isTTY), assumeYes = false, log = console.log }) {
  if (!interactive || assumeYes || uploadSeen(kind)) return true;
  const lines = await preview();
  if (!lines) return true; // nothing to send, so nothing to agree to
  log(['', automatic ? '  Before this turns on' : '  Before the first upload', '', ...lines, '', `  To read one in full: ${everything}`, ''].join('\n'));
  if (!(await ask(automatic ? '  Turn it on? [y/N] ' : '  Send it? [y/N] '))) { log(automatic ? '\n  Left off. Nothing was sent.' : '\n  Nothing was sent.'); return false; }
  markUploadSeen(kind);
  return true;
}
