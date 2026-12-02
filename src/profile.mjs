// `trail publish`, `trail unpublish`, `trail badge`: the opt-in public profile (contract "trail profile v1").
// These three are the only commands here that use the network, and only when the person runs them. What is sent is
// the handle and the same card data a card link carries: counts, percentages and ids from fixed lists. No free text.
// The OrgX key comes from the existing sign-in lookup and is never printed.
import readline from 'node:readline/promises';
import { credential, baseUrl, authHeaders } from './credentials.mjs';
import { cardData } from './card.mjs';
import { cardLink, LINK_MAX } from './card-link.mjs';

export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
export const RESERVED = new Set(['admin', 'api', 'app', 'card', 'fixes', 'clinic', 'credits', 'orgx', 'useorgx', 'trail', 'team', 'u', 'me', 'new', 'settings', 'support', 'help', 'security', 'root', 'null', 'undefined']);
export const METRICS = ['rules', 'checked', 'relearn'];
const HANDLE_RULE = 'A handle is 3 to 32 characters: lowercase letters, digits and hyphens, starting and ending with a letter or digit.';
// The same wording `trail sync` and `trail connect` use.
const NO_KEY = 'No OrgX key found. Run `trail connect` to sign in, or set ORGX_API_KEY.';
const BLOCKED = 'Your OrgX key is in the keychain, but macOS needs your OK before trail can read it. Run this in your own terminal and choose "Always Allow" when macOS asks, or set ORGX_API_KEY.';

/** @returns {string|null} why the handle cannot be used, or null when it can. */
export function handleProblem(handle) {
  if (!HANDLE_RE.test(handle)) return `"${handle}" cannot be a handle. ${HANDLE_RULE}`;
  if (RESERVED.has(handle)) return `"${handle}" is reserved. Pick another handle.`;
  return null;
}
/** The exact PUT body, or null when there is nothing read yet. The card is the data segment of a card link. */
export function publishBody({ handle, short = false, adoptions = true, data = cardData() } = {}) {
  if (!data) return null;
  const card = cardLink(data, { art: !short }).split('/trail/card/')[1];
  if (!card || card.length > LINK_MAX) throw new Error('trail publish: the card does not fit.');
  return { handle, card, show_adoptions: !!adoptions };
}
export const badgeMarkdown = (p, metric) => `[![orgx trail](${p.badge_url}${metric ? `?metric=${metric}` : ''})](${p.url})`;

function root(base) {
  const url = new URL(baseUrl(base));
  if (url.username || url.password || url.search || url.hash) throw new Error('OrgX base URL must not contain credentials, a query, or a fragment.');
  return url.href.replace(/\/+$/, '');
}
/** @returns {{cred:object}|{problem:string}} */
function signedIn() {
  let cred; try { cred = credential(); } catch (e) { return { problem: e.message }; }
  if (cred?.blocked) return { problem: BLOCKED };
  return cred?.key ? { cred } : { problem: NO_KEY };
}
async function call(method, base, cred, body) {
  const url = `${root(base)}/api/v1/trail/profile`;
  let res;
  try { res = await fetch(url, { method, headers: { ...authHeaders(cred), accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000), redirect: 'error' }); }
  catch (e) { return { status: 0, json: { ok: false, code: 'unreachable', error: e.name === 'TimeoutError' ? 'no answer within 15 seconds' : 'the request did not go through' }, url }; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json: json && typeof json === 'object' ? json : {}, url };
}
/** One plain line for a response that is not ok. Server text is shown with the key removed, in case it was echoed. */
function failure(r, cred, handle) {
  const code = r.json.code; const said = typeof r.json.error === 'string' ? r.json.error.split(cred.key).join('[key]').slice(0, 200) : '';
  if (code === 'handle_taken') return `The handle "${handle}" is taken by someone else. Pick another: trail publish --handle <handle>`;
  if (code === 'invalid_handle') return `The server did not accept the handle "${handle}". ${HANDLE_RULE}`;
  if (code === 'handle_reserved') return `"${handle}" is reserved. Pick another handle.`;
  if (code === 'invalid_card') return 'The server did not accept the card data. Update Trail (npm i -g @useorgx/trail) and publish again.';
  if (code === 'unreachable') return `Could not reach ${new URL(r.url).origin}: ${said}. Nothing was changed.`;
  if (r.status === 401 || r.status === 403) return 'OrgX did not accept the key. Run `trail connect` to sign in again, or check ORGX_API_KEY.';
  return `The request failed (HTTP ${r.status}${code ? `, ${code}` : ''})${said ? `: ${said}` : '.'}`;
}
const askHandle = async () => {
  if (!process.stdin.isTTY) return null;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question('Handle for your public profile (useorgx.com/trail/u/<handle>): ')).trim(); } finally { rl.close(); }
};
const fail = (say, text, code = 1) => { say(text, true); return code; };

/**
 * @param {{handle?:string, dryRun?:boolean, adoptions?:boolean, short?:boolean, base?:string, ask?:()=>Promise<string|null>}} o
 * @param {(text:string, isError?:boolean)=>void} say @returns {Promise<number>} the exit code
 */
export async function publish({ handle, dryRun = false, adoptions = true, short = false, base, ask = askHandle } = {}, say = (t, e) => (e ? console.error(t) : console.log(t))) {
  handle = typeof handle === 'string' ? handle.trim().toLowerCase() : undefined;
  if (handle != null) { const bad = handleProblem(handle); if (bad) return fail(say, `trail publish: ${bad}`); }
  if (!cardData()) return fail(say, 'trail publish: nothing has been read yet, so there is no card to publish. Run `trail` first, then publish.');
  if (dryRun) {
    if (!handle) return fail(say, 'trail publish --dry-run needs --handle <handle>: looking up your published handle would use the network, and a dry run does not.');
    say(JSON.stringify(publishBody({ handle, short, adoptions }), null, 2)); say('Dry run: this is the exact body `trail publish` would send. Nothing was sent.'); return 0;
  }
  const s = signedIn(); if (s.problem) return fail(say, `trail publish: ${s.problem}`);
  if (!handle) {
    const got = await call('GET', base, s.cred);
    if (got.status === 200 && got.json.data?.handle) handle = String(got.json.data.handle);
    else if (got.status !== 404) return fail(say, `trail publish: ${failure(got, s.cred, '')}`);
    else { handle = (await ask() || '').trim().toLowerCase(); if (!handle) return fail(say, 'trail publish: you have no published profile yet, so it needs a handle: trail publish --handle <handle>'); }
    const bad = handleProblem(handle); if (bad) return fail(say, `trail publish: ${bad}`);
  }
  const body = publishBody({ handle, short, adoptions });
  say(JSON.stringify(body, null, 2));
  const r = await call('PUT', base, s.cred, body);
  if (r.status !== 200 || !r.json.ok || !r.json.data?.url) return fail(say, `trail publish: ${failure(r, s.cred, handle)}`);
  const p = r.json.data;
  say(`\n${p.created ? 'Published' : 'Updated'}: ${p.url}`);
  say(`It shows the card above${body.show_adoptions ? ' and the named fixes you adopted' : ''}. Counts only, no project names.`);
  if (p.badge_url) say(`\nBadge for a README:\n${badgeMarkdown(p)}`);
  say('\nRemove it at any time: trail unpublish');
  return 0;
}

export async function unpublish({ base } = {}, say = (t, e) => (e ? console.error(t) : console.log(t))) {
  const s = signedIn(); if (s.problem) return fail(say, `trail unpublish: ${s.problem}`);
  const r = await call('DELETE', base, s.cred);
  if (r.status !== 200 || !r.json.ok) return fail(say, `trail unpublish: ${failure(r, s.cred, '')}`);
  say(r.json.data?.deleted ? 'Removed your public profile: the page, its card and its badge. The handle is free again. Nothing on this machine was changed.' : 'There was no published profile to remove.');
  return 0;
}

export async function badge({ metric, base } = {}, say = (t, e) => (e ? console.error(t) : console.log(t))) {
  if (metric != null && !METRICS.includes(metric)) return fail(say, `trail badge: --metric is one of ${METRICS.join(', ')}.`);
  const s = signedIn(); if (s.problem) return fail(say, `trail badge: ${s.problem}`);
  const r = await call('GET', base, s.cred);
  if (r.status === 404) return fail(say, 'trail badge: you have no published profile yet. Publish one first: trail publish --handle <handle>');
  if (r.status !== 200 || !r.json.data?.badge_url) return fail(say, `trail badge: ${failure(r, s.cred, '')}`);
  say(badgeMarkdown(r.json.data, metric));
  return 0;
}
