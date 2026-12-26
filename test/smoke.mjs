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
let A = server(), B, C, D;
try {
  const init = await A.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
  assert.equal(init.result.serverInfo.name, "code-link");
  assert.equal((await A.rpc("tools/list")).result.tools.length, 15);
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
  assert.match((await A.call("code_run", { prompt: "x", cwd: proj, model: ["opus"] })).error, /model/);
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
  // Effort and budget: passed on, carried over, and capped by config.json. Old finished jobs are pruned.
  assert.doesNotMatch(a.result, /--effort|--max-budget-usd/); // nothing set, nothing sent
  const e = await B.call("code_run", { prompt: "x", cwd: proj, effort: "low", max_budget_usd: 1.5, wait_seconds: 10 });
  assert.match(e.result, /--effort low --settings .* --max-budget-usd 1.5/);
  assert.match((await B.call("code_continue", { job_id: e.job_id, prompt: "y", wait_seconds: 10 })).result, /--effort low --settings .* --max-budget-usd 1.5/);
  assert.match((await B.call("code_run", { prompt: "x", cwd: proj, effort: "--x" })).error, /effort must/);
  assert.match((await B.call("code_run", { prompt: "x", cwd: proj, max_budget_usd: -1 })).error, /max_budget_usd/);
  const big = await B.call("code_run", { prompt: "x", cwd: proj, effort: "max", max_budget_usd: 50, wait_seconds: 10 });

  const oldJob = path.join(tmp, "data/jobs", c.job_id), ago = new Date(Date.now() - 40 * 86_400_000).toISOString();
  const om = JSON.parse(fs.readFileSync(path.join(oldJob, "meta.json"))); fs.writeFileSync(path.join(oldJob, "meta.json"), JSON.stringify({ ...om, startedAt: ago }));
  fs.writeFileSync(path.join(oldJob, "exit.json"), JSON.stringify({ code: 3, endedAt: ago }));
  const slow = await B.call("code_run", { prompt: "SLOW old", cwd: proj }); const sd = path.join(tmp, "data/jobs", slow.job_id, "meta.json");
  fs.writeFileSync(sd, JSON.stringify({ ...JSON.parse(fs.readFileSync(sd)), startedAt: ago })); // long-running: must survive
  const conf = (jobs) => fs.writeFileSync(path.join(tmp, "data/config.json"), JSON.stringify({ jobs }));
  conf({ maxEffort: "medium", maxBudgetUsd: 2 }); D = server();
  const h = await D.call("code_health", {});
  assert.equal(h.default_effort, "medium"); assert.equal(h.max_budget_usd, 2);
  assert.ok(!fs.existsSync(oldJob), "old job pruned"); assert.ok(fs.existsSync(sd), "running job kept"); assert.ok(fs.existsSync(path.join(tmp, "data/jobs", e.job_id)));
  const f = await D.call("code_run", { prompt: "x", cwd: proj, wait_seconds: 10 });
  assert.match(f.result, /--effort medium --settings .* --max-budget-usd 2/);
  assert.match(f.result, /"CLAUDE_CODE_EFFORT_LEVEL":"medium","CLAUDE_CODE_DISABLE_ULTRATHINK":"1".* env=medium,1$/);
  assert.match(f.warning, new RegExp(slow.job_id)); // same folder as the running job
  assert.equal((await D.call("code_run", { prompt: "x", cwd: proj, permission_mode: "plan", wait_seconds: 10 })).warning, undefined);
  fs.mkdirSync(path.join(root, "proj-two")); assert.equal((await D.call("code_run", { prompt: "x", cwd: path.join(root, "proj-two"), wait_seconds: 10 })).warning, undefined);
  assert.match((await D.call("code_run", { prompt: "x", cwd: proj, effort: "high" })).error, /limit \(medium\)/);
  assert.match((await D.call("code_run", { prompt: "x", cwd: proj, max_budget_usd: 3 })).error, /limit \(\$2\)/);
  assert.match((await D.call("code_continue", { job_id: big.job_id, prompt: "z", wait_seconds: 10 })).result, /--effort medium --settings .* --max-budget-usd 2/); // over the new limits: falls back
  await D.call("code_stop", { job_id: slow.job_id }); D.srv.kill();
  for (const jobs of [{ maxEffort: "medum" }, { maxBudgetUsd: "2" }, { effort: "max", maxEffort: "low" }, { maxeffort: "low" }, "low", null]) {
    if (jobs) conf(jobs); else fs.writeFileSync(path.join(tmp, "data/config.json"), "{ not json"); D = server();
    assert.equal((await D.call("code_health", {})).ok, false);
    assert.match((await D.call("code_run", { prompt: "x", cwd: proj })).error, /config\.json/); D.srv.kill();
  }
  const cf = path.join(tmp, "data/config.json");
  for (const raw of ['{"job":{"maxEffort":"low"}}', '{"maxBudgetUsd":2}', '{"jobs":[]}', '{"jobs":null}', '{"secretDirs":"x"}', '{"secretDirs":["~/x"]}', "[]", "LINK"]) {
    fs.rmSync(cf, { force: true }); if (raw === "LINK") fs.symlinkSync("/nonexistent/config.json", cf); else fs.writeFileSync(cf, raw);
    D = server(); assert.equal((await D.call("code_health", {})).ok, false, raw);
    assert.match((await D.call("code_run", { prompt: "x", cwd: proj })).error, /config\.json/, raw); D.srv.kill();
  }
  // An unfinished job whose process still exists is kept however old it looks, even if its start time no longer matches.
  fs.rmSync(cf); fs.writeFileSync(cf, '{"jobs":{"keepDays":0.0000001}}');
  const keep = path.join(tmp, "data/jobs", big.job_id); fs.rmSync(path.join(keep, "exit.json"));
  const km = JSON.parse(fs.readFileSync(path.join(keep, "meta.json"))); fs.writeFileSync(path.join(keep, "meta.json"), JSON.stringify({ ...km, startedAt: ago, pid: process.pid, pidStart: "x" }));
  fs.symlinkSync(proj, path.join(tmp, "data/jobs/jlinked000")); fs.writeFileSync(path.join(proj, "meta.json"), JSON.stringify({ startedAt: ago, pid: 0, cwd: proj }));
  D = server(); await D.call("code_health", {});
  assert.ok(fs.existsSync(keep)); assert.ok(fs.existsSync(path.join(proj, "meta.json"))); assert.ok(!fs.existsSync(path.join(tmp, "data/jobs", e.job_id)));
  console.log("ALL PASS");
} finally { for (const s of [A, B, C, D]) s?.srv.kill(); }
