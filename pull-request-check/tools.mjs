// The only tools the agent has. Each one acts inside the container; none of
// them can reach the machine the agent itself, and its sign-in, run on.
//
// Speaks MCP over stdin and stdout, one JSON message per line. Started by the
// agent's own program as: node tools.mjs <config.json>
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { CHECKS_DIR, Container, quote } from './container.mjs';

const RESULT_CHARS = 12_000;
const MAX_FILE = 1_000_000;
const text = (value, what) => { if (typeof value !== 'string' || !value) throw new Error(`${what} is required`); return value; };
const within = (path) => posix.resolve('/workspace', path);
export const redact = (value) => value
  .replace(/x-access-token:[^@\s]*@/g, 'x-access-token:***@')
  .replace(/(authorization:\s*(?:basic|bearer)\s+)\S+/gi, '$1***')
  .replace(/gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}/g, '***');

export const runners = (box) => ({
  async bash({ command, timeout_ms }) {
    const r = await box.exec(text(command, 'command'), { cwd: '/workspace', timeoutMs: Math.min(600_000, Math.max(1_000, Number(timeout_ms) || 120_000)) });
    if (r.timedOut) return { output: `${r.output}\n[stopped: it took too long]`, exitCode: 124 };
    return { output: r.exitCode === 0 ? r.output : `${r.output}\n[exit code ${r.exitCode}]`, exitCode: r.exitCode };
  },
  async read({ file_path, view_range }) {
    const data = await box.readFile(within(text(file_path, 'file_path')));
    if (data.length > MAX_FILE) throw new Error('That file is too large to read whole. Use bash to read part of it.');
    if (!Array.isArray(view_range) || view_range.length !== 2) return { output: data.toString('utf8') };
    const [from, to] = view_range.map(Number);
    return { output: data.toString('utf8').split('\n').slice(Math.max(0, from - 1), to > 0 ? to : undefined).join('\n') };
  },
  async write({ file_path, content }) {
    const path = within(text(file_path, 'file_path'));
    if (!path.startsWith(`${CHECKS_DIR}/`)) throw new Error(`write is only allowed under ${CHECKS_DIR}/`);
    if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_FILE) throw new Error('content is missing or too large');
    await box.writeFile(path, content);
    return { output: `Wrote ${Buffer.byteLength(content)} bytes to ${path}` };
  },
  async grep({ pattern, path }) {
    const r = await box.exec(`grep -rnI --exclude-dir=.git -E -e ${quote(text(pattern, 'pattern'))} -- ${quote(within(path || '/workspace'))} | head -n 500`, { cwd: '/workspace' });
    return { output: r.output.trim() || 'No matches.' };
  },
  async glob({ pattern, path }) {
    const r = await box.exec(`shopt -s globstar nullglob; cd ${quote(within(path || '/workspace'))} && printf '%s\\n' ${text(pattern, 'pattern')} | head -n 1000`, { cwd: '/workspace' });
    return { output: r.output.trim() || 'No files matched.' };
  },
});

const summary = (name, args) => redact(name === 'bash' ? `$ ${args.command}` : [name, args.pattern, args.file_path ?? args.path].filter(Boolean).join(' ')).slice(0, 500);

/** Answer one tool call, and write down what was done for the receipt. */
export async function call({ box, log, submission }, name, args = {}) {
  if (existsSync(submission)) return { text: 'The checks are already submitted. There is nothing more to do.', isError: true };
  if (name === 'submit_checks') {
    writeFileSync(submission, JSON.stringify(args), { flag: 'wx', mode: 0o600 });
    return { text: 'Submitted. You are done: reply with one word and stop.' };
  }
  const at = new Date().toISOString();
  const note = (more) => appendFileSync(log, `${JSON.stringify({ at, completed_at: new Date().toISOString(), tool: name.slice(0, 40), summary: summary(name, args), ...more })}\n`);
  try {
    const tools = runners(box);
    if (!Object.hasOwn(tools, name)) throw new Error(`unknown tool ${name}`);
    const { output, exitCode } = await tools[name](args);
    note({ failed: Boolean(exitCode), ...(name === 'bash' ? { exit_code: exitCode ?? 1 } : {}) });
    const clean = redact(output);
    return { text: clean.length > RESULT_CHARS ? `${clean.slice(0, 2000)}\n…[${clean.length - RESULT_CHARS} characters cut]…\n${clean.slice(2000 - RESULT_CHARS)}` : clean || '(no output)' };
  } catch (error) {
    note({ failed: true });
    return { text: redact(String(error?.message ?? error)).slice(0, 2000), isError: true };
  }
}

function serve(configPath) {
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const state = { ...config, box: new Container(config.container) };
  const tools = config.tools.map(({ name, description, input_schema }) => ({ name, description, inputSchema: input_schema }));
  const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  createInterface({ input: process.stdin }).on('line', async (line) => {
    let request;
    try { request = JSON.parse(line); } catch { return; }
    const { id, method, params } = request;
    if (id === undefined || id === null || !method) return;
    if (method === 'initialize') return send({ id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'orgx', version: '1' } } });
    if (method === 'ping') return send({ id, result: {} });
    if (method === 'tools/list') return send({ id, result: { tools } });
    if (method === 'tools/call') {
      const { text: content, isError = false } = await call(state, String(params?.name), params?.arguments ?? {});
      return send({ id, result: { content: [{ type: 'text', text: content }], isError } });
    }
    return send({ id, error: { code: -32601, message: 'Not supported' } });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) serve(process.argv[2]);
