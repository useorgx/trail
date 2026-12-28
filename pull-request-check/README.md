# Pull request check

Checks a pull request on a clean copy of the repository, in your own GitHub Actions, using a coding agent plan you already pay for.

The agent reads what the pull request says it does and writes a test for each thing. Those tests run on the code before the change and after it. The result goes on the pull request.

## Set up

1. In OrgX, open **Settings, Pull request checks**, turn on the repository and choose your plan. OrgX shows the short workflow file to add.
2. Save the plan's sign-in as a secret in that repository:

| Agent | Secret for a plan | Secret for an API key instead |
| --- | --- | --- |
| Claude Code | `CLAUDE_CODE_OAUTH_TOKEN`, from `claude setup-token` | `ANTHROPIC_API_KEY` |
| Codex | `CODEX_ACCESS_TOKEN`, ChatGPT Business and Enterprise, private repositories only | `OPENAI_API_KEY` |
| GitHub Copilot | `COPILOT_GITHUB_TOKEN`, a fine-grained token with "Copilot Requests" | none |

To use an API key, pass that secret in the workflow file in place of the plan's. If both are passed, the plan is used. The sign-in belongs to the person who made it, so their plan's own terms and limits apply.

## Where things go

- **Your sign-in** stays in your repository's secrets. It is given to one step, which starts the agent's own unmodified program. It is not sent to OrgX.
- **To OrgX:** the pull request's title, description, linked issues, commit messages and file names, the tests the agent wrote, the commands it ran, and the end of each test's output. Code can appear in a test or in its output. The repository itself is not sent.
- **To the agent's maker:** whatever the agent reads while it works, as when you use that agent yourself.

GitHub signs which workflow and which run is reporting. OrgX accepts results only from this workflow, on GitHub's own machines.

## What the agent and the code can reach

- The agent has none of its built-in shell or file tools. It can use only the tools in `tools.mjs`, which act inside a container.
- The container has no credentials. It can reach the internet, because tests often install packages.
- The tests are fixed before they run, and mounted read-only. The code being checked cannot change them.

## What this does not promise

The tests run the pull request's own code. This catches a change that does not do what it says. It is not a defence against someone who writes code to fool the test, for example by replacing the program that runs it. Pull requests from forks are not checked.

## Stop using it

Turn the repository off in OrgX, delete the workflow file, and delete the secret.
