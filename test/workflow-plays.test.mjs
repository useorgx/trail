// Release 0.10: trail last, the PR receipt, provenance on adopted blocks, the ratchet line, the catalog match in
// "next", finding-level marks, the efficiency screen, and the pricing undercounts fixed along the way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trail-plays-')));
const store = path.join(tmp, 'store'); process.env.TRAIL_HOME = store; process.env.TRAIL_NO_KEYCHAIN = '1';
const { writeDemo } = await import('../src/demo.mjs'); writeDemo(store);
const { corpus } = await import('../src/metrics.mjs');
const { loadSessions } = await import('../src/store.mjs');
const bin = new URL('../bin/trail.mjs', import.meta.url).pathname;
let homes = 0;
/** A fresh machine: its own HOME and trail folder. */
const machine = () => { const home = path.join(tmp, `home-${++homes}`); fs.mkdirSync(home); return { home, env: { HOME: home, USERPROFILE: home, TRAIL_HOME: path.join(home, '.orgx', 'trail') } }; };
// Every run gets a HOME with no agent history unless the test supplies one: a test must never read the real one.
const noHistory = path.join(tmp, 'home-0'); fs.mkdirSync(noHistory);
const cli = (args, env = {}, cwd) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', timeout: 30000, cwd, env: { ...process.env, HOME: noHistory, USERPROFILE: noHistory, ...env } });
const clean = (r) => { assert.equal(r.error, undefined, 'must exit on its own'); assert.doesNotMatch(r.stdout + r.stderr, /NaN|Invalid Date|undefined|\n\s+at .+:\d+:\d+/); return r; };

// ---- Claude Code transcript lines ---------------------------------------------------------------------------------
let n = 0; const ts = () => new Date(Date.UTC(2026, 10, 20, 10, 0, n++)).toISOString();
const ask = (text, extra = {}) => JSON.stringify({ type: 'user', timestamp: ts(), cwd: '/work/app', ...extra, message: { role: 'user', content: [{ type: 'text', text }] } });
const call = (id, name, input, usage) => JSON.stringify({ type: 'assistant', timestamp: ts(), message: { id: 'msg-' + id, model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'tool_use', id, name, input }], ...(usage ? { usage } : {}) } });
const result = (id, content, isError = false) => JSON.stringify({ type: 'user', timestamp: ts(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content }] } });
const denied = (cmd) => `Permission to use Bash with command ${cmd} has been denied.`;
const writeClaude = (home, name, lines, mtime) => { const dir = path.join(home, '.claude', 'projects', 'proj'); fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, name + '.jsonl'); fs.writeFileSync(f, lines.join('\n') + '\n'); if (mtime) fs.utimesSync(f, mtime, mtime); return f; };
const looping = () => [ask('fix the flaky checkout test'), call('a1', 'Read', { file_path: '/work/app/a.ts' }), result('a1', 'ok'),
  call('a2', 'Bash', { command: 'cd api && pnpm test' }), result('a2', denied('cd api && pnpm test'), true),
  call('a3', 'Read', { file_path: '/work/app/b.ts' }), result('a3', 'ok'),
  call('a4', 'Bash', { command: 'cd web && pnpm lint' }), result('a4', denied('cd web && pnpm lint'), true)];

test('trail last: finds the first step that repeats a failure, and says so honestly when there is none', async () => {
  const { firstRepeat, lastText } = await import('../src/last.mjs'); const { threadify } = await import('../src/classify.mjs'); const { readClaude } = await import('../src/adapters.mjs');
  const read = async (lines) => { const f = path.join(tmp, `t-${n++}.jsonl`); fs.writeFileSync(f, lines.join('\n') + '\n'); const s = await readClaude(f); threadify(s); return s.ev; };
  const wall = firstRepeat(await read(looping()));
  assert.equal(wall.kind, 'wall'); assert.equal(wall.wall.id, 'denied-chain'); assert.equal(wall.step, 5, 'the ask is step 1; the second denied chain is the fifth step'); assert.equal(wall.firstStep, 3);
  const boom = (id, text) => [call(id, 'Bash', { command: 'node scripts/build-all.js' }), result(id, text, true)];
  const retry = firstRepeat(await read([ask('build it'), ...boom('b1', 'Error: missing input manifest for the bundle'), ...boom('b2', 'TypeError: the config loader returned nothing at all')]));
  assert.equal(retry.kind, 'retry'); assert.equal(retry.step, 3); assert.match(retry.pointer, /ran the same failing Bash call again/);
  const same = firstRepeat(await read([ask('build it'), ...boom('c1', 'Error: missing input manifest for the bundle'), call('c2', 'Bash', { command: 'node scripts/build-one.js' }), result('c2', 'Error: missing input manifest for the bundle', true)]));
  assert.equal(same.kind, 'same-error');
  // A failure that comes back after an edit is iteration, not a loop.
  const iterating = [ask('build it'), ...boom('d1', 'Error: missing input manifest for the bundle'), call('d2', 'Edit', { file_path: '/work/app/build.js' }), result('d2', 'ok'), ...boom('d3', 'Error: missing input manifest for the bundle')];
  assert.equal(firstRepeat(await read(iterating)), null);
  assert.equal(firstRepeat(await read([ask('read it'), call('e1', 'Read', { file_path: '/work/app/a.ts' }), result('e1', 'ok')])), null);
  assert.match(lastText(null), /No agent session with work in it was found/);
  assert.match(lastText({ session: { label: 'Codex', steps: 3, tool_calls: 1, failed_calls: 0, pieces_of_work: 1 }, what: 'x', ended: { text: 'answered with a report' }, repeat: null }), /no repeated failure in the last session/);
});

test('trail last reads only the newest session, offers the named fix, and exits cleanly with no history', () => {
  const empty = machine(); const none = clean(cli(['last', '--plain'], empty.env));
  assert.equal(none.status, 0); assert.match(none.stdout, /No agent session with work in it was found/); assert.equal(clean(cli(['last', '--json'], empty.env)).stdout.trim(), 'null');
  assert.ok(!fs.existsSync(path.join(empty.env.TRAIL_HOME, 'sessions')), 'trail last stores nothing');
  const m = machine(); const old = new Date(Date.now() - 864e5);
  writeClaude(m.home, 'older', looping(), old);
  const r = clean(cli(['last', '--plain'], m.env));
  assert.match(r.stdout, /Claude Code/); assert.match(r.stdout, /fix the flaky checkout test/); assert.match(r.stdout, /step 5 of 5: hit “Loops and chained shell commands get denied” again \(first at step 3\)/); assert.match(r.stdout, /trail adopt denied-chain/);
  const j = JSON.parse(cli(['last', '--json'], m.env).stdout); assert.equal(j.repeat.step, 5); assert.equal(j.repeat.fix.command, 'npx -y @useorgx/trail adopt denied-chain'); assert.equal(j.session.tool_calls, 4);
  writeClaude(m.home, 'newer', [ask('summarize the release notes'), call('n1', 'Read', { file_path: '/work/app/NOTES.md' }), result('n1', 'ok')]);
  const latest = clean(cli(['last', '--plain'], m.env));
  assert.match(latest.stdout, /summarize the release notes/); assert.match(latest.stdout, /no repeated failure in the last session/); assert.doesNotMatch(latest.stdout, /trail adopt/);
});

// ---- PR receipt ---------------------------------------------------------------------------------------------------
const sess = (id, extra = {}) => ({ id, client: 'claude', mode: 'default', cwd: '/repo', project: 'secret-project', start: '2026-11-10T10:00:00Z', tools: 0, errs: 0, denied: 0, asks: 0, steers: { human: 0, cont: 0 }, threads: [], walls: [], ...extra });
const hit = (sig, named = true) => ({ sig, named, n: 2, sample: 'x', tool: 'Bash' });

test('trail receipt --pr: counts and named-wall names only, and a number that cannot be counted is left out', async () => {
  const { prReceiptData, prReceiptMarkdown, pickSessions } = await import('../src/pr-receipt.mjs');
  const before = [1, 2, 3].map((i) => sess(`b${i}`, { start: `2026-11-0${i}T10:00:00Z`, walls: [hit('port'), hit('no-module')] }));
  const mine = [sess('m1', { branch: 'feat/x', start: '2026-11-20T10:00:00Z', checks: { attempted: 4, passed: 3, failed: 1 }, walls: [hit('no-module')] }), sess('m2', { branch: 'feat/x', start: '2026-11-21T10:00:00Z', checks: { attempted: 2, passed: 2, failed: 0 } })];
  const all = [...before, ...mine, sess('other', { cwd: '/elsewhere', branch: 'feat/x', start: '2026-11-22T10:00:00Z' })];
  const adoptions = [{ sig: 'port', id: 'port', at: '2026-11-15T00:00:00Z', target: '/repo/AGENTS.md' }, { sig: 'no-module', id: 'no-module', at: '2026-11-15T00:00:00Z', target: '/repo/AGENTS.md' }];
  const d = prReceiptData(all, { root: '/repo', branch: 'feat/x', adoptions, K: corpus(all, adoptions) });
  assert.equal(d.sessions, 2); assert.equal(d.scope, 'branch'); assert.deepEqual(d.checks, { attempted: 6, passed: 5, from: 2 });
  assert.deepEqual(d.rules.avoided, ['Dev server port already in use']); assert.equal(d.rules.comparable, 2); assert.equal(d.rules.recurred.length, 1);
  const md = prReceiptMarkdown(d);
  assert.ok(md.startsWith('<details>\n<summary>Trail receipt: 2 agent sessions on this branch</summary>')); assert.ok(md.trimEnd().endsWith('</details>'));
  assert.match(md, /- Checks attempted \(test, typecheck, lint, build\): 6\n- Checks passed: 5/);
  assert.match(md, /- Known walls avoided because of adopted rules: 1 of 2 \(Dev server port already in use\)/);
  assert.match(md, /- Walls hit: 1 \(A dependency is missing \(broken node_modules\)\); 1 despite an adopted rule/);
  assert.doesNotMatch(md, /secret-project|\/repo|feat\/x|[—–]/, 'no project, path or branch name');
  // A rule is not credited when the sessions ran in a different permission mode than the earlier hits.
  const moved = mine.map((s) => ({ ...s, mode: 'dontAsk', walls: [] }));
  assert.equal(prReceiptData([...before, ...moved], { root: '/repo', branch: 'feat/x', adoptions, K: corpus([...before, ...moved], adoptions) }).rules, undefined);
  // Older records carry no branch and no check counts: the latest session only, and the check lines are left out.
  const old = [sess('o1', { start: '2026-10-01T10:00:00Z' }), sess('o2', { start: '2026-10-02T10:00:00Z', walls: [hit('Bash: some private error text', false)] })];
  assert.deepEqual(pickSessions(old, { root: '/repo', branch: 'main' }).sessions.map((s) => s.id), ['o2']);
  const od = prReceiptData(old, { root: '/repo', branch: 'main', adoptions: [], K: corpus(old) }); const omd = prReceiptMarkdown(od);
  assert.equal(od.checks, undefined); assert.doesNotMatch(omd, /Checks|avoided|private error text/); assert.match(omd, /the most recent agent session in this repository/); assert.match(omd, /- Walls hit: 0\n/);
  assert.equal(prReceiptData(old, { root: '/nowhere', branch: 'main', adoptions: [], K: corpus(old) }), null);
  // A reused branch name: sessions that ended before the branch forked are not this pull request's.
  assert.deepEqual(pickSessions(mine, { root: '/repo', branch: 'feat/x', since: Date.parse('2026-11-20T12:00:00Z') }).sessions.map((s) => s.id), ['m2']);
});

test('trail receipt --pr runs in a repository; `receipt` alone points at both commands; `receipts` is unchanged', async () => {
  const m = machine(); const repo = path.join(m.home, 'repo'); fs.mkdirSync(repo);
  const g = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' }); g('init', '-q'); g('checkout', '-q', '-b', 'feat/receipt');
  const hint = cli(['receipt'], m.env, repo); assert.equal(hint.status, 1); assert.match(hint.stderr, /trail receipt --pr/); assert.match(hint.stderr, /trail receipts/);
  const none = clean(cli(['receipt', '--pr'], m.env, repo)); assert.equal(none.status, 1); assert.equal(none.stdout, ''); assert.match(none.stderr, /no agent session was found for this repository/);
  const here = { cwd: repo, gitBranch: 'feat/receipt' };
  writeClaude(m.home, 'work', [ask('add the endpoint and run the tests', here), call('p1', 'Edit', { file_path: `${repo}/src/a.ts` }), result('p1', 'ok'),
    call('p2', 'Bash', { command: 'pnpm vitest run' }), result('p2', 'Tests  2 failed | 5 passed', true), call('p3', 'Edit', { file_path: `${repo}/src/a.ts` }), result('p3', 'ok'),
    call('p4', 'Bash', { command: 'pnpm vitest run' }), result('p4', 'Tests  7 passed'), call('p5', 'Bash', { command: 'npx tsc --noEmit' }), result('p5', '')]);
  const r = clean(cli(['receipt', '--pr'], m.env, repo)); assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /<summary>Trail receipt: 1 agent session on this branch<\/summary>/); assert.match(r.stdout, /Checks attempted \(test, typecheck, lint, build\): 3\n- Checks passed: 2/); assert.match(r.stdout, /Walls hit: 0/);
  assert.doesNotMatch(r.stdout, /add the endpoint|src\/a\.ts|feat\/receipt|vitest/, 'no prompt, path, branch or command');
  assert.equal(JSON.parse(cli(['receipt', '--pr', '--json', '--no-scan'], m.env, repo).stdout).checks.attempted, 3);
  const list = clean(cli(['receipts', '--plain'], m.env, repo)); assert.equal(list.status, 0); assert.match(list.stdout, /1 receipts/);
});

// ---- provenance on adopted blocks ---------------------------------------------------------------------------------
test('adopted blocks name the fix, its public page and how to remove it, with no counts; unadopt removes old and new blocks', async () => {
  const { adoptPreview, provenance } = await import('../src/adopt.mjs');
  const named = adoptPreview({ sig: 'denied-chain', sessions: 412 }, path.join(tmp, 'none.md')).block; const head = named.trim().split('\n')[0];
  assert.match(head, /^<!-- orgx-trail:denied-chain adopted \d{4}-\d{2}-\d{2} · fix denied-chain · https:\/\/useorgx\.com\/trail\/fixes\/denied-chain · remove with: npx -y @useorgx\/trail unadopt denied-chain -->$/);
  assert.equal(named.trim().split('\n').length, 3, 'one provenance line, the rule, the closing marker');
  assert.doesNotMatch(named.replace(/adopted \d{4}-\d{2}-\d{2}/, ''), /\d/, 'no counts or measured effects in the file');
  const own = adoptPreview({ sig: 'Bash: error: cannot lock ref "…"', sessions: 7 }, path.join(tmp, 'none.md')).block;
  assert.doesNotMatch(own, /useorgx\.com|\b7\b|seen in 7/, 'a wall grouped from local error text has no public page and no count'); assert.match(own, /remove with: npx -y @useorgx\/trail unadopt bash-error-cannot-lock-ref/);
  assert.ok(provenance('port', 'port', '2026-12-02').includes('https://useorgx.com/trail/fixes/port'));
  const m = machine(); const target = path.join(m.home, 'AGENTS.md'); const keep = '# Team rules\n\n- Keep commits small.\n';
  // A block written by 0.9 (counts in the marker), with its ledger entry.
  const oldBlock = '\n<!-- orgx-trail:port adopted 2026-10-01 · seen in 14 sessions · remove with: trail unadopt port -->\n- Old rule text.\n<!-- /orgx-trail:port -->\n';
  fs.writeFileSync(target, keep + oldBlock); fs.mkdirSync(m.env.TRAIL_HOME, { recursive: true });
  fs.writeFileSync(path.join(m.env.TRAIL_HOME, 'adoptions.json'), JSON.stringify([{ sig: 'port', id: 'port', at: '2026-10-01T00:00:00Z', target, rule: 'Old rule text.', sessionsBefore: 14 }]));
  assert.match(cli(['unadopt', 'port'], m.env).stdout, /Removed 1 block/); assert.equal(fs.readFileSync(target, 'utf8').trim(), keep.trim());
  // A block written by this version.
  assert.equal(cli(['adopt', 'denied-chain', '--to', target, '--yes'], m.env).status, 0);
  assert.match(fs.readFileSync(target, 'utf8'), /fix denied-chain · https:\/\/useorgx\.com\/trail\/fixes\/denied-chain · remove with: npx -y @useorgx\/trail unadopt denied-chain -->\n- In don’t-ask mode, shell loops/);
  assert.match(cli(['unadopt', 'denied-chain'], m.env).stdout, /Removed 1 block/); assert.equal(fs.readFileSync(target, 'utf8').trim(), keep.trim());
  // A block with no local record (committed by a teammate, or the ledger is gone): found by its marker.
  fs.writeFileSync(target, keep + oldBlock); assert.match(cli(['unadopt', 'port'], m.env, m.home).stdout, /Removed 1 block/); assert.equal(fs.readFileSync(target, 'utf8').trim(), keep.trim());
  const elsewhere = path.join(m.home, 'docs.md'); fs.writeFileSync(elsewhere, keep + named);
  assert.match(cli(['unadopt', 'denied-chain'], m.env, m.home).stdout, /Nothing adopted under that id/);
  assert.match(cli(['unadopt', 'denied-chain', '--from', elsewhere], m.env, m.home).stdout, /Removed 1 block/); assert.equal(fs.readFileSync(elsewhere, 'utf8').trim(), keep.trim());
});

// ---- ratchet line -------------------------------------------------------------------------------------------------
test('ratchet: held, recurred and new walls; a client or mode switch is never reported as held; a first run claims nothing', async () => {
  const { ratchet, ratchetLine } = await import('../src/ratchet.mjs');
  const eff = (o) => ({ confounded: false, after: { sessions: 6, hit: 0 }, ...o });
  const K = { walls: [{ sig: 'port', adopted: eff() }, { sig: 'heap', adopted: eff({ after: { sessions: 6, hit: 2 } }) }, { sig: 'denied-chain', adopted: eff({ confounded: true, confoundedBy: 'client' }) }, { sig: 'no-module', adopted: eff({ after: { sessions: 0, hit: 0 } }) }, { sig: 'disk-full' }], marked: [] };
  const ads = ['port', 'heap', 'denied-chain', 'no-module', 'auth-expired'].map((sig) => ({ sig }));
  const r = ratchet(K, ads, { at: '2026-11-30T09:00:00Z', walls: ['port', 'heap', 'denied-chain', 'no-module'] });
  assert.deepEqual({ held: r.held, recurred: r.recurred, unjudged: r.unjudged, newWalls: r.newWalls }, { held: 1, recurred: 1, unjudged: 3, newWalls: 1 });
  assert.equal(ratchetLine(r), 'ratchet  1 adopted rule held (no recurrence since adoption) · 1 recurrence · 3 not judged yet (no comparable sessions, or the client or permission mode changed) · 1 new wall since the last run (2026-11-30)');
  assert.equal(ratchetLine(ratchet(K, [], null)), '', 'first run, no adopted rules: nothing to say');
  assert.doesNotMatch(ratchetLine(ratchet(K, ads, null)), /new wall/, 'a first run has no last run to compare with');
  assert.equal(ratchetLine(ratchet({ walls: [], marked: [] }, [], { at: '2026-11-30T09:00:00Z', walls: [] })), 'ratchet  no adopted rules yet · 0 new walls since the last run (2026-11-30)');
  // End to end: the first scan prints no ratchet line and leaves a marker; the second compares against it.
  const home = path.join(tmp, 'ratchet-store'); writeDemo(home);
  const first = clean(cli(['scan', '--plain'], { TRAIL_HOME: home })); assert.doesNotMatch(first.stdout, /ratchet/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'last-run.json'), 'utf8')).walls.length, 4);
  const second = clean(cli(['scan', '--plain'], { TRAIL_HOME: home })); assert.match(second.stdout, /ratchet  no adopted rules yet · 0 new walls since the last run/);
  assert.ok(second.stdout.indexOf('ratchet') < second.stdout.indexOf('Up to date'), 'the ratchet line is at the top of the result');
});

// ---- catalog match in "next" --------------------------------------------------------------------------------------
test('a local wall that matches a named fix is offered in "next" with the rule it would write, and no adopter count', () => {
  const home = path.join(tmp, 'next-store'); writeDemo(home); const top = corpus(loadSessions()).walls.find((w) => w.named);
  const r = clean(cli(['scan', '--plain'], { TRAIL_HOME: home }));
  assert.ok(r.stdout.includes(`next  trail adopt ${top.sig}`), r.stdout); assert.ok(r.stdout.includes(`hit in ${top.sessions} sessions`));
  assert.match(r.stdout, /\n\s+\+ \S.{20,}/, 'a preview of the rule'); assert.match(r.stdout, /asks before it writes/);
  assert.doesNotMatch(r.stdout, /adopter|adopted by|people have/i);
  for (const c of ['trail card', 'trail walls', 'trail feedback']) assert.ok(r.stdout.includes(c), c);
  // Once adopted, the next unadopted named wall is offered instead.
  fs.writeFileSync(path.join(home, 'adoptions.json'), JSON.stringify([{ sig: top.sig, id: top.sig, at: new Date().toISOString(), target: path.join(tmp, 'x', 'AGENTS.md') }]));
  const after = clean(cli(['scan', '--plain'], { TRAIL_HOME: home })); assert.ok(!after.stdout.includes(`trail adopt ${top.sig} `)); assert.match(after.stdout, /next  trail adopt [a-z-]+/);
});

// ---- trail mark ---------------------------------------------------------------------------------------------------
test('trail mark: expected and wrong leave the counts at once; real does not; list and clear work; nothing leaves the machine', async () => {
  const home = path.join(tmp, 'mark-store'); writeDemo(home); const env = { TRAIL_HOME: home };
  const walls = () => JSON.parse(cli(['walls', '--json'], env).stdout); const summary = () => JSON.parse(cli(['summary'], env).stdout);
  const before = walls(); const calls = summary().wallCalls; const target = before[0];
  assert.match(clean(cli(['mark', '--list'], env)).stdout, /No marks yet/);
  const r = clean(cli(['mark', target.id, 'expected', 'our', 'nightly', 'job', 'does this on purpose'], env));
  assert.equal(r.status, 0); assert.match(r.stdout, /as expected: left out of the headline counts and the Next block/); assert.match(r.stdout, /Kept on this machine only/);
  assert.equal(fs.statSync(path.join(home, 'marks.json')).mode & 0o777, 0o600);
  assert.ok(!walls().some((w) => w.id === target.id), 'gone from the wall list'); assert.equal(summary().wallCalls, calls - target.calls, 'and from the headline count');
  const text = clean(cli(['walls'], env)).stdout; assert.ok(text.includes(`marked  1 wall not counted: ${target.name} (expected)`));
  const scan = clean(cli(['scan', '--plain'], env)).stdout; assert.ok(!scan.includes(`trail adopt ${target.id} `), 'not offered in Next'); assert.ok(scan.includes('marked  1 wall not counted'));
  const listed = clean(cli(['mark', '--list'], env)).stdout; assert.ok(listed.includes(target.id)); assert.match(listed, /expected/); assert.match(listed, /note: our nightly job does this on purpose/);
  assert.equal(JSON.parse(cli(['mark', '--list', '--json'], env).stdout)[0].verdict, 'expected');
  assert.match(clean(cli(['mark', target.id, '--clear'], env)).stdout, /It counts again/); assert.equal(summary().wallCalls, calls); assert.equal(walls().length, before.length);
  clean(cli(['mark', target.id, 'real'], env)); assert.equal(summary().wallCalls, calls, 'real is recorded and changes no count');
  clean(cli(['mark', target.id, 'wrong'], env)); assert.equal(summary().wallCalls, calls - target.calls);
  const bad = cli(['mark', target.id, 'maybe'], env); assert.equal(bad.status, 1); assert.match(bad.stderr, /real\|expected\|wrong\|missing-context/);
  const miss = cli(['mark', 'no-such-wall', 'wrong'], env); assert.equal(miss.status, 1); assert.match(miss.stderr, /No wall or finding matches/);
  // Findings that are not walls: the closing sentence of a scan.
  const { headline } = await import('../src/headline.mjs'); const goals = [...Array(12)].map(() => ({ status: 'done', checkedAfterChange: false }));
  const s = [{ mode: 'default', client: 'claude', walls: [], goals }];
  assert.equal(headline(s).kind, 'unchecked'); assert.equal(headline(s, new Set(['unchecked'])), null);
  assert.match(clean(cli(['mark', 'unchecked', 'missing-context', 'CI runs the checks'], env)).stdout, /recorded; counts are unchanged/);
});

// ---- trail efficiency ---------------------------------------------------------------------------------------------
test('trail efficiency: every dollar states its coverage, and a supplied total is labelled and never extrapolated', async () => {
  const { efficiencyData, efficiencyText, parseSpend, savedByRules } = await import('../src/efficiency.mjs');
  assert.equal(parseSpend('$1,234.50'), 1234.5); assert.equal(parseSpend('abc'), null); assert.equal(parseSpend('-5'), null); assert.equal(parseSpend(undefined), null);
  const detour = (usd) => ({ moves: 'XX', backs: [], status: 'outcome', origin: 'surprise', kind: 'recovery', cost: { usd } });
  const all = [sess('a', { cost: 60, threads: [detour(12)], walls: [hit('port')] }), sess('b', { cost: 40, threads: [detour(8)], walls: [hit('port'), hit('no-module')] }), sess('c', {}), sess('d', { usage: { input: 5, output: 5 }, model: 'made-up-model-9' })];
  const d = efficiencyData({ sessions: all, K: corpus(all), adoptions: [] });
  assert.deepEqual([d.priced_usd, d.detour_usd, d.detour_share, d.priced_sessions, d.sessions], [100, 20, 0.2, 2, 4]);
  assert.deepEqual(d.top_walls.map((w) => [w.name, w.usd]), [['Dev server port already in use', 16], ['A dependency is missing (broken node_modules)', 4]]);
  const text = efficiencyText(d);
  assert.match(text, /\$100  estimated spend Trail could price  priced 2 of 4 sessions/); assert.match(text, /not priced: 1 sessions carry no token counts, 1 ran on a model with no list price/);
  assert.match(text, /\$20  went to recoveries and repeated failures  20% of the priced spend/); assert.match(text, /adopted rules  none yet/); assert.doesNotMatch(text, /your figure/);
  const more = efficiencyText(efficiencyData({ spend: 400, sessions: all, K: corpus(all), adoptions: [] }));
  assert.match(more, /\$400  your figure \(the total you gave with --spend; Trail did not measure it\)/);
  assert.match(more, /Trail priced \$100 of it\. The 20% detour share is measured on that part only: \$20\./); assert.match(more, /The other \$300 is not priced by Trail, and no share is applied to it\./);
  assert.doesNotMatch(more, /\$80\b/, '20% of the supplied total is never printed');
  assert.match(efficiencyText(efficiencyData({ spend: 50, sessions: all, K: corpus(all), adoptions: [] })), /less than the \$100 Trail estimates at list prices[\s\S]*not applied to your figure/);
  const unpriced = [sess('x', {})]; assert.match(efficiencyText(efficiencyData({ spend: 9, sessions: unpriced, K: corpus(unpriced), adoptions: [] })), /No session could be priced[\s\S]*Trail priced none of it/);
  assert.match(efficiencyText(null), /Nothing has been read yet/);
  // Saved since adoption: only from a like-for-like, well-sampled, priced comparison.
  const wall = (adopted) => ({ name: 'W', sessions: 10, detourUsd: 50, adopted });
  const ok = { confounded: false, enough: true, beforeRate: 0.5, afterRate: 0.1, after: { sessions: 20, hit: 2 } };
  assert.deepEqual(savedByRules({ walls: [wall(ok)], marked: [] }).measured, [{ name: 'W', sessions_avoided: 8, usd: 40 }]);
  for (const bad of [{ ...ok, confounded: true }, { ...ok, enough: false }, { ...ok, afterRate: 0.6 }]) assert.equal(savedByRules({ walls: [wall(bad)], marked: [] }).measured.length, 0);
  // The CLI, on a store with and without history.
  const m = machine(); const none = clean(cli(['efficiency'], m.env)); assert.equal(none.status, 0); assert.match(none.stdout, /Nothing has been read yet/);
  const demo = clean(cli(['efficiency', '--spend', '500', '--plain'], { TRAIL_HOME: store })); assert.match(demo.stdout, /No session could be priced \(priced 0 of 48 sessions\)/); assert.match(demo.stdout, /\$500 your figure/);
  const bad = cli(['efficiency', '--spend', 'lots'], { TRAIL_HOME: store }); assert.equal(bad.status, 1); assert.match(bad.stderr, /needs a dollar amount/);
  assert.equal(JSON.parse(cli(['efficiency', '--json'], { TRAIL_HOME: store }).stdout).priced_usd, null);
});

// ---- pricing undercounts ------------------------------------------------------------------------------------------
test('pricing: workflow subagents, archived subagents and hour-long cache writes are counted', async () => {
  const { readClaude, readClaudeSubagentUsage } = await import('../src/adapters.mjs'); const { costOf, priceFor, eventsCost } = await import('../src/cost.mjs');
  const main = path.join(tmp, 'sess-wf.jsonl'); const sub = path.join(tmp, 'sess-wf', 'subagents'); const wf = path.join(sub, 'workflows', 'wf_1'); fs.mkdirSync(wf, { recursive: true });
  const line = (id, usage, side = true) => JSON.stringify({ type: 'assistant', isSidechain: side, timestamp: '2026-11-01T10:00:00Z', message: { id, model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'working on it now, one moment' }], usage } });
  fs.writeFileSync(main, line('m1', { input_tokens: 10, output_tokens: 0, cache_creation_input_tokens: 1e6, cache_creation: { ephemeral_1h_input_tokens: 4e5, ephemeral_5m_input_tokens: 6e5 } }, false) + '\n');
  fs.writeFileSync(path.join(sub, 'agent-a.jsonl'), line('s1', { input_tokens: 1e6, output_tokens: 0 }) + '\n');
  fs.writeFileSync(path.join(wf, 'agent-b.jsonl'), line('s2', { input_tokens: 1e6, output_tokens: 0 }) + '\n');
  fs.writeFileSync(path.join(wf, 'journal.jsonl'), JSON.stringify({ type: 'step', note: 'not a message' }) + '\n');
  fs.writeFileSync(path.join(wf, 'agent-c.jsonl.gz'), zlib.gzipSync(line('s3', { input_tokens: 1e6, output_tokens: 0 }) + '\n'));
  const s = await readClaude(main); const subs = await readClaudeSubagentUsage(main, s.sideUsage);
  assert.equal(subs.length, 3, 'the direct subagent, the workflow subagent one level down, and an archived (gzipped) one');
  assert.equal(eventsCost(subs, s.model, 'claude'), +(3 * costOf({ input: 1e6 }, 'claude-sonnet-5', 'claude')).toFixed(4));
  // Anthropic lists a cache write kept for an hour at 2x the input price; the table's cache-write price is the 5-minute one.
  const p = priceFor('claude-sonnet-5'); assert.equal(s.usage.cacheWrite1h, 4e5);
  assert.equal(costOf(s.usage, 'claude-sonnet-5', 'claude'), +((10 * p.input + 6e5 * p.cacheWrite + 4e5 * 2 * p.input) / 1e6).toFixed(4));
  assert.ok(costOf(s.usage, 'claude-sonnet-5', 'claude') > costOf({ ...s.usage, cacheWrite1h: 0 }, 'claude-sonnet-5', 'claude'));
  const other = priceFor('gpt-5.6-sol'); assert.equal(costOf({ input: 0, cacheWrite: 1e6, cacheWrite1h: 1e6 }, 'gpt-5.6-sol', 'claude'), +(other.cacheWrite ?? other.input).toFixed(4), 'only Anthropic models have the hour price');
  assert.equal(costOf({ input: 0, cacheWrite: 10, cacheWrite1h: 1e9 }, 'claude-sonnet-5', 'claude'), +((10 * 2 * p.input) / 1e6).toFixed(4), 'never more hour tokens than cache writes');
});

const rollout = (lines) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
const tok = (total, last) => ({ timestamp: '2026-11-01T10:05:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: total, ...(last ? { last_token_usage: last } : {}) } } });
const u = (input, cached, output) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output });
const codexLines = (extra = []) => [{ timestamp: '2026-11-01T10:00:00Z', type: 'session_meta', payload: { cwd: '/work/api', id: 'x', git: { branch: 'feat/api' } } },
  { timestamp: '2026-11-01T10:00:01Z', type: 'turn_context', payload: { cwd: '/work/api', model: 'gpt-5.6-sol' } },
  { timestamp: '2026-11-01T10:01:00Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add a health check endpoint' }] } },
  { timestamp: '2026-11-01T10:02:00Z', type: 'response_item', payload: { type: 'function_call', name: 'apply_patch', call_id: 'k2', arguments: '*** Begin Patch\n*** Add File: src/health.ts\n+export const ok=1\n*** End Patch' } },
  { timestamp: '2026-11-01T10:03:00Z', type: 'response_item', payload: { type: 'function_call_output', call_id: 'k2', output: 'Done' } }, ...extra];

test('pricing: a Codex session is priced from its turn context, and from how far its running total moved', async () => {
  const { readCodex } = await import('../src/adapters.mjs'); const { costOf } = await import('../src/cost.mjs');
  const f = path.join(tmp, 'rollout-a.jsonl');
  // A forked rollout: the total starts at its parent's 5,000,000,000; the same count is written twice; then one more turn.
  fs.writeFileSync(f, rollout(codexLines([tok(u(5_000_001_000, 5_000_000_000, 100), u(1000, 0, 100)), tok(u(5_000_001_000, 5_000_000_000, 100), u(1000, 0, 100)), tok(u(5_000_003_000, 5_000_001_000, 400), u(2000, 1000, 300))])));
  const s = await readCodex(f);
  assert.equal(s.model, 'gpt-5.6-sol', 'the model comes from turn_context when thread_settings_applied is absent'); assert.equal(s.branch, 'feat/api');
  assert.deepEqual(s.usage, { input: 3000, cached: 1000, output: 400, reasoning: 0 }, 'its own two turns: not the inherited total, not the repeated record');
  assert.ok(costOf(s.usage, s.model, 'codex') > 0 && costOf(s.usage, s.model, 'codex') < 0.05);
  const plain = path.join(tmp, 'rollout-b.jsonl'); fs.writeFileSync(plain, rollout(codexLines([tok(u(3_000_000_000, 0, 10)), tok(u(3_000_000_500, 0, 20))])));
  assert.equal((await readCodex(plain)).usage.input, 3_000_000_500, 'an older rollout with no per-turn record keeps its total, past 2^31 tokens');
});

test('scan reads compressed and archived Codex rollouts once each', { skip: typeof zlib.zstdCompressSync !== 'function' && 'this Node has no zstd' }, () => {
  const m = machine(); const day = path.join(m.home, '.codex', 'sessions', '2026', '11', '01'); const arch = path.join(m.home, '.codex', 'archived_sessions'); fs.mkdirSync(day, { recursive: true }); fs.mkdirSync(arch, { recursive: true });
  const body = (ask) => rollout(codexLines([tok(u(2e6, 0, 1e5), u(2e6, 0, 1e5))])).replace('Add a health check endpoint', ask);
  const name = (k) => `rollout-2026-11-01T10-00-0${k}-00000000-0000-4000-8000-00000000000${k}.jsonl`;
  fs.writeFileSync(path.join(day, name(1) + '.zst'), zlib.zstdCompressSync(body('Add a health check endpoint')));
  fs.writeFileSync(path.join(arch, name(2) + '.zst'), zlib.zstdCompressSync(body('Rename the user table column')));
  fs.writeFileSync(path.join(day, name(3)), body('Write the release notes')); fs.writeFileSync(path.join(arch, name(3) + '.zst'), zlib.zstdCompressSync(body('Write the release notes')));
  const r = clean(cli(['scan', '--plain'], m.env)); assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Read 3 sessions/, 'a rollout that exists both plain and compressed is read once'); assert.match(r.stdout, /priced 3 of 3 sessions/);
  const sum = JSON.parse(cli(['summary'], m.env).stdout); assert.equal(sum.sessions, 3); assert.equal(sum.byClient.codex.sessions, 3); assert.ok(sum.costUsd > 0);
});

test('plain `trail` leads with one finding in its own words, and never repeats one that was turned down', async () => {
  const { nextFix, targetFor, findingLines, shortPath } = await import('../src/first.mjs'); const { palette } = await import('../src/ui/term.mjs');
  const wall = (sig, sessions, more = {}) => ({ sig, named: true, name: sig, sessions, projects: { web: sessions }, clients: { claude: sessions }, samples: ['listen EADDRINUSE :::3000'], list: [{ start: '2026-12-01T10:00:00Z', project: 'old' }, { start: '2026-12-09T10:00:00Z', project: 'web' }], ...more });
  const walls = [wall('denied-other', 9), wall('port', 8), wall('no-module', 7), wall('made up from error text', 99, { named: false })];
  assert.equal(nextFix(walls).sig, 'port'); assert.equal(nextFix(walls, [{ sig: 'port' }]).sig, 'no-module');
  assert.equal(nextFix(walls, [], new Set(['port', 'no-module'])).sig, 'denied-other'); assert.equal(nextFix([walls[3]]), null);
  // A failure without a named fix leads too, once Trail knows what to do about it.
  const missing = wall('Bash: zsh: command not found: timeout', 12, { named: false, samples: ['zsh: command not found: timeout'], remedy: { basis: 'cause', rule: '`timeout` is not installed on this machine.' } });
  assert.equal(nextFix([wall('unknown one', 20, { named: false, remedy: { basis: 'unknown', rule: 'x' } }), missing, ...walls]).sig, missing.sig);
  assert.equal(nextFix([missing], [], new Set([missing.sig])), null);
  const lines = findingLines(palette(true), missing).join('\n'); assert.match(lines, /same failure: zsh: command not found: timeout/); assert.match(lines, /\+ `timeout` is not installed/);
  const several = { projects: { a: 1, b: 1 } };
  assert.equal(targetFor(wall('port', 2, several), '/h'), path.join('/h', '.claude', 'CLAUDE.md'));
  assert.equal(targetFor(wall('port', 2, { ...several, clients: { codex: 2 } }), '/h'), path.join('/h', '.codex', 'AGENTS.md'));
  assert.equal(shortPath(path.join('/h', '.codex', 'AGENTS.md'), '/h'), path.join('~', '.codex', 'AGENTS.md'));
  const text = findingLines(palette(true), wall('port', 8)).join('\n');
  assert.match(text, /8 separate sessions · last on Dec 9 in web/); assert.match(text, /│ listen EADDRINUSE :::3000/); assert.match(text, /\+ A dev server is often already running/);
  assert.ok(findingLines(palette(true), wall('port', 8), 50).every((l) => l.length <= 50));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-first-')); writeDemo(home);
  const first = clean(cli(['--plain'], { TRAIL_HOME: home })).stdout; assert.match(first, /^\s*Your agents keep hitting the same failure/); assert.match(first, /asks before it writes/);
  assert.ok(!fs.existsSync(path.join(home, 'adoptions.json')), 'nothing is written without a yes');
});
