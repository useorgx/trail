# cross-review

Claude Code writes and Codex reviews, or the other way round, without copying anything between them.

When the writer finishes a change, the other one is given your request and the change. It reads the repository but cannot edit it. Problems go straight back to the writer, which fixes them or says why they are wrong. It stops after 2 reviews for each thing you ask.

You need Claude Code and Codex on the same computer, both signed in, and Node.js 18 or later. macOS and Linux.

## Claude Code writes, Codex reviews

In Claude Code:

```text
/plugin install cross-review --marketplace useorgx/trail
/cross-review:on
```

`/cross-review:on astra` picks the model. It starts with your next message.

## Codex writes, Claude Code reviews

In a terminal:

```bash
codex plugin marketplace add useorgx/trail
codex plugin add cross-review@useorgx
```

Then start Codex in your repository, type `/hooks` and trust the two cross-review hooks, and say `$cross-review:on`.

## Good to know

- **It is on only where you turned it on.** `/cross-review:off` turns it off (`$cross-review:off` in Codex).
- **"NOT reviewed" is never a pass.** You see it, with the reason, when the reviewer is signed out, out of quota or too slow. The writer carries on, and that change is included in the next review.
- **Each review uses the reviewer's plan or key.** Messages that change no files cost nothing.
- **What is sent:** your requests and the change go to the reviewing program, with recognized secrets masked, and it can read the repository's files. Nothing goes to us. Its notes are in `~/.cross-review`.
- **It does not work in** claude.ai or ChatGPT on the web or a phone, or in cloud sessions, because both programs have to be on the same computer.
- `/cross-review:now` runs one review by hand.
