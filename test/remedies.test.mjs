import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-remedies-'));
process.env.TRAIL_HOME = path.join(root, 'unit'); process.env.TRAIL_NO_KEYCHAIN = '1';
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const { shape, workedNext, remedyFor, oldRule, CAUSES, sameCall } = await import('../src/remedies.mjs');
const { threadify } = await import('../src/classify.mjs');
const { RULE_MAX } = await import('../src/everywhere.mjs');
const bin = new URL('../bin/trail.mjs', import.meta.url).pathname;

const call = (target, errText) => ({ k: 'tool', tool: 'Bash', rawTool: 'Bash', target, err: !!errText, denied: false, errText: errText || '' });
const edit = { k: 'tool', tool: 'Edit', rawTool: 'Edit', target: 'src/a.ts', err: false, denied: false, errText: '' };
const learned = (...ev) => threadify({ ev: [{ k: 'ask', who: 'human', text: 'fix the build please' }, ...ev] }).walls.flatMap((w) => w.worked || []).map((w) => w.to);

test('shape: a command keeps its form and loses everything private', () => {
  assert.equal(shape('cd /Users/me/secret-client && API_KEY=abc123 npm run test:unit -- src/pay/card.ts 2>&1 | tail -20'), 'npm run test:unit -- <path>');
  assert.equal(shape('curl -H "Authorization: Bearer xyz" https://internal.example.com/a'), 'curl -H "…" <url>');
  assert.equal(shape('git push origin 9f8e7d6c5b4a'), 'git push origin <id>');
  assert.equal(shape('mail someone@example.com'), 'mail <address>');
  assert.equal(shape('tool --token=s3cret'), 'tool --token=…');
  assert.equal(shape('npx -y @useorgx/trail scan'), 'npx -y @useorgx/trail scan');
  for (const c of ['a && b', 'a; b', 'cat x | sort', 'echo $(whoami)', 'cat <<EOF\nhi\nEOF', '', 'x '.repeat(200)]) assert.equal(shape(c), null, c);
  assert.ok(sameCall('npm test 2>&1 | tail -5', 'npm test'));
});

test('what worked next is learned only from another way to run the same thing', () => {
  const missing = 'zsh: command not found: timeout';
  assert.deepEqual(learned(call('timeout 60 npm test', missing), call('gtimeout 90 npm test')), ['gtimeout <n> npm test']);
  assert.deepEqual(learned(call('timeout 60 npm test', missing), edit, call('gtimeout 60 npm test')), [], 'an edit in between may be the fix');
  assert.deepEqual(learned(call('timeout 60 npm test', missing), call('timeout 60 npm test'), call('gtimeout 60 npm test')), [], 'the same call passing later teaches nothing');
  assert.deepEqual(learned(call('git push origin main', 'error: failed to push some refs'), call('git push --force origin main')), [], 'a shortcut past a safeguard is never a fix');
  assert.deepEqual(learned(call('npm test', 'AssertionError: expected 1 to equal 2'), call('npm test -- other')), [], 'another test passing does not fix a failing one');
  assert.deepEqual(learned(call('git push origin main', 'fatal: unable to access'), call('git status')), [], 'a different job');
  assert.deepEqual(learned(call('deploytool up', 'weird failure here'), ...Array.from({ length: 7 }, () => call('ls')), call('deploytool up now')), [], 'too far away');
  assert.equal(workedNext({ ...call('sudo make x', 'nope nope nope'), lane: 'run' }, { ...call('make x'), lane: 'run' })?.to, 'make x');
});

test('the rule names the cause, prefers what worked, and admits when nothing is known', () => {
  const s = (sample, target, to) => ({ sample, target, worked: to ? [{ from: 'x', to }] : undefined });
  const nf = 'Exit code 127 zsh: command not found: timeout';
  const sig = 'Bash: zsh: command not found: timeout';
  assert.match(remedyFor(sig, [s(nf), s(nf), s(nf)]).rule, /^`timeout` is not installed on this machine\. macOS does not include it/);
  const one = remedyFor(sig, [s(nf, 'timeout 60 npm test', 'gtimeout <n> npm test'), s(nf), s(nf)]); assert.equal(one.instead, undefined, 'one session is not evidence');
  const two = remedyFor(sig, [s(nf, 'timeout 60 npm test', 'gtimeout <n> npm test'), s(nf, 'timeout 5 npm test', 'gtimeout <n> npm test'), s(nf)]);
  assert.equal(two.rule, '`timeout` is not installed on this machine. This worked instead: `gtimeout <n> npm test`.');
  const split = remedyFor(sig, [s(nf, '', 'a b'), s(nf, '', 'a b'), s(nf, '', 'c d'), s(nf, '', 'c d')]); assert.equal(split.instead, undefined, 'no majority');
  const mixed = remedyFor('Bash: npm error missing script: "…"', [s('npm error Missing script: "test:unit"'), s('npm error Missing script: "lint:all"')]);
  assert.equal(mixed.cause, 'missing-script'); assert.doesNotMatch(mixed.rule, /test:unit|lint:all/, 'no name when sessions disagree');
  const worked = remedyFor('Bash: weird failure', [s('weird failure', 'deploytool up', 'deploytool up --wait'), s('weird failure', 'deploytool up', 'deploytool up --wait'), s('weird failure', 'deploytool up')]);
  assert.equal(worked.basis, 'worked'); assert.match(worked.rule, /^`deploytool up` fails here with `Bash: weird failure`\. This worked instead: `deploytool up --wait`\.$/);
  const unknown = remedyFor('Bash: weird failure', [s('weird failure', 'deploytool up')]); assert.equal(unknown.basis, 'unknown'); assert.match(unknown.rule, /no known fix/);
});

test('a cause is read from the line that failed, and a look-alike is not one', () => {
  const wall = (errText) => threadify({ ev: [{ k: 'ask', who: 'human', text: 'push the branch please' }, call('git push origin main', errText)] }).walls[0];
  const pushed = wall('Exit code 1\nTo https://github.com/o/r.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs');
  assert.equal(remedyFor(pushed.sig, [{ sample: pushed.line }]).cause, 'push-rejected');
  assert.equal(pushed.sig, wall('Exit code 1\nTo git@github.com:o/r.git\n ! [rejected]   topic/a -> topic/a (fetch first)').sig, 'grouped across branches');
  const hook = wall('Exit code 1\nTo https://github.com/o/r.git\nhusky - pre-push hook failed\nerror: failed to push some refs');
  assert.notEqual(remedyFor(hook.sig, [{ sample: hook.line }]).cause, 'push-rejected', 'a failing hook is not a moved branch');
  const warned = wall('npm warn EBADENGINE Unsupported engine\nsomething else went wrong here');
  assert.equal(remedyFor(warned.sig, [{ sample: warned.line }]).basis, 'unknown', 'a warning above the error is not its cause');
  for (const text of ['Error: Release: not found', 'gh: no matches found: label', 'at src/a.js:429:10 bad value']) assert.equal(remedyFor(`Bash: ${text}`, [{ sample: text }]).basis, 'unknown', text);
});

test('every cause matches its own error, says what to do, and fits an OrgX rule', () => {
  const samples = {
    'command-not-found': ['bash: line 1: rg: command not found', 'rg'], 'missing-script': ['npm error Missing script: "check"', 'check'], 'unknown-option': ["error: unknown option '--json'", '--json'],
    'python-module': ["ModuleNotFoundError: No module named 'yaml'", 'yaml'], 'pip-managed': ['error: externally-managed-environment'], 'not-a-repo': ['fatal: not a git repository (or any of the parent directories): .git'],
    'push-rejected': ['! [rejected] main -> main (fetch first)'], 'git-lock': ["fatal: Unable to create '/r/.git/index.lock': File exists."], 'unknown-ref': ["error: pathspec 'topic' did not match any file(s) known to git"],
    glob: ['zsh: no matches found: src/*.tsx'], 'bsd-sed': ['sed: 1: "a.txt": command a expects \\ followed by text'], 'npm-peer': ['npm error code ERESOLVE'], 'node-version': ['npm error code EBADENGINE'],
    'service-down': ['connect ECONNREFUSED 127.0.0.1:5432'], 'too-slow': ['Command timed out after 2m 0.0s'], 'rate-limit': ['HTTP 429'], schema: ['ERROR: relation "users" does not exist'], 'no-file': ['cat: a/b.txt: No such file or directory'],
  };
  assert.deepEqual(Object.keys(samples).sort(), CAUSES.map((c) => c.id).sort());
  for (const [id, [text, name]] of Object.entries(samples)) {
    const r = remedyFor(`Bash: ${text}`, [{ sample: text, target: 'mytool go' }]);
    assert.equal(r.cause, id, text); if (name) assert.ok(r.rule.includes(`\`${name}\``), r.rule);
    assert.ok(r.rule.length <= RULE_MAX, `${id}: ${r.rule.length}`); assert.doesNotMatch(r.rule, /undefined|null/);
  }
  const long = 'verylongcommandname with several quite long words in the middle of it that go on and on ok';
  const r = remedyFor(`Bash: ${'e'.repeat(90)}`, Array.from({ length: 3 }, () => ({ sample: 'zzz', target: long, worked: [{ from: long, to: long.slice(0, 80) }] })));
  assert.ok(r.rule.length <= RULE_MAX && r.rule.endsWith('`.'), r.rule);
});

// ---- from transcripts to a written rule, through the real commands ----
const home = path.join(root, 'home'); const dir = path.join(home, '.claude', 'projects', '-w-app'); fs.mkdirSync(dir, { recursive: true });
const transcript = (n, pairs) => {
  const id = `00000000-0000-4000-8000-00000000000${n}`; const at = (k) => `2026-12-0${n}T10:00:${String(k).padStart(2, '0')}.000Z`; let k = 0;
  const line = (type, content) => JSON.stringify({ type, sessionId: id, cwd: '/w/app', timestamp: at(k++), message: { role: type, content } });
  const out = [line('user', 'run the checks for me')];
  for (const [command, error] of pairs) { const t = `t${k}`; out.push(line('assistant', [{ type: 'tool_use', id: t, name: 'Bash', input: { command } }]), line('user', [{ type: 'tool_result', tool_use_id: t, is_error: !!error, content: error || 'done' }])); }
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), out.join('\n') + '\n');
};
for (const n of [1, 2, 3]) transcript(n, [
  ['timeout 60 npm test', 'Exit code 127\nzsh: command not found: timeout'], ['gtimeout 60 npm test'],
  ['deploytool up', 'Exit code 1\nstrange failure in stage two'], ['ls'],
]);
const run = (args, env = {}) => new Promise((resolve) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(ORGX|TRAIL)_/.test(key)));
  const p = spawn(process.execPath, [bin, ...args], { cwd: home, env: { ...clean, HOME: home, TRAIL_HOME: path.join(home, 't'), TRAIL_NO_KEYCHAIN: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; }); p.on('close', (code) => resolve({ code, out }));
});

test('scan, walls, adopt and share use the specific rule; an unknown failure is not dressed up as fixed', async () => {
  assert.equal((await run(['scan', '--plain'])).code, 0);
  const walls = JSON.parse((await run(['walls', '--json'])).out);
  const fixed = walls.find((w) => w.id.includes('timeout')), open = walls.find((w) => w.id.includes('strange'));
  assert.equal(fixed.action.rule, '`timeout` is not installed on this machine. This worked instead: `gtimeout <n> npm test`.');
  assert.equal(open.action.basis, 'unknown'); assert.match(open.action.prompt, /If you cannot find the cause, say so and write nothing/);
  assert.match((await run(['walls'])).out, /no known fix yet/);
  const file = path.join(home, 'AGENTS.md');
  await run(['adopt', fixed.id, '--to', file, '--yes']); assert.ok(fs.readFileSync(file, 'utf8').includes(fixed.action.rule));
  await run(['unadopt', fixed.id]); assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /gtimeout/);

  const sent = [];
  const server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { const { rules } = JSON.parse(b); sent.push(rules); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: { rules: rules[0].remove ? { removed: [rules[0].statement] } : { saved: [rules[0].statement] } } })); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const to = ['--everywhere', '--yes', '--base', `http://127.0.0.1:${server.address().port}`]; const key = { ORGX_API_KEY: 'test-key' };
    const no = await run(['adopt', open.id, ...to], key); assert.equal(no.code, 1); assert.equal(sent.length, 0, 'a line with no fix is not sent to other apps');
    assert.equal((await run(['adopt', fixed.id, ...to], key)).code, 0); assert.deepEqual(sent[0].map((r) => r.statement), [fixed.action.rule]);
    const ledger = path.join(home, 't', 'everywhere.json'); const kept = JSON.parse(fs.readFileSync(ledger, 'utf8')); const sig = Object.keys(kept)[0];
    fs.writeFileSync(ledger, JSON.stringify({ [sig]: ['An earlier wording.'] })); // the wording changed since it was sent
    assert.equal((await run(['unadopt', fixed.id, ...to], key)).code, 0);
    const texts = sent[1].map((r) => r.statement); assert.ok(sent[1].every((r) => r.remove)); assert.ok(texts.includes('An earlier wording.') && texts.includes(fixed.action.rule) && texts.includes(oldRule(sig)));
    assert.deepEqual(JSON.parse(fs.readFileSync(ledger, 'utf8')), {});
  } finally { server.close(); }
});

test('history read by an older version is read once more, and only once', async () => {
  const index = path.join(home, 't', 'index.json'); const was = JSON.parse(fs.readFileSync(index, 'utf8')); delete was.remedies; fs.writeFileSync(index, JSON.stringify(was));
  assert.match((await run(['scan', '--plain'])).out, /Read 3 sessions/); assert.match((await run(['scan', '--plain'])).out, /Up to date/);
});
