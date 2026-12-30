---
name: off
description: Turn off automatic cross-review in this repository. Use only when the person asks to turn it off.
argument-hint: ""
allowed-tools: Bash(node:*)
---

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/cross-review.mjs" off` in the repository and say what it printed.

If `${CLAUDE_PLUGIN_ROOT}` is still written with its dollar sign above, use the folder two levels up from this file in its place.
