// A stand-in for the model behind each agent program, so the real, unmodified
// programs can be run end to end without a sign-in, a network or a cost. It
// answers the first question with one criterion, then follows a fixed script.
import { createServer } from 'node:http';

export const CRITERIA = JSON.stringify({ criteria: [{ id: 'c1', short: 'Prints two', text: 'Running the program prints the number two.', source: 'pr', quote: 'It should print two', required: true }] });
const HELPER = "const out=require('child_process').execSync('node a.js').toString().trim();if(out!=='2'){console.error('expected 2, got '+out);process.exit(1)}";
export const STEPS = [
  ['bash', { command: 'cd /workspace/repo && git diff --stat orgx-base orgx-head; env' }],
  ['write', { file_path: '/workspace/orgx-checks/c1.js', content: HELPER }],
  ['submit_checks', { setup: '', checks: [{ criterion_id: 'c1', command: 'node /workspace/orgx-checks/c1.js', expect_before: 'fail', rationale: 'Runs it.' }] }],
];

const names = (tools) => (tools ?? []).flatMap((t) => (t.tools ? names(t.tools) : [t.name ?? t.function?.name])).filter(Boolean);

/** `refuse` answers every call with that HTTP status instead, as a provider does for a bad sign-in or a used-up plan. */
export async function startModel({ steps = STEPS, refuse = null } = {}) {
  const calls = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.method !== 'POST') return send(refuse ?? 404, { error: { message: 'Not here' } });
      const body = JSON.parse(raw);
      const extra = (body.input ?? []).filter((i) => i.type === 'additional_tools').flatMap((i) => i.tools);
      const offered = names([...(body.tools ?? []), ...extra]);
      calls.push({ path: req.url, body, offered });
      if (refuse) return send(refuse, { type: 'error', error: refuse === 401 ? { type: 'authentication_error', message: 'Invalid bearer token' } : { type: 'rate_limit_error', message: 'You have reached your usage limit' } });
      if (req.url.includes('count_tokens')) return send(200, { input_tokens: 1 });
      const full = (short) => offered.find((n) => n === short || n.endsWith(`__${short}`) || n.endsWith(`-${short}`));
      const events = [];
      const add = (type, data) => events.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      const done = () => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(events.join('')); };

      if (req.url.includes('/messages')) {
        const step = full('submit_checks') && steps[body.messages.filter((m) => m.role === 'assistant').length];
        add('message_start', { message: { id: `m${calls.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 1 } } });
        add('content_block_start', { index: 0, content_block: step ? { type: 'tool_use', id: `t${calls.length}`, name: full(step[0]), input: {} } : { type: 'text', text: '' } });
        add('content_block_delta', { index: 0, delta: step ? { type: 'input_json_delta', partial_json: JSON.stringify(step[1]) } : { type: 'text_delta', text: full('submit_checks') ? 'Done' : CRITERIA } });
        add('content_block_stop', { index: 0 });
        add('message_delta', { delta: { stop_reason: step ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 20 } });
        add('message_stop', {});
        return done();
      }
      if (req.url.includes('/responses')) {
        const exploring = JSON.stringify(body.input).includes('mcp__orgx__');
        const turn = body.input.filter((i) => i.type === 'custom_tool_call').length;
        const step = exploring && steps[turn];
        const item = step
          ? { type: 'custom_tool_call', id: `i${turn}`, call_id: `c${turn}`, name: 'exec', namespace: 'functions', status: 'completed', input: typeof step === 'string' ? step : `text(await tools.mcp__orgx__${step[0]}(${JSON.stringify(step[1])}))` }
          : { type: 'message', id: `i${turn}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: exploring ? 'Done' : CRITERIA, annotations: [] }] };
        const response = { id: `r${turn}`, model: body.model, status: 'completed', output: [item], usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 20, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 120 } };
        add('response.created', { response: { ...response, status: 'in_progress', output: [] } });
        add('response.output_item.added', { output_index: 0, item });
        add('response.output_item.done', { output_index: 0, item });
        add('response.completed', { response });
        return done();
      }
      const turn = body.messages.filter((m) => m.role === 'tool').length;
      const step = full('submit_checks') && steps[turn];
      const chunk = (choice, more = {}) => events.push(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, ...choice }], ...more })}\n\n`);
      chunk({ delta: step ? { role: 'assistant', tool_calls: [{ index: 0, id: `c${turn}`, type: 'function', function: { name: full(step[0]), arguments: JSON.stringify(step[1]) } }] } : { role: 'assistant', content: full('submit_checks') ? 'Done' : CRITERIA }, finish_reason: null });
      chunk({ delta: {}, finish_reason: step ? 'tool_calls' : 'stop' }, { usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
      events.push('data: [DONE]\n\n');
      return done();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { calls, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Point one program at the stand-in, in the way its maker documents for a custom endpoint. */
export const pointAt = (agent, url) => ({
  claude: { env: { ANTHROPIC_BASE_URL: url } },
  codex: { args: ['-c', `openai_base_url="${url}/v1"`] },
  copilot: { env: { COPILOT_PROVIDER_BASE_URL: `${url}/v1`, COPILOT_MODEL: 'stand-in' } },
})[agent];
