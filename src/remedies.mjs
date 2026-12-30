// What to do about a failure that has no named fix. Two sources, both on this machine and neither a guess:
//   cause   — the error states its own cause ("command not found: timeout"), so the rule can name it and the way round it
//   worked  — in separate sessions, the same different command worked right after the failure
// When neither says anything, the rule says so and asks for the cause, instead of passing advice off as a fix.

/** Bump to read transcripts once more when this file starts collecting something new from them. */
export const REMEDY_READ = 1;

const SHELL = /^(bash|shell|sh|exec|exec_command|run_shell_command|run_terminal_cmd|execute)$/i;
const tick = (s) => `\`${String(s).replace(/`/g, "'")}\``;
const clean = (s) => String(s || '').replace(/`/g, "'").replace(/\s+/g, ' ').trim();

/**
 * A command reduced to its reusable shape: no paths, quoted text, addresses, ids or variables, so it can be compared
 * across sessions and written into a file other people read. Null when it is not one simple command.
 */
export function shape(command, cut = 240) {
  let c = String(command || '').trim();
  if (!c || c.length >= cut) return null; // the reader cuts long commands: a cut one could mean something else
  c = c.replace(/^(cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*)+/, '').replace(/\s+2>&1/g, '').replace(/\s*\|\s*(head|tail)(\s+-[\w-]+(\s+\d+)?)*\s*$/, '').replace(/^(\w+=("[^"]*"|'[^']*'|\S*)\s+)+/, '').trim();
  const bare = c.replace(/"[^"]*"|'[^']*'/g, '"…"');
  if (!bare || /[;&|<>`\n]|\$\(/.test(bare)) return null;
  const out = bare.split(/\s+/).map((t) => {
    if (t.includes('…')) return '"…"';
    if (/:\/\//.test(t)) return '<url>';
    if (/@.+\.\w+$/.test(t) && !t.startsWith('@')) return '<address>';
    if (/^\$|=/.test(t)) return t.startsWith('--') ? `${t.split('=')[0]}=…` : '<value>';
    if (/^\d+(\.\d+)?[smh]?$/.test(t)) return '<n>';
    if (/^@[\w.-]+\/[\w.-]+$/.test(t)) return t;
    if (/[/\\~]/.test(t)) return '<path>';
    if (/^[0-9a-f]{7,}$/i.test(t) || t.length > 32) return '<id>';
    if (/^[\w-]+\.\w{1,5}$/.test(t)) return '<file>';
    return t;
  }).join(' ');
  return out.length <= 90 && /^[a-z]/i.test(out) ? out : null;
}

// Getting past a failure is not the same as fixing it. A shortcut that skips a safeguard is never offered as the way to do it.
const UNSAFE = /(^|\s)(sudo|rm|kill|killall|pkill|chmod|chown)\b|\s(-f|--force\S*|--no-verify|--hard|--yes|-y|--skip\S*|--ignore\S*|--no-check\S*|--legacy-peer-deps|--break-system-packages|--passWithNoTests|--allow\S*|--dangerously\S*|--insecure|-k|--no-gpg-sign|--admin|--delete|-D)(=\S+)?(?=\s|$)/;
const words = (s) => new Set(s.split(' ').filter((t) => /^[\w@]/.test(t) && !/^(npx|run|exec)$/.test(t)));
/** Same job, said differently: most of the shorter command's own words appear in the other one. */
function alike(a, b) {
  const x = words(a), y = words(b); const small = Math.min(x.size, y.size); if (!small) return false;
  const both = [...x].filter((t) => y.has(t)).length;
  return both > small / 2;
}

// A failing test or type check is about the code. A different command passing next says nothing about how to run it,
// so for checks only errors about the call itself count.
const ABOUT_THE_CALL = /not found|missing script|unknown (option|command|argument)|unrecognized|unexpected argument|illegal option|invalid option|no matches found|no such file/i;

/** The same call again, whatever paths or values it was given. */
export const sameCall = (a, b) => a === b || (shape(a) != null && shape(a) === shape(b));

/** @returns {{from:string,to:string}|null} what this successful call did differently from an earlier failed one. */
export function workedNext(failed, ok) {
  if (failed.tool !== ok.tool || !SHELL.test(ok.tool) || failed.lane !== ok.lane) return null;
  if (failed.lane === 'check' && !ABOUT_THE_CALL.test(failed.errText || '')) return null;
  const from = shape(failed.target), to = shape(ok.target);
  return from && to && from !== to && !UNSAFE.test(to) && alike(from, to) ? { from, to } : null;
}

const NAME = '([\\w@][\\w.+:@/-]{0,39})';
const WAY_ROUND = {
  timeout: "macOS does not include it: leave it off and use the tool call's own time limit",
  python: 'Use `python3`', pip: 'Use `python3 -m pip` inside a virtual environment',
};
/**
 * Errors that state their own cause. `re` finds it, group 1 is the name it gives. `rule(name, cmd)`: name is null when
 * sessions disagree on it; cmd is the program that was called. `alt` is false when the rule already is the way to do it.
 */
export const CAUSES = [
  { id: 'command-not-found', re: new RegExp(`command not found: ${NAME}|(?:^|: )${NAME}: command not found\\b(?!:)|\\bsh: (?:line )?\\d+: ${NAME}: not found\\b`),
    rule: (n) => (n ? `${tick(n)} is not installed on this machine.` : 'Some common commands are not installed on this machine.'),
    without: (n) => (WAY_ROUND[n] ? `${WAY_ROUND[n]}.` : `Check with \`command -v ${n || '<name>'}\` and use another tool, or ask the person to install it.`) },
  { id: 'missing-script', re: new RegExp(`Missing script:? ["']?${NAME}`, 'i'),
    rule: (n) => (n ? `package.json here has no ${tick(n)} script.` : 'Script names are not the usual ones here.'), without: () => 'Read the scripts in package.json before running one, and check you are in the right package folder.' },
  { id: 'unknown-option', re: /(?:unknown (?:option|argument)|unrecognized (?:option|arguments?)|unexpected argument|(?:illegal|invalid) option)[\s:'"`]*(?:-- )?(--?[\w-]+|\w\b)/i,
    rule: (n, cmd) => `${cmd ? tick(cmd) : 'A command'} here does not accept ${n ? tick(n.startsWith('-') ? n : `-${n}`) : 'some options agents expect'}.`, without: (n, cmd) => `Check ${cmd ? `\`${cmd} --help\`` : 'its --help'} for the option this version has.` },
  { id: 'python-module', re: /No module named ['"]?([\w.]{1,40})/,
    rule: (n) => `Python here cannot import ${n ? tick(n) : 'some of the project’s packages'}.`, without: () => 'Use the project’s virtual environment, or install its requirements there, before debugging the code.' },
  { id: 'pip-managed', re: /externally-managed-environment/, alt: false,
    rule: () => 'The system Python refuses `pip install`. Create a virtual environment (`python3 -m venv .venv`) and install there.' },
  { id: 'not-a-repo', re: /not a git repository/i, alt: false,
    rule: () => 'Git commands have been run outside the repository. Check the folder first, or use `git -C <repo folder>`.' },
  { id: 'push-rejected', re: /non-fast-forward|fetch first|tip of your current branch is behind/i, alt: false,
    rule: () => 'The remote branch often has commits you do not. Run `git fetch` and bring them in before pushing. Do not force-push.' },
  { id: 'git-lock', re: /index\.lock/, alt: false,
    rule: () => 'Another git process can hold the lock here. Run git commands one at a time and wait for the other to finish. Do not delete index.lock while git is running.' },
  { id: 'unknown-ref', re: /unknown revision|pathspec .{1,80} did not match|couldn'?t find remote ref/i,
    rule: () => 'Branches and files named from memory are often missing in this checkout.', without: () => 'Run `git fetch origin <branch>` and `git branch -a`, or list the files, before using the name.' },
  { id: 'glob', re: /zsh(:\d+)?: no matches found:/i, alt: false,
    rule: () => 'This shell is zsh: it fails on an unquoted `*`, `?` or `[ ]` that matches no file. Put quotes around those arguments.' },
  { id: 'bsd-sed', re: /\bsed: \d+: /, alt: false,
    rule: () => 'This machine has the BSD `sed`: write `sed -i \'\' …` to edit in place, and avoid GNU-only syntax.' },
  { id: 'npm-peer', re: /\bERESOLVE\b/, alt: false,
    rule: () => 'npm cannot resolve the dependencies here. Use the package manager the lockfile belongs to, and fix the version conflict. Do not pass --force or --legacy-peer-deps.' },
  { id: 'node-version', re: /Unsupported engine|EBADENGINE|requires (a )?node(\.js)? version/i, alt: false,
    rule: () => 'This project needs a different Node version. Switch to the one in .nvmrc or package.json `engines` first.' },
  { id: 'service-down', re: /ECONNREFUSED|connection refused|failed to connect to/i,
    rule: (n, cmd) => `${cmd ? `${tick(cmd)} fails here when the service it needs cannot be reached.` : 'The service this needs often cannot be reached.'}`, without: () => 'Check that it is up and at the right address before calling it, and start it if you may.' },
  { id: 'too-slow', re: /command timed out/i,
    rule: (n, cmd) => `${cmd ? tick(cmd) : 'This command'} can run longer than one tool call allows here.`, without: () => 'Run it in the background and read its output, or run a smaller part of it.' },
  { id: 'rate-limit', re: /rate limit|too many requests|(http|status|error|code):? 429\b/i, alt: false,
    rule: (n, cmd) => `${cmd ? tick(cmd) : 'This service'} hits a rate limit here. Make fewer, larger requests, and wait for the time it gives before trying again.` },
  { id: 'schema', re: /(?:relation|column) ["']?[\w.]+["']? does not exist/i,
    rule: () => 'The table or column is not in the database this reaches.', without: () => 'Look up the schema, and check that migrations have run, before writing the query.' },
  { id: 'no-file', re: /no such file or directory/i,
    rule: (n, cmd) => `${cmd ? tick(cmd) : 'This'} is called here with files that are not there.`, without: () => 'Check the working directory and list the folder before using a path.' },
];

const majority = (counts, total) => { const [top] = [...counts].sort((a, b) => b[1] - a[1]); return top && top[1] > total / 2 ? top[0] : null; };
const tally = (xs) => { const m = new Map(); for (const x of xs) if (x) m.set(x, (m.get(x) || 0) + 1); return m; };

/**
 * @param {string} sig the wall's signature
 * @param {{sample?:string,target?:string,worked?:{from:string,to:string}[]}[]} seen one entry per session
 * @returns {{basis:'cause'|'worked'|'unknown', rule:string, cause?:string, instead?:string}}
 */
export function remedyFor(sig, seen = []) {
  // `sample` should be the line that carries the error: the text around it can hold warnings about something else.
  const what = clean(sig); const samples = seen.map((x) => x.sample).filter(Boolean); if (!samples.length) samples.push(what.replace(/^[^:]+: /, ''));
  const shell = SHELL.test(what.split(':')[0]);
  // The store keeps the first 120 characters of a command: a longer one is not whole.
  const from = majority(tally(seen.map((x) => (shell ? shape(x.target, 120) : null))), seen.length);
  const cmd = from && /^[\w.@/-]+$/.test(from.split(' ')[0]) ? from.split(' ')[0] : null;
  // Another command counts once two sessions got through with the same one, and most sessions that got through agree.
  const through = seen.map((x) => [...new Set((x.worked || []).map((w) => w.to))]).filter((x) => x.length);
  const best = [...tally(through.flat())].sort((a, b) => b[1] - a[1])[0];
  const instead = best && best[1] >= 2 && best[1] > through.length / 2 ? best[0] : null;
  const cause = CAUSES.find((c) => samples.filter((x) => c.re.test(x)).length > samples.length / 2);
  if (cause) {
    const names = new Set(samples.map((x) => { const m = x.match(cause.re); return m && (m.slice(1).find(Boolean) || null); }));
    const name = names.size === 1 ? [...names][0] : null; const alt = cause.alt === false ? null : instead;
    return { basis: 'cause', cause: cause.id, ...(alt ? { instead: alt } : {}), rule: [cause.rule(name, cmd), alt ? `This worked instead: ${tick(alt)}.` : cause.without?.(name, cmd)].filter(Boolean).join(' ') };
  }
  if (instead) {
    const rule = (who) => `${who} fails here with ${tick(what)}. This worked instead: ${tick(instead)}.`;
    const full = rule(from ? tick(from) : 'A command'); // OrgX keeps rules up to 240 characters: the way round must not be what gets cut
    if (full.length <= 240) return { basis: 'worked', instead, rule: full };
    const short = (err) => `A command fails here with ${tick(err)}. This worked instead: ${tick(instead)}.`;
    return { basis: 'worked', instead, rule: short(what.length + short('').length <= 240 ? what : `${what.slice(0, 239 - short('').length)}…`) };
  }
  return { basis: 'unknown', rule: `Repeated failure with no known fix: ${tick(what)}${from ? `, from ${tick(from)}` : ''}. Do not run the same call again unchanged. Find the cause, then replace this line with what fixed it.` };
}

/** What versions before 0.12 wrote for every one of these. Kept so a rule saved in OrgX then can still be removed. */
export const oldRule = (sig) => `Known failure, seen in earlier sessions: \`${String(sig).replace(/`/g, "'")}\`. If you hit it, stop and change approach instead of retrying the same call.`;
