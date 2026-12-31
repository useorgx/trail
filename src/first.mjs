// The first thing a person sees after a scan: one failure from their own history that has a known fix, in the exact
// words it left behind, where it last happened, and the rule that would stop it. One finding, one question.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ruleFor, targetsFor } from './adopt.mjs';
import { HOME } from './store.mjs';
import { worthSharing } from './everywhere.mjs';
import { wallById } from './walls.mjs';
import { fmt, shortDate } from './ui/term.mjs';

const FILE = path.join(HOME, 'passed.json');
/** Findings a person said no to. They stay in `trail walls`; they are just not asked about again. */
export function passed() { try { return new Set(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { return new Set(); } }
export function pass(sig) { try { fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.writeFileSync(FILE, JSON.stringify([...passed().add(sig)]), { mode: 0o600 }); } catch {} }

/** The wall to lead with: most sessions first, not adopted yet, not turned down, and with a rule that says what to do
 * (a named fix, a cause the error states, or a command that worked). One with no known fix is never the opening. */
export function nextFix(walls, adoptions = [], skip = new Set()) {
  const taken = new Set(adoptions.map((a) => a.sig));
  const known = walls.filter((w) => worthSharing(w) && !taken.has(w.sig) && !skip.has(w.sig));
  return known.find((w) => w.sig !== 'denied-other') || known[0] || null;
}

/** A failure seen in one project belongs in that project's file. One seen in several belongs in the client's own. */
export function targetFor(wall, home = os.homedir()) {
  if (Object.keys(wall.projects || {}).length > 1) {
    const top = Object.entries(wall.clients || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (top === 'claude') return path.join(home, '.claude', 'CLAUDE.md');
    if (top === 'codex') return path.join(home, '.codex', 'AGENTS.md');
  }
  return targetsFor(wall)[0].file;
}
export const shortPath = (file, home = os.homedir()) => (file.startsWith(home + path.sep) ? '~' + file.slice(home.length) : file);

export function wrap(text, width) {
  const lines = []; let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) { if (line && line.length + 1 + word.length > width) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word; }
  if (line) lines.push(line); return lines;
}

/** The finding as lines. Every value comes from the person's own sessions, except the rule, which is Trail's. */
export function findingLines(C, wall, width = 100) {
  const room = Math.min(width, 100) - 6; const L = []; const list = [...(wall.list || [])].sort((a, b) => String(b.start).localeCompare(String(a.start)));
  const projects = Object.keys(wall.projects || {}).length; const again = wall.sessions > 1;
  const name = wallById(wall.sig) ? wall.name : String(wall.name).replace(/^\w+: /, ''); // grouped walls start with the tool's name
  L.push(...wrap(`${again ? 'Your agents keep hitting the same failure' : 'Your agents hit a failure with a known fix'}: ${name}`, room).map((l) => `  ${C.b}${C.ink}${l}${C.r}`));
  L.push(`  ${C.mid}${fmt(wall.sessions)} separate ${again ? 'sessions' : 'session'}${projects > 1 ? ` across ${projects} projects` : ''}${list[0] ? ` · last on ${shortDate(list[0].start)} in ${list[0].project}` : ''}${C.r}`);
  const words = wall.samples?.[0];
  if (words) { L.push('', `  ${C.dim}What it said${C.r}`); const lines = wrap(words, room); for (const l of lines.slice(0, 3)) L.push(`    ${C.coral}│${C.r} ${l.slice(0, room)}`); if (lines.length > 3) L.push(`    ${C.coral}│${C.r} …`); }
  L.push('', `  ${C.dim}A rule that tells them what to do instead${C.r}`);
  for (const l of wrap(ruleFor(wall), room)) L.push(`    ${C.lime}+${C.r} ${l}`);
  return L;
}
