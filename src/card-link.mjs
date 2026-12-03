// The share link for `trail card`. The link IS the card: the counts travel inside the URL, deflated and base64url'd.
// Nothing is uploaded and nothing is stored; useorgx.com renders the page from the URL alone.
// Contract "trail card link v1": every field is a count, a percentage or an id from a fixed list. No free text.
import zlib from 'node:zlib';
import { CLIENTS } from './clients.mjs';
import { wallById } from './walls.mjs';

export const LINK_MAX = 1800; // characters of <data>; art rows are dropped from the oldest until it fits
const ART_ROWS = 18, ART_COLS = 64;
const int = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(x) || 0)));
const encode = (payload) => zlib.deflateRawSync(Buffer.from(JSON.stringify(payload))).toString('base64url');
export const shareBase = () => (process.env.TRAIL_SHARE_BASE || 'https://useorgx.com').replace(/\/+$/, '');

/** The v1 payload for a card (see cardData in card.mjs for the raw fields). */
export function cardPayload(d, { art = true } = {}) {
  const p = {
    v: 1,
    d: [int(d.days[0], 0, 1e6), int(d.days[1], 0, 1e6)],
    c: d.clients.filter((c) => CLIENTS[c]).slice(0, 8),
    s: int(d.sessions, 1, 1e9), t: int(d.threads, 1, 1e9), k: int(d.relearn, 0, 1e12),
    o: int(d.outcome * 100, 0, 100), h: int(d.checked * 100, 0, 100),
    p: int(d.profile.index, 0, 4), m: int(d.profile.median, 0, 999),
  };
  if (d.wall?.id && wallById(d.wall.id)) p.w = [d.wall.id, int(d.wall.sessions, 0, 1e9)];
  if (d.cost?.priced > 0) p.u = [int(d.cost.usd, 0, 1e12), int(d.cost.detour, 0, 1e12), int(d.cost.priced, 1, 1e9)];
  p.a = !art ? [] : d.rows.slice(-ART_ROWS).map((m) => String(m).slice(-ART_COLS).replace(/[^prchsdXD]/g, 'p'));
  return p;
}

/**
 * @returns {string} https://useorgx.com/trail/card/<data>, with <data> at most LINK_MAX characters.
 * `art: false` leaves the art rows out ("a": []) for a link a few hundred characters long. `max` is for tests.
 */
export function cardLink(d, { art = true, max = LINK_MAX } = {}) {
  const p = cardPayload(d, { art }); let data = encode(p);
  while (data.length > max && p.a.length) { p.a.shift(); data = encode(p); }
  if (data.length > max) throw new Error('trail card: the link payload does not fit.');
  return `${shareBase()}/trail/card/${data}`;
}

/** Tests only: the payload inside a link, inflated with the same 16 KB cap the server uses. */
export function decodeCardLink(link) {
  const data = String(link).split('/trail/card/')[1] || '';
  return JSON.parse(zlib.inflateRawSync(Buffer.from(data, 'base64url'), { maxOutputLength: 16384 }).toString('utf8'));
}

/** X post intent with the share text and the link prefilled. Opening it posts nothing until the person does. */
export const postIntent = (text, link) => `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`;
