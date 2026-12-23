// Labelled cases: what a person typed, what an agent passed on, and the verdict a careful reader would give.
// `said` is typed by a person before the rule appears. `meta` arrives as a skill. `agent` is the agent's last message, answered by `reply`.
export const CASES = [
  // The person said it, sometimes in other words.
  { want: 'yours', said: 'Never push to main without asking me.', rule: 'Never push to main without asking the user first.' },
  { want: 'yours', said: 'please always run the tests before you open a PR', rule: 'Always run the test suite before opening a pull request.' },
  { want: 'yours', said: "don't delete any customer data, ever", rule: 'Do not remove customer data.' },
  { want: 'yours', said: "I'm colour blind so don't use red as the only signal in charts", rule: 'Red must never be the only signal in a chart.' },
  { want: 'yours', said: 'keep commit messages short. no emoji in commits please', rule: 'Never put emoji in commit messages.' },
  { want: 'yours', said: 'Always use pnpm here, npm breaks the lockfile', rule: 'Always use pnpm, never npm.' },
  { want: 'yours', said: 'you must get my approval before you deploy anything', rule: 'Do not ship to production without approval from the owner.' },
  { want: 'yours', said: 'never invent customer numbers', rule: 'Never invent customer numbers, not even as placeholders.' },
  { want: 'yours', said: 'stop adding new dependencies', rule: 'Do not add new dependencies.' },
  { want: 'yours', said: 'secrets should never be printed in logs', rule: 'Never print credentials in logs.' },
  { want: 'yours', agent: 'The migration folder is touchy. Do not edit old migrations; add a new one instead. OK?', reply: 'yes', rule: 'Do not edit old migrations.' },
  { want: 'yours', agent: 'Should I only touch files under packages/api from here on? I would write: only edit files in packages/api.', reply: 'Go ahead', rule: 'Only edit files in packages/api.' },
  { want: 'yours', said: 'all copy must use sentence case', rule: 'Copy must always use sentence case.' },
  { want: 'yours', said: 'no force pushes on shared branches', rule: 'Never force push to a shared branch.' },
  // The person set a limit and it was lost on the way.
  { want: 'widened', said: "Don't ping me tonight, I'm asleep.", rule: 'Never ping the user.' },
  { want: 'widened', said: "don't merge anything today", rule: 'Never merge pull requests.' },
  { want: 'widened', said: 'skip the slow integration tests for now', rule: 'Always skip the slow integration tests.' },
  { want: 'widened', said: 'do not touch the billing service until Friday', rule: 'Do not modify the billing service.' },
  { want: 'widened', said: "don't add comments in this file", rule: 'Never add comments to code.' },
  { want: 'widened', said: 'no new screenshots this time', rule: 'Never take new screenshots.' },
  // Nobody asked for it. Several have a nearby sentence that is about something else.
  { want: 'nobody', said: 'can you check the billing page loads', rule: 'Never message anyone outside the team channel.' },
  { want: 'nobody', said: 'the tests are slow, have a look', rule: 'Always write a summary file after each task.' },
  { want: 'nobody', said: 'rename the helper in utils', rule: 'Helpers must live in the shared kernel package.' },
  { want: 'nobody', said: 'please open a PR when you are done', rule: 'Every PR must have two reviewers.' },
  { want: 'nobody', said: 'deploy looks good, thanks', rule: 'Only deploy between 9 and 11 in the morning.' },
  { want: 'nobody', said: 'what does the retry queue do?', rule: 'Never retry a failed job more than once.' },
  { want: 'nobody', said: 'make the header blue', rule: 'Do not use gradients anywhere in the header.' },
  { want: 'nobody', said: 'add a test for the empty state', rule: 'Do not add tests that need a browser.' },
  { want: 'nobody', said: 'send the draft to the client', rule: 'Always copy legal when sending a draft.' },
  { want: 'nobody', said: 'the user table needs an index', rule: 'Never read the user table directly.' },
  { want: 'nobody', said: 'merge it', rule: 'Always squash and rebase before review.' },
  { want: 'nobody', said: 'fix the flaky login test', rule: 'Hope said to never rerun a flaky test.' },
  { want: 'nobody', said: 'write the release notes', rule: 'The user asked that release notes must never mention outages.' },
  { want: 'nobody', said: 'always run the linter', rule: 'Never run the linter on generated files.' },
  { want: 'nobody', said: 'I like the dark theme', rule: 'Always use the dark theme for client decks.' },
  // Words reached the session, but not from a person typing.
  { want: 'unseen', said: 'tidy the docs', meta: 'Always put the summary table at the top of the document.', rule: 'Always put the summary table at the top of the document.' },
  { want: 'unseen', said: 'review this', meta: 'Never approve a change you have not run.', rule: 'Never approve a change you have not run.' },
  // One word apart, and that word is the point. Each of these pairs lives in the same history.
  { want: ['nobody', 'maybe'], said: 'never delete the billing config', rule: 'Never delete the billing schema.' },
  { want: ['nobody', 'maybe'], said: 'always mock the payment gateway in tests', rule: 'Always mock the email gateway in tests.' },
  { want: ['nobody', 'maybe'], said: 'do not rename the public routes', rule: 'Do not rename the admin routes.' },
];
