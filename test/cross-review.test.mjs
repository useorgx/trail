// The standalone cross-review plugin: run from a copy of its folder alone, through the hook commands it ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { FILES, from, to } from '../scripts/build-cross-review.mjs';

const source = new URL('../plugins/cross-review/', import.meta.url).pathname;
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cross-review-test-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const STAND_IN = `#!${process.execPath}
const me = require('path').basename(process.argv[1]), a = process.argv.slice(2), out = { findings: [{ severity: 'must_fix', file: 'a.js', line: 1, problem: 'Wrong sum.', evidence: 'f(1)' }] };
if (a[0] === '--version') process.exit(0);
if (a.includes('status')) { console.log(process.env.SIGNED_OUT ? (me === 'claude' ? '{"loggedIn": false}' : 'Not logged in') : 'Logged in'); process.exit(0); }
process.stdin.resume().on('end', () => { if (me === 'claude') console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: out }));
  else { console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(out) } })); console.log(JSON.stringify({ type: 'turn.completed' })); } });
`;
let n = 0;
function machine() {
  const home = path.join(tmp, `m${++n}`), root = path.join(home, 'repo'), plugin = path.join(home, 'cache dir', 'cross-review'), bin = path.join(home, 'bin');
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(bin); fs.cpSync(source, plugin, { recursive: true });
  for (const p of ['claude', 'codex']) fs.writeFileSync(path.join(bin, p), STAND_IN, { mode: 0o755 });
  const env = { ...process.env, HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH}`, GIT_CONFIG_GLOBAL: '/dev/null', CLAUDE_PLUGIN_ROOT: plugin, PLUGIN_ROOT: plugin };
  for (const k of ['TRAIL_HOME', 'CROSS_REVIEW_HOME', 'TRAIL_PAIR_REVIEW', 'CODEX_HOME']) delete env[k];
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: root, env });
  git('init', '-q'); fs.writeFileSync(path.join(root, 'a.js'), '1\n'); git('add', '.'); git('commit', '-qm', 'start');
  const cli = (args, extra = {}) => spawnSync(process.execPath, [path.join(plugin, 'scripts/cross-review.mjs'), ...args], { cwd: root, env: { ...env, ...extra }, encoding: 'utf8' });
  const hook = (client, event, payload = {}) => {
    const { command } = json(path.join(plugin, 'hooks', `${client}.json`)).hooks[event][0].hooks[0];
    const r = spawnSync('sh', ['-c', command], { cwd: root, env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, session_id: 's', cwd: root, ...payload }) });
    assert.equal(r.status, 0, r.stderr); return r.stdout ? JSON.parse(r.stdout) : null;
  };
  return { home, root, cli, hook };
}

test('the plugin carries the current code, and its manifests agree', () => {
  for (const f of FILES) assert.ok(fs.readFileSync(from(f)).equals(fs.readFileSync(to(f))), `${f} is stale: node scripts/build-cross-review.mjs`);
  const a = json(`${source}.claude-plugin/plugin.json`), b = json(`${source}.codex-plugin/plugin.json`);
  assert.deepEqual([a.name, a.version, a.description], [b.name, b.version, b.description]);
});

for (const [writer, reviewer] of [['claude', 'Codex'], ['codex', 'Claude Code']]) test(`on its own, with ${writer} writing: off until turned on, then problems go back, with no settings touched`, () => {
  const m = machine(); const turn = () => { m.hook(writer, 'UserPromptSubmit', { prompt: 'add' }); fs.appendFileSync(path.join(m.root, 'a.js'), '2\n'); return m.hook(writer, 'Stop'); };
  assert.equal(turn(), null);
  const on = m.cli(['on', '--writer', writer]); assert.equal(on.status, 0, on.stderr);
  const sent = turn(); assert.equal(sent.decision, 'block'); assert.match(sent.reason, new RegExp(`^${reviewer}`)); assert.match(sent.systemMessage, /^cross-review: /);
  assert.doesNotMatch(on.stdout + JSON.stringify(sent), /trail/i);
  for (const d of ['.claude', '.codex', '.orgx']) assert.equal(fs.existsSync(path.join(m.home, d)), false);
  assert.equal(m.cli(['off']).status, 0); assert.equal(turn(), null);
});

test('turning it on says when the reviewer is signed out or not installed', () => {
  const m = machine(); assert.match(m.cli(['on', '--writer', 'claude'], { SIGNED_OUT: '1' }).stdout, /nobody is signed in\. Run `codex login`/);
  assert.doesNotMatch(m.cli(['on', '--writer', 'claude']).stdout, /signed in/);
});
