type Check = { name: string; run: () => void | Promise<void> };

const checks: Check[] = [];
let failures = 0;

/** Queues one named assertion group; `run` executes them in order. */
export function check(name: string, run: () => void | Promise<void>) {
  checks.push({ name, run });
}

/** Runs every queued check, prints the tally and exits non-zero on failure. */
export async function run() {
  for (const { name, run: fn } of checks) {
    try {
      await fn();
      console.log(`ok   ${name}`);
    } catch (error) {
      failures++;
      console.log(`FAIL ${name}: ${(error as Error).message}`);
    }
  }
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}
