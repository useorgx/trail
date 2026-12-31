// `trail adopt <id> --everywhere`: keep a wall's rule in the person's OrgX workspace, next to the rules they wrote
// themselves, so it is not tied to one file on one machine. Sends the rule text and nothing else.
import { authHeaders, baseUrl, credential } from './credentials.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { ruleFor } from './adopt.mjs';
import { oldRule, remedyFor } from './remedies.mjs';
import { wallById } from './walls.mjs';
import { HOME } from './store.mjs';

/** OrgX's limit for one rule (lib/server/expectations/workspaceRules.ts in the app). */
export const RULE_MAX = 240;
/**
 * What the rule is about. OrgX checks finished work against a rule only when the work's title names its subject, so
 * "a dev server is often already running" is never held against a blog post. The app saves the same words, which is
 * how a rule saved from either side stays one rule and can be removed from the other.
 */
export const RULE_SUBJECT = 'terminal work';

const fit = (rule) => {
  const text = rule.replace(/\s+/g, ' ').trim();
  return text.length <= RULE_MAX ? text : `${text.slice(0, RULE_MAX - 1).replace(/\s+\S*$/, '')}…`;
};
export const sharedRule = (wall) => fit(ruleFor(wall));
/** A line that only says "no known fix" helps nobody in another app, so it is not offered there. */
export const worthSharing = (wall) => !!wallById(wall.sig) || (wall.remedy || remedyFor(wall.sig)).basis !== 'unknown';

// OrgX finds a rule by its text, and the text for a grouped failure gets better as more sessions are read. What was
// sent is remembered here, so it can still be taken out after the wording has changed.
const SENT = path.join(HOME, 'everywhere.json');
const loadSent = () => { try { const x = JSON.parse(fs.readFileSync(SENT, 'utf8')); return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; } catch { return {}; } };
/** Which failures already have their rule in OrgX, as far as this computer knows. */
export const sentRules = () => new Set(Object.keys(loadSent()));
const saveSent = (x) => { fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.writeFileSync(SENT, JSON.stringify(x, null, 1), { mode: 0o600 }); };

export async function saveEverywhere(wall, { base, remove = false, fetchImpl = fetch } = {}) {
  const origin = new URL(baseUrl(base));
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.username || origin.password || (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && local))) throw new Error('The OrgX address must use https.');
  const cred = credential();
  if (cred?.blocked) throw new Error('Your OrgX key is in the keychain, but macOS needs your OK before trail can read it. Run this in your own terminal and choose "Always Allow", or set ORGX_API_KEY.');
  if (!cred?.key) throw new Error('Not signed in to OrgX yet. Run `trail connect` first (free, opens your browser), then run this again. Nothing was sent.');
  const statement = sharedRule(wall); const sent = loadSent(); const before = Array.isArray(sent[wall.sig]) ? sent[wall.sig] : [];
  const all = remove && !wallById(wall.sig) ? [...new Set([...before, statement, fit(oldRule(wall.sig))])].slice(0, 10) : [statement];
  let res;
  try {
    res = await fetchImpl(new URL('/api/v1/workspaces/profile', origin), {
      method: 'PATCH', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/json', ...authHeaders(cred) },
      body: JSON.stringify({ rules: all.map((x) => ({ statement: x, about: RULE_SUBJECT, ...(remove ? { remove: true } : {}) })) }),
    });
  } catch { throw new Error('OrgX could not be reached, so it is not known whether the rule changed. Running this again is safe: a rule is only ever kept once.'); }
  const body = await res.json().catch(() => ({}));
  const why = typeof body.error === 'string' ? body.error : body.error?.message;
  if (res.status === 401) throw new Error('OrgX did not accept your key. Run `npx @useorgx/wizard@latest auth login`, then run this again.');
  if (res.status === 403 || res.status === 404) throw new Error('Only the owner of an OrgX workspace can change its rules, and this key may not be allowed to. Nothing changed.');
  if (!res.ok) throw new Error(`OrgX did not change the rule (${res.status}${why ? `: ${why}` : ''}).`);
  const rules = body.data?.rules;
  // An OrgX that predates workspace rules answers without them; do not call that saved.
  if (!rules || (remove ? !rules.removed?.length && !rules.not_found?.length : !rules.saved?.length)) throw new Error('OrgX answered, but did not confirm the rule. Check Settings before relying on it.');
  if (remove) delete sent[wall.sig]; else sent[wall.sig] = [...new Set([...before, statement])];
  try { saveSent(sent); } catch {}
  return { statement, workspace: body.data.workspace?.name || null, ...(remove ? { removed: !!rules.removed?.length } : { saved: true }) };
}
