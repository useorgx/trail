// What comes after the finding. One offer at a time, and only when it follows from something the person just did or
// already has: a rule in a file here -> the same rule in OrgX, for every AI app they connect -> one piece of work
// that comes back checked. Nothing here sends anything; bin/trail.mjs asks and calls saveEverywhere.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './store.mjs';
import { sentRules, sharedRule, worthSharing } from './everywhere.mjs';
import { wrap } from './first.mjs';

const FILE = path.join(HOME, 'next-step.json');
const read = () => { try { const x = JSON.parse(fs.readFileSync(FILE, 'utf8')); return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; } catch { return {}; } };

/** OrgX's own first step: a person who already finished it lands in their workspace instead. */
export const FIRST_WORK = '/onboarding';
const MOST = 5; // sentences a person can read before one yes

/** Rules in a file on this computer that OrgX does not have yet, newest first. */
export function rulesToKeep(walls, adoptions, sent = sentRules()) {
  const bySig = new Map(walls.map((w) => [w.sig, w]));
  return [...new Set([...adoptions].reverse().map((a) => a.sig))].map((sig) => bySig.get(sig)).filter((w) => w && !sent.has(w.sig) && worthSharing(w)).slice(0, MOST);
}

/** A no is remembered for these rules. The question comes back only when there is a new one. */
export const turnedDown = () => new Set(Array.isArray(read().no) ? read().no : []);
export function turnDown(walls) {
  try { fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.writeFileSync(FILE, JSON.stringify({ no: [...new Set([...turnedDown(), ...walls.map((w) => w.sig)])] }), { mode: 0o600 }); } catch {}
}

/** The rules to ask about now, or [] when there is nothing new to ask. */
export function toOffer(walls, adoptions) {
  const rules = rulesToKeep(walls, adoptions); const no = turnedDown();
  return rules.some((w) => !no.has(w.sig)) ? rules : [];
}

export function offerLines(C, rules, width = 100) {
  const room = Math.min(width, 100) - 6; const one = rules.length === 1; const L = [''];
  L.push(...wrap(one ? 'That rule lives in a file on this computer.' : `${rules.length} rules live in files on this computer.`, room).map((l) => `  ${C.b}${C.ink}${l}${C.r}`));
  L.push(...wrap(`Keep ${one ? 'it' : 'them'} in OrgX too, and any AI app you connect can use ${one ? 'it' : 'them'}: ChatGPT, Claude, Codex, Cursor. It is free, and only ${one ? 'this sentence is' : 'these sentences are'} sent:`, room).map((l) => `  ${C.mid}${l}${C.r}`));
  for (const w of rules) wrap(sharedRule(w), room).forEach((l, i) => L.push(`    ${C.lime}${i ? ' ' : '+'}${C.r} ${l}`));
  return L;
}
