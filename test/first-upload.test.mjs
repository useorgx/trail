// The first upload from a terminal shows what would go and asks. These run the real command in a real terminal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-first-upload-')); process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const repo = new URL('..', import.meta.url).pathname; const bin = path.join(repo, 'bin', 'trail.mjs');
let n = 0;
function machine() {
  const home = path.join(tmp, `m${n++}`); const trail = path.join(home, '.orgx', 'trail'); fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TRAIL_HOME: trail, TRAIL_NO_KEYCHAIN: '1', ORGX_API_KEY: 'test-key', NO_PROXY: '127.0.0.1', CLAUDE_CONFIG_DIR: '' };
  for (const k of ['ORGX_BASE_URL', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME']) delete env[k];
  const project = path.join(home, '.claude', 'projects', 'demo'); fs.mkdirSync(project, { recursive: true });
  fs.copyFileSync(path.join(repo, 'test', 'fixtures', 'claude.jsonl'), path.join(project, '11111111-1111-4111-8111-111111111111.jsonl'));
  const r = spawnSync(process.execPath, [bin, 'scan', '--plain'], { env, encoding: 'utf8', timeout: 60000 }); assert.equal(r.status, 0, r.stderr);
  return { home, trail, env };
}
async function server() {
  const seen = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { seen.push({ url: req.url, body: JSON.parse(b) }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, data: { threads: 1 }, results: (JSON.parse(b).receipts || []).map(() => ({ ok: true })) })); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { seen, base: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
}
// Python's pty gives the command a real terminal on Linux and macOS alike, and answers when it is asked.
const PTY = `
import os, pty, select, sys
answer, argv = sys.argv[1], sys.argv[2:]
pid, fd = pty.fork()
if pid == 0: os.execvp(argv[0], argv)
out, answered = b'', False
while True:
    ready = select.select([fd], [], [], 60)[0]
    if not ready: break
    try: chunk = os.read(fd, 65536)
    except OSError: break
    if not chunk: break
    out += chunk
    if not answered and b'[y/N]' in out: os.write(fd, (answer + '\\n').encode()); answered = True
os.waitpid(pid, 0); sys.stdout.buffer.write(out)`;
const python = spawnSync('python3', ['-c', 'import pty']).status === 0; const skip = python ? false : 'needs python3';
const terminal = (answer, args, env) => new Promise((resolve) => { const p = spawn('python3', ['-c', PTY, answer, process.execPath, bin, ...args], { env, stdio: ['ignore', 'pipe', 'inherit'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', () => resolve(out.replace(/\r/g, ''))); });
const piped = (args, env) => new Promise((resolve) => { const p = spawn(process.execPath, [bin, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; }); p.on('close', () => resolve(out)); });

for (const [args, what] of [[['sync'], /the order of steps as single letters/], [['sync', '--receipts'], /You asked:/]]) {
  test(`trail ${args.join(' ')}: shows and asks once, sends nothing on no`, { skip }, async () => {
    const m = machine(); const s = await server();
    try {
      const no = await terminal('', [...args, '--base', s.base], m.env);
      assert.match(no, /Before the first upload/); assert.match(no, what); assert.match(no, /What stays here/); assert.match(no, /Nothing was sent/); assert.equal(s.seen.length, 0);
      const yes = await terminal('y', [...args, '--base', s.base], m.env);
      assert.match(yes, /Before the first upload/, 'a no is asked again'); assert.match(yes, /Sent 1 /, yes); assert.ok(s.seen.length > 0);
      fs.rmSync(path.join(m.trail, 'upload-seen.json'));
      assert.doesNotMatch(await terminal('', [...args, '--base', s.base], m.env), /Before the first upload/, 'an earlier upload counts as seen');
    } finally { s.close(); }
  });
}

test('a script and --yes are not asked', { skip }, async () => {
  const m = machine(); const s = await server();
  try {
    assert.doesNotMatch(await terminal('', ['sync', '--yes', '--base', s.base], m.env), /Before the first upload/); assert.equal(s.seen.length, 1);
    assert.doesNotMatch(await piped(['sync', '--receipts', '--base', s.base], m.env), /Before/); assert.ok(s.seen.length > 1);
  } finally { s.close(); }
});

test('automatic uploads: a real example first, and no leaves the settings alone', { skip }, async () => {
  const m = machine(); const settings = path.join(m.home, '.claude', 'settings.json');
  const no = await terminal('n', ['receipt-hook', 'install'], m.env);
  assert.match(no, /what you ask Claude Code/); assert.match(no, /You asked:/); assert.match(no, /Left off\. Nothing was sent/); assert.ok(!fs.existsSync(settings));
  assert.match(await terminal('n', ['watch', '--receipts'], m.env), /Before this turns on[\s\S]*Left off/);
  assert.match(await terminal('y', ['receipt-hook', 'install'], m.env), /"installed":true/); assert.match(fs.readFileSync(settings, 'utf8'), /receipt-hook/);
});

test('the preview matches the upload: every project named is one that is sent', async () => {
  const m = machine();
  const code = `const { sync } = await import(${JSON.stringify(path.join(repo, 'src', 'sync.mjs'))}); const { outlinePreview } = await import(${JSON.stringify(path.join(repo, 'src', 'first-upload.mjs'))}); let sent; await sync({ base: 'https://x.test', fetchImpl: async (_u, o) => { sent = JSON.parse(o.body); throw new Error('stop'); } }).catch(() => {}); const p = await sync({ base: 'https://x.test', dryRun: true }); console.log(JSON.stringify({ sent, p, text: outlinePreview(p).join('\\n') }));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: m.env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr);
  const { sent, p, text } = JSON.parse(r.stdout);
  assert.deepEqual(p.repos, [...new Set(sent.sessions.map((x) => x.repo))]); assert.deepEqual(p.example, sent.sessions[0]); for (const name of p.repos) assert.ok(text.includes(name));
});

test('text from the history cannot move the cursor', async () => {
  const { receiptPreview } = await import('../src/first-upload.mjs');
  const text = receiptPreview({ url: 'u', receipts: 1, pending: 1, privacy: 'x', example: { intent: { summary: 'a\x1b[2Jb\nc' } } }).join('\n');
  assert.doesNotMatch(text, /\x1b/); assert.match(text, /You asked: +a \[2Jb c/);
});
