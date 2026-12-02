// Release 0.11: trail publish, trail unpublish, trail badge (contract "trail profile v1"), against a local stub server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trail-profile-')));
const store = path.join(tmp, 'store'); const home = path.join(tmp, 'home'); fs.mkdirSync(home);
Object.assign(process.env, { TRAIL_HOME: store, TRAIL_NO_KEYCHAIN: '1', HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config') });
for (const k of ['ORGX_API_KEY', 'ORGX_BASE_URL', 'ORGX_AUTH_MODE', 'ORGX_AUTH_SCOPE', 'ORGX_WIZARD_CONFIG_HOME']) delete process.env[k];
const { writeDemo } = await import('../src/demo.mjs'); writeDemo(store);
const P = await import('../src/profile.mjs');
const { decodeCardLink, LINK_MAX } = await import('../src/card-link.mjs');
const { WALLS } = await import('../src/walls.mjs');
const bin = new URL('../bin/trail.mjs', import.meta.url).pathname;
const KEY = 'oxk_test_SECRET_do_not_print_0123456789';

// ---- the stub: one profile slot, and "taken" is held by someone else ------------------------------------------------
const seen = []; let profile = null;
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
    const body = raw ? JSON.parse(raw) : null; seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
    const send = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
    const origin = `http://127.0.0.1:${server.address().port}`; const view = (h) => ({ handle: h, url: `${origin}/trail/u/${h}`, badge_url: `${origin}/trail/u/${h}/badge.svg` });
    if (req.url !== '/api/v1/trail/profile') return send(404, { ok: false, code: 'not_found' });
    if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { ok: false, code: 'unauthorized', error: `bad key ${req.headers.authorization}` });
    if (req.method === 'GET') return profile ? send(200, { ok: true, data: { ...view(profile.handle), show_adoptions: profile.show_adoptions, published_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' } }) : send(404, { ok: false, code: 'no_profile' });
    if (req.method === 'DELETE') { const deleted = !!profile; profile = null; return send(200, { ok: true, data: { deleted } }); }
    if (req.method === 'PUT') {
      if (body.handle === 'bad-on-server') return send(400, { ok: false, code: 'invalid_handle', error: 'Handle is not valid.' });
      if (body.handle === 'taken') return send(409, { ok: false, code: 'handle_taken', error: 'That handle is taken.' });
      const created = !profile; profile = { handle: body.handle, card: body.card, show_adoptions: body.show_adoptions !== false }; return send(200, { ok: true, data: { ...view(body.handle), created } });
    }
    send(405, { ok: false });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r)); after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
/** Run a command in-process, collecting what it prints. */
const run = async (fn, opts = {}) => { const out = [], err = []; const code = await fn({ base, ...opts }, (t, e) => (e ? err : out).push(t)); return { code, out: out.join('\n'), err: err.join('\n') }; };
const signIn = () => { process.env.ORGX_API_KEY = KEY; }; const signOut = () => { delete process.env.ORGX_API_KEY; };
const noKey = (r) => assert.doesNotMatch(r.out + r.err, /SECRET|oxk_test/, 'the key is never printed');
const cli = (args, env = {}) => new Promise((resolve) => { // spawn, not spawnSync: the stub runs in this process
  const c = spawn(process.execPath, [bin, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let stdout = '', stderr = '';
  c.stdout.on('data', (d) => (stdout += d)); c.stderr.on('data', (d) => (stderr += d)); const t = setTimeout(() => c.kill(), 20000);
  c.on('close', (status) => { clearTimeout(t); resolve({ status, stdout, stderr }); });
});

test('handles follow the contract: 3 to 32 characters, lowercase, and the reserved names are refused', () => {
  for (const ok of ['abc', 'a-b', 'test-user', 'a1b2c3', 'x'.repeat(32)]) assert.equal(P.handleProblem(ok), null, ok);
  for (const bad of ['ab', '-ab', 'ab-', 'Has-Caps', 'has space', 'a_b', 'x'.repeat(33), '', '--dry-run']) assert.match(P.handleProblem(bad), /cannot be a handle/, bad);
  for (const r of ['admin', 'api', 'app', 'card', 'fixes', 'clinic', 'credits', 'orgx', 'useorgx', 'trail', 'team', 'settings', 'support', 'help', 'security', 'root', 'null', 'undefined']) assert.match(P.handleProblem(r), /reserved/, r);
  assert.equal(P.RESERVED.size, 21);
});

test('--dry-run prints the exact body and makes no network call, signed in or not', async () => {
  seen.length = 0; signOut();
  const r = await run(P.publish, { handle: 'Test-User', dryRun: true }); assert.equal(r.code, 0, r.err);
  const body = JSON.parse(r.out.slice(0, r.out.lastIndexOf('}') + 1));
  assert.deepEqual(Object.keys(body), ['handle', 'card', 'show_adoptions']); assert.equal(body.handle, 'test-user'); assert.equal(body.show_adoptions, true);
  assert.ok(body.card.length <= LINK_MAX); assert.match(body.card, /^[A-Za-z0-9_-]+$/);
  const card = decodeCardLink(`x/trail/card/${body.card}`); assert.equal(card.v, 1); assert.ok(card.s > 0); assert.ok(card.a.length > 0, 'the same encoder as trail card, picture rows included');
  assert.match(r.out, /Nothing was sent/);
  signIn(); const short = await run(P.publish, { handle: 'test-user', dryRun: true, short: true, adoptions: false }); noKey(short);
  const sb = JSON.parse(short.out.slice(0, short.out.lastIndexOf('}') + 1)); assert.equal(sb.show_adoptions, false); assert.deepEqual(decodeCardLink(`x/trail/card/${sb.card}`).a, []); assert.ok(sb.card.length < body.card.length);
  const need = await run(P.publish, { dryRun: true }); assert.equal(need.code, 1); assert.match(need.err, /needs --handle/);
  assert.equal(seen.length, 0, 'zero requests');
});

test('with no credential every command explains how to sign in, exits 1 and makes no network call', async () => {
  seen.length = 0; signOut();
  for (const [fn, o] of [[P.publish, { handle: 'test-user' }], [P.publish, {}], [P.unpublish, {}], [P.badge, {}]]) {
    const r = await run(fn, o); assert.equal(r.code, 1); assert.match(r.err, /No OrgX key found\. Run `trail connect` to sign in, or set ORGX_API_KEY\./); assert.equal(r.out, '');
  }
  assert.equal(seen.length, 0);
});

test('publish: 200 creates then updates; the body sent is the body printed; the handle is reused from GET', async () => {
  seen.length = 0; profile = null; signIn();
  const r = await run(P.publish, { handle: 'test-user' }); assert.equal(r.code, 0, r.err); noKey(r);
  assert.deepEqual(seen.map((s) => s.method), ['PUT']); assert.equal(seen[0].auth, `Bearer ${KEY}`);
  assert.deepEqual(JSON.parse(r.out.slice(0, r.out.indexOf('\n}') + 2)), seen[0].body, 'what was printed is what was sent');
  assert.ok(r.out.includes(`Published: ${base}/trail/u/test-user`)); assert.ok(r.out.includes(`[![orgx trail](${base}/trail/u/test-user/badge.svg)](${base}/trail/u/test-user)`)); assert.match(r.out, /trail unpublish/);
  seen.length = 0; const again = await run(P.publish, { adoptions: false }); assert.equal(again.code, 0, again.err);
  assert.deepEqual(seen.map((s) => s.method), ['GET', 'PUT']); assert.equal(seen[1].body.handle, 'test-user'); assert.equal(seen[1].body.show_adoptions, false);
  assert.ok(again.out.includes(`Updated: ${base}/trail/u/test-user`)); assert.doesNotMatch(again.out, /named fixes you adopted/);
});

test('publish: 400 invalid_handle and 409 handle_taken are explained and exit 1; a bad handle never reaches the server', async () => {
  seen.length = 0; signIn();
  const bad = await run(P.publish, { handle: 'bad-on-server' }); assert.equal(bad.code, 1); assert.match(bad.err, /did not accept the handle "bad-on-server"\. A handle is 3 to 32 characters/); noKey(bad);
  const taken = await run(P.publish, { handle: 'taken' }); assert.equal(taken.code, 1); assert.match(taken.err, /The handle "taken" is taken by someone else\. Pick another/); assert.doesNotMatch(taken.out, /Published|Updated/);
  assert.equal(seen.length, 2); seen.length = 0;
  for (const h of ['No', 'admin']) { const r = await run(P.publish, { handle: h }); assert.equal(r.code, 1); } assert.equal(seen.length, 0);
});

test('publish with no handle and no profile (404 no_profile) asks for one', async () => {
  seen.length = 0; profile = null; signIn();
  const none = await run(P.publish, { ask: async () => null }); assert.equal(none.code, 1); assert.match(none.err, /no published profile yet, so it needs a handle: trail publish --handle <handle>/); assert.deepEqual(seen.map((s) => s.method), ['GET']);
  seen.length = 0; const asked = await run(P.publish, { ask: async () => ' Asked-Name ' }); assert.equal(asked.code, 0, asked.err); assert.equal(seen[1].body.handle, 'asked-name');
});

test('badge prints the Markdown for the published handle; 404 no_profile says to publish first', async () => {
  seen.length = 0; signIn(); profile = { handle: 'test-user', show_adoptions: true };
  assert.equal((await run(P.badge)).out, `[![orgx trail](${base}/trail/u/test-user/badge.svg)](${base}/trail/u/test-user)`);
  for (const m of P.METRICS) assert.ok((await run(P.badge, { metric: m })).out.includes(`/badge.svg?metric=${m})`));
  const n = seen.length; const bad = await run(P.badge, { metric: 'stars' }); assert.equal(bad.code, 1); assert.match(bad.err, /rules, checked, relearn/); assert.equal(seen.length, n);
  profile = null; const none = await run(P.badge); assert.equal(none.code, 1); assert.match(none.err, /no published profile yet\. Publish one first: trail publish --handle <handle>/);
});

test('unpublish sends DELETE and says what was removed', async () => {
  seen.length = 0; signIn(); profile = { handle: 'test-user', show_adoptions: true };
  const r = await run(P.unpublish); assert.equal(r.code, 0); assert.deepEqual(seen.map((s) => s.method), ['DELETE']); assert.match(r.out, /Removed your public profile: the page, its card and its badge/); noKey(r);
  assert.match((await run(P.unpublish)).out, /There was no published profile to remove/);
});

test('a rejected key, a dead server and an empty store fail plainly, without the key', async () => {
  process.env.ORGX_API_KEY = 'oxk_test_SECRET_wrong'; const denied = await run(P.publish, { handle: 'test-user' });
  assert.equal(denied.code, 1); assert.match(denied.err, /OrgX did not accept the key/); noKey(denied);
  signIn(); const dead = await run(P.unpublish, { base: 'http://127.0.0.1:9' }); assert.equal(dead.code, 1); assert.match(dead.err, /Could not reach http:\/\/127\.0\.0\.1:9/); noKey(dead);
  await assert.rejects(run(P.badge, { base: 'http://user:pw@127.0.0.1:9' }), /must not contain credentials/);
});

test('the CLI: publish, badge and unpublish end to end, and an empty store is refused before anything else', async () => {
  seen.length = 0; profile = null; const env = { ORGX_API_KEY: KEY, ORGX_BASE_URL: base };
  const dry = await cli(['publish', '--handle', 'test-user', '--dry-run'], { ORGX_API_KEY: '' }); assert.equal(dry.status, 0, dry.stderr); assert.equal(JSON.parse(dry.stdout.slice(0, dry.stdout.lastIndexOf('}') + 1)).handle, 'test-user'); assert.equal(seen.length, 0);
  const anon = await cli(['publish', '--handle', 'test-user'], { ORGX_API_KEY: '', ORGX_BASE_URL: base }); assert.equal(anon.status, 1); assert.match(anon.stderr, /trail connect/); assert.equal(seen.length, 0);
  const pub = await cli(['publish', '--handle', 'test-user', '--short'], env); assert.equal(pub.status, 0, pub.stderr); assert.ok(pub.stdout.includes(`Published: ${base}/trail/u/test-user`));
  const badge = await cli(['badge', '--metric', 'checked'], env); assert.equal(badge.stdout.trim(), `[![orgx trail](${base}/trail/u/test-user/badge.svg?metric=checked)](${base}/trail/u/test-user)`);
  const gone = await cli(['unpublish'], env); assert.equal(gone.status, 0); assert.match(gone.stdout, /Removed your public profile/);
  for (const r of [dry, anon, pub, badge, gone]) assert.doesNotMatch(r.stdout + r.stderr, /SECRET|oxk_test|NaN|Invalid Date|\n\s+at .+:\d+:\d+/);
  const empty = await cli(['publish', '--handle', 'test-user', '--dry-run'], { TRAIL_HOME: path.join(tmp, 'empty-store'), ORGX_API_KEY: '' });
  assert.equal(empty.status, 1); assert.match(empty.stderr, /nothing has been read yet, so there is no card to publish/); assert.equal(empty.stdout, '');
  const help = await cli(['--help']); for (const c of ['trail publish', 'trail unpublish', 'trail badge']) assert.ok(help.stdout.includes(c), c);
});

test('a wall definition may carry an author; none does today', () => {
  assert.equal(WALLS.filter((w) => w.author !== undefined).length, 0); assert.ok(WALLS.length > 0);
});
