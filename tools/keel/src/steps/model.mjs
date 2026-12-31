// R2 — model proofs. Runs the Lean build, then reads each declared property's
// trust base from the build output's `#print axioms` lines.
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { sh, tail } from "../exec.mjs";

// Parse one property's axiom line out of combined lake output.
// Matches: '<Namespace.>name' depends on axioms: [a, b]   -> trust base = [a, b]
//          '<Namespace.>name' does not depend on any axioms -> trust base = []
export function axiomsFor(name, output) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `'[\\w.]*\\b${esc}' (?:depends on axioms: \\[([^\\]]*)\\]|(does not depend on any axioms))`
  );
  const m = output.match(re);
  if (!m) return { found: false };
  if (m[2]) return { found: true, axioms: [] };
  const axioms = m[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return { found: true, axioms };
}

export async function runModel(model, repoRoot, { leanPath } = {}) {
  const dir = resolve(repoRoot, model.dir);
  if (!existsSync(dir)) {
    return {
      ran: false,
      ok: false,
      error: `model.dir not found: ${dir}`,
      properties: model.properties.map((p) => ({ ...p, status: "unknown" })),
    };
  }
  const env = leanPath ? { PATH: `${leanPath}:${process.env.PATH}` } : {};
  const res = await sh(model.build, { cwd: dir, env, timeoutMs: 900_000 });
  const output = `${res.out}\n${res.err}`;
  const buildOk = res.code === 0;

  const properties = model.properties.map((p) => {
    const ax = axiomsFor(p.name, output);
    let status;
    if (!buildOk) status = "unknown"; // build failed: trust nothing
    else if (!ax.found) status = "missing"; // declared but no #print axioms line
    else status = "checked";
    return {
      ...p,
      status,
      axioms: ax.axioms, // undefined when not found
      trustBase:
        status === "checked"
          ? ax.axioms.length === 0
            ? "no axioms"
            : ax.axioms.join(", ")
          : undefined,
    };
  });

  return {
    ran: true,
    ok: buildOk && properties.every((p) => p.status === "checked"),
    buildOk,
    build: model.build,
    dir,
    log: tail(output, 15),
    properties,
  };
}
