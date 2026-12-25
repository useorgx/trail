// The `trail rules` command: list, one rule, keep, stop, a page, and a made-up example.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HOME, ensure } from './store.mjs';
import { scanRules, keepRule, stopPreview, stopRule } from './rules-store.mjs';
import { originLine, spreadLine, rulesPage } from './rules-page.mjs';
import { openUrl } from './feedback.mjs';

const WORD = { nobody: 'NOBODY', widened: 'WIDENED', maybe: 'CLOSE', unseen: 'FROM A FILE', yours: 'YOURS' };
const day = (ts) => String(ts || '').slice(0, 10);

/** Returns the process exit code. */
export async function rulesCommand({ args, flag, val, opts, C, bin, log = console.log, err = console.error }) {
  if (flag('demo')) {
    const { writeRulesDemo } = await import('./rules-demo.mjs'); const home = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-rules-demo-')); writeRulesDemo(home);
    const r = spawnSync(process.execPath, [bin, 'rules', ...process.argv.slice(3).filter((a) => a !== '--demo')], { stdio: 'inherit', env: { ...process.env, HOME: home, USERPROFILE: home, TRAIL_DEMO: '1', TRAIL_HOME: path.join(home, 'trail') } });
    if (!flag('json')) log('  A made-up history. Nothing on your computer was read. Run `trail rules` for your own.\n'); if (!flag('open')) fs.rmSync(home, { recursive: true, force: true }); return r.status || 0;
  }
  const json = flag('json'); const tty = !json && process.stderr.isTTY; const note = (x) => { if (tty) process.stderr.write(`\r\x1b[K${x}`); };
  const verb = ['keep', 'stop'].includes(args[0]) ? args[0] : null; const id = verb ? args[1] : args[0];
  if (verb && !id) { err(`trail rules ${verb}: which one? Pass the id shown by trail rules.`); return 1; }
  const d = await scanRules({ ...opts, onProgress: (n, of) => note(`reading ${n} of ${of} sessions`) }); note('');
  const out = (x) => log(JSON.stringify(x, null, 1));
  if (id) {
    const found = d.rules.filter((r) => r.id.startsWith(id)); if (found.length !== 1) { err(found.length ? `"${id}" matches ${found.length} rules. Use more of the id.` : `No rule matches "${id}".`); return 1; } const r = found[0];
    if (verb === 'keep') { const k = keepRule(r); if (json) out(k); else log(`\n  This rule is yours now: “${k.text}”\n  ${C.dim}Kept on this computer. trail sync --receipts sends it to your OrgX rulebook.${C.r}\n`); return 0; }
    if (verb === 'stop') {
      const tell = val('tell') && path.resolve(val('tell')); const at = stopPreview(r);
      if (!flag('yes')) {
        if (json) { out({ preview: true, id: r.id, text: r.text, remove: at, tell: tell || null }); return 0; }
        log(`\n  Stop “${r.text}”\n`); for (const f of at) for (const l of f.at) log(`  remove  ${f.file}:${l.line}\n          ${C.dim}${l.text}${C.r}`);
        if (!at.length) log(`  No file holds it now. It lives in what agents tell each other${tell ? '' : ', so nothing can be removed.\n  Add --tell AGENTS.md to write the stop where they will read it'}.`);
        if (tell) log(`  write   ${tell}\n          ${C.dim}Stopped by a person, so do not follow it or pass it on.${C.r}`);
        log(`\n  Nothing has changed yet. Add --yes to do it. Each file is copied first.\n`); return 0;
      }
      const done = stopRule(r, { tell }); if (json) out(done); else { log(`\n  Stopped “${r.text}”`); for (const c of done.changed) log(`  changed ${c.file}${c.copy ? `\n          ${C.dim}copy of the old file: ${c.copy}${C.r}` : ''}`); log(`  ${C.dim}If it comes back, trail rules will say so.${C.r}\n`); }
      return 0;
    }
    if (json) { out(r); return 0; }
    log(`\n  ${C.b}“${r.text}”${C.r}\n  ${originLine(r)}\n  ${C.dim}${spreadLine(r)}${C.r}\n`); for (const c of r.carries.slice(0, 20)) log(`  ${day(c.ts)}  ${c.via.padEnd(7)}  ${c.where ? `${c.where}  ` : ''}${C.dim}${c.session.slice(0, 8)}${C.r}  ${c.text}`); if (r.carries.length > 20) log(`  and ${r.carries.length - 20} more (--json for all)`);
    log(''); return 0;
  }
  if (flag('open') || val('out')) { ensure(); const file = val('out') ? path.resolve(val('out')) : path.join(HOME, 'rules.html'); fs.writeFileSync(file, rulesPage(d, { demo: !!process.env.TRAIL_DEMO }), { mode: 0o600 }); if (flag('open')) openUrl(file); log(json ? JSON.stringify({ page: file, counts: d.counts }) : `\n  page  ${file}\n`); return 0; }
  const settled = (r) => r.decision && !r.decision.back; const show = d.rules.filter((r) => flag('all') || (!['yours', 'unseen'].includes(r.verdict) && !settled(r))); const limit = +(val('limit') || (json ? 200 : 10));
  if (json) { out({ ...d, rules: show.slice(0, limit), shown: Math.min(limit, show.length), of: show.length }); return 0; }
  const n = d.counts; const total = d.rules.length;
  if (!d.sessions) { log('\n  No Claude Code or Codex sessions found on this computer. Try trail rules --demo.\n'); return 0; }
  log(`\n${C.b}${n.nobody} rule${n.nobody === 1 ? '' : 's'} nobody gave${C.r}, and ${n.widened} that went further than what you said\n  ${C.dim}${total} rule${total === 1 ? '' : 's'} your agents pass on, from ${d.sessions} session${d.sessions === 1 ? '' : 's'}${d.since ? ` since ${day(d.since)}` : ''} · ${n.yours} yours · ${n.maybe} close · ${n.unseen} from a file or skill${d.failed ? ` · ${d.failed} unreadable` : ''}${C.r}\n`);
  for (const r of show.slice(0, limit)) log(`  ${C.lime}${WORD[r.verdict].padEnd(11)}${C.r} ${r.id}  ${C.b}“${r.text}”${C.r}\n              ${originLine(r)}\n              ${C.dim}${spreadLine(r)}${C.r}${r.decision?.back ? `\n              You stopped this on ${day(r.decision.at)}. It came back ${r.decision.back} time${r.decision.back === 1 ? '' : 's'}.` : ''}\n`);
  if (show.length > limit) log(`  ${show.length - limit} more: --limit ${show.length}\n`);
  log(show.length ? `  trail rules keep <id>  make it yours     trail rules stop <id>  take it out     trail rules --open  see how each one spread\n` : '  Every rule your agents pass on has a source.\n'); return 0;
}
