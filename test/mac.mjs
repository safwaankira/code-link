// Mac Link checks (off-Mac, so windows are answered by MAC_LINK_TEST_APPROVE and there is no sandbox).
if (process.platform === "darwin") { console.log("MAC SKIPPED: on a Mac the test overrides are off, so this would touch the real config and open real windows."); process.exit(0); }
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maclink-"));
const root = path.join(tmp, "home"); fs.mkdirSync(path.join(root, "proj/src"), { recursive: true }); fs.mkdirSync(path.join(root, ".ssh"));
fs.writeFileSync(path.join(root, "proj/src/index.js"), ""); fs.writeFileSync(path.join(root, ".ssh/x.js"), ""); fs.writeFileSync(path.join(root, "loose.js"), "");
const config = path.join(tmp, "config.json"); fs.writeFileSync(config, JSON.stringify({ mcpServers: { old: { command: "node", args: ["/x.js"], env: { SECRET: "s3cret" } } }, preferences: { a: 1 } }));
const data = path.join(tmp, "data");
function server(approve) {
  const srv = spawn("node", [path.join(here, "../src/index.js")], { stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, CODE_LINK_ROOT: root, CODE_LINK_HOME: data, CODE_LINK_TEST_CONFIG: config, MAC_LINK_TEST_APPROVE: approve } });
  let buf = ""; const waiters = new Map(); let n = 0;
  srv.stdout.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.get(m.id)?.(m); } });
  const rpc = (method, params) => new Promise((res) => { const id = ++n; waiters.set(id, res); srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const call = async (name, args) => { const r = (await rpc("tools/call", { name, arguments: args || {} })).result; const t = r.content[0].text; return r.isError ? { error: t } : JSON.parse(t); };
  return { srv, call };
}
const D = server("deny"), A = server("allow"), W = server("remember");
const script = path.join(root, "proj/src/index.js");
try {
  assert.equal((await D.call("mac_do", { action: "info" })).status, "done");
  assert.ok(Array.isArray((await D.call("mac_do", { action: "processes", args: { query: "node" } })).output));
  assert.ok((await D.call("mac_do", { action: "processes", args: { query: "a; rm -rf /" } })).error);
  const list = (await D.call("mac_do", { action: "mcp_list" })).output; assert.equal(list[0].name, "old"); assert.ok(!JSON.stringify(list).includes("s3cret"));
  for (const no of ["rm_everything", "toString"]) assert.match((await D.call("mac_do", { action: no })).error, /no such action/);

  // change actions: denied leaves the config alone; allowed backs it up and edits it; bad paths never reach a dialog
  assert.equal((await D.call("mac_do", { action: "mcp_register", args: { name: "new-one", script } })).status, "denied");
  assert.ok(!fs.readFileSync(config, "utf8").includes("new-one"));
  for (const bad of [path.join(root, ".ssh/x.js"), path.join(root, "loose.js"), "/etc/passwd", path.join(root, "proj/src/nope.js")]) assert.ok((await A.call("mac_do", { action: "mcp_register", args: { name: "new-one", script: bad } })).error, bad);
  assert.ok((await A.call("mac_do", { action: "mcp_register", args: { name: "Bad Name", script } })).error);
  const reg = await A.call("mac_do", { action: "mcp_register", args: { name: "new-one", script } }); assert.equal(reg.status, "done");
  const c = JSON.parse(fs.readFileSync(config, "utf8")); assert.deepEqual(c.mcpServers["new-one"], { command: "node", args: [fs.realpathSync(script)] });
  assert.equal(c.mcpServers.old.env.SECRET, "s3cret"); assert.equal(c.preferences.a, 1); assert.ok(fs.existsSync(path.join(tmp, reg.output.backup)));
  assert.match((await A.call("mac_do", { action: "mcp_register", args: { name: "new-one", script } })).error, /already registered/);
  assert.ok((await A.call("mac_do", { action: "restart_app", args: { app: "Terminal" } })).error);
  // connectors are never pre-approved: "remember" counts as a single yes, and old saved approvals are ignored
  assert.equal((await W.call("mac_do", { action: "mcp_unregister", args: { name: "new-one" } })).status, "done");
  const regFile = path.join(data, "mac/registry.json");
  fs.writeFileSync(regFile, JSON.stringify({ allow: { "mcp_unregister:old": true }, actions: {} }));
  assert.equal((await D.call("mac_do", { action: "mcp_unregister", args: { name: "old" } })).status, "denied");
  assert.deepEqual((await D.call("mac_actions")).dont_ask_again, []);
  assert.match((await A.call("mac_do", { action: "mcp_unregister", args: { name: "nope" } })).error, /not registered/);
  // "remember" sticks for that exact app only, and can be undone
  assert.equal((await D.call("mac_do", { action: "restart_app", args: { app: "Claude" } })).status, "denied");
  assert.equal((await W.call("mac_do", { action: "restart_app", args: { app: "Claude" } })).status, "done");
  assert.equal((await D.call("mac_do", { action: "restart_app", args: { app: "Claude" } })).status, "done");
  assert.deepEqual((await D.call("mac_actions")).dont_ask_again, ["restart_app:Claude"]);
  assert.ok((await D.call("mac_ask_again", { key: "toString" })).error);
  await D.call("mac_ask_again", { key: "restart_app:Claude" });
  assert.equal((await D.call("mac_do", { action: "restart_app", args: { app: "Claude" } })).status, "denied");
  // a connector or its file that changes while the window is open is refused
  const run = (req, answer = "allow") => { const d = path.join(data, "mac/requests", "r" + Math.random().toString(36).slice(2, 10)); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "req.json"), JSON.stringify(req));
    spawnSync("node", [path.join(here, "../src/approve.js"), d], { env: { ...process.env, CODE_LINK_ROOT: root, CODE_LINK_HOME: data, CODE_LINK_TEST_CONFIG: config, MAC_LINK_TEST_APPROVE: answer } });
    return JSON.parse(fs.readFileSync(path.join(d, "result.json"))); };
  assert.match(run({ kind: "run", action: "mcp_unregister", args: { name: "old", was: "stale" }, key: null, needsApproval: true }).error, /changed after approval/);
  assert.match(run({ kind: "run", action: "mcp_register", args: { name: "new-one", script: fs.realpathSync(script), replace: false, fileSha: "stale", was: null }, key: null, needsApproval: true }).error, /changed after approval/);
  assert.ok(JSON.parse(fs.readFileSync(config, "utf8")).mcpServers.old);
  assert.ok((await D.call("mac_do", { action: "processes", args: { query: ".." } })).error);

  // evolution: wish -> propose -> (inactive) -> activate by user -> run -> tamper is refused -> retire
  assert.equal((await D.call("mac_wish", { need: "List the largest folders in a project folder." })).recorded, true);
  const code = 'import fs from "node:fs";\nexport default async function (args) { return { doubled: args.n * 2, hasFs: typeof fs.readFileSync }; }\n';
  assert.ok((await D.call("mac_propose", { name: "info", description: "shadow a builtin action", risk: "read", code })).error);
  assert.ok((await D.call("mac_propose", { name: "x", description: "bad name here", risk: "read", code })).error);
  assert.match((await D.call("mac_propose", { name: "broken_one", description: "does not parse at all", risk: "read", code: "export default async function (a) { return {{ }" })).error, /parse/);
  assert.match((await D.call("mac_propose", { name: "flood_it", description: "line one\n\n\n\nline two pushes text down", risk: "read", code })).error, /one line/);
  assert.match((await D.call("mac_propose", { name: "writer_it", description: "A read action asking to write.", risk: "read", write: [path.join(root, "proj")], code })).error, /cannot ask for write/);
  fs.mkdirSync(path.join(root, "oldsrv"), { recursive: true }); fs.writeFileSync(path.join(root, "oldsrv/x.js"), "");
  { const c0 = JSON.parse(fs.readFileSync(config, "utf8")); c0.mcpServers.oldsrv = { command: "node", args: [path.join(root, "oldsrv/x.js")] }; fs.writeFileSync(config, JSON.stringify(c0)); }
  assert.match((await D.call("mac_propose", { name: "srv_writer", description: "Wants to write into an MCP server folder.", risk: "change", write: [path.join(root, "oldsrv")], code })).error, /registered MCP server/);
  assert.ok((await D.call("mac_propose", { name: "secret_it", description: "Wants a blocked folder to read.", risk: "read", read: [path.join(root, ".ssh")], code })).error);
  for (const c of ["/usr/bin/osascript", "/usr/bin/open", "/bin/SH", "/usr/bin/OsaScript", "/tmp/evil", "/usr/bin/../bin/sh"]) assert.ok((await D.call("mac_propose", { name: "cmd_it", description: "Wants a program it may not run.", risk: "read", commands: [c], code })).error, c);
  assert.equal((await D.call("mac_propose", { name: "double_it", description: "Doubles a number (test action).", risk: "change", code, reason: "test" })).proposed, "double_it");
  assert.match((await D.call("mac_do", { action: "double_it", args: { n: 2 } })).error, /no such action/); // proposed is not active
  assert.equal((await D.call("mac_activate", { name: "double_it" })).status, "denied");
  assert.match((await D.call("mac_do", { action: "double_it", args: { n: 2 } })).error, /no such action/);
  // H2: a proposal swapped while the dialog is open (same code, looser risk) must not activate
  const helper = path.join(here, "../src/approve.js"); const pdir = path.join(data, "mac/proposals/double_it");
  const before = JSON.parse(fs.readFileSync(path.join(pdir, "meta.json")));
  const rd = path.join(data, "mac/requests/rswaptest1"); fs.mkdirSync(rd, { recursive: true });
  fs.writeFileSync(path.join(rd, "req.json"), JSON.stringify({ id: "rswaptest1", kind: "activate", action: "double_it", specHash: before.specHash, needsApproval: true }));
  await D.call("mac_propose", { name: "double_it", description: "Doubles a number (test action).", risk: "read", network: true, code });
  
  spawnSync("node", [helper, rd], { env: { ...process.env, CODE_LINK_ROOT: root, CODE_LINK_HOME: data, MAC_LINK_TEST_APPROVE: "allow" } });
  assert.match(JSON.parse(fs.readFileSync(path.join(rd, "result.json"))).error, /changed after you were asked/);
  assert.match((await D.call("mac_do", { action: "double_it", args: { n: 2 } })).error, /no such action/);
  await D.call("mac_propose", { name: "double_it", description: "Doubles a number (test action).", risk: "change", code, reason: "test" });
  assert.equal((await A.call("mac_activate", { name: "double_it" })).status, "done");
  assert.equal((await D.call("mac_do", { action: "double_it", args: { n: 2 } })).status, "denied"); // change-risk still asks per run
  assert.deepEqual((await A.call("mac_do", { action: "double_it", args: { n: 21 } })).output, { doubled: 42, hasFs: "function" });
  assert.match((await A.call("mac_do", { action: "double_it", args: { n: "x".repeat(21000) } })).error, /too long to show/);
  { // six waiting approvals is one too many
    const ds = [...Array(5)].map((_, i) => path.join(data, "mac/requests", `rwait${i}abc`)); for (const d of ds) { fs.mkdirSync(d); fs.writeFileSync(path.join(d, "helper.json"), JSON.stringify({ pid: process.pid })); fs.writeFileSync(path.join(d, "req.json"), JSON.stringify({ needsApproval: true })); }
    assert.match((await A.call("mac_do", { action: "double_it", args: { n: 1 } })).error, /already waiting/); 
    for (const d of ds) fs.writeFileSync(path.join(d, "helper.json"), JSON.stringify({ pid: 99999999 })); // helpers that died don't count
    assert.equal((await D.call("mac_do", { action: "double_it", args: { n: 1 } })).status, "denied"); for (const d of ds) fs.rmSync(d, { recursive: true }); }
  // a request written for one version, or before "ask again", is decided when it runs, not when it was written
  const act = JSON.parse(fs.readFileSync(regFile)).actions.double_it;
  assert.match(run({ kind: "run", action: "double_it", args: { n: 1 }, key: "evolved:double_it", specHash: "older", needsApproval: false }).error, /different version/);
  assert.equal(run({ kind: "run", action: "double_it", args: { n: 1 }, key: "evolved:double_it", specHash: act.specHash, needsApproval: false }, "deny").status, "denied");
  assert.equal(run({ kind: "run", action: "restart_app", args: { app: "Claude" }, key: "restart_app:Claude", needsApproval: false }, "deny").status, "denied");
  // an unreadable approvals file is an error, never "no approvals yet"
  { const keep = fs.readFileSync(regFile); fs.writeFileSync(regFile, "{"); assert.match((await A.call("mac_retire", { name: "double_it" })).error, /can't be read/); assert.equal(fs.readFileSync(regFile, "utf8"), "{");
    for (const odd of ["[]", "null", '{"allow":"x"}']) { fs.writeFileSync(regFile, odd); assert.match((await A.call("mac_retire", { name: "double_it" })).error, /can't be read/); } fs.writeFileSync(regFile, keep); }
  fs.mkdirSync(path.join(root, "Pictures"), { recursive: true });
  assert.match((await D.call("mac_propose", { name: "pics_it", description: "Wants to read the Pictures folder.", risk: "read", read: [path.join(root, "Pictures")], code })).error, /blocked location/);
  const listed = await D.call("mac_actions"); assert.equal(listed.evolved[0].name, "double_it"); assert.equal(listed.builtin.length, 6); assert.equal(listed.proposals.length, 0);
  fs.appendFileSync(path.join(data, "mac/actions/double_it.mjs"), "\n// tampered");
  assert.match((await A.call("mac_do", { action: "double_it", args: { n: 1 } })).error, /changed since it was approved/);
  const ev = await D.call("mac_evolve"); assert.equal(ev.wishes.length, 1); assert.ok(ev.recent_failures.length >= 2); assert.ok(ev.use_counts.info >= 1);
  assert.equal((await D.call("mac_retire", { name: "double_it" })).retired, "double_it");
  assert.match((await A.call("mac_do", { action: "double_it", args: { n: 1 } })).error, /no such action/);
  // the bridge's own folder is read-only for jobs
  console.log("MAC ALL PASS");
} finally { for (const s of [D, A, W]) s.srv.kill(); }
