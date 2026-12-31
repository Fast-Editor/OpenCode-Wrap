#!/usr/bin/env node
// Keel — prove what a change can't break, and report the evidence ladder.
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, ConfigError } from "../src/config.mjs";
import { runLadder } from "../src/run.mjs";
import { renderReport } from "../src/report.mjs";
import { postReview } from "../src/post.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) args[key] = true;
      else {
        args[key] = next;
        i++;
      }
    } else args._.push(a);
  }
  return args;
}

function pkgVersion() {
  try {
    return JSON.parse(readFileSync(join(HERE, "..", "package.json"), "utf8")).version;
  } catch {
    return "0.0.0";
  }
}

const HELP = `keel v${pkgVersion()} — prove what a change can't break.

Usage:
  keel run   [--config <path>] [--repo <dir>] [--out <file>]
             [--post owner/repo#N] [--lean-path <dir>] [--quiet]
  keel init  [--repo <dir>]        scaffold a starter keel.yaml
  keel schema                      print the keel.yaml JSON schema
  keel --help | --version

'keel run' loads keel.yaml, runs the evidence ladder (R2 Lean proofs,
R3 implementation checks, R0/R1 behavior commands), prints a markdown
report, and exits non-zero if the verdict is FAIL.

  --config     path to keel.yaml (default: <repo>/keel.yaml)
  --repo       repo root (default: directory containing the config, or cwd)
  --out        also write the report to a file
  --post       post the report as a PR review via the gh CLI
  --lean-path  prepend this dir to PATH for the Lean build step
  --quiet      print only the verdict line to stdout (report still goes to --out)
`;

const STARTER = `version: 0
name: my-repo
invariant: "State the one cross-cutting safety property in plain words."

# R2 — machine-checked proofs about a Lean model.
# keel runs \`build\` in \`dir\`, then reads each property's trust base from the
# build output's \`#print axioms <name>\` lines.
model:
  dir: verification
  build: lake build
  properties:
    - name: my_safety_theorem
      kind: proved        # proved | witness
      claim: "What this theorem establishes, in one line."

# R3 — implementation checks (any shell command; non-zero = fail).
checks:
  - name: unit tests
    run: npm test
  - name: typecheck
    run: npm run typecheck

# R0/R1 — optional behavioral / trace commands.
behavior: []
`;

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const cmd = args._[0];

  if (args.help || args.version || !cmd) {
    if (args.version) console.log(pkgVersion());
    else console.log(HELP);
    return 0;
  }

  if (cmd === "schema") {
    console.log(readFileSync(join(HERE, "..", "keel.schema.json"), "utf8"));
    return 0;
  }

  if (cmd === "init") {
    const repo = resolve(args.repo || process.cwd());
    const target = join(repo, "keel.yaml");
    if (existsSync(target)) {
      console.error(`refusing to overwrite ${target}`);
      return 1;
    }
    writeFileSync(target, STARTER);
    console.log(`wrote ${target}`);
    return 0;
  }

  if (cmd !== "run") {
    console.error(`unknown command: ${cmd}\n`);
    console.log(HELP);
    return 2;
  }

  // keel run
  let configPath = args.config;
  if (!configPath) {
    const repo = resolve(args.repo || process.cwd());
    configPath = join(repo, "keel.yaml");
  }
  let config;
  try {
    config = loadConfig(configPath);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`config error: ${e.message}`);
      return 2;
    }
    throw e;
  }
  if (args.repo) config.repoRoot = resolve(args.repo);

  const result = await runLadder(config, { leanPath: args["lean-path"] });
  const report = renderReport(result);

  if (args.out) {
    writeFileSync(resolve(args.out), report);
  }
  if (args.quiet) {
    console.log(`${result.verdict.pass ? "PASS" : "FAIL"} — ${result.verdict.summary}`);
  } else {
    console.log(report);
  }

  if (args.post) {
    try {
      const { url } = await postReview(args.post, report);
      console.error(`posted review${url ? `: ${url}` : ""}`);
    } catch (e) {
      console.error(`post failed: ${e.message}`);
      return 1;
    }
  }

  return result.verdict.pass ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err?.stack || String(err));
    process.exit(2);
  }
);
