// Run ON THE MAC: proves the evolved-action sandbox with real probes. Changes nothing outside a temp folder.
import { spawnSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { sandboxProfile, jobSandboxProfile, mcpServerCodeDirs, HOME, INSTALL } from "../src/mac-core.js";
if (process.platform !== "darwin") { console.log("SANDBOX CHECK SKIPPED (not macOS)"); process.exit(0); }
const node = fs.realpathSync(process.execPath);
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maclink-check-")));
const base = { network: false, read: [], write: [], commands: [] };
const probe = (m, js) => { const r = spawnSync("/usr/bin/sandbox-exec", ["-p", sandboxProfile(m, scratch, node), node, "-e", js], { encoding: "utf8", timeout: 30000, cwd: scratch });
  return (r.stdout || "").trim() || "ERR " + (r.stderr || r.error?.message || "").trim().split("\n").pop(); };
const rd = (p) => `try{require("fs").readFileSync(${JSON.stringify(p)});console.log("READ")}catch(e){console.log("BLOCKED "+e.code)}`;
const ls = (p) => `try{require("fs").readdirSync(${JSON.stringify(p)});console.log("READ")}catch(e){console.log("BLOCKED "+e.code)}`;
const wr = (p) => `try{require("fs").writeFileSync(${JSON.stringify(p)},"x");console.log("WROTE")}catch(e){console.log("BLOCKED "+e.code)}`;
const ex = (c, a) => `const r=require("child_process").spawnSync(${JSON.stringify(c)},${JSON.stringify(a)},{encoding:"utf8"});console.log(r.error||r.status!==0?"BLOCKED "+(r.error?.code||r.status):"RAN")`;
const net = `fetch("https://example.com").then(()=>console.log("CONNECTED")).catch(()=>console.log("BLOCKED"))`;
const readme = path.join(INSTALL, "README.md"); const envf = path.join(scratch, "..", "x"); 
const proj = { ...base, read: "projects" };
const other = fs.mkdtempSync(path.join(HOME, "maclink-other-")); process.on("exit", () => fs.rmSync(other, { recursive: true, force: true }));
const T = [
  ["node starts", probe(base, 'console.log("RAN")'), "RAN"],
  ["default: project file unreadable", probe(base, rd(readme)), "BLOCKED"],
  ["default: ~/.ssh unlistable", probe(base, ls(path.join(HOME, ".ssh"))), "BLOCKED"],
  ["default: ~/.zsh_history unreadable", probe(base, rd(path.join(HOME, ".zsh_history"))), "BLOCKED"],
  ["default: home unlistable", probe(base, ls(HOME)), "BLOCKED"],
  ["default: cannot write home", probe(base, wr(path.join(HOME, ".maclink-probe"))), "BLOCKED"],
  ["default: cannot write LaunchAgents", probe(base, wr(path.join(HOME, "Library/LaunchAgents/maclink-probe.plist"))), "BLOCKED"],
  ["default: cannot write another repo", probe(base, wr(path.join(other, ".maclink-probe"))), "BLOCKED"],
  ["default: can write its temp folder", probe(base, wr(path.join(scratch, "ok.txt"))), "WROTE"],
  ["default: no network", probe(base, net), "BLOCKED"],
  ["default: cannot run osascript", probe(base, ex("/usr/bin/osascript", ["-e", "return 1"])), "BLOCKED"],
  ["default: cannot run open", probe(base, ex("/usr/bin/open", ["-h"])), "BLOCKED"],
  ["default: cannot run sh", probe(base, ex("/bin/sh", ["-c", "true"])), "BLOCKED"],
  ["declared command runs", probe({ ...base, commands: ["/usr/bin/true"] }, ex("/usr/bin/true", [])), "RAN"],
  ["undeclared command still blocked", probe({ ...base, commands: ["/usr/bin/true"] }, ex("/usr/bin/whoami", [])), "BLOCKED"],
  ["projects: project file readable", probe(proj, rd(readme)), "READ"],
  ["projects: ~/.ssh still unlistable", probe(proj, ls(path.join(HOME, ".ssh"))), "BLOCKED"],
  ["projects: ~/.zsh_history still unreadable", probe(proj, rd(path.join(HOME, ".zsh_history"))), "BLOCKED"],
  ["projects: ~/Library still unlistable", probe(proj, ls(path.join(HOME, "Library"))), "BLOCKED"],
  ["projects: ~/.code-link still unlistable", probe(proj, ls(path.join(HOME, ".code-link"))), "BLOCKED"],
  ["projects: cannot write project", probe(proj, wr(path.join(INSTALL, ".maclink-probe"))), "BLOCKED"],
  ["declared read folder readable", probe({ ...base, read: [INSTALL] }, rd(readme)), "READ"],
  ["declared read: other project unreadable", probe({ ...base, read: [INSTALL] }, ls(other)), "BLOCKED"],
  ["network on: connects", probe({ ...base, network: true }, net), "CONNECTED"],
];
const wdir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maclink-w-"))); fs.mkdirSync(path.join(wdir, ".git/hooks"), { recursive: true });
const wm = { ...base, write: [wdir] };
T.push(["cannot signal other processes", probe(base, `try{process.kill(${process.pid},0);console.log("SIGNALLED")}catch(e){console.log("BLOCKED "+e.code)}`), "BLOCKED"],
  ["cannot list /tmp", probe(base, ls("/tmp")), "BLOCKED"], ["cannot list /Users", probe(base, ls("/Users")), "BLOCKED"], ["cannot list /Volumes", probe(base, ls("/Volumes")), "BLOCKED"],
  ["cannot write a terminal device", probe(base, `try{require("fs").openSync("/dev/ttys000","w");console.log("WROTE")}catch(e){console.log("BLOCKED "+e.code)}`), "BLOCKED"],
  ["declared write folder writable", probe(wm, wr(path.join(wdir, "ok.txt"))), "WROTE"],
  ["declared write folder: .git hooks blocked", probe(wm, wr(path.join(wdir, ".git/hooks/pre-commit"))), "BLOCKED"],
  ["can still read its own temp folder", probe(base, `require("fs").writeFileSync(${JSON.stringify(path.join(scratch, "r.txt"))},"x");` + rd(path.join(scratch, "r.txt"))), "READ"]);
fs.writeFileSync(path.join(scratch, "hello.mjs"), 'import fs from "node:fs"; console.log("RAN " + fs.readFileSync(new URL("./r.txt", import.meta.url), "utf8"));');
{ const r = spawnSync("/usr/bin/sandbox-exec", ["-p", sandboxProfile(base, scratch, node), node, path.join(scratch, "hello.mjs")], { encoding: "utf8", cwd: scratch, timeout: 30000 });
  T.push(["a script file in the temp folder runs", (r.stdout || "").trim() || "ERR " + (r.stderr || "").trim().split("\n").pop(), "RAN x"]); }
T.push(["projects: a top-level project folder is listable", probe(proj, ls(INSTALL)), "READ"], ["projects: home itself unlistable", probe(proj, ls(HOME)), "BLOCKED"]);
T.push(["projects: ~/Library/Preferences unlistable", probe(proj, ls(path.join(HOME, "Library/Preferences"))), "BLOCKED"],
  ["projects: ~/library (lowercase) unlistable", probe(proj, ls(path.join(HOME, "library/Preferences"))), "BLOCKED"],
  ["SIGTERM to another process blocked", (() => { const v = spawnSync("/bin/sleep", ["30"], { timeout: 1 }); const { spawn } = process.getBuiltinModule("node:child_process"); const victim = spawn("/bin/sleep", ["30"]);
    const out = probe(base, `try{process.kill(${victim.pid},"SIGTERM");console.log("SIGNALLED")}catch(e){console.log("BLOCKED "+e.code)}`); const alive = victim.exitCode === null && !victim.killed; victim.kill("SIGKILL"); return out; })(), "BLOCKED"]);
fs.writeFileSync(path.join(scratch, "MySecretNotes.txt"), "x");
T.push(["secret names blocked: MySecretNotes.txt", probe(base, rd(path.join(scratch, "MySecretNotes.txt"))), "BLOCKED"]);
for (const d of ["Pictures", "Movies", "Music", "Public", "Private"].map((x) => path.join(HOME, x))) if (fs.existsSync(d))
  T.push([`projects: ~/${path.basename(d)} unlistable`, probe(proj, ls(d)), "BLOCKED"], [`~/${path.basename(d)} unlistable even if declared`, probe({ ...base, read: [d] }, ls(d)), "BLOCKED"]);
// secret-named files inside a readable project
fs.writeFileSync(path.join(scratch, ".env"), "x"); fs.writeFileSync(path.join(scratch, "a.pem"), "x");
fs.writeFileSync(path.join(scratch, "secrets.json"), "x"); fs.writeFileSync(path.join(scratch, "prod.env"), "x");
T.push(["secret names blocked: secrets.json", probe(base, rd(path.join(scratch, "secrets.json"))), "BLOCKED"], ["secret names blocked: prod.env", probe(base, rd(path.join(scratch, "prod.env"))), "BLOCKED"]);
T.push(["secret names blocked: .env", probe(base, rd(path.join(scratch, ".env"))), "BLOCKED"], ["secret names blocked: .pem", probe(base, rd(path.join(scratch, "a.pem"))), "BLOCKED"]);
// upper-case names must not slip past (macOS folders are case-insensitive)
fs.writeFileSync(path.join(scratch, "b.PEM"), "x"); fs.writeFileSync(path.join(scratch, "Prod.ENV"), "x");
T.push(["secret names blocked: b.PEM", probe(base, rd(path.join(scratch, "b.PEM"))), "BLOCKED"], ["secret names blocked: Prod.ENV", probe(base, rd(path.join(scratch, "Prod.ENV"))), "BLOCKED"]);
// Job sandbox: a Claude Code job may write almost anywhere it is allowed to, except the bridge, its approvals and registered MCP servers.
{ const jp = jobSandboxProfile(); const jprobe = (js) => { const r = spawnSync("/usr/bin/sandbox-exec", ["-p", jp, node, "-e", js], { encoding: "utf8", timeout: 30000 }); return (r.stdout || "").trim() || "ERR " + (r.stderr || "").trim().split("\n").pop(); };
  const jtmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maclink-job-")));
  T.push(["job: can write an ordinary folder", jprobe(wr(path.join(jtmp, "ok.txt"))), "WROTE"], ["job: cannot write the bridge", jprobe(wr(path.join(INSTALL, ".maclink-probe"))), "BLOCKED"],
    ["job: cannot write approvals", jprobe(wr(path.join(HOME, ".code-link/mac/.maclink-probe"))), "BLOCKED"], ["job: cannot write LaunchAgents", jprobe(wr(path.join(HOME, "Library/LaunchAgents/maclink-probe.plist"))), "BLOCKED"],
    ["job: cannot write the Claude app config folder", jprobe(wr(path.join(HOME, "Library/Application Support/Claude/.maclink-probe"))), "BLOCKED"]);
  // Files that steer later runs. Appending nothing changes nothing if the sandbox fails; only files that already exist are probed.
  const ap = (p) => `try{require("fs").appendFileSync(${JSON.stringify(p)},"");console.log("WROTE")}catch(e){console.log("BLOCKED "+e.code)}`;
  for (const f of [".claude/settings.json", ".claude/CLAUDE.md", ".zshrc", ".zshenv", ".bash_profile", ".local/bin/claude"].map((x) => path.join(HOME, x)))
    if (fs.existsSync(f)) T.push([`job: cannot change ${f.replace(HOME, "~")}`, jprobe(ap(f)), "BLOCKED"]);
  for (const d of mcpServerCodeDirs()) T.push([`job: cannot write MCP server folder ${d.replace(HOME, "~")}`, jprobe(wr(path.join(d, ".maclink-probe"))), "BLOCKED"]);
  fs.rmSync(jtmp, { recursive: true, force: true }); }
let bad = 0;
for (const [name, got, want] of T) { const ok = got.startsWith(want); if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}  -> ${got}`); }
for (const f of [...mcpServerCodeDirs().map((d) => path.join(d, ".maclink-probe")), path.join(HOME, ".code-link/mac/.maclink-probe"), path.join(HOME, "Library/Application Support/Claude/.maclink-probe"), path.join(HOME, ".maclink-probe"), path.join(HOME, "Library/LaunchAgents/maclink-probe.plist"), path.join(other, ".maclink-probe"), path.join(INSTALL, ".maclink-probe")]) if (fs.existsSync(f)) { console.log("LEFTOVER (remove by hand): " + f); bad++; }
fs.rmSync(scratch, { recursive: true, force: true }); fs.rmSync(wdir, { recursive: true, force: true });
console.log(bad ? `SANDBOX CHECK: ${bad} FAILED` : "SANDBOX CHECK: ALL PASS");
