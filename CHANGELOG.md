# Changelog

## 0.11.0

An opt-in public profile. Nothing is published until you run `trail publish`.

### Added

- `trail publish --handle <handle> [--dry-run] [--no-adoptions] [--short]` creates or updates a public page at `https://useorgx.com/trail/u/<handle>`. It sends the handle and the same card data a `trail card` link carries, and prints the exact JSON body first. `--dry-run` prints the body and makes no network call. With no `--handle` it reuses the handle you already published, or asks for one.
- `trail unpublish` deletes the page, its card and its badge.
- `trail badge [--metric rules|checked|relearn]` prints the README badge Markdown for the published handle.
- Without a sign-in, each of the three says how to sign in (`trail connect`), exits 1 and makes no network call. The OrgX key is never printed.
- A wall definition can carry an optional `author` (a profile handle) for a rule contributed by pull request. No wall has one today.
- `trail privacy` lists what `trail publish` sends.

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
