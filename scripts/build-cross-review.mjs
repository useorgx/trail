// The cross-review plugin is installed as a folder, without npm, so it carries its own copy of the few files it runs.
// `node scripts/build-cross-review.mjs` refreshes the copy; test/cross-review.test.mjs fails when it is stale.
import fs from 'node:fs';
export const FILES = ['pair.mjs', 'paths.mjs', 'redact.mjs', 'secret-rules.json'];
export const from = (f) => new URL(`../src/${f}`, import.meta.url);
export const to = (f) => new URL(`../plugins/cross-review/scripts/lib/${f}`, import.meta.url);
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) { fs.mkdirSync(to('.'), { recursive: true }); for (const f of FILES) fs.copyFileSync(from(f), to(f)); }
