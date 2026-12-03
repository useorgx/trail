// Every client trail reads, in one place: how to read it, what to call it, and its id in the upload contract.
// Also the package's public reader: `import { readSession, CLIENTS } from '@useorgx/trail/sessions'`.
import { readClaude, readCodex } from './adapters.mjs';
import { readOpenCode, readCursor, readCursorIDE } from './adapters-sqlite.mjs';
import { readCopilot, readGemini, readDroid } from './adapters-json.mjs';

export const CLIENTS = {
  claude: { label: 'Claude Code', short: 'cc', contract: 'claude-code', read: readClaude },
  codex: { label: 'Codex', short: 'cx', contract: 'codex', read: readCodex },
  opencode: { label: 'OpenCode', short: 'oc', contract: 'opencode', read: readOpenCode },
  cursor: { label: 'Cursor agent', short: 'cu', contract: 'cursor', read: readCursor },
  'cursor-ide': { label: 'Cursor', short: 'ci', contract: 'cursor', read: readCursorIDE },
  copilot: { label: 'GitHub Copilot', short: 'gh', contract: 'other', read: readCopilot },
  gemini: { label: 'Gemini CLI', short: 'ge', contract: 'other', read: readGemini },
  droid: { label: 'Factory Droid', short: 'dr', contract: 'other', read: readDroid },
};
/** Display names, one per product (Cursor's agent and IDE are one name). Help, the README check and messages read this. */
export const CLIENT_NAMES = [...new Set(Object.values(CLIENTS).map((c) => c.label.replace(/ agent$/, '')))];
export const readSession = (file, client) => (CLIENTS[client] || CLIENTS.claude).read(file);
export const clientLabel = (c) => CLIENTS[c]?.label || c;
export const clientShort = (c) => CLIENTS[c]?.short || String(c).slice(0, 2);
