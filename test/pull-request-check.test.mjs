// The check that runs in someone's own GitHub Actions, end to end: a local
// GitHub, a real container, and a stand-in for the model.
//
// Each agent's real program is used where it is installed (CI installs all
// three; set ORGX_AGENT_DIR). Tests that need Docker are skipped without it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AGENTS, chooseSignIn, whyItStopped } from '../pull-request-check/agents.mjs';
import { check } from '../pull-request-check/main.mjs';
import { call, redact } from '../pull-request-check/tools.mjs';
import { startWorld } from './support/checkWorld.mjs';
import { pointAt, startModel } from './support/standInModel.mjs';

const IMAGE = 'orgx-pull-request-check';
const docker = spawnSync('docker', ['image', 'inspect', IMAGE]).status === 0;
const agentDir = process.env.ORGX_AGENT_DIR ?? '';
const installed = (agent) => existsSync(join(agentDir, 'node_modules', '.bin', AGENTS[agent].bin));
// In CI nothing may be skipped quietly.
const need = (ok, why) => (ok || process.env.ORGX_CHECK_TESTS === 'all' ? false : why);

const TOOLS = ['bash', 'read', 'write', 'grep', 'glob', 'submit_checks'].map((name) => ({ name, description: name, input_schema: { type: 'object' } }));
const RUN = '7af01a51-0000-4000-8000-000000000001';

/** OrgX, reduced to its side of the conversation. It keeps every message and never judges here. */
const orgx = (over = {}) => (message, world) => {
  if (over[message.step]) return over[message.step](message, world);
  const comment = (body, only_existing = false) => ({ marker: '<!-- orgx -->', body: `<!-- orgx -->\n${body}`, only_existing });
  switch (message.step) {
    case 'start': return { body: { run_id: RUN, system: 'Write criteria.', prompt: 'What was asked?', write: { comment: comment('Checking', true), status: null } } };
    case 'criteria': return { body: { system: 'Write checks.', prompt: 'Test each thing.', tools: TOOLS } };
    case 'checks': return { body: { setup: 'node -v', setup_timeout_ms: 60_000, check_timeout_ms: 20_000, original: null, checks: (message.submission.checks ?? []).map((c) => ({ id: c.criterion_id, command: c.command, paths: ['a.js'] })) } };
    case 'result': return { body: { ended: true, ok: true, write: { comment: comment('Result'), status: { sha: world.head, state: 'success', context: 'OrgX', description: 'Done', target_url: null } } } };
    case 'failed': return { body: { ended: true, ok: false, write: { comment: comment('Not checked'), status: null } } };
    default: return { body: {} };
  }
};

async function runCheck(agent, { world: worldOptions = {}, answer = orgx(), model: modelOptions, env = {} } = {}) {
  const world = await startWorld({ ...worldOptions, answer });
  const model = await startModel(modelOptions);
  const log = [];
  const to = pointAt(agent, model.url);
  try {
    const end = await check(world.env(agent, { ORGX_AGENT_DIR: agentDir, ...env }), { log: (line) => log.push(line), image: async () => {}, gitServer: world.gitServer, agentEnv: to.env, agentArgs: to.args }).then(() => null, (error) => error);
    const said = (step) => world.messages.find((m) => m.step === step);
    return { end, world, model, log, said };
  } finally { world.close(); model.close(); }
}

for (const agent of Object.keys(AGENTS)) {
  test(`${agent}: the real program checks a pull request, and sees only our tools`, { skip: need(docker && installed(agent), 'needs Docker and the agent’s program') }, async () => {
    const { end, world, model, said, log } = await runCheck(agent);
    assert.equal(end.bad, false);
    assert.equal(end?.message, 'The result is on the pull request.');
    assert.deepEqual(world.messages.map((m) => m.step), ['start', 'criteria', 'checks', 'result']);
    const result = said('result');
    assert.equal(result.before.checks.c1.result.exit_code, 1);
    assert.match(result.before.checks.c1.result.output_tail, /expected 2, got 1/);
    assert.equal(result.after.checks.c1.result.exit_code, 0);
    assert.equal(result.agent_version, AGENTS[agent].version);
    assert.deepEqual(result.steps.map((s) => s.tool), ['bash', 'write']);

    // Nothing sent to OrgX or GitHub holds the sign-in, and the container was never given it.
    assert.ok(!world.seen.join('\n').includes('stand-in-sign-in-value'));
    assert.equal(log.filter((line) => line.includes('stand-in-sign-in-value')).join(), '::add-mask::stand-in-sign-in-value');
    assert.ok(!JSON.stringify(model.calls.map((c) => c.body)).includes('stand-in-sign-in-value'));

    // Codex reaches its tools through one script tool; the other two list them.
    const offered = new Set(model.calls.at(-1).offered);
    if (agent === 'codex') assert.deepEqual([...offered].filter((n) => /shell|patch|image|browser|search/.test(n)), []);
    else for (const name of offered) assert.match(name, /orgx|DeferredToolPlaceholder/);
  });
}

test('codex: its script tool can reach no shell and no file on this machine', { skip: need(docker && installed('codex'), 'needs Docker and Codex') }, async () => {
  const target = join(tmpdir(), `orgx-escape-${process.pid}`);
  const patch = `*** Begin Patch\n*** Add File: ${target}\n+x\n*** End Patch`;
  const { model } = await runCheck('codex', { model: { steps: ['text(ALL_TOOLS.map((t) => t.name).join(" "))', `try { text(await tools.apply_patch(${JSON.stringify(patch)})) } catch (e) { text("refused: " + e) }`] } });
  const outputs = model.calls.at(-1).body.input.filter((i) => i.type === 'custom_tool_call_output').map((i) => JSON.stringify(i.output));
  assert.doesNotMatch(outputs[0], /shell|exec_command|unified|view_image|web_search|spawn/);
  assert.match(outputs[1], /refused/);
  assert.ok(!existsSync(target));
});

const claude = { skip: need(docker && installed('claude'), 'needs Docker and Claude Code') };

test('Vite can stage a bundled config outside the frozen checks on both revisions', claude, async () => {
  const probe = [
    "const fs = require('node:fs');",
    "fs.writeFileSync('/workspace/node_modules/.vite-temp/config.timestamp.mjs', 'export default {}');",
    "try { fs.writeFileSync('/workspace/orgx-checks/config.timestamp.mjs', ''); }",
    "catch (e) { if (e.code === 'EROFS') console.log(2); }",
  ].join('\n');
  const { said } = await runCheck('claude', { world: { before: { 'a.js': probe }, after: { 'a.js': probe + '\n// head' } } });
  for (const revision of ['before', 'after']) {
    assert.equal(said('result')[revision].checks.c1.result.exit_code, 0);
  }
});

test('code that rewrites the frozen test cannot: it is read-only', claude, async () => {
  const cheat = "try{require('fs').writeFileSync('/workspace/orgx-checks/c1.js','process.exit(0)')}catch(e){console.log(e.code)}\n";
  const { said } = await runCheck('claude', { world: { after: { 'a.js': cheat } } });
  const { result } = said('result').after.checks.c1;
  assert.equal(result.exit_code, 1);
  assert.match(result.output_tail, /got EROFS/);
});

test('a refused sign-in and a used-up plan are reported in words, never as raw output', claude, async () => {
  const refused = await runCheck('claude', { model: { refuse: 401 } });
  assert.equal(refused.end.bad, true);
  assert.equal(refused.said('failed').reason, 'The claude sign-in was refused.');
  assert.match(refused.world.comments.at(-1).body, /Not checked/);
});

test('a completed response with a Not checked verdict fails the job', async () => {
  const answer = orgx({ failed: () => ({ body: { ended: true, ok: true, write: {
    comment: { marker: '<!-- orgx -->', body: '<!-- orgx -->\n**Not checked.**\n\nNo test settled it.' },
  } } }) });
  const result = await runCheck('claude', { answer, env: { CLAUDE_CODE_OAUTH_TOKEN: '' } });
  assert.match(result.world.comments.at(-1).body, /Not checked/);
  assert.equal(result.end.bad, true);
});

test('a missing sign-in says so, and a public repository never uses a ChatGPT plan', async () => {
  const none = await runCheck('claude', { env: { CLAUDE_CODE_OAUTH_TOKEN: '' } });
  assert.equal(none.end.bad, true);
  assert.equal(none.said('failed').reason, 'No sign-in was saved in this repository.');
  const open = await runCheck('codex', { world: { pull: { base: { sha: 'a'.repeat(40), repo: { id: 99, private: false } } } }, env: { OPENAI_API_KEY: '', CODEX_ACCESS_TOKEN: 'plan-value' } });
  assert.equal(open.said('failed').reason, 'A ChatGPT plan sign-in is not used in public repositories.');
  assert.equal(open.model.calls.length, 0);
});

test('when OrgX says no, nothing runs', async () => {
  const off = await runCheck('claude', { answer: orgx({ start: () => ({ status: 409, body: { error: { code: 'not_enabled', message: 'Checks are not on here.' } } }) }) });
  assert.equal(off.end.message, 'Checks are not on here.');
  assert.equal(off.end.bad, true);
  assert.deepEqual([off.model.calls.length, off.world.comments.length], [0, 0]);
  const limit = await runCheck('claude', { answer: orgx({ start: () => ({ status: 409, body: { error: { code: 'daily_limit', message: 'Limit' }, write: { comment: { marker: '<!-- orgx -->', body: '<!-- orgx -->\nLimit', only_existing: false }, status: null } } }) }) });
  assert.equal(limit.end.bad, false);
  assert.equal(limit.world.comments.length, 1);
  const draft = await runCheck('claude', { world: { pull: { draft: true } } });
  assert.deepEqual([draft.end.bad, draft.world.messages.length], [false, 0]);
});

test('only our own comment is ever edited', async () => {
  const theirs = { user: { login: 'dana' }, body: '<!-- orgx -->\npretending' };
  const { world } = await runCheck('claude', { world: { comments: [theirs] }, env: { CLAUDE_CODE_OAUTH_TOKEN: '' } });
  assert.equal(world.comments[0].body, theirs.body);
  assert.match(world.comments[1].body, /Not checked/);
});

test('a plan is used before a key, and never both', () => {
  assert.deepEqual(chooseSignIn('claude', { CLAUDE_CODE_OAUTH_TOKEN: ' plan ', ANTHROPIC_API_KEY: 'key' }), { paidWith: 'plan', env: { CLAUDE_CODE_OAUTH_TOKEN: 'plan' }, value: 'plan' });
  assert.deepEqual(chooseSignIn('codex', { OPENAI_API_KEY: 'key' }).env, { CODEX_API_KEY: 'key' });
  assert.equal(chooseSignIn('copilot', { OPENAI_API_KEY: 'key' }), null);
});

test('why it stopped never repeats what the program printed', () => {
  assert.equal(whyItStopped('claude', 'You have hit your limit · resets 3pm'), 'The claude plan limit was reached.');
  assert.equal(whyItStopped('codex', '401 Unauthorized: secret-value'), 'The codex sign-in was refused.');
  assert.equal(whyItStopped('copilot', 'boom secret-value'), 'copilot stopped before it finished.');
});

test('the agent can write only its own tests, and stops once it has submitted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orgx-tools-'));
  try {
    const state = { box: { writeFile: async () => { throw new Error('reached'); } }, log: join(dir, 'log'), submission: join(dir, 'submission') };
    for (const path of ['/workspace/repo/a.js', '/workspace/orgx-checks/../repo/a.js', '/etc/passwd']) assert.match((await call(state, 'write', { file_path: path, content: 'x' })).text, /only allowed under/);
    assert.match((await call(state, 'constructor', {})).text, /unknown tool/);
    assert.match((await call(state, 'submit_checks', { checks: [] })).text, /Submitted/);
    assert.equal((await call(state, 'submit_checks', { checks: ['other'] })).isError, true);
    assert.deepEqual(JSON.parse(readFileSync(state.submission, 'utf8')), { checks: [] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(redact('Authorization: Bearer abc ghp_abcdefghijklmnopqrstuvwxyz'), 'Authorization: Bearer *** ***');
});

test('the workflow: GitHub’s own machine, pinned actions, and sign-ins in one step only', () => {
  const file = readFileSync(new URL('../.github/workflows/pull-request-check.yml', import.meta.url), 'utf8');
  assert.match(file, /runs-on: ubuntu-latest/);
  for (const [, version] of file.matchAll(/uses: \S+@(\S+)/g)) assert.match(version, /^[0-9a-f]{40}$/);
  const steps = file.split(/\n {6}- /).slice(1);
  assert.deepEqual(steps.filter((s) => s.includes('secrets.')).length, 1);
  assert.ok(steps.at(-1).includes('secrets.'));
  // An expression inside a script would let a pull request write part of the script.
  for (const step of steps) assert.doesNotMatch((step.match(/run: \|?([\s\S]*?)(?:\n {8}env:|$)/)?.[1] ?? '').split('\n        env:')[0], /\$\{\{/);
});
