# orgx trail

See what your coding agents actually did, stop them repeating the same failures, and prove the fix worked.

For developers and teams using coding agents, Trail turns local session history into threads of work, repeated failures ("walls"), and reviewable fixes. It reads Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode and Factory Droid history. You choose which fixes to write into agent instructions.

## UI preview

![Trail browser ledger showing five synthetic project timelines, outcome and verification counts, and repeated failures with suggested fixes](docs/images/ledger-demo.png)

Captured from the current browser ledger with the shipped demo's 48 made-up sessions; these are example results ([capture details](docs/images/preview-provenance.md)). [Try the live terminal demo](#quickstart), or [open the local browser UI](#example-find-a-repeated-failure). Trail serves the browser UI on your machine; there is no hosted Trail explorer. GitHub displays this screenshot, not a running app.

## Quickstart

Requires **Node.js 22+**. Try it without an account, API key, or existing session history:

```bash
npx -y @useorgx/trail --demo
```

Use `1`–`5` to switch views and `q` to exit. The demo reads no local session history and removes its temporary data when you exit.

To analyze your own history, run `npx -y @useorgx/trail`. npx installs nothing, so wherever this page says `trail <command>`, type `npx -y @useorgx/trail <command>`, or run `npm install -g @useorgx/trail` once. It reads the supported clients' local history, shows the one repeated failure with a known fix that hit the most sessions, asks whether to add the rule that fixes it, then opens the terminal explorer; no model is needed. Uploads and paid analysis are separate, explicit actions. Each later run plays the work it already read again for up to about three seconds; any key skips it. Once a rule is in a file here, Trail offers to keep it in OrgX too, shows the exact sentence, and sends nothing without a yes.

## Share it

After a scan, make a card of your own numbers:

```bash
npx -y @useorgx/trail card
```

It writes an image and a local page, then prints a share link and a ready-to-post X link. The link is the card: the counts are packed into the URL itself, so nothing is uploaded and nothing is stored. It holds your date range, which clients you use, session and thread counts, the tool calls spent relearning walls, two percentages, your work profile, the id of your top named wall, an estimated spend at list prices when your sessions carry token counts, and the coloured rows of recent moves. It holds no project names, prompts, paths or titles. Anyone who opens the link can read those counts, and the page labels them as self-reported. `trail card --short` leaves the coloured rows out, for a link of about 220 characters. `trail card --json` prints both links, their lengths and the file paths for scripts.

Two numbers on the card are worth reading closely. "Changes checked" counts work where a test, typecheck, lint or build ran after the last change; shipping without one does not count. The dollar line is an estimate at list prices ([OpenRouter's public list](https://openrouter.ai/api/v1/models), dated in `src/prices.json`) and always says how many sessions it covers, such as "priced 1,131 of 2,182 sessions". Sessions whose logs carry no token counts, or whose model has no list price, are left out and never estimated. Claude Code subagent tokens count toward their session, including workflow subagents. Cache writes kept for an hour are priced at Anthropic's listed rate for them (2x the input price). Codex sessions are read from compressed rollouts (`.jsonl.zst`, Node 22.15 or later) and from `~/.codex/archived_sessions`, and each is priced from how far its own running token total moved, so a forked or resumed session does not count its parent's tokens again.

Something wrong or missing? `npx -y @useorgx/trail feedback "what happened"` opens a prefilled GitHub issue with your message, the Trail and Node versions, your platform and which clients were found. Trail sends nothing; you submit the issue yourself.

## Everyday commands

These read local files and send nothing.

```bash
npx -y @useorgx/trail last                # the most recent session only
npx -y @useorgx/trail receipt --pr --copy # a block for your pull request description
npx -y @useorgx/trail efficiency          # where the estimated spend went
npx -y @useorgx/trail mark <id> expected  # tell Trail a wall is not a problem
```

**`trail last`** reads only the newest session across every supported client, so it answers in about a second on a large history. It prints what the session was, how it ended, and the first step where it started repeating a failure: a named wall hit a second time, the same error again, or the same failing call run again. A failure that comes back after the agent edited a file counts as iteration, not a repeat. When the wall has a named fix, the line under it is the `trail adopt <id>` command. When nothing repeated, it says "no repeated failure in the last session". `--json` prints the same facts for scripts.

**`trail receipt --pr`** prints a collapsible `<details>` block for a pull request description, counted from the agent sessions in the current repository and branch: checks attempted (test, typecheck, lint and build runs), checks passed, known walls avoided because of an adopted rule, and walls hit. It holds counts and named-wall names only, with no prompts, paths, code, project names or branch names. A wall counts as avoided only when it was hit in this repository before the rule was adopted and the sessions ran in the same client and permission mode as those earlier hits. A line whose number cannot be counted is left out, not printed as 0: sessions read by an older version carry no check counts and no branch, in which case the block covers the most recent session in the repository and says so. It reads new work first (`--no-scan` skips that), `--sessions N` widens it, and `--copy` puts the block on the clipboard. `trail receipts` (plural) is the separate list of Agent Work Receipts and is unchanged.

**`trail efficiency`** is one screen: the estimated spend Trail could price with its coverage ("priced 1,131 of 2,182 sessions"), the share of it that went to recoveries and repeated failures, the three walls with the highest detour cost, and what adopted rules saved since adoption when that can be measured (a like-for-like before and after with at least 5 sessions on each side). `--spend <usd>` adds a total from another tool. It is labelled "your figure", Trail says how much of it Trail priced, and the detour share is applied to the priced part only, never to the rest.

**`trail mark <wall-id|finding> <real|expected|wrong|missing-context> [note]`** records your verdict on a wall, or on a scan's closing finding (`unchecked`, `backtracks`). It is kept in `~/.orgx/trail/marks.json` and applied at once: walls marked `expected` or `wrong` leave the headline counts, the card, `trail walls` and the "next" block, and stay listed on a "marked" line. `real` and `missing-context` are recorded and change no count. `trail mark --list` shows every mark and `trail mark <id> --clear` removes one.

Each scan result now opens with a **ratchet line**: how many adopted rules held with no recurrence since adoption, how many recurred, and how many walls are new since the last run. A rule is reported as held only on a like-for-like comparison. When the client or permission mode changed around it, it is listed as not judged. The first run has no earlier run to compare with, so it prints no new-wall count. When one of your walls matches a named fix, the "next" block offers `trail adopt <id>` with the rule it would write. A default scan stays offline, so no adopter count is shown there.

## One agent writes, the other reviews

Let Claude Code write and Codex review, or the other way round, without copying anything between them:

```bash
npm install -g @useorgx/trail
cd your-repository
trail pair on --model gpt-6.3-astra   # Claude Code writes, Codex reviews
trail pair on --writer codex          # Codex writes, Claude Code reviews
```

When the writer says it is finished, the other program gets your own words and everything that changed since you asked, new files and commits included. It reads the repository but cannot edit it. A problem goes straight back to the writer, which checks it, fixes it or says why it is wrong, and is reviewed once more. You are told how it ended.

- **It always ends.** At most 2 reviews each time you ask for something (`--rounds 1` to `5`). Anything still open after that is listed for you.
- **It never pretends.** If the reviewer is signed out, out of quota or too slow, the writer carries on and you see "NOT reviewed" with the reason. That change is included in the next review.
- **It uses what you already have.** Both programs are your own, with your own plan or key. Every review counts toward the reviewer's limits. Leave `--model` out to use that program's default.
- **It is off everywhere else.** The two hooks sit in your Claude Code or Codex settings but act only in repositories where you ran `trail pair on`. `trail pair off` removes them with the last one. Codex asks you to trust new hooks once: type `/hooks`.

`trail pair review` runs one review by hand for work from any agent: `--base main` compares with a branch, `--ask "..."` says what was wanted, `--reviewer claude` swaps the reviewer. It exits 1 when there is something to fix. `trail pair` shows the counts, and `trail receipt --pr` adds them to your pull request.

It works on macOS and Linux. Two sessions editing the same checkout see each other's changes, so give each its own worktree. If you only need Claude Code to call Codex, OpenAI's own [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc) does that too, and Sendbird's [plugin for Codex](https://github.com/sendbird/cc-plugin-codex) does the reverse.

## Example: find a repeated failure

In a repository with local coding-agent history:

```bash
npx -y @useorgx/trail scan
npx -y @useorgx/trail walls --json
npx -y @useorgx/trail open
```

Open the tokenized localhost URL printed by `open`. Expand a wall to inspect its sample and suggested fix; search by project name to narrow the timeline. **Success:** a wall identifies the failure, how many separate sessions hit it, and a rule you can review before adopting. If there are no walls, that is a valid result; try `--demo` to explore a populated example. Press Ctrl-C to stop the browser server.

## Docs and troubleshooting

- `npx -y @useorgx/trail --help` lists commands and flags; the [command table](#what-you-can-do) explains the workflows.
- Empty view: run `scan` first and check that a supported client's local history exists. The demo works on a clean machine; Windsurf history is encrypted and is not read.
- Browser access: use the full URL printed by `open`, including its per-launch token. A bare localhost URL is rejected. Use `open --port 4748` if the default port is occupied.
- Data location and upload boundaries: see [Privacy](#privacy), [Data](#data), and `trail privacy`. `TRAIL_HOME` selects a separate local store; it does not change where client histories are discovered during a scan.
- Package verification and attribution: [Verify this package](#verify-this-package), [LICENSE](LICENSE), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## For agents

Connect the shipped **read-only stdio MCP server** after the person has scanned the history they want you to use. For Claude Code:

```bash
claude mcp add trail -- npx -y @useorgx/trail mcp
```

Other MCP clients can use this command configuration:

```json
{
  "mcpServers": {
    "trail": {
      "command": "npx",
      "args": ["-y", "@useorgx/trail", "mcp"]
    }
  }
}
```

Local MCP needs no OrgX auth or model key. It reads the local Trail store under the process user's permissions; it does not scan client histories for you. Set `TRAIL_HOME` in your client's server environment if the person chose a separate store. Connecting an agent makes that store's results available to the agent and its model provider.

Discover the available schemas with `tools/list`; the shipped tools are `trail_summary`, `trail_walls`, `trail_check`, `trail_threads`, `trail_search`, `trail_receipt`, `trail_workstream`, and `trail_review`. Scope queries to a project and return the evidence behind a result:

```text
Before changing checkout-web, use trail_walls with project="checkout-web".
Search past work with trail_search query="repo:checkout-web outcome:blocked".
Open a returned ID with trail_receipt and cite its checks and unmet criteria.
Before a shell call, use trail_check with the actual tool and command.
```

Verify connection with `trail_summary`, then inspect a returned receipt rather than treating an inferred outcome as proof. An empty summary usually means this store has not been scanned. MCP does not adopt fixes, upload history, buy credits, or approve paid analysis; those are separate person-controlled CLI flows. After new local data is added, reconnect MCP to refresh its cached summary and walls.

## Costs and payment

Local scanning, the demo, browser UI, and MCP require no account or paid model. The software is [Apache-2.0 licensed](LICENSE). Optional `trail deepen` shows a quote before confirmation: use OrgX credits after `trail connect`, or your own OpenRouter key (`--key-file`); model charges are separate. See [OrgX plans](https://useorgx.com/pricing) and [the shipped Jev model's pricing](https://openrouter.ai/typesafe/jev-1.13). Purchases happen through those services' billing flows, not Trail MCP.

## What you can do

| | |
| --- | --- |
| `trail` | read new work, then open the explorer |
| `trail last` | the most recent session only: what it was, how it ended, and the first step where it started repeating a failure (`--json`) |
| `trail goals` | see each piece of work, its detours, how it ended, and where the agent changed course (`--json`) |
| `trail receipts` | one [Agent Work Receipt](https://github.com/useorgx/agent-work-receipt) (v0.2) per piece of work: what was asked, whether each acceptance criterion was met and on what evidence, what was delivered, what checked it (`<id>`, `--json`, `--export file`). Each receipt also carries the review layer (`extensions['org.orgx.review/v1']`): every criterion quoted from the person's words with the message it came from, four kinds of proof per criterion (reviewed, tested, shown, seen live), the episodes of the work with stable ids tied to commits, and which layers of the record exist. OrgX renders it as the Work Receipt Review |
| `trail workstreams` | pieces of work joined across sessions by a shared PR, branch, rarely touched files, a pasted id, or an explicit continuation; words alone never join (`<id>`, `--all`) |
| `trail search <q>` | search your receipts: ranked text plus exact filters such as `outcome:blocked type:fix repo:app pr:12 conf:<0.6 unmet:tests` |
| `trail review` / `trail label` | the questions about your own work only you can settle (did it get done, was a criterion met); answers win over every guess |
| `trail deepen` | get more reliable outcomes. With your approval, Jev (TypeSafe's decision model) reads each step and piece of work. Trail marks an outcome corroborated when both reads agree at high confidence. The reads share Jev's step tags and are not independent; observed checks determine verification. Pay with OrgX credits after `trail connect`, or use your own OpenRouter key with `--key-file`. Trail shows a quote first and sends nothing until you confirm. |
| `trail walls` | find a wall: a failure your agents keep hitting in separate sessions. Each one shows its rule, or says that no fix is known yet (`--json` for agents). |
| `trail copy <id>` | copy a selected fix as a prompt, rule, or command |
| `trail adopt <id>` | write a selected fix into AGENTS.md / CLAUDE.md as a marked block (`trail unadopt <id>` removes it). The block's first line names the fix, its public page for a named fix, and the removal command. It carries no counts, because a number written into a file goes out of date |
| `trail adopt <id> --everywhere` | keep the rule in your OrgX workspace instead of a file, for the AI apps you connect to OrgX. Shows the sentence, asks, and sends only that. `trail unadopt <id> --everywhere` takes it out. Needs `trail connect` |
| `trail mark <id> <verdict>` | your verdict on a wall or finding: `real`, `expected`, `wrong` or `missing-context`; local only (`--list`, `--clear`) |
| `trail receipt --pr` | a collapsible block for a pull request description: checks attempted and passed, walls avoided and hit; counts and named-wall names only (`--copy`, `--json`) |
| `trail efficiency` | estimated spend with its coverage, the share lost to recoveries and repeated failures, top walls by cost (`--spend <usd>`, `--json`) |
| `trail methods` | list, publish or remove a current human-ratified OrgX method in a selected repository's AGENTS.md or CLAUDE.md; preview until `--yes` |
| `trail pair on` | one agent writes and the other maker's agent reviews, with problems handed straight back (`off`, `status`, `review`) |
| `trail guard install` | stop known repeat failures before they happen in don't-ask runs |
| `trail card` | create a shareable summary image, a share link that carries the counts itself, and post text (`--short`, `--json`) |
| `trail caught` | list every time an agent said the work was done after changing code, and whether a check backed it (`--json`). "Not checked" is never reported as wrong. `--rerun` copies the claimed commit to a clean folder, installs its locked dependencies without install scripts, and runs the project's own check there. It reports a catch only when that check fails twice on the claimed commit and passes twice on the commit before the work. If the agent changed a test, the original is run too and the result is left for you to judge. Your project's tests run with your user account's access, so use it on code you trust (`--id`, `--limit`, `--check "npm test"`, `--timeout` in seconds) |
| `trail rules` | find the standing rules your agents pass to each other through briefs, messages, memory and AGENTS.md, and look for the person behind each one (Claude Code and Codex). Each is yours, wider than what you said (you said "not tonight", it became "never"), close enough for you to judge, from a file or skill, or given by nobody, always with the closest thing you did say. Words only: no model and no network. A rule you gave out loud or in another app is not visible to it (`<id>`, `--json`, `--all`, `--open` for a page, `--demo`). `keep <id>` makes one yours; `stop <id>` removes it from your files, preview until `--yes`, with a copy kept (`--tell AGENTS.md` also tells agents it was stopped) |
| `trail feedback "message"` | open a prefilled GitHub issue; Trail sends nothing (`--no-open` prints the link only) |
| `trail share <id>` | a public page for a fix, measured across everyone who adopted it |
| `trail experiments` | did your AGENTS.md / CLAUDE.md edits change agent behavior? (95% intervals) |
| `trail bench` | test whether a model would repeat known failures, with and without your rules |
| `trail mcp` | give your agents tools for reading trail data: `claude mcp add trail -- npx -y @useorgx/trail mcp` |
| `trail open` · `trail watch` | open the browser view on localhost · follow the live session |
| `trail connect` | sign in to OrgX through [`@useorgx/wizard`](https://www.npmjs.com/package/@useorgx/wizard); trail never handles your password or key |
| `trail credits` | the people whose work trail is built on |
| `trail sync` | send session outlines, never transcripts, to OrgX; `--dry-run` shows exactly what would be sent |
| `trail sync --receipts` | send Agent Work Receipts to your OrgX workspace, where they join your team's work, map to your initiatives, and become searchable by agents; opt in, `--dry-run` first. Also sends the judgments you made along the way (corrections, rejected tool calls, denials, rules you stated) so OrgX can turn them into precedents; they are kept locally in `~/.orgx/trail/precedent-candidates.jsonl` until then |

Sync acknowledgements are separate for each normalized OrgX base URL and sign-in
credential. Switching destinations or credentials sends that scope's missing
outlines, receipts, and judgment signals; returning to a previous scope reuses
its acknowledgements. Old acknowledgement files without a known scope safely
re-send once, using the existing server idempotency rules. Credentials are never
written to the sync state.

Dry runs do not write sync state, locks, or a workstream snapshot. They do not
open the keychain or require sign-in. With `ORGX_API_KEY` already set, the preview
uses that credential's acknowledgements; otherwise its backlog is conservative
and includes work that another sign-in may already have sent.

### Deliver a ratified OrgX method

`trail methods list --workspace <workspace-id>` reads a current canonical method index using the OrgX sign-in from `trail connect` or `ORGX_API_KEY`. This command does not read session history. Copy the selected method's ID, version and digest into a preview, which fetches its full operational instructions and provenance:

```bash
trail methods publish --workspace <workspace-id> --repo /path/to/repository \
  --method <canonical-method-id> --version <version> --digest sha256:<digest> \
  --to AGENTS.md
```

Add `--yes` to write after reviewing the method. Choose `--to CLAUDE.md` for that file instead. The target must be a regular file at the selected repository root; missing targets are created. The publisher keeps unrelated instructions, including their line endings, and owns only its marked method block. A human rewrite replaces that block under its new canonical version. A current revocation or `trail methods remove` with the same scope and tuple removes that block. Absence, stale authority, changed files, edited managed blocks, and version or digest conflicts refuse the write.

Each invocation checks live authority before writing. This is an explicit command, not a background revocation watcher. Files carry a reminder to recheck current authority before using a method. A local publisher lock and a final content check detect cooperating publishers and edits made before the final rename; they do not lock arbitrary editors or the server's authority transaction.

Successful publication reports `method.delivered` to OrgX as a producer report with assurance rung 0. A failed report is shown as `unrecorded`; repeating the same publication retries it without rewriting the file. Delivery does not claim `method.used`, `behavior.changed` or `outcome.improved`. Those stages still require their existing gate, action and measured outcome witnesses. No instructions, local repository path or session transcripts are uploaded in the delivery report.

`trail watch` now tails Claude Code and Codex JSONL by byte offset and builds local goal receipts as work changes. Add `--receipts` to stream provisional checkpoints to OrgX; a final receipt follows 30 minutes without material activity, after outstanding tool calls finish. Receipt hashes use the AWR RFC 8785 content hash and cover every field except integrity, including evidence excerpts. Other transcript formats use their existing snapshot readers.

After `trail connect`, `trail receipt-hook install` enables automatic Claude Code uploads through UserPromptSubmit, PostToolUse and Stop hooks. A private local worker retains the byte cursor and pending calls across hook invocations. `trail receipt-hook status` shows the integration, and `trail receipt-hook uninstall` removes it while retaining your other hooks and settings. Watch and hook uploads carry the same asks, summaries and excerpts as `trail sync --receipts`, with secret redaction and your configured personal-data masking.

In the explorer, on a wall: `c` copies a prompt for your agent, `r` the rule, `x` the command, `a` adopts it.

### OrgX output links

Claude Code and Codex attachment responses can now link a thread to its OrgX output in the local ledger. Trail keeps the artifact UUID, attachment tool and observed response time for up to 20 outputs per thread. Review and acceptance remain recorded in OrgX.

`trail sync` includes those typed references in the outline. OrgX checks the authenticated owner and workspace before accepting them. `--dry-run` shows the references that would be sent; artifact bodies and titles stay local unless another selected upload mode includes them. Uploads are limited to 1,000 distinct output references per request.

A failed OrgX context call appears as the named wall “OrgX context could not be loaded,” with guidance to state the missing context and avoid inventing team, budget or open work. Existing transcripts are reread when this version rebuilds its cache; stable thread aliases are preserved.

## How it works

1. Trail reads each session into requests, agent messages, and tool calls. Reasoning and full messages go to a separate local file (`~/.orgx/trail/language`).
2. Trail records what each tool call did and whether it passed, failed, or was refused. It labels each message or reasoning step as a plan, hypothesis, evidence, decision, change of course, verification, completion claim, handoff, or blocker. Rules do this by default; Jev does it when you run `trail deepen`.
3. Trail groups the moves into a thread: one sequence of agent work. The explorer and repeated-failure checks use these sequences.
4. `trail goals` joins each request to its detours. It reports how the piece of work ended and points to the step that proves the result.

Against Codex labels for 58 unseen work sequences, trail found the right piece-of-work boundary 89% of the time. The shorter sequences alone reached 38%. It found the right outcome 47% of the time, compared with 10% from the shorter sequences. These are model labels, not human labels; the lab (`lab/`) is where that gets fixed.

## Verify this package

After installing trail in a project, run `npm audit signatures` to verify registry signatures and provenance for installed packages. The [npm package page](https://www.npmjs.com/package/@useorgx/trail) also shows a provenance badge for releases with a verified attestation.

Each release is built from a tagged commit by [`.github/workflows/publish.yml`](.github/workflows/publish.yml). The workflow requires a `vX.Y.Z` tag that matches `package.json`, runs the tests, and publishes through npm trusted publishing.

## How far to trust it

- **Facts** — denials, failures and ships — are read straight from the transcript.
- **Judgments** — intent, discoveries, whether a thread was dropped — are inferred, and the Quality tab says how well.
  "Dropped" comes from a small tree model (`src/model/abandon.json`); your own labels are the real test.
- **Effects** are compared like with like: same repo, same client, same permission mode. When the permission mode
  changed around a fix, trail says "confounded" instead of claiming a win.
- `trail bench` measures a model's **planned** first calls, not executed runs, and says so.

## Built on

Trail is built on other people's ideas. None of them endorse it; this is what we took from each. `trail credits` shows the longer version.

| Work | What trail took from it |
| --- | --- |
| [Clio: privacy-preserving insights into real-world AI use](https://www.anthropic.com/research/clio) · Alex Tamkin and the Clio team at Anthropic, 2024 | A fix’s public numbers appear only once at least 5 separate people have adopted it. Default aggregate `trail sync` sends counts and move strings, with titles only through `--with-titles`. Receipt sync, receipt watch, and opt-in receipt hooks can send asks, summaries, and evidence excerpts; see [Privacy](#privacy). |
| [Error analysis for AI systems (open coding → axial coding → count → judge)](https://hamel.dev/blog/posts/evals-faq/why-is-error-analysis-so-important-in-llm-evals-and-how-is-it-performed.html) · Hamel Husain and Shreya Shankar, 2025 | The walls are failure types counted across real sessions, and trail’s classifier is checked against human labels in a labeling lab. (We wrote our codebook before our notes, which they warn against; the next labeling pass starts from notes.) |
| [Sniffly: a dashboard over your local Claude Code logs](https://github.com/chiphuyen/sniffly) · Chip Huyen, 2025 | Lead with one surprising number about your own agents, found locally. |
| [Docent: searching agent transcripts against a rubric, with cited evidence](https://transluce.org/docent/blog/introducing-docent) · Transluce, 2025 | Every adopted fix is reported as a measured before and after, not a claim. |
| [Measuring AGENTS.md: what five runs show that one doesn’t (AAIF)](https://aaif.io/blog/measuring-agents-md-what-five-runs-show-that-one-doesn-t) · Andrea Griffiths, 2026 | trail experiments reports intervals and says “no detectable change” when the interval spans zero. We learned the same lesson the hard way: our first before/after was confounded by a permission-mode switch. |
| [Measuring the impact of early-2025 AI on experienced open-source developer productivity](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/) · Joel Becker, Nate Rush, Beth Barnes and David Rein (METR), 2025 | trail compares like with like (same client, same permission mode) and marks a result confounded instead of reporting it. |
| [AGENTS.md: a simple, open format for guiding coding agents](https://agents.md/) · The AGENTS.md contributors (now stewarded by the Agentic AI Foundation), 2025 | Fixes are written where agents already look, as a removable block in AGENTS.md or CLAUDE.md. |
| [Entire: agent checkpoints stored in git, next to the code](https://entire.io/) · Thomas Dohmke and the Entire team, 2026 | Lessons live in the repo, in files a team reviews like any other change. |
| [Agent Trace: an open, vendor-neutral spec for AI code attribution](https://agent-trace.dev/) · Cursor, 2026 | trail’s upload format (orgx-trail-threads/v1) is a short, versioned contract you can inspect with --dry-run; publishing it as an open spec is next. |
| [ccusage: token and cost analysis from local agent logs](https://github.com/ccusage/ccusage) · ryoppippi and the ccusage contributors, 2025 | npx, no account, nothing uploaded, a first answer in about 40 seconds. |
| [Portable Game Notation (PGN)](https://en.wikipedia.org/wiki/Portable_Game_Notation) · Steven J. Edwards, 1993 | Each thread is a move string (probe, run, change, check, ship, failed, denied) you can read at a glance and compare. |
| [Stigmergy: coordination through traces left in the environment](https://pubmed.ncbi.nlm.nih.gov/10633572/) · Pierre-Paul Grassé, 1959 | A wall one session hit becomes a trace the next session reads before it starts, instead of every session starting from zero. |

## Privacy

`trail privacy` shows what trail keeps, where, who can read it, and what each command sends, counted from the files.
Secrets are removed before anything is stored or sent, using gitleaks' 221 provider rules (plus OrgX and OpenRouter keys);
trail's folder is readable by you only. Uploads are explicit: `trail sync` sends counts, move strings, PR numbers and observed OrgX artifact UUID references
(`--with-titles` adds titles); `trail adopt <id> --everywhere` sends one rule, the sentence it shows you first; `sync --receipts`, `watch --receipts`, and opt-in receipt hooks can send asks, summaries,
and evidence excerpts. `trail deepen` sends analysis text after a quote you confirm. Review the command table before
enabling these flows. For names, emails, phones and addresses too,
`trail privacy --pii on` masks outgoing text locally with [OpenAI Privacy Filter](https://github.com/openai/privacy-filter).

Claude Code deletes transcripts older than 30 days by default (`cleanupPeriodDays`); trail keeps its own outlines after that.

## Data

Everything lives in `~/.orgx/trail` (override with `TRAIL_HOME`). Delete that folder to forget it all.

Built by [OrgX](https://useorgx.com).
# Cloud agents

Prepare receipt hooks before the cloud client starts, without a credential or
existing transcript history:

```sh
trail receipt-hook prepare --client claude --consent content
# For Codex, use --client codex. Native hook trust is still required.
```

`--consent content` explicitly authorizes runtime uploads of redacted prompts,
summaries, commands, output excerpts and human corrections. Personal-data
masking is a separate `trail privacy --pii on` setting. Ordinary installation
does not enable this preparation mode. The command writes static configuration;
it does not log in, upload, or start a capture worker. Runtime events start the
existing incremental worker, which retries refused uploads using persisted
checkpoints and destination-scoped acknowledgements.

Supply `ORGX_API_KEY` through the host's runtime secret controls. For proxy
delivery, set `ORGX_AUTH_MODE=proxy-placeholder` or `proxy-header`, and set
`ORGX_AUTH_SCOPE` to `<workspace-id>:<actor-id>`. Header mode sends no local
Authorization header; placeholder mode sends the placeholder unchanged. Both
skip stored credentials. Preserve the platform proxy and CA trust. Proxy
environment support requires Node 22.21+; a configured mode is not a verified
connection.

Use `trail receipt-hook status --client claude|codex` to inspect configuration,
and `trail receipt-hook uninstall --client claude|codex` to remove that client's
handlers. Uninstall preserves local checkpoints and other clients' hooks.
The OrgX Wizard's `orgx cloud recipe` generates the complete pinned install,
startup and secret configuration. See the
[cloud agent guide](https://docs.useorgx.com/guides/cloud-agents).

Automatic receipts need a supported native hook payload with `transcript_path`
or `transcriptPath`. A missing transcript cannot produce receipts. Local HTTP
responses, receipt persistence, and human acceptance remain separate evidence.
Do not snapshot task history, credentials, worker locks or pending receipts
into a shared image.

## About OrgX

[OrgX](https://useorgx.com) is proof for AI-delivered work — the operating record your agents and tools share. Agents in ChatGPT, Claude, Cursor, and Codex work from one record of decisions, approvals, and work receipts.

- [OrgX FAQ](https://useorgx.com/faq): what it is, who it's for, and what it costs
- [Agent work receipts](https://useorgx.com/agent-work-receipts): how finished agent work is checked and signed off
- [Pricing](https://useorgx.com/pricing)
- Hosted MCP server: [useorgx/orgx-mcp](https://github.com/useorgx/orgx-mcp)
