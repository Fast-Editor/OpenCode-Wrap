// Post a report as a GitHub PR review comment, via the `gh` CLI.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sh } from "./exec.mjs";

// target: "owner/repo#number"
export function parseTarget(target) {
  const m = String(target).match(/^([^/]+)\/([^#]+)#(\d+)$/);
  if (!m) throw new Error(`--post expects owner/repo#number, got: ${target}`);
  return { owner: m[1], repo: m[2], number: Number(m[3]) };
}

export async function postReview(target, markdown) {
  const { owner, repo, number } = parseTarget(target);
  const file = join(tmpdir(), `keel-report-${Date.now()}.md`);
  writeFileSync(file, markdown);
  const cmd = `gh api repos/${owner}/${repo}/pulls/${number}/reviews -f event=COMMENT -F body=@${file}`;
  const res = await sh(cmd);
  if (res.code !== 0) {
    throw new Error(`gh review post failed (exit ${res.code}): ${res.err || res.out}`);
  }
  let url = "";
  try {
    url = JSON.parse(res.out).html_url || "";
  } catch {
    /* ignore */
  }
  return { url };
}
