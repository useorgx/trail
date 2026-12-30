// `trail receipt --pr`: a collapsible Markdown block for a pull request description, counted from the most recent
// agent session(s) in this repository and branch. Counts and named-wall names only: no prompts, paths, code, project
// or branch names. A line whose number cannot be counted from local data is left out, never printed as 0.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { loadSessions, loadAdoptions } from './store.mjs';
import { readCorpus } from './marks.mjs';
import { wallById } from './walls.mjs';
import { pairCounts, pairLog, PROGRAMS, repoOf } from './pair.mjs';

const git = (args, cwd) => { try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim() || null; } catch { return null; } };
const HOME_RULE = /\/\.(claude|codex)\//;
// A session records the folder as the agent saw it; git reports the resolved one (/tmp is /private/tmp on macOS).
const realCache = new Map();
const real = (dir) => { if (!dir) return dir; if (!realCache.has(dir)) { let r = dir; try { r = fs.realpathSync(dir); } catch {} realCache.set(dir, r); } return realCache.get(dir); };
const within = (dir, root) => !!dir && !!root && (dir === root || dir.startsWith(root + path.sep) || real(dir) === real(root) || real(dir).startsWith(real(root) + path.sep));

/** Which stored sessions the block covers, and why. @returns {{sessions:any[], scope:'branch'|'latest'|'none'}} */
export function pickSessions(all, { root, branch, limit, since } = {}) {
  const here = all.filter((s) => within(s.cwd, root)).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  if (!here.length) return { sessions: [], scope: 'none' };
  // Newer records carry the branch the session ran on. Older ones do not, so only the latest session is used.
  // `since`: when this branch left the default branch. A branch name gets reused, and work from before the fork is not this pull request's.
  const onBranch = branch ? here.filter((s) => s.branch === branch && (!since || !(Date.parse(s.end || s.start) < since))) : [];
  if (onBranch.length) return { sessions: onBranch.slice(-(limit || 20)), scope: 'branch', total: onBranch.length };
  return { sessions: here.slice(-(limit || 1)), scope: limit > 1 ? 'recent' : 'latest' };
}

/** The numbers behind the block. Fields are absent (not zero) when they cannot be counted. */
export function prReceiptData(all, { root, branch, limit, since, adoptions = loadAdoptions(), K = readCorpus(all) } = {}) {
  const { sessions, scope, total } = pickSessions(all, { root, branch, limit, since }); if (!sessions.length) return null;
  const d = { sessions: sessions.length, scope, ...(total > sessions.length ? { of: total } : {}) };
  const counted = sessions.filter((s) => s.checks && Number.isFinite(s.checks.attempted));
  if (counted.length) d.checks = { attempted: counted.reduce((a, s) => a + s.checks.attempted, 0), passed: counted.reduce((a, s) => a + s.checks.passed, 0), from: counted.length };
  // Walls hit: named walls by name; walls grouped from error text only as a count.
  const known = new Map(K.walls.map((w) => [w.sig, w])); const named = new Map(); let unnamed = 0;
  for (const s of sessions) for (const x of s.walls || []) { if (!known.has(x.sig)) continue; if (x.named && wallById(x.sig)) named.set(x.sig, (named.get(x.sig) || 0) + 1); else unnamed++; }
  d.hit = { named: [...named.keys()].map((sig) => ({ id: sig, name: wallById(sig).name })), unnamed };
  // Avoided: a rule adopted before these sessions, for a wall hit here before the rule, run in the same client and
  // permission mode as those earlier hits (otherwise the wall could not have happened and nothing was avoided).
  const avoided = []; const recurred = []; let comparable = 0;
  for (const ad of adoptions) {
    const w = known.get(ad.sig); if (!w) continue; const at = Date.parse(ad.at);
    const scopeDir = HOME_RULE.test(ad.target || '') ? null : path.dirname(ad.target || ''); if (scopeDir && !within(root, scopeDir) && !within(scopeDir, root)) continue;
    const prior = w.list.filter((x) => Date.parse(x.start) < at && (!scopeDir || within(x.cwd, scopeDir))); if (!prior.length) continue;
    const same = new Set(prior.map((x) => `${x.client}|${x.mode || 'unknown'}`));
    const after = sessions.filter((s) => Date.parse(s.start) >= at && same.has(`${s.client}|${s.mode || 'unknown'}`)); if (!after.length) continue;
    comparable++; const name = w.named && wallById(w.sig) ? w.name : null;
    (after.some((s) => (s.walls || []).some((x) => x.sig === ad.sig)) ? recurred : avoided).push(name);
  }
  if (comparable) d.rules = { comparable, avoided, recurred };
  return d;
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const names = (xs, extra = 0, word = 'other') => { const n = xs.filter(Boolean); const rest = xs.length - n.length + extra; return [...n, ...(rest ? [`${rest} ${word}`] : [])].join('; '); };
export function prReceiptMarkdown(d) {
  const where = d.scope === 'branch' ? (d.of ? `the ${d.sessions} most recent of ${d.of} agent sessions on this branch` : `${plural(d.sessions, 'agent session')} on this branch`) : d.scope === 'latest' ? 'the most recent agent session in this repository' : `the ${d.sessions} most recent agent sessions in this repository`;
  const L = ['<details>', `<summary>Trail receipt: ${where}</summary>`, ''];
  if (d.checks) { const part = d.checks.from < d.sessions ? ` (counted in ${d.checks.from} of ${d.sessions} sessions)` : '';
    L.push(`- Checks attempted (test, typecheck, lint, build): ${d.checks.attempted}${part}`, `- Checks passed: ${d.checks.passed}`); }
  if (d.rules) L.push(`- Known walls avoided because of adopted rules: ${d.rules.avoided.length} of ${d.rules.comparable}${d.rules.avoided.length ? ` (${names(d.rules.avoided, 0, 'not in the named catalog')})` : ''}`);
  const hits = d.hit.named.length + d.hit.unnamed;
  L.push(`- Walls hit: ${hits}${hits ? ` (${names(d.hit.named.map((w) => w.name), d.hit.unnamed, 'not in the named catalog')})` : ''}${d.rules?.recurred.length ? `; ${d.rules.recurred.length} despite an adopted rule` : ''}`);
  if (d.pair) L.push(`- Reviewed by the other maker's agent (${d.pair.by.join(', ')}): ${plural(d.pair.reviews, 'review')}, ${plural(d.pair.sentBack, 'problem')} sent back, last review ${d.pair.last}`);
  L.push('', 'Counted on the author\'s machine by [orgx trail](https://github.com/useorgx/trail) from local agent session logs. Counts and named-wall names only.', '</details>');
  return L.join('\n');
}

/** For the CLI: reads the store for the repository and branch the command runs in. */
export function prReceipt({ cwd = process.cwd(), limit } = {}) {
  const root = git(['rev-parse', '--show-toplevel'], cwd) || cwd; const branch = git(['symbolic-ref', '--short', '-q', 'HEAD'], cwd); // null on a detached HEAD: then only the latest session is used
  // Where the branch forked from the default branch (or, on the default branch itself, its last commit).
  const base = ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master'].map((b) => git(['merge-base', 'HEAD', b], cwd)).find(Boolean);
  const forked = base ? Number(git(['show', '-s', '--format=%ct', base], cwd)) * 1000 : NaN;
  const d = prReceiptData(loadSessions(), { root, branch, limit, since: Number.isFinite(forked) && forked > 0 ? forked : undefined });
  // Reviews by `trail pair` on this branch. The last one is what a reader needs: found nothing, left something open, or never ran.
  const repo = d && branch ? repoOf(root) : null; const log = repo ? pairLog({ repo: repo.id, branch, since: forked > 0 ? forked : undefined }) : [];
  if (log.length) d.pair = { ...pairCounts(log), by: [...new Set(log.map((e) => PROGRAMS[e.reviewer].label))], last: { clear: 'found nothing to fix', sent_back: 'sent problems back', open: `left ${log.at(-1).found} open`, not_run: 'could not run' }[log.at(-1).result] };
  return d ? { data: d, markdown: prReceiptMarkdown(d) } : null;
}
