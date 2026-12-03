// Refresh src/prices.json from OpenRouter's public model list (list prices, USD per million tokens). trail uses it
// offline to turn token counts into estimated cost; a model not in the list shows tokens and no price.
// Models OpenRouter no longer lists keep their last listed price, marked with the date it was last seen, because
// old sessions still ran on them. Nothing is ever estimated or extrapolated here.
import fs from 'node:fs';
const FILE = new URL('../src/prices.json', import.meta.url); const URL_ = 'https://openrouter.ai/api/v1/models';
let prev = { models: {} }; try { prev = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
const res = await fetch(URL_); const { data } = await res.json();
const per1M = (x) => (x == null || x === '' ? null : +(Number(x) * 1e6).toFixed(4));
const models = {};
for (const m of data) {
  if (m.id.includes(':') || m.id.startsWith('~')) continue; // batch variants and aliases
  const key = m.id.split('/').pop().toLowerCase().replace(/\./g, '-');
  models[key] = { id: m.id, input: per1M(m.pricing?.prompt), output: per1M(m.pricing?.completion), cacheRead: per1M(m.pricing?.input_cache_read), cacheWrite: per1M(m.pricing?.input_cache_write) };
}
let kept = 0; for (const [k, m] of Object.entries(prev.models)) if (!models[k]) { models[k] = { ...m, lastListed: m.lastListed || prev.fetched }; kept++; }
fs.writeFileSync(FILE, JSON.stringify({ source: 'OpenRouter list prices (openrouter.ai/api/v1/models)', url: URL_, fetched: new Date().toISOString().slice(0, 10), unit: 'USD per 1M tokens', models }));
console.log(`${Object.keys(models).length} models priced (${kept} no longer listed, kept at their last listed price)`);
