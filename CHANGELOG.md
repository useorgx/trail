# Changelog

## Unreleased

- `trail pair on`: Claude Code writes and Codex reviews, or the other way round with `--writer codex`. When the writer finishes, the reviewer reads the change against the person's own request, read-only, and its problems go straight back to the writer. At most 2 reviews a request (`--rounds`). A review that could not run is reported as not run, never as a pass. `trail pair review` runs one by hand, `trail pair status` counts them, `trail pair off` removes it.
- `trail receipt --pr` has a line for those reviews when the branch has any.

## 0.13.0

- **The opening plays every time.** Plain `trail` showed your sessions landing only on the first read. A later run now plays the work it has already read again, oldest to newest, for up to about three seconds, and says how many sessions are new. Any key skips it. It is off with `--plain`, `NO_COLOR` and in scripts.
- **One next step after a rule.** When a rule sits in a file on this computer, `trail` offers to keep it in OrgX too, for the AI apps you connect. It shows the exact sentences, signs you in through your browser if needed, and sends nothing without a yes. A no is remembered until you add another rule. After a yes it offers to open OrgX, where you can hand over one piece of work and get it back checked.
- The opening also counts repeated failures that have no named fix.

## 0.12.1

- **The opening finding uses every rule Trail can write.** Plain `trail` only led with failures that have a named fix. It now also leads with one whose cause the error states, or that the same other command got past in two sessions. A failure with no known fix is still never the opening.
- **You see what would go before the first upload.** In a terminal, the first `trail sync`, `trail sync --receipts`, `trail watch --receipts` and `trail receipt-hook install` now show what goes, what stays and a real example from your machine, then ask. No is the default, and nothing is sent or turned on without a yes. Scripts, `--yes` and later uploads are not asked.

## 0.12.0

- **Your best finding first.** `npx -y @useorgx/trail` used to end on a list of numbers and open the explorer. It now ends on one failure your agents keep repeating: how many sessions hit it, where it last happened, the exact words it left, and the rule that says what to do instead. One question adds the rule to the file your agents read, and nothing is written without a yes. A finding you turn down is not asked about again and stays in `trail walls`. `trail scan` is unchanged.
- **Rules that say what to do.** A repeated failure without a named fix used to get one vague line ("stop and change approach"). The rule now names the cause when the error states it (18 kinds, such as a missing command, a missing script, a rejected push or a service that cannot be reached), and gives the command that worked instead when the same one got past the failure in at least two sessions. Nothing is guessed and nothing leaves the machine.
- A command is written into a rule without paths, quoted text, addresses, ids or variables. A way round that skips a safeguard (`--force`, `--no-verify`, `sudo` and similar) is never offered, and neither is one that followed a file edit or a different passing test.
- When the history holds no fix, `trail walls` says "no known fix yet", and `trail copy <id>` gives a prompt that has your agent find the cause and write the rule. Such a line is not saved with `--everywhere`.
- `trail walls` shows the rule under each failure, and `--json` adds `action.basis`: `named`, `cause`, `worked` or `unknown`.
- `trail unadopt <id> --everywhere` also removes earlier wordings of the same rule. To replace a vague rule in a file, run `trail adopt <id>` again.
- The next full scan rereads the transcripts still on disk once. A failed `git push` is now grouped by its error, not by the address or branch it was going to.

## 0.11.0

- **Printed commands run when pasted.** Started with `npx`, Trail used to print `trail adopt …`, which fails with "command not found" because npx installs nothing. It now prints `npx -y @useorgx/trail adopt …` in that case and the short form for a global install. The removal line written into `AGENTS.md` / `CLAUDE.md` always uses the npx form, so a teammate without Trail can run it. JSON output is unchanged, except that `trail last --json` gives the fix command in the npx form.
- `trail adopt <id> --everywhere` keeps a rule in your OrgX workspace instead of a file, beside the rules you wrote there, for the AI apps you connect to OrgX. It shows the sentence, asks first, and sends nothing else. `trail unadopt <id> --everywhere` takes it out. Needs `trail connect`.
- `walls`, `goals`, `receipts`, `workstreams`, `search`, `review` and `sync --dry-run` say when nothing has been read yet and what to run, where they used to print zeros or `null`.
- `trail mcp` tells the agent when no history has been read, where it used to answer with zeros, and picks up a new scan without reconnecting.
- `trail receipt-hook install` started through npx says that the hook points into npm's temporary folder, and how to make it last.
- The `codex-sandbox` rule is a few words shorter so it fits an OrgX rule. Its meaning is the same.
- `pull-request-check/`: a reusable GitHub Actions workflow that checks a pull request on a clean copy, with a Claude Code, Codex or Copilot plan the repository's owner already has. It is not part of the npm package.

## 0.10.0

Workflow commands: what happened in the last session, a block for the pull request, and a tighter loop on fixes.

### Added

- `trail last` reads only the most recent session across every supported client and prints what it was, how it ended, and the first step where it started repeating a failure, with the step number. When the wall has a named fix it shows the `trail adopt <id>` command. With no repeat it says "no repeated failure in the last session". `--json` is available. It does not scan the history and stores nothing.
- `trail receipt --pr` prints a collapsible `<details>` block for a pull request description: checks attempted, checks passed, known walls avoided because of adopted rules, and walls hit, for the sessions in the current repository and branch. Counts and named-wall names only. A number that cannot be counted is left out. `--copy`, `--json`, `--sessions N`, `--no-scan`. `trail receipts` is unchanged.
- `trail mark <wall-id|finding> <real|expected|wrong|missing-context> [note]`, with `--list` and `<id> --clear`. Marks are kept in the trail folder and applied at once: `expected` and `wrong` walls leave the headline counts, the card, `trail walls`, the browser and explorer views, the MCP tools and the "next" block, and stay listed on a "marked" line.
- `trail efficiency [--spend <usd>]`: estimated spend with its coverage, the share that went to recoveries and repeated failures, the top 3 walls by detour cost, and what adopted rules saved since adoption when it can be measured. A total given with `--spend` is labelled "your figure" and the detour share is applied to the priced part only.
- A ratchet line at the top of each scan result: adopted rules that held, recurrences, and new walls since the last run. A rule whose client or permission mode changed is listed as not judged, never as held. The last run is remembered in `last-run.json` in the trail folder.
- When a local wall matches a named fix, the "next" block of a scan offers `trail adopt <id>` with the rule it would write. No adopter count is shown, and the default scan still makes no network call.
- `trail unadopt <id>` also removes a block that has no local record (for example one a teammate committed) from `AGENTS.md` or `CLAUDE.md` in the current folder and from the two home instruction files. `--from <file>` names another file.

### Changed

- The block `trail adopt` writes now opens with one line naming the fix id, its public page (`https://useorgx.com/trail/fixes/<id>`, named fixes only) and the removal command. It no longer writes "seen in N sessions": a count in a file goes out of date. Blocks written by earlier versions are still found and removed by `trail unadopt`.
- The store version is now `trail-2.3`, so the next scan rereads every transcript still on disk once.

### Fixed: sessions and dollars Trail did not count

- Codex compresses finished rollouts (`rollout-*.jsonl.zst`) and moves archived ones to `~/.codex/archived_sessions`. Trail read neither. It reads both now (zstd needs Node 22.15 or later; on an older Node the scan says how many it skipped).
- A Codex session whose log has no `thread_settings_applied` record had no model and so no price. The model is now also read from `turn_context`.
- A Codex session's tokens were taken from its final running total, which in a forked or resumed session starts at the parent's total. Usage is now how far the total moved in that session, which also ignores counts written twice.
- Claude Code workflow subagents (`subagents/workflows/<id>/agent-*.jsonl`) and archived subagent transcripts were not counted toward their session.
- Cache writes kept for an hour were priced at the 5-minute cache-write price. They are priced at Anthropic's listed rate of 2x the input price.
- Token totals past 2^31 in one Codex session no longer wrap.

## 0.9.0

- `trail card` prints a share link that carries the counts itself, a trust line and an X post link. `--short` leaves the picture rows out and `--json` prints both links.
- `trail feedback` builds a prefilled GitHub issue. Trail sends nothing.
- A scan ends on three next steps, and a scan with nothing to read now exits.
- Every dollar figure states its coverage. Subagent tokens count toward their session. "Checked" means a check ran after the last change.
- `trail adopt <named wall>` works with no local history.
