// After the finding: the replay on later runs, and the one offer that carries a rule into OrgX. Real command, real terminal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-next-')); process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.TRAIL_HOME = path.join(tmp, 'unit');
const bin = new URL('../bin/trail.mjs', import.meta.url).pathname;
const { rulesToKeep, toOffer, turnDown, offerLines } = await import('../src/nextstep.mjs');
const { palette } = await import('../src/ui/term.mjs');
const { WALLS } = await import('../src/walls.mjs');

test('offers only rules in a file here that OrgX does not have, and a no lasts until there is a new one', () => {
  const walls = ['port', 'no-module'].map((sig) => ({ sig, named: true })).concat({ sig: 'Bash: odd', named: false, remedy: { basis: 'unknown', rule: 'x' } });
  const ads = walls.map((w) => ({ sig: w.sig }));
  assert.deepEqual(rulesToKeep(walls, ads, new Set()).map((w) => w.sig), ['no-module', 'port'], 'one with no known fix is left out');
  assert.deepEqual(rulesToKeep(walls, ads, new Set(['port'])).map((w) => w.sig), ['no-module']);
  assert.deepEqual(toOffer(walls, []), []);
  turnDown([walls[0]]); assert.deepEqual(toOffer(walls, [ads[0]]), []); assert.equal(toOffer(walls, ads).length, 2);
  const text = offerLines(palette(true), [walls[0]], 60); assert.ok(text.every((l) => l.length <= 60));
  assert.ok(text.join(' ').replace(/\s+/g, ' ').includes(WALLS.find((w) => w.id === 'port').rule), 'the sentence is shown whole');
});

const PTY = `
import fcntl, json, os, pty, select, struct, sys, termios
answers, argv = json.loads(sys.argv[1]), sys.argv[2:]
pid, fd = pty.fork()
if pid == 0: os.execvp(argv[0], argv)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 110, 0, 0))
out, at = b'', 0
while select.select([fd], [], [], 30)[0]:
    try: chunk = os.read(fd, 65536)
    except OSError: break
    if not chunk: break
    out += chunk
    if answers and answers[0][0].encode() in out[at:]: at = len(out); os.write(fd, answers.pop(0)[1].encode())
os.waitpid(pid, 0); sys.stdout.buffer.write(out)`;
const skip = spawnSync('python3', ['-c', 'import pty']).status === 0 ? false : 'needs python3';
const terminal = (answers, args, env) => new Promise((resolve) => { const p = spawn('python3', ['-c', PTY, JSON.stringify([...answers, ['Press Enter', '\n'], ['q quit', 'q']]), process.execPath, bin, ...args], { env, stdio: ['ignore', 'pipe', 'inherit'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', () => resolve(out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, ''))); });

test('first run, a yes, and later runs', { skip }, async () => {
  const home = path.join(tmp, 'm'); const dir = path.join(home, '.claude', 'projects', 'shop'); fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 4; i++) {
    const at = (m) => new Date(Date.now() - (i + 1) * 864e5 + m * 6e4).toISOString();
    fs.writeFileSync(path.join(dir, `s${i}.jsonl`), [
      { type: 'user', timestamp: at(0), cwd: '/w/shop', message: { role: 'user', content: 'Run the unit tests and fix what is broken' } },
      { type: 'assistant', timestamp: at(1), message: { role: 'assistant', model: 'claude-test', content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'timeout 60 npm test' } }] } },
      { type: 'user', timestamp: at(1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'zsh: command not found: timeout', is_error: true }] } },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  }
  const seen = []; let status = 404;
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { const body = JSON.parse(b); seen.push(body); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(status === 200 ? { data: { workspace: { name: 'Acme' }, rules: { saved: body.rules, removed: [], not_found: [] } } } : { error: 'not_found' })); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TRAIL_HOME: path.join(home, '.orgx', 'trail'), TRAIL_NO_KEYCHAIN: '1', ORGX_API_KEY: 'test-key', NO_PROXY: '127.0.0.1' };
  for (const k of ['ORGX_BASE_URL', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'CI', 'NO_COLOR']) delete env[k];
  const args = ['--base', `http://127.0.0.1:${srv.address().port}`];
  try {
    const no = await terminal([['Add this rule', 'y\n'], ['Keep in OrgX?', 'n\n']], args, env);
    assert.match(no, /Added\./); assert.match(no, /only this sentence is sent/); assert.match(no, /Nothing sent/); assert.equal(seen.length, 0); assert.doesNotMatch(no, /work so far/, 'the first read is the moment itself');
    const again = await terminal([], args, env);
    assert.match(again, /your agents’ work so far/); assert.match(again, /4 \/ 4 sessions|3 \/ 4 sessions/); assert.doesNotMatch(again, /Keep in OrgX\?/, 'a no is not asked again');
    fs.rmSync(path.join(env.TRAIL_HOME, 'next-step.json'));
    const failed = await terminal([['Keep in OrgX?', 'y\n'], ['Open it now?', 'n\n']], args, env); assert.match(failed, /Not kept in OrgX yet/); assert.match(failed, /offer this again/); assert.doesNotMatch(failed, /Kept in/);
    status = 200; seen.length = 0;
    const kept = await terminal([['Keep in OrgX?', 'y\n'], ['Open it now?', 'n\n']], args, env);
    assert.match(kept, /Kept in “Acme”/); assert.match(kept, /\/onboarding/); assert.equal(seen.length, 1); assert.match(seen[0].rules[0].statement, /^`timeout` is not installed/);
    const after = await terminal([], args, env); assert.doesNotMatch(after, /Keep in OrgX\?/); assert.match(after, /Next in OrgX/); assert.equal(seen.length, 1);
    const plain = spawnSync(process.execPath, [bin, '--plain'], { env, encoding: 'utf8' }); assert.doesNotMatch(plain.stdout, /work so far|Keep in OrgX/);
  } finally { srv.closeAllConnections(); srv.close(); }
});
