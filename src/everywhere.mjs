// `trail adopt <id> --everywhere`: keep a wall's rule in the person's OrgX workspace, next to the rules they wrote
// themselves, so it is not tied to one file on one machine. Sends the rule text and nothing else.
import { authHeaders, baseUrl, credential } from './credentials.mjs';
import { ruleFor } from './adopt.mjs';

/** OrgX's limit for one rule (lib/server/expectations/workspaceRules.ts in the app). */
export const RULE_MAX = 240;
/**
 * What the rule is about. OrgX checks finished work against a rule only when the work's title names its subject, so
 * "a dev server is often already running" is never held against a blog post. The app saves the same words, which is
 * how a rule saved from either side stays one rule and can be removed from the other.
 */
export const RULE_SUBJECT = 'terminal work';

export function sharedRule(wall) {
  const text = ruleFor(wall).replace(/\s+/g, ' ').trim();
  return text.length <= RULE_MAX ? text : `${text.slice(0, RULE_MAX - 1).replace(/\s+\S*$/, '')}…`;
}

export async function saveEverywhere(wall, { base, remove = false, fetchImpl = fetch } = {}) {
  const origin = new URL(baseUrl(base));
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.username || origin.password || (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && local))) throw new Error('The OrgX address must use https.');
  const cred = credential();
  if (cred?.blocked) throw new Error('Your OrgX key is in the keychain, but macOS needs your OK before trail can read it. Run this in your own terminal and choose "Always Allow", or set ORGX_API_KEY.');
  if (!cred?.key) throw new Error('Not signed in to OrgX yet. Run `trail connect` first (free, opens your browser), then run this again. Nothing was sent.');
  const statement = sharedRule(wall);
  let res;
  try {
    res = await fetchImpl(new URL('/api/v1/workspaces/profile', origin), {
      method: 'PATCH', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/json', ...authHeaders(cred) },
      body: JSON.stringify({ rules: [{ statement, about: RULE_SUBJECT, ...(remove ? { remove: true } : {}) }] }),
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
  return { statement, workspace: body.data.workspace?.name || null, ...(remove ? { removed: !!rules.removed?.length } : { saved: true }) };
}
