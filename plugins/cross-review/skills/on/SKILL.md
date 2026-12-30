---
name: on
description: Turn on automatic cross-review in this repository, so the other agent (Codex or Claude Code) reviews each change. Use only when the person asks to turn it on.
argument-hint: "[model]"
allowed-tools: Bash(node:*)
---

Run this one command in the repository:

- In Claude Code: `node "${CLAUDE_PLUGIN_ROOT}/scripts/cross-review.mjs" on --writer claude`
- In Codex: `node "${CLAUDE_PLUGIN_ROOT}/scripts/cross-review.mjs" on --writer codex` (it writes to the person's home folder, so ask to run it outside the sandbox)

The person may have said more: `$ARGUMENTS`. A model name goes in as `--model <name>`, written the way the reviewing program spells it: "Astra" is `gpt-6.3-astra` in Codex, "Opus" is `opus` in Claude Code. A number of reviews goes in as `--rounds <1 to 5>`. With nothing said, add nothing.

Then tell the person what it printed, in two or three short sentences, keeping any step that is left for them. If the other program is not installed, offer to install it with the command shown and wait for a yes. Never sign in for them: they type `! codex login` or `! claude auth login` themselves. Change nothing else.

If `${CLAUDE_PLUGIN_ROOT}` is still written with its dollar sign above, use the folder two levels up from this file in its place.
