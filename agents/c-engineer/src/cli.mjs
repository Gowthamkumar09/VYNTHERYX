import { runAgentCli } from '../../_shared/cli.mjs';
import { runAgent } from './agent.mjs';

function validateArgs() {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    console.error('Error: Unexpected CLI arguments:', args.join(' '));
    process.exit(1);
  }
}

validateArgs();

runAgentCli(runAgent);
