// The maker's own program, unmodified, signed in with the owner's own plan.
//
// It starts in an empty folder with none of its built-in tools, so it cannot
// read or run anything on this machine: no repository file, setting or hook is
// loaded, and its sign-in never meets the code being checked. The one thing it
// can use is the tool server in tools.mjs, which acts inside the container.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plainEnv, run } from './container.mjs';

const TOOLS = fileURLToPath(new URL('./tools.mjs', import.meta.url));
const TOOL_TIMEOUT_MS = 11 * 60_000;
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'plugins', 'image_generation', 'view_image', 'hooks', 'multi_agent'];

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
const usageOf = (input, output, read, write, calls) => ({ input_tokens: count(input), output_tokens: count(output), cache_read_input_tokens: count(read), cache_creation_input_tokens: count(write), model_calls: count(calls) });
const jsonLines = (out) => out.split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });

/** For each program: the sign-ins it takes (a plan first, then a key), how to start it, and how to read what it says. */
export const AGENTS = {
  claude: {
    provider: 'anthropic', package: '@anthropic-ai/claude-code', version: '2.1.358', bin: 'claude',
    signIns: [{ secret: 'CLAUDE_CODE_OAUTH_TOKEN', paidWith: 'plan' }, { secret: 'ANTHROPIC_API_KEY', paidWith: 'key' }],
    start({ dir, system, tools }) {
      const mcp = join(dir, 'mcp.json');
      writeFileSync(mcp, JSON.stringify({ mcpServers: tools ? { orgx: { command: process.execPath, args: [TOOLS, tools] } } : {} }));
      return {
        args: ['-p', '--tools', '', '--strict-mcp-config', '--mcp-config', mcp, '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
          '--permission-mode', 'dontAsk', ...(tools ? ['--allowedTools', 'mcp__orgx__*'] : []), '--system-prompt', system, '--output-format', 'json'],
        env: { CLAUDE_CONFIG_DIR: join(dir, 'config'), MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_MS), DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      };
    },
    read(out) {
      const reply = jsonLines(out).flat().filter((x) => x?.type === 'result').at(-1);
      if (!reply) return null;
      const [model, used] = Object.entries(reply.modelUsage ?? {}).sort(([, a], [, b]) => count(b.outputTokens) - count(a.outputTokens))[0] ?? [];
      return { ok: !reply.is_error, text: String(reply.result ?? ''), model: model ?? null, usage: used ? usageOf(used.inputTokens, used.outputTokens, used.cacheReadInputTokens, used.cacheCreationInputTokens, reply.num_turns) : null };
    },
  },
  codex: {
    provider: 'openai', package: '@openai/codex', version: '0.180.0', bin: 'codex',
    signIns: [{ secret: 'CODEX_ACCESS_TOKEN', paidWith: 'plan' }, { secret: 'OPENAI_API_KEY', as: 'CODEX_API_KEY', paidWith: 'key' }],
    start({ dir, system, tools }) {
      const home = join(dir, 'config');
      const s = JSON.stringify; // TOML basic strings take the same escapes as JSON.
      writeFileSync(join(home, 'config.toml'), [
        // Codex may list a server's tools only on request, so name them.
        `developer_instructions = ${s(tools ? `${system}\n\nYour tools are on the MCP server "orgx": bash, read, write, grep, glob and submit_checks. In a script they are tools.mcp__orgx__bash and so on. Nothing else here can see the repository.` : system)}`,
        ...(tools ? ['[mcp_servers.orgx]', `command = ${s(process.execPath)}`, `args = [${s(TOOLS)}, ${s(tools)}]`, `tool_timeout_sec = ${TOOL_TIMEOUT_MS / 1000}`, 'required = true', 'default_tools_approval_mode = "approve"'] : []),
      ].join('\n'));
      return {
        args: ['exec', '--json', '--ephemeral', '--ignore-rules', '--skip-git-repo-check', '-s', 'read-only', '--web-search', 'disabled', '--no-subagents', ...CODEX_OFF.flatMap((f) => ['--disable', f])],
        env: { CODEX_HOME: home },
      };
    },
    read(out) {
      const events = jsonLines(out);
      if (!events.length) return null;
      const done = events.filter((e) => e.type === 'turn.completed');
      const error = events.filter((e) => e.type === 'error' || e.type === 'turn.failed').at(-1);
      const said = events.filter((e) => e.type === 'item.completed' && e.item?.type === 'agent_message').at(-1)?.item.text;
      const used = done.at(-1)?.usage;
      return { ok: done.length > 0, text: said ?? error?.message ?? error?.error?.message ?? '', model: null, usage: used ? usageOf(used.input_tokens, used.output_tokens, used.cached_input_tokens, 0, done.length) : null };
    },
  },
  copilot: {
    provider: 'github', package: '@github/copilot', version: '1.0.129', bin: 'copilot',
    signIns: [{ secret: 'COPILOT_GITHUB_TOKEN', paidWith: 'plan' }],
    start({ dir, system, tools }) {
      const home = join(dir, 'config');
      const mcp = join(dir, 'mcp.json');
      writeFileSync(mcp, JSON.stringify({ mcpServers: tools ? { orgx: { type: 'local', command: process.execPath, args: [TOOLS, tools], tools: ['*'], timeout: TOOL_TIMEOUT_MS } } : {} }));
      return {
        args: ['--output-format', 'json', '--no-custom-instructions', '--no-ask-user', '--no-auto-update', '--disable-builtin-mcps', '--additional-mcp-config', `@${mcp}`,
          '--available-tools', tools ? 'orgx' : 'none', '--allow-tool', 'orgx'],
        prompt: (prompt) => `${system}\n\n${prompt}`,
        env: { COPILOT_HOME: home, COPILOT_AUTO_UPDATE: 'false' },
      };
    },
    read(out) {
      const events = jsonLines(out);
      if (!events.length) return null;
      const said = events.filter((e) => e.type === 'assistant.message' && e.data?.content).at(-1);
      const end = events.filter((e) => e.type === 'result').at(-1);
      const model = events.map((e) => e.data?.model ?? e.data?.newModel).filter((m) => typeof m === 'string').at(-1);
      return { ok: end ? end.exitCode === 0 : Boolean(said), text: said?.data.content ?? events.filter((e) => /error/.test(e.type)).at(-1)?.data?.message ?? '', model: model ?? null, usage: null };
    },
  },
};

/** The sign-in to use, if one was saved: a plan before a key, and never both. */
export function chooseSignIn(agent, env) {
  const found = AGENTS[agent].signIns.find(({ secret }) => env[secret]?.trim());
  return found ? { paidWith: found.paidWith, env: { [found.as ?? found.secret]: env[found.secret].trim() }, value: env[found.secret].trim() } : null;
}

/** Say why the program stopped, in words OrgX knows how to pass on. Never its raw output, which could repeat a sign-in. */
export function whyItStopped(name, detail) {
  if (/usage limit|hit your limit|limit reached|rate.?limit|quota|insufficient_quota|\b429\b|too many requests|out of (?:credits|premium)/i.test(detail)) return `The ${name} plan limit was reached.`;
  if (/\b401\b|\b403\b|unauthori[sz]ed|authenticat|invalid (?:api key|bearer|token)|not logged in|please run \/login|token (?:has )?expired|log ?in/i.test(detail)) return `The ${name} sign-in was refused.`;
  return `${name} stopped before it finished.`;
}

/** Ask once. With `tools`, the agent may use the container; without, it can only answer. */
export async function ask(agent, { system, prompt, tools = null, signIn, bin, timeoutMs, signal, extraEnv = {}, extraArgs = [] }) {
  const program = AGENTS[agent];
  const dir = mkdtempSync(join(tmpdir(), 'orgx-agent-'));
  try {
    const cwd = join(dir, 'empty');
    mkdirSync(cwd); mkdirSync(join(dir, 'config'));
    const started = program.start({ dir, system, tools });
    const r = await run(bin, [...started.args, ...extraArgs], { cwd, input: started.prompt?.(prompt) ?? prompt, env: plainEnv({ HOME: dir, ...started.env, ...signIn.env, ...extraEnv }), timeoutMs, signal, maxOutput: 20_000_000 });
    if (r.timedOut) return { ok: false, reason: `${agent} took too long.` };
    const reply = program.read(r.stdout.toString('utf8'));
    if (!reply?.ok || r.code !== 0) return { ok: false, reason: whyItStopped(agent, `${reply?.text ?? ''}\n${r.stderr.slice(-4000)}`) };
    return { ok: true, text: reply.text, model: reply.model, usage: reply.usage };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What the program calls itself, for the receipt. */
export async function versionOf(bin) {
  const r = await run(bin, ['--version'], { timeoutMs: 60_000, env: plainEnv({ DISABLE_AUTOUPDATER: '1' }) });
  return r.stdout.toString('utf8').match(/\d+\.\d+\.\d+(?:-[\w.]*\w)?/)?.[0] ?? '';
}

export const readSteps = (file) => { try { return jsonLines(readFileSync(file, 'utf8')); } catch { return []; } };
