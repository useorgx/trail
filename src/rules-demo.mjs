// A made-up history for `trail rules --demo`: real transcript files in a throwaway home, read by the real code.
import fs from 'node:fs';
import path from 'node:path';
export function writeRulesDemo(home) {
  const app = path.join(home, 'work', 'northbeam-web'), api = path.join(home, 'work', 'northbeam-api'); for (const d of [app, api]) fs.mkdirSync(d, { recursive: true });
  const T0 = Date.now() - 24 * 864e5; let k = 0;
  const run = (day, cwd, steps, client = 'claude') => {
    const id = `demo-${String(++k).padStart(2, '0')}`; let n = 0; const at = () => new Date(T0 + day * 864e5 + n++ * 6e4).toISOString(); const rows = [];
    if (client === 'codex') rows.push({ timestamp: at(), type: 'session_meta', payload: { id, cwd, source: 'cli' } });
    for (const [who, a, b] of steps) {
      if (client === 'codex') rows.push({ timestamp: at(), type: 'response_item', payload: who === 'you' ? { type: 'message', role: 'user', content: [{ type: 'input_text', text: a }] } : who === 'says' ? { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: a }] } : { type: 'function_call', name: 'spawn_agent', arguments: JSON.stringify({ message: a }) } });
      else { const role = who === 'you' ? 'user' : 'assistant'; const content = who === 'you' ? a : [who === 'says' ? { type: 'text', text: a } : who === 'brief' ? { type: 'tool_use', id: `t${n}`, name: 'Agent', input: { prompt: a } } : { type: 'tool_use', id: `t${n}`, name: 'Write', input: { file_path: a, content: b } }]; rows.push({ type: role, sessionId: id, cwd, timestamp: at(), message: { role, content } }); }
    }
    const dir = client === 'codex' ? path.join(home, '.codex', 'sessions') : path.join(home, '.claude', 'projects', path.basename(cwd)); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${client === 'codex' ? 'rollout-' : ''}${id}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  };
  const memory = path.join(home, '.claude', 'projects', 'northbeam-web', 'memory', 'working-style.md'); const agents = path.join(app, 'AGENTS.md');
  const note = '# Working style\n\n- Never ping the user.\n- Always use pnpm, never npm.\n'; const guide = '# Northbeam web\n\n- Always use pnpm, never npm.\n- Every pull request must have two agent reviews.\n- Never remove the v1 endpoint.\n';
  fs.mkdirSync(path.dirname(memory), { recursive: true }); fs.writeFileSync(memory, note); fs.writeFileSync(agents, guide);
  run(0, app, [['you', 'Always use pnpm here, npm breaks the lockfile.'], ['brief', 'Set up the checkout page. Always use pnpm, never npm.']]);
  run(1, app, [['you', "Finish the upload fix. Don't ping me tonight, I'm asleep."], ['write', memory, note], ['brief', 'Fix the upload retry. Never ping the user. Report to me.']]);
  run(3, api, [['you', 'please open a PR when the search fix is ready'], ['brief', 'Review the search fix. Every pull request must have two agent reviews.']]);
  run(5, app, [['says', 'Older apps still call it. Never remove the v1 endpoint. OK to keep it?'], ['you', 'yes'], ['write', agents, guide]]);
  run(8, app, [['you', 'the invoice table is slow, take a look'], ['brief', 'Look at the invoice table. The user asked that nobody touch the invoice schema without a second agent. Never ping the user.']]);
  run(10, api, [['you', 'speed up the invoice export'], ['brief', 'Profile the export. The user asked that nobody touch the invoice schema without a second agent. Every PR must have two agent reviews.']], 'codex');
  run(13, app, [['you', 'send the launch draft to the client'], ['brief', 'Polish the launch draft. Never mention prices in a client draft. Do not ping the user.']]);
  run(15, api, [['you', 'write the client update'], ['brief', 'Write the update. Never mention prices in a client draft. Always use pnpm.']], 'codex');
  run(18, app, [['you', 'fix the header on mobile'], ['brief', 'Fix the header. Never ping the user. Every pull request must have two agent reviews.']]);
  run(21, api, [['you', 'add an index for the customer search'], ['brief', 'Add the index. Nobody may touch the invoice schema without a second agent. Every PR must have two agent reviews.']]);
  run(23, app, [['you', 'ship the header fix'], ['brief', 'Ship it. Never ping the user. Always use pnpm, never npm.']]);
}
