// The share loop: card link contract, first-run endings, and the CLI cases that used to hang or lie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-share-'));
const store = path.join(tmp, 'store'); const emptyHome = path.join(tmp, 'home'); fs.mkdirSync(emptyHome);
process.env.TRAIL_HOME = store; process.env.TRAIL_NO_KEYCHAIN = '1'; delete process.env.TRAIL_SHARE_BASE;
const { writeDemo } = await import('../src/demo.mjs'); writeDemo(store);
const { cardData, writeCard, costLine, svg, PROFILES } = await import('../src/card.mjs');
const { cardLink, cardPayload, decodeCardLink, LINK_MAX } = await import('../src/card-link.mjs');
const { CLIENTS, CLIENT_NAMES } = await import('../src/clients.mjs');
const { wallById } = await import('../src/walls.mjs');
const bin = new URL('../bin/trail.mjs', import.meta.url).pathname;
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
// A machine with no agent history and an empty store. The timeout turns a hang into a failure.
const cli = (args, env = {}) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', timeout: 30000, env: { ...process.env, HOME: emptyHome, USERPROFILE: emptyHome, TRAIL_HOME: path.join(emptyHome, '.orgx', 'trail'), ...env } });
const dataOf = (link) => link.split('/trail/card/')[1];

test('card link: the payload round-trips and matches the v1 contract', () => {
  const d = cardData(); const link = cardLink(d); const p = decodeCardLink(link);
  assert.ok(link.startsWith('https://useorgx.com/trail/card/'));
  assert.match(dataOf(link), /^[A-Za-z0-9_-]+$/, 'base64url, no padding');
  assert.deepEqual(p, cardPayload(d));
  assert.deepEqual(Object.keys(p), ['v', 'd', 'c', 's', 't', 'k', 'o', 'h', 'p', 'm', 'w', 'a']);
  assert.equal(p.v, 1); assert.equal(p.s, 48); assert.equal(p.t, d.threads); assert.equal(p.k, d.relearn);
  assert.ok(Number.isInteger(p.d[0]) && p.d[0] <= p.d[1] && p.d[1] <= Math.floor(Date.now() / 864e5) + 1, 'epoch days');
  assert.ok(p.c.length >= 1 && p.c.length <= 8 && p.c.every((c) => CLIENTS[c]));
  for (const k of ['o', 'h']) assert.ok(Number.isInteger(p[k]) && p[k] >= 0 && p[k] <= 100);
  assert.equal(PROFILES[p.p], d.profile.name); assert.equal(p.m, d.profile.median);
  assert.ok(wallById(p.w[0]), 'only a named wall id goes in the link'); assert.equal(p.w[1], d.wall.sessions);
  assert.ok(p.a.length >= 1 && p.a.length <= 18 && p.a.every((r) => r.length <= 64 && /^[prchsdXD]+$/.test(r)));
  assert.equal(p.u, undefined, 'no dollars when no session is priced');
  assert.ok(!JSON.stringify(p).includes('checkout-web'), 'no project names');
});

test('card link: optional fields follow the data, and the base can be overridden', () => {
  const d = cardData();
  const priced = decodeCardLink(cardLink({ ...d, cost: { usd: 10127, detour: 558, priced: 639 } }));
  assert.deepEqual(priced.u, [10127, 558, 639]);
  assert.equal(decodeCardLink(cardLink({ ...d, wall: { ...d.wall, id: null } })).w, undefined, 'an auto-grouped top wall is left out');
  assert.equal(decodeCardLink(cardLink({ ...d, wall: { ...d.wall, id: 'Bash: my private error text' } })).w, undefined);
  process.env.TRAIL_SHARE_BASE = 'http://localhost:3000/';
  try { assert.ok(cardLink(d).startsWith('http://localhost:3000/trail/card/')); } finally { delete process.env.TRAIL_SHARE_BASE; }
});

test('card link: stays within 1800 characters, dropping the oldest art rows first', () => {
  let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const rows = Array.from({ length: 46 }, () => Array.from({ length: 96 }, () => 'prchsdXD'[Math.floor(rnd() * 8)]).join(''));
  const worst = { ...cardData(), rows, clients: Object.keys(CLIENTS), sessions: 987654321, threads: 987654321, relearn: 987654321, cost: { usd: 98765432, detour: 9876543, priced: 987654 } };
  const full = cardLink(worst); const p = decodeCardLink(full);
  assert.ok(dataOf(full).length <= LINK_MAX, `worst case is ${dataOf(full).length} characters`);
  assert.equal(p.a.length, 18); assert.deepEqual(p.a, rows.slice(-18).map((r) => r.slice(-64)));
  const tight = cardLink(worst, 400); const q = decodeCardLink(tight);
  assert.ok(dataOf(tight).length <= 400);
  assert.ok(q.a.length > 0 && q.a.length < 18);
  assert.deepEqual(q.a, p.a.slice(-q.a.length), 'the newest rows are the ones kept');
  assert.throws(() => cardLink(worst, 10), /does not fit/);
});

test('card: dollars appear only when sessions are priced; files carry the link', () => {
  const d = cardData();
  assert.equal(d.cost, null); assert.equal(costLine(d), ''); assert.ok(!svg(d).includes('estimated'));
  const priced = { ...d, cost: { usd: 10127, detour: 558, priced: 639 } };
  assert.equal(costLine(priced), '$558 of an estimated $10,127 went to recoveries and repeated failures (639 priced sessions, list prices)');
  assert.ok(svg(priced).includes(costLine(priced))); assert.ok(svg(priced).includes(`>${d.relearn.toLocaleString('en-US')}<`), 'tool calls stay the hero');
  const r = writeCard(path.join(tmp, 'card'), { png: false });
  assert.equal(decodeCardLink(r.link).s, 48);
  const html = fs.readFileSync(r.htmlPath, 'utf8'); assert.ok(html.includes(r.link) && html.includes('Copy link'));
  const u = new URL(r.intent); assert.equal(u.origin + u.pathname, 'https://x.com/intent/post');
  assert.equal(u.searchParams.get('url'), r.link); assert.equal(u.searchParams.get('text'), r.text);
});

test('trail card refuses an empty store instead of writing a broken card', () => {
  const r = cli(['card']);
  assert.equal(r.status, 1); assert.match(r.stderr, /nothing has been read yet/); assert.match(r.stderr, /trail --demo/);
  assert.doesNotMatch(r.stdout + r.stderr, /Invalid Date|NaN/);
  assert.ok(!fs.existsSync(path.join(emptyHome, '.orgx', 'trail', 'card')), 'no card files are written');
});

test('trail --version and -v print the package version and do not scan', () => {
  for (const f of ['--version', '-v']) { const r = cli([f]); assert.equal(r.status, 0); assert.equal(r.stdout.trim(), pkg.version); }
  assert.ok(!fs.existsSync(path.join(emptyHome, '.orgx', 'trail', 'index.json')), 'no store was created');
});

test('a machine with no agent history gets a truthful message and the process exits', () => {
  const r = cli(['scan', '--plain']);
  assert.equal(r.error, undefined, 'the scan must exit on its own (an idle worker used to keep it alive)');
  assert.equal(r.signal, null); assert.equal(r.status, 0);
  assert.match(r.stdout, /No agent sessions found on this machine/); assert.match(r.stdout, /~\/\.claude\/projects/); assert.match(r.stdout, /trail --demo/);
  assert.doesNotMatch(r.stdout, /Up to date/);
});

test('a scan with nothing new exits, and ends on the three next steps', () => {
  const r = cli(['scan', '--plain'], { TRAIL_HOME: store });
  assert.equal(r.error, undefined); assert.equal(r.status, 0);
  assert.match(r.stdout, /Up to date/);
  for (const c of ['trail card', 'trail walls', 'trail feedback']) assert.ok(r.stdout.includes(c), c);
});

test('trail feedback builds a prefilled issue URL with ids only, and sends nothing', async () => {
  const { feedbackUrl } = await import('../src/feedback.mjs');
  const long = 'the scan missed my sessions '.repeat(5);
  const u = new URL(feedbackUrl(long, { clients: ['codex', 'claude', 'claude', '/Users/someone/secret'] }));
  assert.equal(u.origin + u.pathname, 'https://github.com/useorgx/trail/issues/new');
  assert.equal(u.searchParams.get('title'), `Feedback: ${long.trim().slice(0, 60)}`);
  const body = u.searchParams.get('body');
  assert.ok(body.includes(long.trim()) && body.includes(`trail ${pkg.version}`) && body.includes(`node ${process.version}`) && body.includes(process.platform));
  assert.ok(body.includes('clients detected: claude, codex')); assert.ok(!body.includes('/Users/'));
  const r = cli(['feedback', 'it', 'broke'], { TRAIL_HOME: store });
  assert.equal(r.status, 0); assert.match(r.stdout, /issues\/new\?title=Feedback%3A%20it%20broke/); assert.ok(!r.stdout.includes('checkout-web'));
  const blank = cli(['feedback']); assert.equal(blank.status, 0); assert.match(blank.stdout, /title=Feedback%3A%20&body=What%20happened/);
});

test('every client trail reads is named in the package description, the README and --help', () => {
  const help = cli(['--help']).stdout; const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const n of CLIENT_NAMES) { assert.ok(pkg.description.includes(n), `package.json: ${n}`); assert.ok(readme.includes(n), `README: ${n}`); assert.ok(help.includes(n), `help: ${n}`); }
  assert.ok(help.includes(`--client ${Object.keys(CLIENTS).join('|')}`));
});
