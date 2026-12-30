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
  const tight = cardLink(worst, { max: 400 }); const q = decodeCardLink(tight);
  assert.ok(dataOf(tight).length <= 400);
  assert.ok(q.a.length > 0 && q.a.length < 18);
  assert.deepEqual(q.a, p.a.slice(-q.a.length), 'the newest rows are the ones kept');
  assert.throws(() => cardLink(worst, { max: 10 }), /does not fit/);
});

test('card: dollars appear only when sessions are priced; files carry the link', () => {
  const d = cardData();
  assert.equal(d.cost, null); assert.equal(costLine(d), ''); assert.ok(!svg(d).includes('estimated'));
  const priced = { ...d, sessions: 2181, cost: { usd: 10127, detour: 558, priced: 639 } };
  assert.equal(costLine(priced), '$558 of an estimated $10,127 went to recoveries and repeated failures (priced 639 of 2,181 sessions, list prices)');
  assert.ok(svg(priced).includes('$558 of an estimated $10,127 went to recoveries and repeated failures<') && svg(priced).includes('>priced 639 of 2,181 sessions, list prices<')); assert.ok(svg(priced).includes(`>${d.relearn.toLocaleString('en-US')}<`), 'tool calls stay the hero');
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

// ---- credibility: pricing coverage, what "checked" means, client confound, adopt on a clean machine, short link

test('pricing: every dollar figure states its coverage, and nothing unpriced is guessed', async () => {
  const { coverage, eventsCost, costOf, priceFor } = await import('../src/cost.mjs'); const { corpus } = await import('../src/metrics.mjs');
  assert.equal(coverage(2140, 2181), 'priced 2,140 of 2,181 sessions');
  const prices = JSON.parse(fs.readFileSync(new URL('../src/prices.json', import.meta.url), 'utf8'));
  assert.match(prices.url, /^https:\/\//); assert.match(prices.fetched, /^\d{4}-\d{2}-\d{2}$/, 'the table records its source and date');
  assert.equal(priceFor('made-up-model-9'), null);
  const d = { ...cardData(), cost: { usd: 10127, detour: 558, priced: 639 }, sessions: 2181 };
  assert.ok(costLine(d).includes('(priced 639 of 2,181 sessions, list prices)')); assert.ok(svg(d).includes('priced 639 of 2,181 sessions'));
  // Records are priced at their own model; one unpriced record with tokens leaves the whole unpriced.
  const u = (model, input) => ({ model, input, output: 0 });
  assert.equal(eventsCost([u('claude-sonnet-5', 1e6), u('claude-opus-5', 1e6)], 'claude-sonnet-5', 'claude'), +(costOf(u('', 1e6), 'claude-sonnet-5', 'claude') + costOf(u('', 1e6), 'claude-opus-5', 'claude')).toFixed(4));
  assert.equal(eventsCost([u('claude-sonnet-5', 1e6), u('made-up-model-9', 5)], 'claude-sonnet-5', 'claude'), null);
  assert.equal(eventsCost([u('claude-sonnet-5', 1e6), u('<synthetic>', 0)], 'claude-sonnet-5', 'claude'), costOf(u('', 1e6), 'claude-sonnet-5', 'claude'), 'token-free synthetic records do not block a price');
  const s = (id, extra) => ({ id, client: 'claude', start: '2026-11-01T10:00:00Z', tools: 0, errs: 0, denied: 0, asks: 0, steers: { human: 0, cont: 0 }, threads: [], walls: [], ...extra });
  const T = corpus([s('a', { cost: 2 }), s('b', { usage: { input: 1e6, output: 0 }, model: 'claude-sonnet-5' }), s('c', { usage: { input: 9, output: 9 }, model: 'made-up-model-9' }), s('d', {})]).tot;
  assert.equal(T.pricedSessions, 2, 'a stored record with tokens and a listed model is priced now');
  assert.equal(T.costUsd, 2 + costOf({ input: 1e6, output: 0 }, 'claude-sonnet-5', 'claude'));
  assert.equal(T.noTokenSessions, 1); assert.deepEqual(T.unpricedModels, { 'made-up-model-9': 1 });
  // The scan's closing line carries the same coverage.
  const pricedStore = path.join(tmp, 'priced'); writeDemo(pricedStore);
  const files = fs.readdirSync(path.join(pricedStore, 'sessions')); files.slice(0, 30).forEach((f) => { const p = path.join(pricedStore, 'sessions', f); fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), cost: 1.5 })); });
  const r = cli(['scan', '--plain'], { TRAIL_HOME: pricedStore });
  assert.match(r.stdout, /Estimated spend at list prices: \$45, priced 30 of 48 sessions/); assert.match(r.stdout, /Not priced: 18 sessions whose logs carry no token counts/);
});

test('"checked" means a check ran after the last change; shipping is its own fact', async () => {
  const { threadMetrics, corpus } = await import('../src/metrics.mjs');
  assert.equal(threadMetrics({ moves: 'pcs' }).verified, false, 'change then ship, no check');
  assert.equal(threadMetrics({ moves: 'pcs' }).shipped, true);
  assert.equal(threadMetrics({ moves: 'pchs' }).verified, true);
  assert.equal(threadMetrics({ moves: 'pchc' }).verified, false, 'a check before the last change does not cover it');
  assert.equal(threadMetrics({ moves: 'pps' }).verified, null, 'no change, nothing to check');
  const th = (moves) => ({ moves, backs: [], status: 'outcome', origin: 'ask' });
  const T = corpus([{ id: 'a', client: 'claude', start: '2026-11-01T10:00:00Z', tools: 0, errs: 0, denied: 0, asks: 0, steers: { human: 0, cont: 0 }, walls: [], threads: [th('cs'), th('chs'), th('c')] }]).tot;
  assert.equal(T.changed, 3); assert.equal(T.verified, 1); assert.equal(T.shippedUnchecked, 1); assert.equal(T.ships, 2);
});

test('a fix is not credited when the work moved to a different client', async () => {
  const { adoptionEffect } = await import('../src/metrics.mjs'); const { effectText } = await import('../src/actions.mjs');
  const mk = (i, client, day) => ({ id: `s${i}`, cwd: '/r', mode: 'default', client, start: `2026-09-${String(day).padStart(2, '0')}T10:00:00Z` });
  const before = [...Array(5)].map((_, i) => mk(i, 'claude', 10 + i)); const ad = { at: '2026-09-21T00:00:00Z', target: '/r/AGENTS.md' };
  const wall = { list: before.map((s) => ({ id: s.id })) };
  const moved = adoptionEffect(wall, ad, [...before, ...[...Array(5)].map((_, i) => mk(20 + i, 'codex', 22 + i))]);
  assert.equal(moved.beforeRate, 1); assert.equal(moved.afterRate, 0); assert.equal(moved.enough, true);
  assert.equal(moved.confounded, true, '100% to 0% across a client switch is not a win'); assert.equal(moved.confoundedBy, 'client');
  assert.match(effectText(moved).text, /can't tell yet: work moved from Claude Code to Codex/);
  const same = adoptionEffect(wall, ad, [...before, ...[...Array(5)].map((_, i) => mk(20 + i, 'claude', 22 + i))]);
  assert.equal(same.confounded, false); assert.equal(same.confoundedBy, null); assert.match(effectText(same).text, /100% .* 0% after/);
});

test('trail adopt <named wall> works on a clean machine and is recorded in the adoptions ledger', () => {
  const home = path.join(tmp, 'clean'); fs.mkdirSync(home); const env = { HOME: home, USERPROFILE: home, TRAIL_HOME: path.join(home, '.orgx', 'trail') };
  const target = path.join(home, 'AGENTS.md');
  const preview = cli(['adopt', 'denied-chain', '--to', target], env);
  assert.equal(preview.status, 0); assert.match(preview.stdout, /no local baseline yet/); assert.match(preview.stdout, /Create .*AGENTS\.md/); assert.match(preview.stdout, /Nothing written/);
  assert.ok(!fs.existsSync(target), 'declining writes nothing');
  const r = cli(['adopt', 'denied-chain', '--to', target, '--yes'], env);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Wrote the fix/);
  assert.match(fs.readFileSync(target, 'utf8'), /orgx-trail:denied-chain[^\n]*remove with: npx -y @useorgx\/trail unadopt denied-chain -->\n[\s\S]*shell loops/);
  const ledger = JSON.parse(fs.readFileSync(path.join(env.TRAIL_HOME, 'adoptions.json'), 'utf8'));
  assert.equal(ledger.length, 1); assert.equal(ledger[0].sig, 'denied-chain'); assert.equal(ledger[0].target, target); assert.equal(ledger[0].sessionsBefore, 0);
  assert.match(cli(['unadopt', 'denied-chain'], env).stdout, /Removed 1 block/);
  const miss = cli(['adopt', 'not-a-wall'], env); assert.equal(miss.status, 1); assert.match(miss.stderr, /No wall matches/);
});

test('trail card --short: a link without art rows, a few hundred characters long', () => {
  const d = cardData(); const full = cardLink(d); const short = cardLink(d, { art: false }); const p = decodeCardLink(short);
  assert.deepEqual(p.a, []); assert.deepEqual({ ...p, a: 0 }, { ...decodeCardLink(full), a: 0 }, 'everything but the art is the same');
  assert.ok(short.length < full.length && short.length < 300, `short link is ${short.length} characters`);
  const r = writeCard(path.join(tmp, 'card-short'), { png: false, short: true });
  assert.equal(r.link, r.shortLink); assert.equal(decodeCardLink(r.fullLink).a.length > 0, true); assert.equal(new URL(r.intent).searchParams.get('url'), r.shortLink);
  assert.equal(writeCard(path.join(tmp, 'card-short'), { png: false }).link, r.fullLink, 'the default keeps the art');
});

test('pricing: subagent tokens count toward the session, once per message', async () => {
  const { readClaude, readClaudeSubagentUsage } = await import('../src/adapters.mjs'); const { eventsCost, costOf } = await import('../src/cost.mjs');
  const main = path.join(tmp, 'sess-1.jsonl'); const dir = path.join(tmp, 'sess-1', 'subagents'); fs.mkdirSync(dir, { recursive: true });
  const line = (id, sidechain, input) => JSON.stringify({ type: 'assistant', isSidechain: sidechain, timestamp: '2026-11-01T10:00:00Z', message: { id, model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'working on it now' }], usage: { input_tokens: input, output_tokens: 0 } } });
  fs.writeFileSync(main, [line('m1', false, 1e6), line('inline1', true, 1e6)].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'agent-a.jsonl'), [line('s1', true, 1e6), line('s1', true, 1e6), line('s2', true, 1e6)].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'agent-a.meta.json'), '{}');
  const s = await readClaude(main);
  assert.equal(s.usage.input, 1e6, 'the main thread counts only its own messages');
  const sub = await readClaudeSubagentUsage(main, s.sideUsage);
  assert.equal(sub.length, 3, 'two subagent messages (a repeated chunk counted once) and one inline sidechain message');
  assert.equal(eventsCost(sub, s.model, 'claude'), +(3 * costOf({ input: 1e6 }, 'claude-sonnet-5', 'claude')).toFixed(4));
  assert.deepEqual(await readClaudeSubagentUsage(path.join(tmp, 'no-such.jsonl')), []);
});
