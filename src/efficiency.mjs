// `trail efficiency [--spend <usd>]`: one screen on where the money went. Every dollar is an estimate at list prices
// over the sessions Trail could price, and says so. A total supplied with --spend is the person's own figure: Trail
// never spreads its detour share over dollars it did not price. Local only.
import { loadSessions, loadAdoptions } from './store.mjs';
import { readCorpus } from './marks.mjs';
import { coverage, PRICE_SOURCE } from './cost.mjs';

const usd = (x) => `$${Math.round(x).toLocaleString('en-US')}`;
const pct = (a, b) => (b > 0 ? `${((100 * a) / b).toFixed(a / b < 0.1 ? 1 : 0)}%` : null);

/** "$1,234.50", "1234", "1,234" -> a positive number, else null. */
export function parseSpend(v) { if (v == null || v === true) return null; const x = Number(String(v).replace(/[$,\s]/g, '')); return Number.isFinite(x) && x > 0 ? x : null; }

/**
 * What an adopted rule saved since adoption, when it can be measured: a like-for-like before and after with at least
 * 5 sessions on each side (same client and permission mode), a lower hit rate after, and a priced cost per hit.
 * Saved = (hit rate before - hit rate after) x comparable sessions since x average detour cost of a session that hit it.
 */
export function savedByRules(K) {
  const rows = []; let adopted = 0;
  for (const w of [...K.walls, ...(K.marked || [])]) {
    const e = w.adopted; if (!e) continue; adopted++;
    if (e.confounded || !e.enough || !(e.afterRate < e.beforeRate) || !(w.detourUsd > 0) || !w.sessions) continue;
    const avoided = (e.beforeRate - e.afterRate) * e.after.sessions; const perHit = w.detourUsd / w.sessions;
    rows.push({ name: w.name, sessions_avoided: +avoided.toFixed(1), usd: +(avoided * perHit).toFixed(2) });
  }
  return { adopted, measured: rows, usd: +rows.reduce((a, r) => a + r.usd, 0).toFixed(2) };
}

export function efficiencyData({ spend = null, sessions = loadSessions(), K = readCorpus(sessions), adoptions = loadAdoptions() } = {}) {
  const T = K.tot; if (!T.sessions) return null;
  const unlisted = Object.values(T.unpricedModels).reduce((a, n) => a + n, 0);
  const d = {
    sessions: T.sessions, priced_sessions: T.pricedSessions, no_token_sessions: T.noTokenSessions, unlisted_model_sessions: unlisted, price_source: PRICE_SOURCE,
    priced_usd: T.pricedSessions ? +T.costUsd.toFixed(2) : null, detour_usd: T.pricedSessions ? +T.detourUsd.toFixed(2) : null,
    detour_share: T.pricedSessions && T.costUsd > 0 ? +(T.detourUsd / T.costUsd).toFixed(4) : null,
    walls_usd: +K.walls.reduce((a, w) => a + (w.detourUsd || 0), 0).toFixed(2),
    top_walls: K.walls.filter((w) => w.detourUsd >= 0.01).sort((a, b) => b.detourUsd - a.detourUsd).slice(0, 3).map((w) => ({ name: w.name, sessions: w.sessions, usd: +w.detourUsd.toFixed(2) })),
    rules: { ...savedByRules(K), adopted: new Set(adoptions.map((a) => a.sig)).size },
    marked: (K.marked || []).length,
  };
  if (spend != null) d.your_spend = { usd: spend, priced_by_trail_usd: d.priced_usd, unpriced_usd: d.priced_usd != null ? +Math.max(0, spend - d.priced_usd).toFixed(2) : null };
  return d;
}

export function efficiencyText(d, C = { b: '', r: '', dim: '', mid: '', lime: '', coral: '', teal: '', ink: '' }) {
  if (!d) return '  Nothing has been read yet, so there is nothing to price. Run `trail` to read your agent history, or `trail --demo` to see a made-up one.';
  const L = [`  ${C.b}orgx trail efficiency${C.r}  ${C.dim}estimates at list prices (${d.price_source}); your plan may bill differently${C.r}`, ''];
  const cov = coverage(d.priced_sessions, d.sessions);
  if (d.priced_usd == null) {
    L.push(`  ${C.b}No session could be priced${C.r} (${cov}).`, `  ${C.mid}Trail prices a session only when its log carries token counts and its model has a list price.${C.r}`);
    if (d.your_spend) L.push('', `  ${C.b}${usd(d.your_spend.usd)}${C.r} your figure. Trail priced none of it, so it has no detour share to apply.`);
    return L.join('\n');
  }
  L.push(`  ${C.b}${usd(d.priced_usd).padStart(9)}${C.r}  estimated spend Trail could price  ${C.dim}${cov}${C.r}`);
  const why = [d.no_token_sessions ? `${d.no_token_sessions.toLocaleString('en-US')} sessions carry no token counts` : '', d.unlisted_model_sessions ? `${d.unlisted_model_sessions.toLocaleString('en-US')} ran on a model with no list price` : ''].filter(Boolean);
  if (why.length) L.push(`  ${' '.repeat(9)}  ${C.dim}not priced: ${why.join(', ')}${C.r}`);
  L.push(`  ${C.coral}${C.b}${usd(d.detour_usd).padStart(9)}${C.r}  went to recoveries and repeated failures${d.detour_share != null ? `  ${C.dim}${pct(d.detour_usd, d.priced_usd)} of the priced spend${C.r}` : ''}`);
  if (d.your_spend) {
    const y = d.your_spend; L.push('', `  ${C.b}${usd(y.usd).padStart(9)}${C.r}  your figure (the total you gave with --spend; Trail did not measure it)`);
    if (y.usd >= d.priced_usd) L.push(`  ${' '.repeat(9)}  Trail priced ${usd(d.priced_usd)} of it. The ${pct(d.detour_usd, d.priced_usd)} detour share is measured on that part only: ${usd(d.detour_usd)}.`, `  ${' '.repeat(9)}  The other ${usd(y.unpriced_usd)} is not priced by Trail, and no share is applied to it.`);
    else L.push(`  ${' '.repeat(9)}  That is less than the ${usd(d.priced_usd)} Trail estimates at list prices; plans and discounts bill below list.`, `  ${' '.repeat(9)}  The ${pct(d.detour_usd, d.priced_usd)} detour share is measured on Trail's estimate only and is not applied to your figure.`);
  }
  L.push('', `  ${C.dim}top walls by the cost of the detours they caused${C.r}`);
  if (d.top_walls.length) for (const w of d.top_walls) L.push(`  ${usd(w.usd).padStart(9)}  ${w.name}  ${C.dim}${w.sessions.toLocaleString('en-US')} sessions${C.r}`);
  else L.push(`  ${' '.repeat(9)}  ${C.mid}no wall has a priced detour yet${C.r}`);
  // A session's detour cost is split evenly across the failures in it; most failures are one-offs, not walls.
  if (d.top_walls.length && d.detour_usd - d.walls_usd >= 1) L.push(`  ${' '.repeat(9)}  ${C.dim}walls account for ${usd(d.walls_usd)} of the ${usd(d.detour_usd)}; the rest came from failures that are not walls (seen in fewer than 3 sessions)${C.r}`);
  L.push('');
  if (!d.rules.adopted) L.push(`  ${C.dim}adopted rules${C.r}  none yet. ${C.lime}trail walls${C.r} lists the fixes.`);
  else if (d.rules.measured.length) { L.push(`  ${C.teal}${C.b}${usd(d.rules.usd).padStart(9)}${C.r}  estimated saved by ${d.rules.measured.length} of ${d.rules.adopted} adopted rules since adoption`); for (const r of d.rules.measured) L.push(`  ${usd(r.usd).padStart(9)}  ${r.name}  ${C.dim}about ${r.sessions_avoided} fewer sessions hit it${C.r}`); L.push(`  ${' '.repeat(9)}  ${C.dim}hit rate before minus after, times sessions since, times the average detour cost of a hit${C.r}`); }
  else L.push(`  ${C.dim}adopted rules${C.r}  ${d.rules.adopted} adopted; savings not measurable yet. A rule needs 5 comparable sessions before and after`, `  ${' '.repeat(13)}  (same client and permission mode), a lower hit rate after, and priced detours.`);
  if (d.marked) L.push(`  ${C.dim}${d.marked} wall${d.marked === 1 ? '' : 's'} you marked expected or wrong are left out of the wall list (trail mark --list).${C.r}`);
  return L.join('\n');
}
