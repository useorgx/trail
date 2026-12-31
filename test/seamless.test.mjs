// What a newcomer meets: printed commands that run when pasted, empty states that say what to do, one rule for every app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-seamless-')); process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.TRAIL_NO_KEYCHAIN = '1';
const repo = new URL('..', import.meta.url).pathname; const bin = path.join(repo, 'bin', 'trail.mjs');
const { runnable, viaPackageRunner, COMMANDS } = await import('../src/ui/invocation.mjs');
const { sharedRule, RULE_MAX, RULE_SUBJECT } = await import('../src/everywhere.mjs');
const { WALLS } = await import('../src/walls.mjs');
let n = 0;
const machine = () => { const home = path.join(tmp, `m${n++}`); fs.mkdirSync(home); const env = { ...process.env, HOME: home, USERPROFILE: home, TRAIL_HOME: path.join(home, '.orgx', 'trail') }; for (const k of ['ORGX_API_KEY', 'ORGX_BASE_URL', 'ORGX_AUTH_MODE', 'XDG_CONFIG_HOME', 'ORGX_WIZARD_CONFIG_HOME']) delete env[k]; return { home, env }; };
const run = (args, env, script = bin) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 30000, env });
// Async, so a server in this process can answer it.
const runAsync = (args, env) => new Promise((resolve) => { const p = spawn(process.execPath, [bin, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let stdout = '', stderr = ''; p.stdout.on('data', (d) => { stdout += d; }); p.stderr.on('data', (d) => { stderr += d; }); p.on('close', (status) => resolve({ status, stdout, stderr })); });
// npx runs a link inside its own cache folder.
const npxLink = path.join(tmp, '_npx', 'abc', 'node_modules', '.bin', 'trail'); fs.mkdirSync(path.dirname(npxLink), { recursive: true }); fs.symlinkSync(bin, npxLink);

test('a launcher that leaves no `trail` behind is recognised; a global install is not', () => {
  for (const p of ['/home/a/.npm/_npx/1f/node_modules/.bin/trail', 'C:\\Users\\a\\AppData\\npm-cache\\_npx\\1f\\node_modules\\@useorgx\\trail\\bin\\trail.mjs', '/app/node_modules/.bin/trail', '/home/a/.cache/pnpm/dlx/x/node_modules/.bin/trail', '/tmp/bunx-501-@useorgx/trail@latest/node_modules/.bin/trail']) assert.ok(viaPackageRunner(p), p);
  for (const p of ['/usr/local/bin/trail', '/opt/homebrew/bin/trail', '/home/a/code/trail/bin/trail.mjs']) assert.ok(!viaPackageRunner(p), p);
});

test('only commands are rewritten', () => {
  assert.equal(runnable('next  \x1b[38;5;1mtrail adopt port\x1b[0m'), 'next  \x1b[38;5;1mnpx -y @useorgx/trail adopt port\x1b[0m');
  assert.equal(runnable('trail walls\n`trail --demo`'), 'npx -y @useorgx/trail walls\n`npx -y @useorgx/trail --demo`');
  for (const same of ['orgx trail — see what', 'npx -y @useorgx/trail adopt port', '<!-- orgx-trail:port adopted', 'trail keeps their outlines', '~/.orgx/trail scan.json', 'claude mcp add trail -- npx']) assert.equal(runnable(same), same);
});

test('every command in help is one the rewrite knows', () => {
  const help = run(['--help'], machine().env).stdout;
  for (const [, c] of help.matchAll(/^ {2}trail ([a-z][a-z-]*)/gm)) assert.ok(COMMANDS.includes(c), c);
});

test('run through npx, every printed command can be pasted; JSON is left alone', () => {
  const m = machine();
  for (const args of [['scan', '--plain'], ['walls'], ['adopt', 'port', '--to', path.join(m.home, 'AGENTS.md')], ['sync'], ['connect-typo']]) {
    const r = run(args, m.env, npxLink); const text = r.stdout + r.stderr;
    if (args[0] === 'connect-typo') { assert.match(text, /You started trail with npx/); continue; }
    assert.match(text, /npx -y @useorgx\/trail /, args.join(' ')); assert.doesNotMatch(text, /(^|[^/])\btrail (scan|adopt|unadopt|connect|--demo|feedback)/m, args.join(' '));
  }
  assert.doesNotMatch(run(['walls', '--json'], m.env, npxLink).stdout, /npx/);
  assert.doesNotMatch(run(['scan', '--plain'], m.env).stdout, /npx/, 'a global install keeps the short form');
});

test('before the first read, each view says so and what to run', () => {
  const m = machine();
  for (const c of ['walls', 'goals', 'receipts', 'search']) { const r = run([c], m.env); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /has not read any agent sessions/, c); assert.match(r.stdout, /trail scan/, c); }
  assert.deepEqual(JSON.parse(run(['walls', '--json'], m.env).stdout), []);
  const dry = run(['sync', '--dry-run'], m.env); assert.match(dry.stdout, /Nothing to send: no agent sessions/); assert.doesNotMatch(dry.stdout, /null/);
});

test('every shared rule fits what OrgX accepts', () => {
  for (const w of WALLS) { const r = sharedRule({ sig: w.id }); assert.equal(r, w.rule, `${w.id} is sent whole`); assert.ok(r.length <= RULE_MAX, `${w.id}: ${r.length}`); }
  assert.ok(sharedRule({ sig: 'Bash: ' + 'x '.repeat(200) }).length <= RULE_MAX);
});

test('adopt --everywhere: asks first, sends only the rule, and unadopt takes it out again', async () => {
  const m = machine(); const seen = []; let answer = (b) => ({ status: 200, body: { data: { workspace: { name: 'Acme' }, rules: b.rules[0].remove ? { saved: [], removed: [b.rules[0].statement], not_found: [] } : { saved: [{ key: 'k', ...b.rules[0] }], removed: [], not_found: [] } } } });
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { const body = JSON.parse(b); seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body }); const a = answer(body); res.writeHead(a.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(a.body)); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`; const env = { ...m.env, ORGX_API_KEY: 'test-key', NO_PROXY: '127.0.0.1' };
  try {
    const ask = await runAsync(['adopt', 'port', '--everywhere', '--base', base], env);
    assert.match(ask.stdout, /Only that sentence is sent/); assert.match(ask.stdout, /Nothing sent/); assert.equal(seen.length, 0);
    const out = await runAsync(['adopt', 'port', '--everywhere', '--yes', '--base', base], m.env);
    assert.equal(out.status, 1); assert.match(out.stderr, /Run `trail connect` first/); assert.equal(seen.length, 0);
    const ok = await runAsync(['adopt', 'port', '--everywhere', '--yes', '--base', base], env);
    assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /Saved in “Acme”/);
    assert.deepEqual(seen[0], { method: 'PATCH', url: '/api/v1/workspaces/profile', auth: 'Bearer test-key', body: { rules: [{ statement: WALLS.find((w) => w.id === 'port').rule, about: RULE_SUBJECT }] } });
    assert.ok(!fs.existsSync(path.join(m.env.TRAIL_HOME, 'adoptions.json')), 'no file was written, so there is no file adoption to measure');
    const gone = await runAsync(['unadopt', 'port', '--everywhere', '--base', base], env); assert.match(gone.stdout, /Removed from “Acme”/); assert.equal(seen[1].body.rules[0].remove, true);
    answer = () => ({ status: 200, body: { data: { workspace: { name: 'Acme' } } } });
    const old = await runAsync(['adopt', 'port', '--everywhere', '--yes', '--base', base], env); assert.equal(old.status, 1); assert.match(old.stderr, /did not confirm/);
    answer = () => ({ status: 422, body: { error: { message: 'A workspace holds up to 50 rules. Remove one first.' } } });
    const full = await runAsync(['adopt', 'port', '--everywhere', '--yes', '--base', base], env); assert.equal(full.status, 1); assert.match(full.stderr, /50 rules/); assert.doesNotMatch(full.stdout, /Saved/);
  } finally { srv.closeAllConnections(); srv.close(); }
});

test('mcp: an unread machine says what to run, and a scan is picked up without reconnecting', async () => {
  const m = machine(); const p = spawn(process.execPath, [bin, 'mcp'], { env: m.env, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = ''; const waiting = []; p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { waiting.shift()(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const call = async (name, args = {}) => JSON.parse((await new Promise((r) => { waiting.push(r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n'); })).result.content[0].text);
  try {
    for (const t of ['trail_summary', 'trail_walls', 'trail_threads']) { const r = await call(t); assert.equal(r.nothing_read_yet, true, t); assert.equal(r.command, 'npx -y @useorgx/trail scan'); }
    assert.equal((await call('trail_check', { tool: 'Bash', command: 'ls' })).known_wall, false);
    assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', `const { writeDemo } = await import(${JSON.stringify(path.join(repo, 'src/demo.mjs'))}); writeDemo(process.env.TRAIL_HOME);`], { env: m.env }).status, 0);
    assert.equal((await call('trail_summary')).sessions, 48); assert.ok((await call('trail_walls')).length > 0);
  } finally { p.stdin.end(); p.kill(); }
});

test('receipt hooks installed through npx say they depend on a temporary folder', () => {
  const m = machine(); const env = { ...m.env, ORGX_API_KEY: 'test-key', CLAUDE_CONFIG_DIR: path.join(m.home, '.claude') };
  const r = run(['receipt-hook', 'install'], env, npxLink); assert.equal(r.status, 0, r.stderr); JSON.parse(r.stdout); assert.match(r.stderr, /npm install -g @useorgx\/trail && trail receipt-hook install/);
  assert.equal(run(['receipt-hook', 'install'], env).stderr, '');
});

test('pair run through npx prints commands that can be pasted, and its JSON is left alone', () => {
  const m = machine(); const cwd = path.join(m.home, 'repo'); fs.mkdirSync(cwd); spawnSync('git', ['init', '-q'], { cwd });
  const pair = (args) => spawnSync(process.execPath, [npxLink, 'pair', ...args], { encoding: 'utf8', timeout: 30000, env: m.env, cwd });
  assert.match(pair(['status']).stdout, /Turn on: npx -y @useorgx\/trail pair on/);
  assert.equal(JSON.parse(pair(['status', '--json']).stdout).on, false);
});
