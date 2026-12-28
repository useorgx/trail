// GitHub, a repository with one pull request, and a place for OrgX to answer
// from, all on this machine.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const SECRETS = { claude: 'CLAUDE_CODE_OAUTH_TOKEN', codex: 'OPENAI_API_KEY', copilot: 'COPILOT_GITHUB_TOKEN' };

/** `before` and `after` are the files at each revision. `answer(message, world)` is OrgX. */
export async function startWorld({ before = { 'a.js': 'console.log(1)\n' }, after = { 'a.js': 'console.log(2)\n' }, pull = {}, comments = [], answer }) {
  const root = mkdtempSync(join(tmpdir(), 'check-world-'));
  const src = join(root, 'src'), bare = join(root, 'Acme', 'Shop.git');
  mkdirSync(src);
  const git = (...args) => execFileSync('git', ['-C', src, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const commit = (files, message) => { for (const [path, content] of Object.entries(files)) writeFileSync(join(src, path), content); git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  const base = commit(before, 'before'), head = commit(after, 'after');
  execFileSync('git', ['clone', '-q', '--bare', src, bare]);
  execFileSync('git', ['-C', bare, 'config', 'uploadpack.allowAnySHA1InWant', 'true']);

  const world = { base, head, comments: comments.map((c, id) => ({ id: id + 1, ...c })), statuses: [], messages: [], seen: [] };
  const details = {
    number: 12, title: 'Print two', body: 'It should print two.\n\nCloses #3', draft: false, merged_at: null, user: { login: 'dana' },
    head: { sha: head, ref: 'claude/two', repo: { id: 99 } }, base: { sha: base, repo: { id: 99, private: true } }, ...pull,
  };
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', async () => {
      const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      const path = req.url.replace(/\?.*/, ''), body = raw ? JSON.parse(raw) : null;
      world.seen.push(raw);
      if (path === '/oidc') return send(200, { value: `signed-${world.seen.length}` });
      if (path === '/orgx') { world.messages.push(body); const r = await Promise.resolve().then(() => answer(body, world)).catch((e) => ({ status: 400, body: { error: { code: 'test', message: String(e) } } })); return send(r.status ?? 200, r.body); }
      const at = path.replace('/repos/Acme/Shop', '');
      if (req.method === 'GET') {
        if (at === '/pulls/12') return send(200, details);
        if (at === '/pulls/12/files') return send(200, Object.keys(after).map((filename) => ({ filename, status: filename in before ? 'modified' : 'added' })));
        if (at === '/pulls/12/commits') return send(200, [{ commit: { message: 'after', author: { name: 'Dana' } }, author: { login: 'dana' } }]);
        if (at.startsWith('/compare/')) return send(200, { merge_base_commit: { sha: base } });
        if (at === '/issues/3') return send(200, { title: 'Two', body: 'Print two please' });
        if (at === '/issues/12/comments') return send(200, world.comments);
      }
      if (at === '/issues/12/comments') { world.comments.push({ id: world.comments.length + 1, user: { login: 'github-actions[bot]' }, body: body.body }); return send(201, {}); }
      if (at.startsWith('/issues/comments/')) { world.comments.find((c) => c.id === Number(at.split('/').pop())).body = body.body; return send(200, {}); }
      if (at.startsWith('/statuses/')) { world.statuses.push({ sha: at.split('/').pop(), ...body }); return send(201, {}); }
      return send(404, { message: `Nothing at ${req.method} ${at}` });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  world.gitServer = `file://${root}`;
  world.env = (agent, more = {}) => ({
    ORGX_AGENT: agent, ORGX_NUMBER: '12', ORGX_ENDPOINT: `${url}/orgx`, GITHUB_REPOSITORY: 'Acme/Shop', GITHUB_API_URL: url, GITHUB_TOKEN: 'job-token',
    ACTIONS_ID_TOKEN_REQUEST_URL: `${url}/oidc?a=1`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token', [SECRETS[agent]]: 'stand-in-sign-in-value', ...more,
  });
  world.close = () => { server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force: true }); };
  return world;
}
