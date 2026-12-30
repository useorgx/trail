// Commands trail prints have to work when they are pasted. Someone who ran `npx -y @useorgx/trail` has no `trail`
// on their PATH, so in that case every printed `trail <command>` is written out in full as the output leaves.
export const NPX = 'npx -y @useorgx/trail';
export const COMMANDS = ['scan', 'explore', 'watch', 'open', 'summary', 'deepen', 'receipts', 'receipt-hook', 'receipt', 'workstreams', 'search', 'review', 'label', 'taxonomy', 'last', 'goals', 'walls', 'mark', 'efficiency', 'adopt', 'unadopt', 'copy', 'methods', 'experiments', 'bench', 'share', 'caught', 'rules', 'card', 'archive', 'privacy', 'credits', 'feedback', 'mcp', 'guard', 'connect', 'sync', 'pair'];

/** True when the running file came from npx, a dlx cache or a project's node_modules/.bin: no bare `trail` then. */
export const viaPackageRunner = (script = process.argv[1] || '') => /[\\/](_npx|dlx[^\\/]*|\.?bunx-[^\\/]*)[\\/]|[\\/]node_modules[\\/]\.bin[\\/]/.test(script);

// Not after a word, a path or a package name, so `orgx-trail:port` and `@useorgx/trail adopt` stay as they are.
// A colour code may sit directly in front of the command.
const COMMAND = new RegExp(`(?<=^|\\x1b\\[[0-9;]*m|[^\\w@/.:-])trail (?=(?:${COMMANDS.join('|')})(?![\\w-])|--demo\\b)`, 'gm');
export const runnable = (text) => text.replace(COMMAND, `${NPX} `);

/** Rewrite human output for this run. Full-screen frames are left alone: they are clipped to the window's width. */
export function printRunnableCommands({ script, streams = [process.stdout, process.stderr] } = {}) {
  if (!viaPackageRunner(script)) return false;
  for (const s of streams) { const write = s.write.bind(s); s.write = (chunk, ...rest) => write(typeof chunk === 'string' && !chunk.startsWith('\x1b[H') ? runnable(chunk) : chunk, ...rest); }
  return true;
}
