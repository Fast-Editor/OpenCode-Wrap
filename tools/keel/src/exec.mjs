// Thin shell helper. Zero deps; captures stdout+stderr and exit code, never throws.
import { spawn } from "node:child_process";

export function sh(cmd, { cwd, env, timeoutMs = 600_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, {
      cwd,
      env: { ...process.env, ...env },
      shell: true,
    });
    let out = "";
    let err = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout?.on("data", (d) => (out += d.toString()));
    child.stderr?.on("data", (d) => (err += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out, err: err + String(e), killed });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out, err, killed });
    });
  });
}

export function tail(text, n = 20) {
  const lines = String(text).replace(/\s+$/, "").split("\n");
  if (lines.length <= n) return lines.join("\n");
  return lines.slice(-n).join("\n");
}
