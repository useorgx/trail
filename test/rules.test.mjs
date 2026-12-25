import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trail-rules-'))); process.env.TRAIL_HOME = path.join(HOME, 'store');
const { isRule, rulesIn, personWords, readRules, trace, without, linesWith } = await import('../src/rules.mjs');
const { scanRules, keepRule, stopRule, stopPreview } = await import('../src/rules-store.mjs'); const { rulesPage } = await import('../src/rules-page.mjs'); const { loadSignals } = await import('../src/store.mjs');
const { claude, codex } = await import('./fixtures/rules/write.mjs'); const { score } = await import('./fixtures/rules/score.mjs');
const fresh = () => fs.mkdtempSync(path.join(HOME, 'h-')); const bin = fileURLToPath(new URL('../bin/trail.mjs', import.meta.url));
const read = async (home, id, steps, day = 1) => readRules(claude(home, id, day, steps), 'claude', id);

test('rules: orders count; reports, plans and questions do not', () => {
  for (const x of ['Never push to main.', 'Do not edit generated files', 'Agents must cite a source.', 'Nobody may touch the schema.', 'Run the tests before opening a PR.', 'Every PR must have two reviewers.', 'Never approve a change you have not run.']) assert.ok(isRule(x), x);
  for (const x of ['I never saw the error.', 'The job does not retry.', 'Should we always retry?', 'This must have been the cause.', 'It was not merged.', 'Never mind.', 'The file is not there.']) assert.ok(!isRule(x), x);
  assert.deepEqual(rulesIn('# Guide\n\n- **Never** force push to a\n  shared branch.\n\n```\nnever run this\n```\n'), ['Never force push to a shared branch.']);
});
test('people: only words a person typed are theirs', () => {
  assert.deepEqual(personWords('<system-reminder>Never do x.</system-reminder> fix it'), ['fix it']);
  for (const x of ['<task-notification>Never push</task-notification>', '<teammate-message teammate_id="a">Always do x</teammate-message>', '[Request interrupted by user]', 'This session is being continued from a previous conversation. Never push.']) assert.deepEqual(personWords(x), [], x);
  assert.deepEqual(personWords('<wake><message from="human" trust="principal">ship it</message><message from="agent" trust="relay">never ship</message></wake>'), ['ship it']);
  assert.deepEqual(personWords('<coordinator-relay><cited author="user">do it</cited><note>Never wait.</note></coordinator-relay>'), ['do it']);
});
for (const [file, name] of [['cases', 'CASES'], ['held-out', 'HELD_OUT'], ['held-out-2', 'HELD_OUT_2']]) test(`verdicts: ${file}: no rule is blamed on nobody or credited to a person wrongly`, async () => {
  const cases = (await import(`./fixtures/rules/${file}.mjs`))[name]; const r = await score(cases, fresh());
  assert.deepEqual(r.wrong, []); assert.ok(r.left.length <= 3, `${r.left.length} left for the person to judge`);
});
test('trace: another agent quoting the person is not the person', async () => {
  const h = fresh(); const s = [await read(h, 'a', [{ person: 'tidy the docs' }, { brief: 'The user said to never rename a heading.' }]), await read(h, 'b', [{ person: '<teammate-message teammate_id="lead">The user said to never rename a heading.</teammate-message>' }, { brief: 'Never rename a heading.' }], 2)];
  const [r] = trace(s).rules; assert.equal(r.verdict, 'nobody'); assert.equal(r.saysYouSaid, true); assert.equal(r.sessions, 2);
});
test('trace: a compaction summary is not the person', async () => {
  const h = fresh(); const s = [await read(h, 'a', [{ summary: 'Never rename a heading.' }, { brief: 'Never rename a heading.' }]), await read(h, 'b', [{ person: 'go' }, { brief: 'Never rename a heading.' }], 2)];
  assert.equal(trace(s).rules[0].verdict, 'nobody');
});
test('trace: answers to a question and reasons for a refusal are the person', async () => {
  const h = fresh(); const s = [await read(h, 'a', [{ ask: ['How should files be named?', 'Always use kebab-case for file names'] }, { reject: 'never install packages globally' }, { brief: 'Always use kebab-case for file names. Never install packages globally.' }]), await read(h, 'b', [{ person: 'go' }, { brief: 'Never install packages globally. Always use kebab-case for file names.' }], 2)];
  assert.deepEqual(trace(s).rules.map((r) => r.verdict), ['yours', 'yours']);
});
test('trace: one brief is part of a job, not a standing rule; a rule file is', async () => {
  const h = fresh(); assert.equal(trace([await read(h, 'a', [{ person: 'look around' }, { brief: 'Do not edit any schema files.' }])]).rules.length, 0);
  const [r] = trace([await read(h, 'b', [{ person: 'look around' }, { edit: ['/work/app/AGENTS.md', '- Never squash commits.', '- Never squash commits.\n- Do not edit schema files.'] }])]).rules; assert.equal(r.text, 'Do not edit schema files.', 'only what was added');
});
test('codex: briefs and patches are read; subagent sessions have no person in them', async () => {
  const h = fresh(); const s = [await readRules(codex(h, 'x', 1, [{ person: 'add search' }, { brief: 'Never log search terms.' }, { patch: ['AGENTS.md', ' - Keep it short.\n+- Never log search terms.'] }]), 'codex', 'x'), await readRules(codex(h, 'y', 2, [{ person: 'Never log search terms.' }], { source: { subagent: 'review' } }), 'codex', 'y')];
  const [r] = trace(s).rules; assert.equal(r.verdict, 'nobody'); assert.equal(r.sessions, 2); assert.deepEqual([...new Set(r.carries.map((c) => c.via))].sort(), ['brief', 'file']);
});
test('removing: only the rule goes, wherever it sits', () => {
  const t = '# A\n\n- Keep it short. **Never ping the user.** Use pnpm.\n- Never ping\n  the user.\n- Last\n'; assert.deepEqual(linesWith(t, ['Never ping the user.']).map((l) => l.line), [3, 4]);
  assert.equal(without(t, ['Never ping the user.']), '# A\n\n- Keep it short. Use pnpm.\n- Last\n'); assert.equal(without(t, ['Always x $& here']), t);
});
test('keep and stop: decisions last, files are copied first, and a stopped rule that returns is flagged', async () => {
  const h = fresh(); const cwd = path.join(h, 'app'); fs.mkdirSync(cwd); const md = path.join(cwd, 'AGENTS.md'); const was = '# App\n\n- Never ping the user.\n- Use pnpm.\n'; fs.writeFileSync(md, was);
  const files = () => fs.readdirSync(path.join(h, '.claude/projects/-work-app')).map((n) => { const file = path.join(h, '.claude/projects/-work-app', n); const st = fs.statSync(file); return { file, client: 'claude', size: st.size, mtimeMs: st.mtimeMs }; });
  claude(h, 'a', 1, [{ person: "don't ping me tonight" }, { write: [md, was] }, { brief: 'Never ping the user. Always sign the release notes.' }], { cwd }); claude(h, 'b', 2, [{ person: 'go' }, { brief: 'Never ping the user. Always sign the release notes.' }], { cwd });
  const scan = () => scanRules({ files: files(), home: h }); let d = await scan(); assert.equal(d.read, 2); const ping = d.rules.find((r) => /ping/.test(r.text)); assert.equal(ping.verdict, 'widened'); assert.deepEqual(ping.limits, ['tonight']);
  assert.deepEqual(stopPreview(ping), [{ file: md, at: [{ line: 3, text: 'Never ping the user.' }] }]); assert.equal(fs.readFileSync(md, 'utf8'), was, 'a preview changes nothing');
  const done = stopRule(ping, { tell: md }); assert.ok(!/^- Never ping/m.test(fs.readFileSync(md, 'utf8'))); assert.match(fs.readFileSync(md, 'utf8'), /Stopped by a person/); assert.equal(fs.readFileSync(done.changed[0].copy, 'utf8'), was);
  keepRule(d.rules.find((r) => /sign/.test(r.text))); assert.deepEqual(loadSignals().map((x) => [x.kind, x.text]), [['explicit_rule', 'Always sign the release notes.']]);
  claude(h, 'c', 3, [{ person: 'go' }, { brief: 'Never ping the user.' }], { cwd }); const f = path.join(h, '.claude/projects/-work-app/c.jsonl'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replaceAll('2026-12-03', '2099-12-03'));
  d = await scan(); assert.equal(d.read, 1, 'only the new session is read'); const again = d.rules.find((r) => /ping/.test(r.text)); assert.equal(again.decision.state, 'stopped'); assert.equal(again.decision.back, 1); assert.equal(again.files.length, 0, 'the note that it was stopped is not the rule'); assert.equal(d.rules.find((r) => /sign/.test(r.text)).decision.state, 'kept');
});
test('privacy: secrets never reach the cache or the page, and quoted text cannot run', async () => {
  const h = fresh(); const key = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'; const rule = `Always use ${key} for deploys <img src=x onerror=alert(1)>.`; const f = [1, 2].map((n) => claude(h, `s${n}`, n, [{ person: 'deploy' }, { brief: rule }])).map((file) => ({ file, client: 'claude', size: fs.statSync(file).size, mtimeMs: n0(file) }));
  const d = await scanRules({ files: f, home: h, rebuild: true }); assert.equal(d.rules.length, 1); const html = rulesPage(d); assert.ok(!html.includes(key)); assert.ok(!html.includes('<img')); const cache = path.join(process.env.TRAIL_HOME, 'rules-cache.json'); assert.ok(!fs.readFileSync(cache, 'utf8').includes(key)); if (process.platform !== 'win32') assert.equal(fs.statSync(cache).mode & 0o077, 0);
});
const n0 = (file) => fs.statSync(file).mtimeMs;
test('command: the made-up example runs the real code and tells its story', () => {
  const env = { ...process.env, NO_COLOR: '1' }; const d = JSON.parse(execFileSync(process.execPath, [bin, 'rules', '--demo', '--json', '--all'], { encoding: 'utf8', env })); assert.deepEqual(d.counts, { nobody: 3, widened: 1, maybe: 0, yours: 2, unseen: 0 });
  const text = execFileSync(process.execPath, [bin, 'rules', '--demo'], { encoding: 'utf8', env }); assert.match(text, /3 rules nobody gave/); assert.match(text, /The limit “tonight” was lost/); assert.match(text, /made-up history/);
});
