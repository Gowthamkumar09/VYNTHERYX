import { exit } from 'process';

/**
 * Strict CLI argument parser for the AI‑ML Engineer agent.
 *
 * Supported flags:
 *   --project <string>   (required)  Name or path of the project.
 *   --model   <string>   (optional)  Model identifier to use.
 *
 * The parser validates:
 *   • Only whitelisted flags are accepted.
 *   • Required flags must be present.
 *   • Each flag must be followed by a non‑flag value.
 *   • Values are currently expected to be strings.
 *
 * @param {string[]} argv - Argument list (typically process.argv.slice(2)).
 * @returns {{project:string, model?:string}} Parsed arguments object.
 * @throws Will throw an Error if validation fails.
 */
export function parseCLIArgs(argv) {
  const allowedFlags = {
    '--project': { required: true, type: 'string' },
    '--model': { required: false, type: 'string' }
  };

  const args = {};
  let i = 0;
  while (i < argv.length) {
    const flag = argv[i];
    if (!Object.prototype.hasOwnProperty.call(allowedFlags, flag)) {
      throw new Error(`Unrecognized flag: ${flag}`);
    }
    const spec = allowedFlags[flag];
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for flag: ${flag}`);
    }
    // Simple type enforcement – currently only strings are supported.
    if (spec.type === 'string') {
      args[flag.slice(2)] = value;
    } else {
      // Future extensions could handle numbers, booleans, etc.
      args[flag.slice(2)] = value;
    }
    i += 2;
  }

  // Verify that all required flags were supplied.
  for (const [flag, spec] of Object.entries(allowedFlags)) {
    if (spec.required && !(flag.slice(2) in args)) {
      throw new Error(`Missing required argument: ${flag}`);
    }
  }

  return args;
}

// ---------------------------------------------------------------------------
// Main execution entry point
// ---------------------------------------------------------------------------
async function main() {
  try {
    const cliArgs = parseCLIArgs(process.argv.slice(2));
    // Existing agent logic would go here, using cliArgs.project, cliArgs.model, etc.
    console.log('CLI arguments parsed successfully:', cliArgs);
    // Placeholder for actual agent work – replace with real implementation.
  } catch (err) {
    console.error('Error parsing CLI arguments:', err.message);
    // Exit with a non‑zero status to signal failure to the caller.
    exit(1);
  }
}

// Execute main if this module is run directly.
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
