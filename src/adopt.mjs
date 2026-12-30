// Close the loop: write a wall's lesson into the instructions your agents actually read,
// then measure whether they stop hitting it. Every write is a marked block you can remove.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wallById } from './walls.mjs';
import { loadAdoptions, saveAdoptions, HOME } from './store.mjs';

export function ruleFor(wall) {
  const named = wallById(wall.sig);
  if (named) return named.rule;
  // No count in the rule: it is written into a file and would be out of date by the next session.
  return `Known failure, seen in earlier sessions: \`${wall.sig.replace(/`/g, "'")}\`. If you hit it, stop and change approach instead of retrying the same call.`;
}

/** Candidate instruction files, most specific first. */
export function targetsFor(wall) {
  const out = []; const H = os.homedir();
  const topProject = Object.entries(wall.projects || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
  const cwd = (wall.list || []).map((x) => x.cwd).find(Boolean);
  if (cwd && fs.existsSync(cwd)) { out.push({ label: `${topProject} · AGENTS.md`, file: path.join(cwd, 'AGENTS.md') }); out.push({ label: `${topProject} · CLAUDE.md`, file: path.join(cwd, 'CLAUDE.md') }); }
  out.push({ label: 'All Claude Code sessions · ~/.claude/CLAUDE.md', file: path.join(H, '.claude', 'CLAUDE.md') });
  out.push({ label: 'All Codex sessions · ~/.codex/AGENTS.md', file: path.join(H, '.codex', 'AGENTS.md') });
  return out;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48).replace(/^-|-$/g, '');
const blockRe = (id) => new RegExp(`\\n?<!-- orgx-trail:${id} [^>]*-->[\\s\\S]*?<!-- /orgx-trail:${id} -->\\n?`, 'g');

export const fixPage = (id) => `https://useorgx.com/trail/fixes/${id}`;
/**
 * The block's opening line says where the rule came from: the fix id, its public page (named fixes only; a wall
 * grouped from your own error text has no page), and how to remove it. It carries no counts or measured effects:
 * those change, and a file in a repository would keep saying the old number.
 */
export const provenance = (id, sig, date) => `<!-- orgx-trail:${id} adopted ${date} · fix ${id}${wallById(sig) ? ` · ${fixPage(sig)}` : ''} · remove with: npx -y @useorgx/trail unadopt ${id} -->`;

/** Exactly what adopt would write, so the CLI can show it before touching the file. */
export function adoptPreview(wall, target, rule = ruleFor(wall)) {
  const id = slug(wall.sig); const at = new Date().toISOString();
  const block = `\n${provenance(id, wall.sig, at.slice(0, 10))}\n- ${rule}\n<!-- /orgx-trail:${id} -->\n`;
  return { id, at, block, target, exists: fs.existsSync(target), replaces: fs.existsSync(target) && blockRe(id).test(fs.readFileSync(target, 'utf8')) };
}

export function adopt(wall, target, rule = ruleFor(wall)) {
  const { id, at, block } = adoptPreview(wall, target, rule);
  let cur = ''; try { cur = fs.readFileSync(target, 'utf8'); } catch {}
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // A copy of the file as it was, before trail touched it.
  if (cur) { const dir = path.join(HOME, 'backup'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(dir, `${path.basename(target)}.${Date.now()}`), cur, { mode: 0o600 }); }
  fs.writeFileSync(target, cur.replace(blockRe(id), '').replace(/\s*$/, '\n') + block);
  const ads = loadAdoptions().filter((a) => !(a.sig === wall.sig && a.target === target));
  ads.push({ sig: wall.sig, id, at, target, rule, sessionsBefore: wall.sessions }); saveAdoptions(ads);
  return { id, target };
}

/** Instruction files a block can sit in without a ledger entry: this folder's, and the two home files. */
const usualFiles = (cwd = process.cwd()) => [path.join(cwd, 'AGENTS.md'), path.join(cwd, 'CLAUDE.md'), path.join(os.homedir(), '.claude', 'CLAUDE.md'), path.join(os.homedir(), '.codex', 'AGENTS.md')];

/**
 * Remove a fix's block. The ledger says where trail wrote it; a block with no ledger entry (written on another
 * machine and committed, or by an older version whose ledger is gone) is found by its marker in `files`.
 * The marker is the same in every version, so old and new blocks are removed the same way.
 */
export function unadopt(idOrSig, { files = usualFiles() } = {}) {
  const ads = loadAdoptions(); const keep = []; const removed = []; const done = new Set();
  for (const a of ads) {
    if (a.id !== idOrSig && a.sig !== idOrSig) { keep.push(a); continue; }
    try { const cur = fs.readFileSync(a.target, 'utf8'); fs.writeFileSync(a.target, cur.replace(blockRe(a.id), '\n')); } catch {}
    removed.push(a); done.add(path.resolve(a.target));
  }
  const id = slug(String(idOrSig || ''));
  if (id) for (const f of files) {
    if (done.has(path.resolve(f))) continue;
    let cur; try { cur = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (blockRe(id).test(cur)) { fs.writeFileSync(f, cur.replace(blockRe(id), '\n')); removed.push({ id, target: f, unlisted: true }); done.add(path.resolve(f)); }
  }
  if (keep.length !== ads.length) saveAdoptions(keep);
  return removed;
}
