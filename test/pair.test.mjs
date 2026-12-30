// `trail pair`: the hooks are run as Claude Code and Codex run them, with a stand-in reviewer program on PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const bin = new URL('../bin/trail.mjs', import.meta.url).pathname;
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trail-pair-test-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const problem = (over = {}) => ({ severity: 'must_fix', file: 'a.js', line: 1, problem: 'Adds instead of subtracting.', evidence: 'f(3, 1) returns 4.', ...over });

// Stands in for both programs. It takes its next answer from a queue and keeps what it was given.
const STAND_IN = `#!${process.execPath}
const fs = require('fs'), path = require('path'), dir = process.env.STAND_IN, me = path.basename(process.argv[1]), args = process.argv.slice(2);
if (args[0] === '--version') { console.log('1.0.0'); process.exit(0); }
let input = ''; process.stdin.on('data', (d) => { input += d; }).on('end', () => {
  const q = JSON.parse(fs.readFileSync(dir + '/queue.json', 'utf8')); const next = q.shift(); fs.writeFileSync(dir + '/queue.json', JSON.stringify(q));
  fs.appendFileSync(dir + '/calls.jsonl', JSON.stringify({ me, args, input, cwd: process.cwd(), guarded: process.env.TRAIL_PAIR_REVIEW, nested: process.env.CLAUDECODE }) + '\\n');
  if (next.hang) return setTimeout(() => {}, 60000);
  if (next.fail) { console.error(next.fail); process.exit(1); }
  if (me === 'claude') console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: next, modelUsage: { 'claude-opus-5-6': { outputTokens: 5 } } }));
  else { console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(next) } })); console.log(JSON.stringify({ type: 'turn.completed' })); }
});
`;
let n = 0;
function setup({ on = [] } = {}) {
  const home = path.join(tmp, `m${++n}`); const root = path.join(home, 'repo'); const programs = path.join(home, 'bin'); fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(programs);
  for (const p of ['claude', 'codex']) fs.writeFileSync(path.join(programs, p), STAND_IN, { mode: 0o755 });
  const env = { ...process.env, HOME: home, TRAIL_HOME: path.join(home, 'trail'), CODEX_HOME: path.join(home, 'codex'), TRAIL_CLAUDE_SETTINGS: path.join(home, 'claude', 'settings.json'), STAND_IN: home, PATH: `${programs}${path.delimiter}${process.env.PATH}`, CLAUDECODE: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  delete env.TRAIL_PAIR_REVIEW;
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: root, env, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(root, 'a.js'), 'const a = 1;\n'); git('add', '.'); git('commit', '-qm', 'start');
  const trail = (args, { input = '', extra = {}, cwd = root } = {}) => spawnSync(process.execPath, [bin, ...args], { cwd, env: { ...env, ...extra }, input, encoding: 'utf8', timeout: 30_000 });
  const m = {
    home, root, env, git, trail,
    write: (f, text) => fs.writeFileSync(path.join(root, f), text),
    answers: (...q) => fs.writeFileSync(path.join(home, 'queue.json'), JSON.stringify(q)),
    calls: () => { try { return fs.readFileSync(path.join(home, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } },
    log: () => { try { return fs.readFileSync(path.join(home, 'trail', 'pair', 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } },
    settings: (c = 'claude') => JSON.parse(fs.readFileSync(c === 'claude' ? env.TRAIL_CLAUDE_SETTINGS : path.join(home, 'codex', 'hooks.json'), 'utf8')),
    hook(name, payload = {}, { client = 'claude', extra, cwd } = {}) {
      const r = trail(['pair', 'hook', '--client', client], { extra, input: JSON.stringify({ hook_event_name: name, session_id: 's1', cwd: cwd || root, ...payload }) });
      assert.equal(r.status, 0, r.stderr); return r.stdout ? JSON.parse(r.stdout) : null;
    },
  };
  const r = trail(['pair', 'on', ...on]); assert.equal(r.status, 0, r.stderr); m.said = r.stdout;
  return m;
}

test('a problem goes back to the writer, its answer goes to the reviewer, and a clear review ends it', () => {
  const m = setup({ on: ['--model', 'gpt-6.3-astra', '--effort', 'high'] }); m.answers({ findings: [problem()] }, { findings: [problem({ severity: 'note', problem: 'Name is unclear.' })] });
  assert.equal(m.hook('UserPromptSubmit', { prompt: 'Make f subtract b from a' }), null);
  m.write('a.js', 'const f = (a, b) => a + b;\n'); m.write('new file.js', 'export default 1;\n');
  const first = m.hook('Stop', { last_assistant_message: 'All done!' });
  assert.equal(first.decision, 'block'); assert.match(first.reason, /a\.js:1: Adds instead of subtracting\.\n\s+Shown by: f\(3, 1\) returns 4\./); assert.match(first.reason, /review 1 of at most 2/);
  m.write('a.js', 'const f = (a, b) => a - b;\n');
  const second = m.hook('Stop', { last_assistant_message: 'It was real. Fixed.', stop_hook_active: true });
  assert.equal(second.decision, undefined); assert.match(second.systemMessage, /found nothing to fix, after 2 reviews/); assert.match(second.systemMessage, /Name is unclear/);
  const [a, b] = m.calls();
  assert.equal(a.me, 'codex'); assert.equal(a.cwd, m.root); assert.equal(a.guarded, '1'); assert.equal(a.nested, undefined);
  assert.equal(a.args[a.args.indexOf('-s') + 1], 'read-only'); assert.equal(a.args[a.args.indexOf('-m') + 1], 'gpt-6.3-astra'); assert.ok(a.args.includes('model_reasoning_effort="high"'));
  assert.match(a.input, /Make f subtract b from a/); assert.match(a.input, /new file\.js/); assert.doesNotMatch(a.input, /All done!/, 'the first review is not told what the writer claims');
  assert.match(b.input, /What you reported last time\n1\. a\.js:1/); assert.match(b.input, /It was real\. Fixed\./);
  assert.equal(m.hook('Stop'), null, 'the same change is not paid for twice'); assert.equal(m.calls().length, 2);
  assert.deepEqual(m.log().map((e) => [e.result, e.found, e.model]), [['sent_back', 1, 'gpt-6.3-astra'], ['clear', 0, 'gpt-6.3-astra']]);
  assert.equal(m.git('status', '--short'), ' M a.js\n?? "new file.js"\n', 'the index is as the person left it');
});

test('it stops at the limit and leaves what is open to the person', () => {
  const m = setup({ on: ['--rounds', '1'] }); m.answers({ findings: [problem()] });
  m.hook('UserPromptSubmit', { prompt: 'x' }); m.write('a.js', 'const a = 2;\n');
  const out = m.hook('Stop'); assert.equal(out.decision, undefined); assert.match(out.systemMessage, /stopped after 1 review\. Codex still sees 1 problem, yours to settle/);
  assert.equal(m.hook('Stop'), null);
});

test('only what changed since the request is reviewed, commits included, and later requests start fresh', () => {
  const m = setup(); m.answers({ findings: [] }, { findings: [] });
  m.write('mine.txt', 'the person wrote this before asking\n');
  m.hook('UserPromptSubmit', { prompt: 'first' }); assert.equal(m.hook('Stop'), null, 'no change, no review');
  m.hook('UserPromptSubmit', { prompt: 'second' }); m.write('a.js', 'const a = 2;\n'); m.git('add', 'a.js'); m.git('commit', '-qm', 'agent commit'); m.hook('Stop');
  m.write('mine.txt', 'edited by hand between requests\n');
  m.hook('UserPromptSubmit', { prompt: 'third' }); m.write('b.js', '3\n'); m.hook('Stop');
  const [one, two] = m.calls(); assert.equal(m.calls().length, 2);
  assert.match(one.input, /const a = 2/); assert.doesNotMatch(one.input, /mine\.txt/);
  assert.match(two.input, /b\.js/); assert.doesNotMatch(two.input, /const a = 2|mine\.txt/); assert.match(two.input, /1\. first\n2\. second\n3\. third/);
});

test('an edit in the same second that keeps the file\'s size is still seen', () => {
  for (let i = 0; i < 5; i++) {
    const m = setup(); m.answers({ findings: [] }); m.git('add', '-A');
    m.hook('UserPromptSubmit', { prompt: 'x' }); const at = fs.statSync(path.join(m.root, 'a.js')).mtime;
    m.write('a.js', 'const a = 2;\n'); fs.utimesSync(path.join(m.root, 'a.js'), at, at);
    fs.utimesSync(path.join(m.root, '.git', 'index'), at, at); m.hook('Stop'); assert.equal(m.calls().length, 1);
  }
});

test('a review that could not run never holds the writer, is never a pass, and is made up next time', () => {
  const m = setup(); m.answers({ fail: '401 Unauthorized sk-secret-token' }, { hang: true }, { nonsense: 1 }, { findings: [] });
  m.hook('UserPromptSubmit', { prompt: 'x' }); m.write('a.js', 'const a = 2;\n');
  const out = m.hook('Stop'); assert.equal(out.decision, undefined); assert.match(out.systemMessage, /NOT reviewed\. Codex is not signed in/); assert.doesNotMatch(out.systemMessage, /sk-secret/);
  assert.match(m.hook('Stop', {}, { extra: { TRAIL_PAIR_TIMEOUT_MS: '300' } }).systemMessage, /NOT reviewed\. Codex took longer/);
  assert.match(m.hook('Stop').systemMessage, /NOT reviewed\. Codex did not answer in the form/);
  m.hook('UserPromptSubmit', { prompt: 'go on' }); m.write('b.js', '1\n'); m.hook('Stop');
  assert.match(m.calls().at(-1).input, /const a = 2[\s\S]*b\.js|b\.js[\s\S]*const a = 2/);
  assert.match(m.trail(['pair']).stdout, /1 review · 1 found nothing to fix · 0 problems sent back · 0 left to you · 3 could not run/);
  fs.rmSync(path.join(m.home, 'bin', 'codex')); m.write('a.js', 'const a = 3;\n'); m.hook('UserPromptSubmit', { prompt: 'y' }); m.write('a.js', 'const a = 4;\n');
  const only = `${path.join(m.home, 'bin')}:/usr/bin:/bin`; assert.match(m.hook('Stop', {}, { extra: { PATH: only } }).systemMessage, /Codex is not installed/);
});

test('Codex writes and Claude Code reviews, with reading tools only', () => {
  const m = setup({ on: ['--writer', 'codex'] }); assert.match(m.said, /type \/hooks/); m.answers({ findings: [problem()] });
  assert.ok(m.settings('codex').hooks.Stop); assert.ok(!fs.existsSync(m.env.TRAIL_CLAUDE_SETTINGS));
  m.hook('UserPromptSubmit', { prompt: 'x' }, { client: 'codex' }); m.write('a.js', '2\n');
  assert.equal(m.hook('Stop', {}, { client: 'claude' }), null, 'the reviewer\'s own sessions are left alone');
  const out = m.hook('Stop', {}, { client: 'codex' }); assert.match(out.reason, /Claude Code \(claude-opus-5-6\)/);
  const [c] = m.calls(); assert.equal(c.me, 'claude'); assert.equal(c.args[c.args.indexOf('--tools') + 1], 'Read,Grep,Glob'); assert.ok(c.args.includes('--strict-mcp-config'));
});

test('it acts only where it is on, never inside a review, and counts a worktree as its repository', () => {
  const m = setup(); m.answers({ findings: [] });
  const other = path.join(m.home, 'other'); fs.mkdirSync(other); execFileSync('git', ['init', '-q'], { cwd: other });
  m.hook('UserPromptSubmit', { prompt: 'x' }, { cwd: other }); fs.writeFileSync(path.join(other, 'a'), '1'); assert.equal(m.hook('Stop', {}, { cwd: other }), null);
  m.hook('UserPromptSubmit', { prompt: 'x' }, { cwd: tmp });
  m.hook('UserPromptSubmit', { prompt: 'x' }); m.write('a.js', '2\n'); assert.equal(m.hook('Stop', {}, { extra: { TRAIL_PAIR_REVIEW: '1' } }), null); assert.equal(m.calls().length, 0);
  const tree = path.join(m.home, 'tree'); m.git('worktree', 'add', '-q', tree);
  m.hook('UserPromptSubmit', { prompt: 'x' }, { cwd: tree }); fs.writeFileSync(path.join(tree, 'a.js'), '5\n'); m.hook('Stop', {}, { cwd: tree }); assert.equal(m.calls().length, 1); assert.equal(m.calls()[0].cwd, tree);
});

test('on and off leave the person\'s other settings as they were', () => {
  const m = setup(); const mine = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } };
  assert.equal(m.trail(['pair', 'off']).status, 0); fs.writeFileSync(m.env.TRAIL_CLAUDE_SETTINGS, JSON.stringify(mine));
  m.trail(['pair', 'on']); m.trail(['pair', 'on', '--rounds', '3']); assert.equal(m.settings().hooks.Stop.length, 2); assert.equal(m.settings().model, 'opus');
  m.trail(['pair', 'on', '--writer', 'codex']); assert.deepEqual(m.settings(), mine, 'swapping the writer moves the hooks'); assert.ok(m.settings('codex').hooks.Stop);
  m.trail(['pair', 'off']); assert.deepEqual(m.settings('codex'), {}); assert.match(m.trail(['pair', 'off']).stdout, /was not on/);
  for (const bad of [['--rounds', '9'], ['--rounds', 'x'], ['--writer', 'cursor'], ['--model']]) assert.equal(m.trail(['pair', 'on', ...bad]).status, 1);
});

test('the person\'s connected tools are not started for a Codex review', () => {
  const m = setup(); m.answers({ findings: [] }); fs.mkdirSync(m.env.CODEX_HOME, { recursive: true });
  fs.writeFileSync(path.join(m.env.CODEX_HOME, 'config.toml'), '[mcp_servers.mail]\ncommand = "x"\n[mcp_servers.mail.env]\nA = "1"\n[mcp_servers."my tool"]\ncommand = "y"\n');
  m.write('a.js', '2\n'); m.trail(['pair', 'review']); const { args } = m.calls()[0];
  assert.deepEqual(args.filter((a) => a.startsWith('mcp_servers')), ['mcp_servers.mail.enabled=false', 'mcp_servers."my tool".enabled=false']);
});

test('the pull request receipt says how the last review ended', async () => {
  const { prReceiptMarkdown } = await import('../src/pr-receipt.mjs'); const { pairCounts } = await import('../src/pair.mjs');
  const log = [{ result: 'not_run' }, { result: 'sent_back', found: 2 }, { result: 'open', found: 1 }]; const c = pairCounts(log);
  assert.deepEqual(c, { reviews: 2, clear: 0, sentBack: 2, open: 1, notRun: 1 });
  const base = { sessions: 1, scope: 'branch', hit: { named: [], unnamed: 0 } };
  assert.match(prReceiptMarkdown({ ...base, pair: { ...c, by: ['Codex'], last: 'left 1 open' } }), /Reviewed by the other maker's agent \(Codex\): 2 reviews, 2 problems sent back, last review left 1 open/);
  assert.doesNotMatch(prReceiptMarkdown(base), /other maker/);
});

test('trail pair review: one review by hand, with an exit code', () => {
  const m = setup(); assert.match(m.trail(['pair', 'review']).stdout, /Nothing has changed/);
  m.git('checkout', '-qb', 'work'); m.write('a.js', 'const a = "sk-or-v1-' + 'a1b2c3d4'.repeat(8) + '";\n'); m.git('commit', '-qam', 'x');
  m.answers({ findings: [problem()] }, { findings: [] }, { fail: 'usage limit' });
  const r = m.trail(['pair', 'review', '--base', 'main', '--ask', 'why']); assert.equal(r.status, 1, r.stderr); assert.match(r.stdout, /1\. FIX  a\.js:1/);
  assert.match(m.calls()[0].input, /1\. why/); assert.doesNotMatch(m.calls()[0].input, /a1b2c3d4a1b2c3d4/, 'secrets in the change are masked');
  assert.equal(m.trail(['pair', 'review', '--base', 'main']).status, 0); const last = m.trail(['pair', 'review', '--base', 'main']); assert.equal(last.status, 2); assert.match(last.stdout, /Not reviewed\. Codex's usage limit/);
});
