// Print the exact package to install for an agent. Versions are fixed in agents.mjs.
import { AGENTS } from './agents.mjs';

const agent = process.argv[2];
if (!Object.hasOwn(AGENTS, agent)) {
  console.log(`::error title=OrgX::"agent" must be one of ${Object.keys(AGENTS).join(', ')}.`);
  process.exit(1);
}
process.stdout.write(`${AGENTS[agent].package}@${AGENTS[agent].version}`);
