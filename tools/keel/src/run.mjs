// Orchestrate the evidence ladder for one revision of a repo.
import { sh } from "./exec.mjs";
import { runModel } from "./steps/model.mjs";
import { runCommands } from "./steps/commands.mjs";

async function revisionOf(repoRoot) {
  const res = await sh("git rev-parse --short HEAD", { cwd: repoRoot });
  return res.code === 0 ? res.out.trim() : "(no git)";
}

export async function runLadder(config, { leanPath } = {}) {
  const revision = await revisionOf(config.repoRoot);

  const model = config.model
    ? await runModel(config.model, config.repoRoot, { leanPath })
    : null;
  const env = leanPath ? { PATH: `${leanPath}:${process.env.PATH}` } : {};
  const checks = await runCommands(config.checks, config.repoRoot, { env });
  const behavior = await runCommands(config.behavior, config.repoRoot, { env });

  // Verdict.
  const obligations = [];
  if (model) {
    if (!model.ran) obligations.push(`model did not run: ${model.error}`);
    else if (!model.buildOk) obligations.push(`model build failed (\`${model.build}\`)`);
    for (const p of model.properties) {
      if (p.status === "missing")
        obligations.push(`property \`${p.name}\` declared but has no \`#print axioms\` line`);
      if (p.status === "unknown")
        obligations.push(`property \`${p.name}\` could not be checked (build failed)`);
    }
  }
  for (const c of checks) if (c.status === "fail") obligations.push(`check failed: ${c.name} (\`${c.run}\`)`);
  for (const b of behavior) if (b.status === "fail") obligations.push(`behavior failed: ${b.name} (\`${b.run}\`)`);

  const modelOk = !model || model.ok;
  const checksOk = checks.every((c) => c.status !== "fail");
  const behaviorOk = behavior.every((b) => b.status !== "fail");
  const pass = modelOk && checksOk && behaviorOk;

  const parts = [];
  if (model) parts.push(modelOk ? `model proofs green` : `model proofs not green`);
  if (checks.length) parts.push(`${checks.filter((c) => c.pass).length}/${checks.length} checks pass`);
  if (behavior.length) parts.push(`${behavior.filter((b) => b.pass).length}/${behavior.length} behavior checks pass`);
  const summary = parts.join(" · ") || "nothing to run";

  return {
    config,
    revision,
    generatedAt: new Date().toISOString(),
    model,
    checks,
    behavior,
    verdict: { pass, summary, obligations },
  };
}
