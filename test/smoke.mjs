// End-to-end check of the MCP server over stdio, using the fake claude.
import { spawn } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codelink-"));
const root = path.join(tmp, "home"); const proj = path.join(root, "proj");
fs.mkdirSync(proj, { recursive: true }); fs.mkdirSync(path.join(root, "served/dist"), { recursive: true }); fs.writeFileSync(path.join(root, "served/dist/index.js"), "");
const cfg = path.join(tmp, "claude-config.json"); fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { served: { command: "node", args: [path.join(root, "served/dist/index.js")] } } })); fs.mkdirSync(path.join(root, ".ssh")); fs.mkdirSync(path.join(root, "Library"));
function server(extraEnv = {}) {
  const srv = spawn("node", [path.join(here, "../src/index.js")], { stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, CODE_LINK_ROOT: root, CODE_LINK_HOME: path.join(tmp, "data"), CODE_LINK_CLAUDE: path.join(here, "fake-claude.mjs"), CODE_LINK_MAX_JOBS: "2", CODE_LINK_TEST_CONFIG: cfg, ...extraEnv } });
  let buf = ""; const waiters = new Map(); let n = 0;
  srv.stdout.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.get(m.id)?.(m); } });
  const rpc = (method, params) => new Promise((res) => { const id = ++n; waiters.set(id, res); srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const call = async (name, args) => { const r = (await rpc("tools/call", { name, arguments: args })).result; const t = r.content[0].text; return r.isError ? { error: t } : JSON.parse(t); };
  return { srv, rpc, call };
}
let A = server(), B, C;
try {
  const init = await A.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
  assert.equal(init.result.serverInfo.name, "code-link");
  assert.equal((await A.rpc("tools/list")).result.tools.length, 14);
  assert.equal((await A.call("code_health", {})).ok, true);

  const a = await A.call("code_run", { prompt: "hello", cwd: proj, model: "sonnet", wait_seconds: 10 });
  assert.equal(a.state, "completed"); assert.match(a.result, /done: hello/); assert.match(a.result, /--permission-mode acceptEdits/);
  assert.match(a.result, /--setting-sources user/); assert.match(a.result, /--model sonnet/);
  assert.equal(a.session_id, "11111111-2222-3333-4444-555555555555"); assert.equal(a.tools_used, 1);

  const b = await A.call("code_continue", { job_id: a.job_id, prompt: "more", project_settings: true, wait_seconds: 10 });
  assert.equal(b.state, "completed"); assert.match(b.result, /--resume 11111111-2222-3333-4444-555555555555/); assert.match(b.result, /--model sonnet/);
  assert.doesNotMatch(b.result, /--setting-sources/);

  for (const bad of [root, path.join(root, ".ssh"), path.join(root, "Library"), "/etc", "relative/x", path.join(root, "nope")]) assert.ok((await A.call("code_run", { prompt: "x", cwd: bad })).error, "should block " + bad);
  assert.match((await A.call("code_run", { prompt: "x", cwd: proj, permission_mode: "bypassPermissions" })).error, /permission_mode/);
  assert.match((await A.call("code_run", { prompt: "x", cwd: proj, model: "a; rm -rf" })).error, /model/);
  assert.match((await A.call("code_run", { prompt: "x", cwd: proj, model: "--dangerously-skip-permissions" })).error, /model/);
  const noResume = await A.call("code_run", { prompt: "x", cwd: proj, resume: "--dangerously-skip-permissions", wait_seconds: 10 });
  assert.doesNotMatch(noResume.result, /--resume/); // code_run ignores resume
  assert.match((await A.call("code_status", { job_id: "../../etc" })).error, /bad job_id/);

  // a folder that holds a registered MCP server is read-only for jobs
  if (process.platform !== "darwin") { // on a Mac the test config override is off, so the real config decides
  assert.match((await A.call("code_run", { prompt: "x", cwd: path.join(root, "served") })).error, /registered MCP server/);
  assert.match((await A.call("code_run", { prompt: "x", cwd: path.join(root, "served/dist"), permission_mode: "auto" })).error, /registered MCP server/);
  }
  assert.equal((await A.call("code_run", { prompt: "look", cwd: path.join(root, "served"), permission_mode: "plan", wait_seconds: 10 })).state, "completed");
  const c = await A.call("code_run", { prompt: "CRASH", cwd: proj, wait_seconds: 10 });
  assert.equal(c.state, "failed"); assert.match(c.error, /boom/);

  const s1 = await A.call("code_run", { prompt: "SLOW 1", cwd: proj }); assert.equal(s1.state, "running");
  const s2 = await A.call("code_run", { prompt: "SLOW 2", cwd: proj }); assert.equal(s2.state, "running");
  assert.match((await A.call("code_run", { prompt: "SLOW 3", cwd: proj })).error, /job cap/);
  assert.match((await A.call("code_continue", { job_id: s1.job_id, prompt: "x" })).error, /still running/);

  // Restart the server: jobs keep running and a fresh server still sees and stops them.
  A.srv.kill(); B = server();
  assert.equal((await B.call("code_status", { job_id: s1.job_id })).state, "running");
  assert.equal((await B.call("code_stop", { job_id: s1.job_id })).state, "stopped");
  assert.equal((await B.call("code_stop", { job_id: s2.job_id })).state, "stopped");

  // Time limit is enforced by the job's own wrapper, even after its server is gone.
  C = server({ CODE_LINK_MAX_MINUTES: "0.03" });
  const t = await C.call("code_run", { prompt: "SLOW t", cwd: proj }); C.srv.kill();
  assert.equal((await B.call("code_status", { job_id: t.job_id, wait_seconds: 15 })).state, "timed_out");

  // A reused pid (wrong start time) must not count as running.
  const d = path.join(tmp, "data/jobs", a.job_id); fs.rmSync(path.join(d, "exit.json"));
  const m = JSON.parse(fs.readFileSync(path.join(d, "meta.json"))); fs.writeFileSync(path.join(d, "meta.json"), JSON.stringify({ ...m, pid: process.pid, pidStart: "Thu Jan  1 00:00:00 1970" }));
  assert.equal((await B.call("code_status", { job_id: a.job_id })).state, "completed");
  assert.ok((await B.call("code_jobs", {})).length >= 6);
  console.log("ALL PASS");
} finally { for (const s of [A, B, C]) s?.srv.kill(); }
