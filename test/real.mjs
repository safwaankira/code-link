// Live check against the real Claude Code on this machine: health, one tiny read-only job, one follow-up.
import { spawn } from "node:child_process";
import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const srv = spawn("node", [path.join(here, "../src/index.js")], { stdio: ["pipe", "pipe", "inherit"] });
let buf = ""; const waiters = new Map(); let n = 0;
srv.stdout.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.get(m.id)?.(m); } });
const rpc = (method, params) => new Promise((res) => { const id = ++n; waiters.set(id, res); srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
const call = async (name, args) => { const r = (await rpc("tools/call", { name, arguments: args })).result; const t = r.content[0].text; return r.isError ? { error: t } : JSON.parse(t); };
const finish = async (j) => { while (j.state === "running") j = await call("code_status", { job_id: j.job_id, wait_seconds: 30 }); return j; };
try {
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "real", version: "0" } });
  console.log("health:", JSON.stringify(await call("code_health", {})));
  const cwd = path.join(here, "..");
  const a = await finish(await call("code_run", { prompt: "Reply with exactly one word: pong", cwd, permission_mode: "plan", max_turns: 2 }));
  console.log("run:", JSON.stringify(a));
  if (a.state === "completed") console.log("continue:", JSON.stringify(await finish(await call("code_continue", { job_id: a.job_id, prompt: "What one word did you just reply with? Answer with that word only.", max_turns: 2 }))));
} finally { srv.kill(); }
