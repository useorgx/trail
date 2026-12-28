// A clean copy of the repository, in a container of its own.
//
// Everything the pull request can influence runs in here: its code, its
// install scripts and every command the agent asks for. The container is given
// no credential, so there is none for that code to find.
import { spawn } from 'node:child_process';

export const REPO_DIR = '/workspace/repo';
export const CHECKS_DIR = '/workspace/orgx-checks';
const IMAGE = 'orgx-pull-request-check';
const MAX_OUTPUT = 400_000;
const SHA = /^[0-9a-f]{40}$/;
const RUN_FLAGS = [
  '--init', '--pids-limit', '4096', '--security-opt', 'no-new-privileges', '--cap-drop', 'ALL',
  // What package installers need inside their own container, and nothing that reaches outside it.
  ...['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETUID', 'SETGID', 'KILL', 'NET_BIND_SERVICE'].flatMap((cap) => ['--cap-add', cap]),
];

/** The only things a child process is told. Sign-ins and tokens are added by name where one is needed. */
export const plainEnv = (more = {}) => ({ PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8', ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}), ...more });

/** Run one program. Resolves with its exit code and output; never through a shell. */
export function run(command, args, { input, env = plainEnv(), cwd, timeoutMs, signal, maxOutput = MAX_OUTPUT } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, cwd, signal, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    let size = 0, timedOut = false;
    const keep = (list) => (chunk) => {
      list.push(chunk);
      size += chunk.length;
      // Keep the end: that is where a failure says what went wrong.
      while (size > maxOutput && list.length > 1) size -= list.shift().length;
    };
    child.stdout.on('data', keep(out));
    child.stderr.on('data', keep(err));
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs) : null;
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, timedOut, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function must(what, command, args, options) {
  const r = await run(command, args, options);
  if (r.code !== 0) throw new Error(`${what} failed: ${(r.stderr || r.stdout.toString('utf8')).trim().slice(-400)}`);
  return r.stdout;
}

export const buildImage = (dir) => must('Preparing the clean copy', 'docker', ['build', '-q', '-t', IMAGE, dir], { timeoutMs: 10 * 60_000 });

/** Fetch both revisions once, outside any container. The token is in this one command's environment only. */
export async function fetchRepository(dir, { repository, base, head, token, server = 'https://github.com' }) {
  if (!SHA.test(base) || !SHA.test(head) || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('That revision could not be read.');
  const git = (args, more) => must('Fetching the code', 'git', ['-c', 'core.hooksPath=/dev/null', '-C', dir, ...args], { env: plainEnv({ GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...more }), timeoutMs: 5 * 60_000 });
  await must('Fetching the code', 'git', ['init', '-q', dir]);
  await git(['remote', 'add', 'origin', `${server}/${repository}.git`]);
  await git(['fetch', '-q', '--depth=1', 'origin', base, head], token ? {
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraheader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  } : {});
  await git(['branch', '-f', 'orgx-base', base]);
  await git(['branch', '-f', 'orgx-head', head]);
}

export const quote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

export class Container {
  constructor(name) { this.name = name; }

  /**
   * A fresh container with the repository checked out at one exact commit.
   * With `frozenDir`, the checks are mounted read-only: the code being checked cannot change them, even as root.
   */
  static async open(name, repositoryDir, sha, { branch = null, frozenDir = null } = {}) {
    if (!SHA.test(sha)) throw new Error('That revision could not be read.');
    await must('Starting the clean copy', 'docker', ['run', '-d', '--rm', '--name', name, ...RUN_FLAGS, ...(frozenDir ? ['-v', `${frozenDir}:${CHECKS_DIR}:ro`] : []), IMAGE]);
    const box = new Container(name);
    try {
      await must('Copying the code', 'docker', ['exec', name, 'mkdir', '-p', REPO_DIR, CHECKS_DIR]);
      await must('Copying the code', 'docker', ['cp', '-q', `${repositoryDir}/.git`, `${name}:${REPO_DIR}/.git`]);
      const at = await box.exec([
        `chown -R root:root ${REPO_DIR}`,
        `git checkout -q --force ${branch ? quote(branch) : `--detach ${sha}`}`,
        'git config user.email check@useorgx.com && git config user.name "OrgX check"',
        'git rev-parse HEAD',
      ].join(' && '), { timeoutMs: 180_000 });
      const got = at.output.trim().split(/\s+/).pop();
      if (at.exitCode !== 0 || got !== sha) throw new Error(`Could not check out ${sha.slice(0, 12)}: ${at.output.slice(-300)}`);
      return box;
    } catch (error) {
      await box.close();
      throw error;
    }
  }

  /** One shell command inside. The exit code comes from outside the container, so nothing in it can claim another. */
  async exec(command, { cwd = REPO_DIR, timeoutMs = 120_000 } = {}) {
    const seconds = Math.ceil(timeoutMs / 1000);
    const started = Date.now();
    const r = await run('docker', ['exec', '-w', cwd, this.name, 'timeout', '--kill-after=5', String(seconds), 'bash', '-lc', `exec 2>&1\n${command}`], { timeoutMs: timeoutMs + 20_000 });
    if (r.code === 125 && /docker|container/i.test(r.stderr)) throw new Error(`The clean copy stopped: ${r.stderr.trim().slice(-300)}`);
    const timedOut = r.timedOut || ((r.code === 124 || r.code === 137) && Date.now() - started >= seconds * 1000);
    return { exitCode: timedOut ? null : r.code, timedOut, output: r.stdout.toString('utf8') };
  }

  async readFile(path) {
    return must(`Reading ${path}`, 'docker', ['exec', this.name, 'cat', '--', path], { maxOutput: 8_000_000, timeoutMs: 60_000 });
  }

  async writeFile(path, content) {
    await must(`Writing ${path}`, 'docker', ['exec', '-i', this.name, 'sh', '-c', 'mkdir -p "$(dirname "$1")" && rm -rf "$1" && cat > "$1"', 'sh', path], { input: content, timeoutMs: 60_000 });
  }

  async close() { await run('docker', ['rm', '-f', this.name], { timeoutMs: 60_000 }).catch(() => {}); }
}
