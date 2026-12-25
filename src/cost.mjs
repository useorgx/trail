// Estimated cost from token counts and list prices (src/prices.json, a dated OpenRouter snapshot). Estimates, not
// bills: subscriptions, discounts and batch pricing differ. Unknown models get tokens and no price.
import fs from 'node:fs';

const PRICES = JSON.parse(fs.readFileSync(new URL('./prices.json', import.meta.url), 'utf8'));
export const PRICE_SOURCE = `${PRICES.source}, ${PRICES.fetched}`;
export const PRICE_DATE = PRICES.fetched;
/** Every dollar figure says how much of the history it covers: sessions without token counts or a listed price are left out, not guessed. */
export const coverage = (priced, sessions) => `priced ${Math.round(priced).toLocaleString('en-US')} of ${Math.round(sessions).toLocaleString('en-US')} sessions`;
const norm = (m) => String(m || '').toLowerCase().split('/').pop().replace(/\./g, '-').replace(/-(\d{8}|latest)$/, '').replace(/\[.*\]$/, '');
export function priceFor(model) { const k = norm(model); return PRICES.models[k] || PRICES.models[k.replace(/-(high|low|medium|xhigh)$/, '')] || null; }

/**
 * @param {{input?:number, cached?:number, cacheWrite?:number, cacheWrite1h?:number, output?:number}} u  Claude: input
 *   excludes cache reads/writes; Codex/OpenAI: input includes cached (pass client 'codex').
 * The table has one cache-write price per model (the 5-minute one). Anthropic lists writes kept for an hour at
 * 2x the input price (platform.claude.com/docs/en/about-claude/pricing), so `cacheWrite1h` tokens are priced there.
 */
export function costOf(u, model, client) {
  const p = priceFor(model); if (!u || !p || p.input == null) return null;
  const cached = u.cached || 0; const fresh = client === 'codex' ? Math.max(0, (u.input || 0) - cached) : (u.input || 0);
  const write = u.cacheWrite || 0; const hour = String(p.id || '').startsWith('anthropic/') ? Math.min(u.cacheWrite1h || 0, write) : 0;
  const usd = (fresh * p.input + cached * (p.cacheRead ?? p.input) + (write - hour) * (p.cacheWrite ?? p.input) + hour * 2 * p.input + (u.output || 0) * (p.output ?? 0)) / 1e6;
  return +usd.toFixed(4);
}
/** All tokens processed. Codex/OpenAI input already includes cached tokens; Claude's does not. */
export const tokensOf = (u, client) => (u ? (u.input || 0) + (client === 'codex' ? 0 : (u.cached || 0)) + (u.cacheWrite || 0) + (u.output || 0) : 0);
/**
 * Cost of usage records, each at its own model's list price (a session can switch models; Claude Code also writes
 * '<synthetic>' records that carry no tokens). Null when any record that carries tokens has no price: a partly
 * priced total would read as the whole.
 */
export function eventsCost(events, model, client) {
  let usd = 0, any = false;
  for (const u of events) { if (!tokensOf(u, client)) continue; const c = costOf(u, u.model && u.model !== '<synthetic>' ? u.model : model, client); if (c == null) return null; usd += c; any = true; }
  return any || events.length ? +usd.toFixed(4) : null; // records that carry no tokens cost nothing
}
/** A session's cost: per record where records name their model (Claude Code, Gemini), else the client's own total. */
export const sessionCost = (s, client) => ((s.usageEvents || []).some((u) => u.model) ? eventsCost(s.usageEvents, s.model, client) : costOf(s.usage, s.model, client));
/** Cost and tokens of the usage records that fall inside some event spans. */
export function spanCost(usageEvents, spans, model, client) {
  const inside = usageEvents.filter((u) => spans.some(([a, b]) => u.i >= a && u.i <= b + 1));
  if (!inside.length) return null;
  const sum = inside.reduce((a, u) => ({ input: a.input + (u.input || 0), cached: a.cached + (u.cached || 0), cacheWrite: a.cacheWrite + (u.cacheWrite || 0), cacheWrite1h: a.cacheWrite1h + (u.cacheWrite1h || 0), output: a.output + (u.output || 0) }), { input: 0, cached: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0 });
  return { tokens: tokensOf(sum, client), usd: eventsCost(inside, model, client) };
}
