#!/usr/bin/env node
// Per-job wrapper: runs Claude Code, enforces the time limit, records how it ended.
// It is its own process, so limits and exit state survive a restart of the MCP server.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const d = process.argv[2];
const run = JSON.parse(fs.readFileSync(path.join(d, "run.json"), "utf8"));
const open = (name, flag) => fs.openSync(path.join(d, name), flag, 0o600);
let timedOut = false, done = false;
const finish = (code, error) => {
  if (done) return; done = true;
  fs.writeFileSync(path.join(d, "exit.json"), JSON.stringify({ code, timedOut, error: error || null, endedAt: new Date().toISOString() }), { mode: 0o600 });
  process.exit(0);
};
// Own process group, so a stop or timeout also ends any tool subprocesses Claude Code started.
// On macOS the whole job runs under a sandbox profile that blocks writes to the bridge, its approvals and registered MCP servers.
const [bin, args] = run.sandbox ? ["/usr/bin/sandbox-exec", ["-p", run.sandbox, run.bin, ...run.args]] : [run.bin, run.args];
const child = spawn(bin, args, { cwd: run.cwd, detached: true, stdio: [open("prompt.txt", "r"), open("out.jsonl", "a"), open("err.log", "a")], env: process.env });
child.on("error", (e) => finish(-1, `could not start Claude Code: ${e.message}`));
child.on("exit", (code, sig) => finish(code ?? -1, sig ? `ended by ${sig}` : null));
const signal = (sig) => { try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch {} } };
const kill = () => { signal("SIGTERM"); setTimeout(() => signal("SIGKILL"), 3000); };
setTimeout(() => { timedOut = true; kill(); }, run.maxMinutes * 60_000);
process.on("SIGTERM", kill);
process.on("SIGINT", kill);
