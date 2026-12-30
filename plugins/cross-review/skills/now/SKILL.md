---
name: now
description: Have the other agent (Codex or Claude Code) review the current changes once, now. Use when the person asks for a second opinion on the work or a review by the other agent.
argument-hint: "[what was wanted]"
allowed-tools: Bash(node:*)
---

Run this one command in the repository, with up to 15 minutes to finish:

- In Claude Code: `node "${CLAUDE_PLUGIN_ROOT}/scripts/cross-review.mjs" review --reviewer codex`
- In Codex: `node "${CLAUDE_PLUGIN_ROOT}/scripts/cross-review.mjs" review --reviewer claude` (it needs the network, so ask to run it outside the sandbox)

Add `--ask "<what the person wanted, in their words>"` when you know it. Add `--base main` to review the whole branch instead of what is not committed.

Show the person what it found. Check each problem against the code before you agree with it, and fix nothing until they say so. If it says "Not reviewed", say that and why: it is not a pass.

If `${CLAUDE_PLUGIN_ROOT}` is still written with its dollar sign above, use the folder two levels up from this file in its place.
