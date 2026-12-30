// Check one pull request in the owner's own GitHub Actions.
//
// OrgX decides: what was asked, which checks count, when they are frozen and
// what the results mean. This program does the work and reports what happened,
// as exit codes and output. It never sends a sign-in, the repository's code or
// a verdict of its own.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AGENTS, ask, chooseSignIn, readSteps, versionOf } from './agents.mjs';
import { CHECKS_DIR, Container, buildImage, fetchRepository, quote } from './container.mjs';
import { redact } from './tools.mjs';

const AUDIENCE = 'https://useorgx.com/pull-request-checks';
const ENDPOINT = 'https://useorgx.com/api/v1/pull-request-checks/runs';
const BEAT_MS = 4 * 60_000;
const OUTPUT_TAIL = 4_000;
const MAX_FILES = 200;
const MAX_BYTES = 2_000_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** OrgX ended this run, or never started it. There is nothing more to do here. */
class Ended extends Error { constructor(message, bad = false) { super(message); this.bad = bad; } }

async function json(url, { retries = 3, ...options } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(90_000) }).catch((error) => ({ ok: false, status: 0, text: async () => String(error?.cause?.code ?? error?.message) }));
    const body = await response.text();
    if (response.ok || attempt >= retries || !(response.status === 0 || response.status === 429 || response.status >= 500)) {
      let value = null;
      try { value = JSON.parse(body); } catch { /* not JSON */ }
      return { ok: response.ok, status: response.status, value };
    }
    await pause(2_000 * 2 ** attempt);
  }
}

/** GitHub's signed word for which job this is. A new one each time, because they last minutes. */
function identity(env) {
  return async () => {
    const r = await json(`${env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(AUDIENCE)}`, { headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
    if (!r.value?.value) throw new Error('GitHub did not say which job this is. The workflow needs "id-token: write".');
    return r.value.value;
  };
}

function orgx(env) {
  const token = identity(env);
  return async (message) => {
    const r = await json(env.ORGX_ENDPOINT || ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` }, body: JSON.stringify(message) });
    if (r.ok) return r.value;
    const { code, message: said } = r.value?.error ?? {};
    const error = new Ended(said ?? `OrgX did not answer (${r.status}).`, !['released', 'paused', 'daily_limit', 'fork'].includes(code));
    error.write = r.value?.write;
    throw error;
  };
}

function github(env, repository) {
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  const call = async (path, options = {}) => {
    const r = await json(`${api}/repos/${repository}${path}`, { ...options, headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.GITHUB_TOKEN}`, 'X-GitHub-Api-Version': '2022-11-28' } });
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${path.split('?')[0]}.`);
    return r.value;
  };
  const all = async (path, max) => {
    const out = [];
    for (let page = 1; out.length < max; page += 1) {
      const batch = await call(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out.slice(0, max);
  };
  const send = (path, method, body) => call(path, { method, body: JSON.stringify(body) });
  return { call, all, send };
}

/** Put OrgX's words on the pull request, in the one comment this workflow owns. */
async function post(gh, number, write) {
  if (write?.comment) {
    const { marker, body, only_existing: onlyExisting } = write.comment;
    const mine = (await gh.all(`/issues/${number}/comments`, 1_000)).find((c) => c.user?.login === 'github-actions[bot]' && c.body?.startsWith(marker));
    if (mine) await gh.send(`/issues/comments/${mine.id}`, 'PATCH', { body });
    else if (!onlyExisting) await gh.send(`/issues/${number}/comments`, 'POST', { body });
  }
  if (write?.status) {
    const { sha, state, context, description, target_url } = write.status;
    await gh.send(`/statuses/${sha}`, 'POST', { state, context, description, ...(target_url ? { target_url } : {}) });
  }
}

const cut = (value, max) => (typeof value === 'string' ? value.slice(0, max) : null);

async function readPullRequest(gh, repository, number) {
  const pull = await gh.call(`/pulls/${number}`);
  const head = pull.head.sha;
  const [files, commits, compare] = await Promise.all([gh.all(`/pulls/${number}/files`, 3_000), gh.all(`/pulls/${number}/commits`, 250), gh.call(`/compare/${pull.base.sha}...${head}?per_page=1`)]);
  const closes = [...new Set([...`${pull.title}\n${pull.body ?? ''}`.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d{1,9})\b/gi)].map((m) => Number(m[1])))].slice(0, 10);
  const linked = await Promise.all(closes.map((n) => gh.call(`/issues/${n}`).then((i) => ({ number: n, url: `https://github.com/${repository}/issues/${n}`, title: cut(i.title, 1_000), body: cut(i.body, 8_000) })).catch(() => null)));
  return {
    draft: pull.draft, isPrivate: pull.base.repo.private,
    message: {
      number, head_repository_id: String(pull.head.repo?.id ?? 0), head_sha: head, base_sha: compare.merge_base_commit?.sha ?? pull.base.sha,
      title: cut(pull.title, 1_000) ?? '', body: cut(pull.body, 70_000) ?? '', merged_at: pull.merged_at ?? null, author: cut(pull.user?.login, 200), head_ref: cut(pull.head.ref, 400),
      linked_issues: linked.filter(Boolean),
      files: files.map((f) => ({ path: f.filename.slice(0, 1_000), status: f.status })),
      commits: commits.map((c) => ({ message: c.commit.message.slice(0, 5_000), author: cut(c.author?.login ?? c.commit.author?.name, 200) })),
    },
  };
}

/** Every helper the agent wrote, byte for byte, read once. */
async function helperFiles(box) {
  const listed = await box.exec(`find . -type f -print0 | LC_ALL=C sort -z | tr '\\0' '\\n'; find . ! -type f ! -type d | head -1 | sed 's/^/NOT-A-FILE /'`, { cwd: CHECKS_DIR });
  const paths = listed.output.split('\n').filter(Boolean).map((p) => p.replace(/^\.\//, ''));
  if (paths.some((p) => p.startsWith('NOT-A-FILE '))) throw new Error('The helper files hold a link. Only ordinary files can be frozen.');
  if (paths.length > MAX_FILES) throw new Error('The agent wrote too many helper files to freeze.');
  const files = {};
  let bytes = 0;
  for (const path of paths) {
    const raw = await box.readFile(`${CHECKS_DIR}/${path}`);
    bytes += raw.length;
    if (bytes > MAX_BYTES) throw new Error('The helper files are too large to freeze.');
    const content = raw.toString('utf8');
    if (!Buffer.from(content, 'utf8').equals(raw)) throw new Error('A helper file is not text, so it could not be frozen.');
    files[path] = content;
  }
  return files;
}

/** Run the frozen plan at one exact commit, in a container the agent never touched. */
export async function runRevision({ name, dir, frozenDir, sha, base, plan, say }) {
  const box = await Container.open(name, dir, sha, { frozenDir });
  const timed = async (command, timeoutMs) => {
    const started = Date.now();
    const r = await box.exec(command, { timeoutMs });
    return { exit_code: r.exitCode, timed_out: r.timedOut, output_tail: redact(r.output).slice(-OUTPUT_TAIL), started_at: new Date(started).toISOString(), duration_ms: Date.now() - started };
  };
  const probed = async (command, paths) => {
    const result = await timed(command, plan.check_timeout_ms);
    if (result.exit_code === 0 || result.timed_out || !paths.length) return { result, missing_paths: [] };
    const probe = await box.exec(paths.map((p) => `[ -e ${quote(p)} ] || printf '%s\\n' ${quote(p)}`).join('; '), { timeoutMs: 30_000 });
    return { result, missing_paths: probe.output.split('\n').filter((p) => paths.includes(p)) };
  };
  try {
    say(`Setting up at ${sha.slice(0, 8)}`);
    const setup = plan.setup ? await timed(plan.setup, plan.setup_timeout_ms) : null;
    const checks = {};
    for (const [i, check] of plan.checks.entries()) {
      say(`Check ${i + 1} of ${plan.checks.length} at ${sha.slice(0, 8)}`);
      checks[check.id] = await probed(check.command, check.paths);
    }
    let original = null;
    if (plan.original) {
      say(`Earlier tests at ${sha.slice(0, 8)}`);
      const restored = await box.exec(`git checkout -q ${base} -- ${plan.original.files.map(quote).join(' ')}`, { timeoutMs: 60_000 });
      if (restored.exitCode === 0) original = await probed(plan.original.command, plan.original.paths);
    }
    return { setup, checks, original };
  } finally {
    await box.close();
  }
}

export async function check(env, { log = console.log, image = buildImage, gitServer = env.GITHUB_SERVER_URL, agentEnv = {}, agentArgs = [] } = {}) {
  const agent = env.ORGX_AGENT;
  const repository = env.GITHUB_REPOSITORY;
  const number = Number(env.ORGX_NUMBER);
  if (!Object.hasOwn(AGENTS, agent)) throw new Ended(`"agent" must be one of ${Object.keys(AGENTS).join(', ')}.`, true);
  if (!Number.isSafeInteger(number) || number < 1) throw new Ended('Give the number of the pull request to check.', true);
  const program = AGENTS[agent];
  const signIn = chooseSignIn(agent, env);
  if (signIn) log(`::add-mask::${signIn.value}`);
  const gh = github(env, repository);
  const tell = orgx(env);
  const pull = await readPullRequest(gh, repository, number);
  if (pull.draft) throw new Ended('This pull request is a draft. It is checked when it is ready.');

  const started = await tell({ step: 'start', agent, paid_with: signIn?.paidWith ?? 'plan', ...pull.message }).catch(async (error) => {
    if (error.write) await post(gh, number, error.write);
    throw error;
  });
  const { run_id } = started;
  const stopped = new AbortController();
  const beat = { stage: 'preparing_sandbox', detail: 'Getting ready' };
  const say = (detail, stage = beat.stage) => { Object.assign(beat, { detail, stage }); log(detail); };
  const timer = setInterval(() => tell({ step: 'progress', run_id, ...beat }).catch((error) => { if (error instanceof Ended && !error.bad) stopped.abort(error); }), Number(env.ORGX_BEAT_MS) || BEAT_MS);
  const live = () => { if (stopped.signal.aborted) throw stopped.signal.reason; };
  /** OrgX can end a run at any answer. When it does, its words go on the pull request and we are done. */
  const next = async (message) => {
    live();
    const reply = await tell({ run_id, ...message });
    if (reply.ended) {
      await post(gh, number, reply.write);
      // A completed result can still report that no check settled the question.
      const headline = reply.write?.comment?.body?.replace(/^\s*<!--.*?-->\s*/, "").trimStart();
      const checked = reply.ok && !/^\*\*Not checked\.\*\*/i.test(headline ?? '');
      throw new Ended(checked ? 'The result is on the pull request.' : 'This pull request could not be checked. The reason is on it.', !checked);
    }
    return reply;
  };
  const dir = mkdtempSync(join(tmpdir(), 'orgx-check-'));
  const names = ['write', 'before', 'after'].map((part) => `orgx-${part}-${randomUUID().slice(0, 8)}`);
  const usage = [];
  try {
    await post(gh, number, started.write);
    if (!signIn) throw new Error('No sign-in was saved in this repository.');
    if (agent === 'codex' && signIn.paidWith === 'plan' && !pull.isPrivate) throw new Error('A ChatGPT plan sign-in is not used in public repositories.');
    const bin = join(env.ORGX_AGENT_DIR, 'node_modules', '.bin', program.bin);
    const talk = async (question) => {
      live();
      const reply = await ask(agent, { ...question, signIn, bin, signal: stopped.signal, extraEnv: agentEnv, extraArgs: agentArgs });
      if (!reply.ok) throw new Error(reply.reason);
      usage.push(reply);
      return reply;
    };
    const { base_sha: base, head_sha: head } = pull.message;
    const ready = Promise.all([
      image(dirname(fileURLToPath(import.meta.url))),
      fetchRepository(join(dir, 'repo'), { repository, base, head, token: env.GITHUB_TOKEN, server: gitServer }),
    ]);
    ready.catch(() => {});
    log('Writing down what was asked');
    const asked = await talk({ system: started.system, prompt: started.prompt, timeoutMs: 10 * 60_000 });
    const brief = await next({ step: 'criteria', reply: asked.text.slice(0, 60_000) });

    say('Making a clean copy');
    await ready;
    const box = await Container.open(names[0], join(dir, 'repo'), head, { branch: 'orgx-head' });
    say('Writing a test for each thing asked', 'writing_checks');
    const paths = { log: join(dir, 'steps.jsonl'), submission: join(dir, 'submission.json') };
    const config = join(dir, 'tools.json');
    writeFileSync(config, JSON.stringify({ container: names[0], tools: brief.tools, ...paths }), { mode: 0o600 });
    // An agent can lose its connection after it has submitted. What it submitted still counts.
    const checkSystem = [
      brief.system,
      'During replay /workspace/orgx-checks is mounted read-only. Keep caches, generated files and temporary output outside it.',
      'Only regular helper files persist. Resolve dependencies from the installed project (including its subdirectory in a monorepo). For Vitest use a writable cacheDir under /tmp and a plain config with absolute paths.',
      'Before submission, smoke-test the commands on the head. Fix runner or import errors, preserving assertions that expose real failures.',
    ].join('\n');
    const wrote = await talk({ system: checkSystem, prompt: brief.prompt, tools: config, timeoutMs: 30 * 60_000 }).catch((error) => { if (!existsSync(paths.submission)) throw error; return asked; });
    const submission = existsSync(paths.submission) ? JSON.parse(readFileSync(paths.submission, 'utf8')) : {};
    const files = await helperFiles(box);
    await box.close();
    const frozenDir = join(dir, 'checks');
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(frozenDir, path)), { recursive: true });
      writeFileSync(join(frozenDir, path), content);
    }
    mkdirSync(frozenDir, { recursive: true });
    const plan = await next({ step: 'checks', submission, files });

    say('Running the tests before the change', 'running_checks');
    const at = (name, sha) => { live(); return runRevision({ name, dir: join(dir, 'repo'), frozenDir, sha, base, plan, say }); };
    const before = await at(names[1], base);
    const after = await at(names[2], head);
    const totals = usage.every((u) => u.usage) ? usage.map((u) => u.usage).reduce((a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]]))) : null;
    const version = await versionOf(bin);
    await next({
      step: 'result', before, after, agent_version: version, usage: totals,
      model: { provider: program.provider, name: (wrote.model ?? asked.model ?? `the default model of ${program.bin} ${version}`).slice(0, 120) },
      steps: readSteps(paths.log).slice(0, 400),
    });
  } catch (error) {
    live();
    if (error instanceof Ended) throw error;
    await next({ step: 'failed', reason: redact(String(error?.message ?? error)).slice(0, 2_000) });
  } finally {
    clearInterval(timer);
    await Promise.all(names.map((name) => new Container(name).close()));
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await check(process.env);
  } catch (error) {
    const bad = !(error instanceof Ended) || error.bad;
    // One line, and nothing in it can start another workflow command.
    console.log(`::${bad ? 'error' : 'notice'} title=OrgX::${redact(String(error?.message ?? error)).replace(/[\r\n%]+/g, ' ').slice(0, 500)}`);
    process.exitCode = bad ? 1 : 0;
  }
}
