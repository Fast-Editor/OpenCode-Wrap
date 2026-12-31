// R3 (impl checks) and R0/R1 (behavior commands) share one shape: named shell
// commands run at the repo root; a non-zero exit is a failure unless optional.
import { sh, tail } from "../exec.mjs";

export async function runCommands(commands, repoRoot, { env } = {}) {
  const results = [];
  for (const c of commands) {
    const res = await sh(c.run, { cwd: repoRoot, env, timeoutMs: 900_000 });
    const pass = res.code === 0;
    results.push({
      name: c.name,
      run: c.run,
      optional: c.optional,
      pass,
      code: res.code,
      status: pass ? "pass" : c.optional ? "skipped" : "fail",
      log: tail(`${res.out}\n${res.err}`, 12),
    });
  }
  return results;
}
