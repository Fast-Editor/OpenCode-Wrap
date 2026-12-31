// Load and validate a keel.yaml config into a normalized shape.
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { parseYaml } from "./yaml.mjs";

export class ConfigError extends Error {}

function asArray(v, where) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new ConfigError(`${where} must be a list`);
  return v;
}

function asString(v, where) {
  if (typeof v !== "string" || v.trim() === "")
    throw new ConfigError(`${where} must be a non-empty string`);
  return v;
}

export function loadConfig(configPath) {
  const path = resolve(configPath);
  if (!existsSync(path)) throw new ConfigError(`config not found: ${path}`);
  let doc;
  try {
    doc = parseYaml(readFileSync(path, "utf8"));
  } catch (e) {
    throw new ConfigError(`failed to parse ${path}: ${e.message}`);
  }
  if (doc == null || typeof doc !== "object" || Array.isArray(doc))
    throw new ConfigError("config root must be a mapping");

  const name = asString(doc.name, "name");
  const invariant = typeof doc.invariant === "string" ? doc.invariant : "";

  // model (optional — a repo may have only behavioral/impl checks)
  let model = null;
  if (doc.model != null) {
    if (typeof doc.model !== "object" || Array.isArray(doc.model))
      throw new ConfigError("model must be a mapping");
    const dir = asString(doc.model.dir, "model.dir");
    const properties = asArray(doc.model.properties, "model.properties").map((p, i) => {
      if (typeof p !== "object" || p == null || Array.isArray(p))
        throw new ConfigError(`model.properties[${i}] must be a mapping`);
      const pname = asString(p.name, `model.properties[${i}].name`);
      const kind = p.kind ?? "proved";
      if (kind !== "proved" && kind !== "witness")
        throw new ConfigError(`model.properties[${i}].kind must be 'proved' or 'witness'`);
      return { name: pname, kind, claim: typeof p.claim === "string" ? p.claim : "" };
    });
    const build = typeof doc.model.build === "string" ? doc.model.build : "lake build";
    model = { dir, properties, build };
  }

  const normalizeCmds = (list, where) =>
    asArray(list, where).map((c, i) => {
      if (typeof c !== "object" || c == null || Array.isArray(c))
        throw new ConfigError(`${where}[${i}] must be a mapping`);
      return {
        name: asString(c.name, `${where}[${i}].name`),
        run: asString(c.run, `${where}[${i}].run`),
        optional: c.optional === true,
      };
    });

  const checks = normalizeCmds(doc.checks, "checks");
  const behavior = normalizeCmds(doc.behavior, "behavior");

  if (!model && checks.length === 0 && behavior.length === 0)
    throw new ConfigError("config must declare at least one of model / checks / behavior");

  return {
    version: doc.version ?? 0,
    name,
    invariant,
    repoRoot: dirname(path),
    model,
    checks,
    behavior,
  };
}
