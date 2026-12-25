// Real transcript files, in the shapes Claude Code and Codex write, from a short script of what happened.
import fs from 'node:fs';
import path from 'node:path';
export function claude(home, id, day, steps, { cwd = '/work/app', project = '-work-app' } = {}) {
  let n = 0; const at = () => new Date(Date.UTC(2026, 11, day, 9, 0, n++)).toISOString(); const rows = [];
  const add = (type, content, more = {}) => rows.push({ type, sessionId: id, cwd, timestamp: at(), message: { role: type, content }, ...more });
  for (const s of steps) {
    if (s.person) add('user', s.person); if (s.meta) add('user', [{ type: 'text', text: s.meta }], { isMeta: true }); if (s.summary) add('user', s.summary, { isCompactSummary: true });
    if (s.say) add('assistant', [{ type: 'text', text: s.say }]);
    if (s.brief) add('assistant', [{ type: 'tool_use', id: `t${n}`, name: 'Agent', input: { description: 'work', prompt: s.brief } }]);
    if (s.write) add('assistant', [{ type: 'tool_use', id: `t${n}`, name: 'Write', input: { file_path: s.write[0], content: s.write[1] } }]);
    if (s.edit) add('assistant', [{ type: 'tool_use', id: `t${n}`, name: 'Edit', input: { file_path: s.edit[0], old_string: s.edit[1], new_string: s.edit[2] } }]);
    if (s.ask) { add('assistant', [{ type: 'tool_use', id: `q${n}`, name: 'AskUserQuestion', input: { questions: [{ question: s.ask[0] }] } }]); const q = rows.at(-1).message.content[0].id; add('user', [{ type: 'tool_result', tool_use_id: q, content: s.ask[1] }]); }
    if (s.reject) add('user', [{ type: 'tool_result', tool_use_id: 'x', is_error: true, content: `The user doesn't want to proceed with this tool use. The tool use was rejected. To tell you how to proceed, the user said:\n${s.reject}` }]);
  }
  const dir = path.join(home, '.claude', 'projects', project); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, `${id}.jsonl`); fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); return file;
}
export function codex(home, id, day, steps, { cwd = '/work/app', source = 'cli' } = {}) {
  let n = 0; const at = () => new Date(Date.UTC(2026, 11, day, 10, 0, n++)).toISOString(); const rows = [{ timestamp: at(), type: 'session_meta', payload: { id, cwd, source, originator: 'codex_cli' } }]; const add = (payload) => rows.push({ timestamp: at(), type: 'response_item', payload });
  for (const s of steps) {
    if (s.person) add({ type: 'message', role: 'user', content: [{ type: 'input_text', text: s.person }] }); if (s.say) add({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: s.say }] });
    if (s.brief) add({ type: 'function_call', name: 'spawn_agent', arguments: JSON.stringify({ message: s.brief }) });
    if (s.patch) add({ type: 'custom_tool_call', name: 'apply_patch', input: `*** Begin Patch\n*** Update File: ${s.patch[0]}\n@@\n${s.patch[1]}\n*** End Patch` });
  }
  const dir = path.join(home, '.codex', 'sessions', '2026', '12'); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, `rollout-${id}.jsonl`); fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); return file;
}
