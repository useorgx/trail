// `trail feedback [message]`: a prefilled GitHub issue. Trail sends nothing; the person submits it in the browser.
// The body carries the message plus versions, platform and client ids. No paths, no project names.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { CLIENTS } from './clients.mjs';

export const ISSUES = 'https://github.com/useorgx/trail/issues/new';
export const trailVersion = () => JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** @param {string} message  @param {{clients?:string[]}} o  client ids found on this machine */
export function feedbackUrl(message = '', { clients = [] } = {}) {
  const msg = String(message).replace(/\s+/g, ' ').trim();
  const ids = [...new Set(clients)].filter((c) => CLIENTS[c]).sort();
  const env = `trail ${trailVersion()} · node ${process.version} · ${process.platform} ${process.arch}\nclients detected: ${ids.join(', ') || 'none'}`;
  const body = `${msg || 'What happened:\n\nWhat you expected:'}\n\n---\n${env}`;
  return `${ISSUES}?title=${encodeURIComponent(`Feedback: ${msg.slice(0, 60)}`)}&body=${encodeURIComponent(body)}`;
}

export function openUrl(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url.replace(/&/g, '^&')]] : ['xdg-open', [url]];
  try { execFile(cmd, args, () => {}).on('error', () => {}); } catch {}
}
