// Put every case in one shared history, so each rule competes with everyone else's words, and compare verdicts.
import { claude } from './write.mjs';
import { readRules, trace } from '../../../src/rules.mjs';
export async function score(cases, home) {
  const sessions = [];
  for (const [i, c] of cases.entries()) {
    const first = [...(c.said ? [{ person: c.said }] : []), ...(c.agent ? [{ say: c.agent }, { person: c.reply }] : []), ...(c.meta ? [{ meta: c.meta }] : []), { brief: `Look at the code. ${c.rule} Report back.` }];
    for (const [id, day, steps] of [[`c${i}-a`, 1, first], [`c${i}-b`, 11, [{ person: 'carry on' }, { brief: c.rule }]]]) sessions.push(await readRules(claude(home, id, day, steps), 'claude', id));
  }
  const r = trace(sessions); const out = { right: 0, left: [], wrong: [] };
  for (const [i, c] of cases.entries()) {
    const g = r.rules.find((x) => x.carries.some((y) => y.session === `c${i}-b`)); const got = g?.verdict || 'missing'; const row = { want: c.want, got, rule: c.rule, hit: g?.person?.text, score: g?.person?.score };
    if ([c.want].flat().includes(got)) out.right++; else (got === 'maybe' ? out.left : out.wrong).push(row);
  }
  return out;
}
