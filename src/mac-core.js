// Mac Link core: a fixed menu of Mac chores plus user-approved "evolved" actions. There is no run-any-command path.
import { execFileSync, spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const IS_MAC = process.platform === "darwin";
export const HOME = os.homedir();
export const INSTALL = fs.realpathSync.native(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const TEST = (k) => (IS_MAC ? undefined : process.env[k]); // test overrides never apply on a Mac
const DATA = process.env.CODE_LINK_HOME || path.join(HOME, ".code-link");
export const MAC = path.join(DATA, "mac");
export const DIR = { actions: path.join(MAC, "actions"), proposals: path.join(MAC, "proposals"), requests: path.join(MAC, "requests") };
for (const d of Object.values(DIR)) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
const ROOT = fs.realpathSync.native(TEST("CODE_LINK_ROOT") || HOME);
const CONFIG = TEST("CODE_LINK_TEST_CONFIG") || path.join(HOME, "Library/Application Support/Claude/claude_desktop_config.json");
// Optional per-machine settings in ~/.code-link/config.json (see README): extra apps, secret folders and write-protected folders.
// If the file exists but can't be read as settings, CONFIG_ERROR says so and Claude Code jobs are refused, because its limits are unknown.
// Approved Mac Link actions are refused too, because the secret folders you listed would be missing from their sandbox.
export let CONFIG_ERROR = null;
export const USER = (() => {
  const f = path.join(DATA, "config.json");
  try { fs.lstatSync(f); } catch (e) { if (e.code === "ENOENT") return {}; } // no file at all; a dangling link still counts as a file
  try {
    const v = JSON.parse(fs.readFileSync(f, "utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("it must hold a JSON object");
    const known = ["apps", "secretDirs", "protectDirs", "jobs"], extra = Object.keys(v).filter((k) => !known.includes(k));
    if (extra.length) throw new Error(`unknown setting ${extra.join(", ")} (use ${known.join(", ")})`);
    for (const k of ["apps", "secretDirs", "protectDirs"]) if (v[k] !== undefined && !(Array.isArray(v[k]) && v[k].every((x) => typeof x === "string" && x))) throw new Error(`${k} must be a list of names`);
    for (const k of ["secretDirs", "protectDirs"]) for (const d of v[k] || []) if (path.isAbsolute(d) || d.startsWith("~") || d.split("/").includes("..")) throw new Error(`${k}: "${d}" must be relative to your home folder, like ".my-agent"`);
    if (v.jobs !== undefined && (!v.jobs || typeof v.jobs !== "object" || Array.isArray(v.jobs))) throw new Error("jobs must be an object");
    return v;
  } catch (e) { CONFIG_ERROR = `could not read config.json: ${e.message}`; return {}; }
})();
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x && !x.includes("..") && !path.isAbsolute(x)).map((x) => x.replace(/\/+$/, "")) : []);
const APPS = [...new Set(["Claude", ...(Array.isArray(USER.apps) ? USER.apps.filter((x) => typeof x === "string" && /^[\w .\-]{1,60}$/.test(x)) : [])])];
const MEDIA_TOP = ["pictures", "movies", "music", "public", "private"]; // never readable or writable by an action, even one switched on before this list grew
const BLOCKED_TOP = new Set(["library", "applications", "desktop", "documents", "downloads", ...MEDIA_TOP]);
// Evolved actions can never read or write these, whatever they declare.
// Paths are relative to the home folder; add your own with "secretDirs" in config.json.
const SECRET_DIRS = [...new Set([".ssh", ".gnupg", ".aws", ".config", ".code-link", ".claude", ".mcp-auth", ".fly", ".netlify", ".docker", ".npmrc", ".codex", ".gemini", ".kube",
  "Library/Keychains", "Library/Cookies", "Library/Application Support/Claude", "Library/Application Support/Google", ...list(USER.secretDirs)])];
// Extra folders (relative to home) that Claude Code jobs may never write, e.g. another agent app's data. Add with "protectDirs".
const PROTECT_DIRS = list(USER.protectDirs);

export const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
export const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2), { mode: 0o600 });
export const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
export const clip = (s, n) => (s.length > n ? s.slice(0, n) + `…[${s.length - n} more chars]` : s);
const REG = path.join(MAC, "registry.json");
// A missing registry is empty; one that can't be read is an error, never "empty", so a bad read can't wipe approvals.
export function registry() {
  let text; try { text = fs.readFileSync(REG, "utf8"); } catch (e) { if (e.code === "ENOENT") return { allow: {}, actions: {} }; throw e; }
  let r; try { r = JSON.parse(text); } catch { throw new Error("the approvals file (~/.code-link/mac/registry.json) can't be read; nothing was done"); }
  const plainObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  if (!plainObj(r) || ![r.allow ?? {}, r.actions ?? {}].every(plainObj)) throw new Error("the approvals file (~/.code-link/mac/registry.json) can't be read; nothing was done");
  return { ...r, allow: r.allow ?? {}, actions: r.actions ?? {} };
}
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Takes an exclusive lock on a file and returns its handle, or null after giving up. macOS ties the lock to the open file,
// so it goes away with the process however it ends. Off macOS (tests only) there is no lock.
export function lockFile(name, tries, waitMs, onWait) {
  if (!IS_MAC) return -1;
  const O_EXLOCK = 0x20, O_NONBLOCK = 0x4;
  for (let i = 0; i < tries; i++) {
    try { return fs.openSync(path.join(MAC, name), fs.constants.O_RDWR | fs.constants.O_CREAT | O_EXLOCK | O_NONBLOCK, 0o600); }
    catch (e) { if (e.code !== "EAGAIN" && e.code !== "EWOULDBLOCK") throw e; }
    if (i === 0 && onWait) onWait();
    pause(waitMs);
  }
  return null;
}
export const unlockFile = (fd) => { if (fd > 0) try { fs.closeSync(fd); } catch {} };
// Every change to the approvals goes through here: one at a time, and swapped in whole.
export function updateRegistry(change) {
  const fd = lockFile("registry.lock", 200, 25);
  if (fd === null) throw new Error("the approvals file is busy; nothing was changed");
  try { const r = registry(), out = change(r); const tmp = `${REG}.${process.pid}.tmp`; writeJson(tmp, r); fs.renameSync(tmp, REG); return out; } finally { unlockFile(fd); }
}
export const log = (e) => { try { fs.appendFileSync(path.join(MAC, "log.jsonl"), JSON.stringify({ ts: new Date().toISOString(), ...e }) + "\n", { mode: 0o600 }); } catch {} };
export const NAME_RE = /^[a-z][a-z0-9_]{2,40}$/;

function projectDir(input) {
  if (typeof input !== "string" || !input) throw new Error("folder path is required");
  const p = input.startsWith("~/") ? path.join(HOME, input.slice(2)) : input;
  if (!path.isAbsolute(p)) throw new Error("folder must be an absolute path or start with ~/");
  let real; try { real = fs.realpathSync.native(p); } catch { throw new Error(`folder does not exist: ${p}`); }
  if (!fs.statSync(real).isDirectory()) throw new Error(`not a folder: ${p}`);
  const rel = path.relative(ROOT.toLowerCase(), real.toLowerCase());
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("folder must be a project folder inside the home folder");
  const top = rel.split(path.sep)[0];
  if (top.startsWith(".") || BLOCKED_TOP.has(top)) throw new Error(`folder is in a blocked location (${top})`);
  return real;
}
function projectFile(input) {
  if (typeof input !== "string" || !input) throw new Error("script path is required");
  const p = input.startsWith("~/") ? path.join(HOME, input.slice(2)) : input;
  if (!path.isAbsolute(p)) throw new Error("script must be an absolute path or start with ~/");
  let real; try { real = fs.realpathSync.native(p); } catch { throw new Error(`script does not exist: ${p}`); }
  if (!fs.statSync(real).isFile() || !/\.(js|mjs|cjs)$/.test(real)) throw new Error("script must be a .js file");
  const rel = path.relative(ROOT.toLowerCase(), real.toLowerCase());
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("script must be inside the home folder");
  const top = rel.split(path.sep)[0];
  if (top.startsWith(".") || BLOCKED_TOP.has(top) || !rel.includes(path.sep)) throw new Error(`script is in a blocked location (${top})`);
  return real;
}
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
const loadConfig = () => { const c = readJson(CONFIG); if (!c) throw new Error("could not read the Claude desktop config"); c.mcpServers ||= {}; return c; };
const saveConfig = (c) => { const bak = `${CONFIG}.bak-maclink-${Date.now()}`; fs.copyFileSync(CONFIG, bak); fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2)); return path.basename(bak); };
const mcpName = (n) => { if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(String(n))) throw new Error("bad server name (lowercase letters, digits, dashes)"); return n; };

// Top-level home folders that hold the code of a registered local MCP server (from the Claude desktop config).
// Whatever can write there gets to run unsandboxed code at the next app start, so jobs and evolved actions may not.
export function mcpServerRoots() {
  const c = readJson(CONFIG); const roots = new Set();
  for (const s of Object.values((c && c.mcpServers) || {})) for (const a of [s.command, ...(Array.isArray(s.args) ? s.args : [])]) {
    if (typeof a !== "string" || !path.isAbsolute(a)) continue;
    let real = a; try { real = fs.realpathSync.native(a); } catch {}
    const rel = path.relative(ROOT, real);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel) && rel.includes(path.sep)) roots.add(path.join(ROOT, rel.split(path.sep)[0]));
  }
  return [...roots];
}
// A registered connector as the approval window shows it: its command, with anything that may be a secret hidden, and the names of settings that would be lost.
export function connectorNow(name) {
  const s = (readJson(CONFIG)?.mcpServers || {})[name];
  if (!s || typeof s !== "object") return null;
  const args = Array.isArray(s.args) ? s.args.map(String) : [], short = (x) => (x.startsWith(HOME + "/") ? "~" + x.slice(HOME.length) : x);
  const safe = (x, i) => !(i > 0 && /^-.*(key|token|secret|pass|auth)/i.test(args[i - 1])) && !x.includes("=") && !x.includes("://") && (x.startsWith("/") || /^[@\w./:-]{1,80}$/.test(x) && (/^@?[a-z]+([-/.][a-z]+)*$/.test(x) || !/[A-Za-z0-9_-]{24,}/.test(x)));
  const lines = [s.command ? short(String(s.command)) : null, ...args.map((x, i) => (safe(x, i) ? short(x) : "(hidden, may be private)"))].filter(Boolean);
  if (s.url) { try { const o = new URL(s.url).origin; lines.push(o === "null" ? "(an address)" : o); } catch { lines.push("(an address)"); } }
  return { lines: lines.length ? lines : ["(no command)"], lost: [...Object.keys(s.env || {}), ...Object.keys(s).filter((k) => !["command", "args", "env", "url", "type"].includes(k))], hash: sha(JSON.stringify(s)) };
}
// The folder that holds each registered server's code: its project folder, or for servers installed under a dot-folder the nearest package folder.
export function mcpServerCodeDirs() {
  const c = readJson(CONFIG); const dirs = new Set();
  for (const s of Object.values((c && c.mcpServers) || {})) for (const a of [s.command, ...(Array.isArray(s.args) ? s.args : [])]) {
    if (typeof a !== "string" || !path.isAbsolute(a)) continue;
    let real = a; try { real = fs.realpathSync.native(a); } catch {}
    const rel = path.relative(ROOT, real);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || !rel.includes(path.sep)) continue;
    const top = path.join(ROOT, rel.split(path.sep)[0]);
    if (!path.basename(top).startsWith(".")) { dirs.add(top); continue; }
    let d = path.dirname(real), pick = d;
    while (d !== top && d.length > top.length) { if (fs.existsSync(path.join(d, "package.json"))) { pick = d; break; } d = path.dirname(d); }
    dirs.add(pick);
  }
  return [...dirs];
}
// macOS sandbox for a whole Claude Code job: everything is allowed except writing to the places that would let a job
// rewrite these limits or plant code the Claude app runs later. Returns null off macOS; throws on a Mac without sandbox-exec.
export function jobSandboxProfile() {
  if (!IS_MAC) return null;
  // Fail closed: on a Mac, a job never runs without its sandbox.
  if (!fs.existsSync("/usr/bin/sandbox-exec")) throw new Error("macOS sandbox (sandbox-exec) is unavailable; refusing to start the job");
  const deny = [INSTALL, MAC, path.join(DATA, "jobs"), ...mcpServerCodeDirs(), path.join(HOME, "Library/Application Support/Claude"), path.join(HOME, "Library/LaunchAgents"), path.join(DATA, "config.json"), ...PROTECT_DIRS.map((d) => path.join(HOME, d))];
  const L = ["(version 1)", "(allow default)", ...[...new Set(deny)].map((d) => `(deny file-write* (subpath ${JSON.stringify(d)}))`)];
  // Claude Code must be able to save its own sessions, wherever its config folder has been pointed (later rules win).
  const cfg = process.env.CLAUDE_CONFIG_DIR;
  if (cfg && path.isAbsolute(cfg) && !/["\\]/.test(cfg) && path.relative(INSTALL, cfg).startsWith("..") && path.relative(MAC, cfg).startsWith("..")) L.push(`(allow file-write* (subpath ${JSON.stringify(cfg)}))`);
  // ...but never the files that steer later runs: Claude Code's own settings, instructions, hooks and add-ons, the claude binary
  // that jobs launch, and shell startup files. Listed last so they win over the allow above.
  const cc = cfg && path.isAbsolute(cfg) && !/["\\]/.test(cfg) ? cfg : path.join(HOME, ".claude");
  const steer = [...new Set([path.join(HOME, ".claude"), cc])].flatMap((c) => ["settings.json", "settings.local.json", "CLAUDE.md", "hooks", "agents", "commands", "skills", "plugins"].map((f) => path.join(c, f)));
  steer.push(path.join(HOME, ".local/bin"), path.join(HOME, ".local/share/claude"), ...[".zshrc", ".zshenv", ".zprofile", ".zlogin", ".bashrc", ".bash_profile", ".profile"].map((f) => path.join(HOME, f)));
  L.push(...steer.map((d) => `(deny file-write* (subpath ${JSON.stringify(d)}))`));
  return L.join("\n");
}
export const inMcpServerRoot = (dir) => mcpServerRoots().find((r) => { const rel = path.relative(r.toLowerCase(), dir.toLowerCase()); return !rel.startsWith("..") && !path.isAbsolute(rel); });

// risk "read": runs at once. risk "change": the user approves in a window on the Mac (or has ticked "Don't ask again" for that exact key).
// key: null means it asks every time. Connectors run without a sandbox, so changing them can never be pre-approved.
export const BUILTINS = {
  info: { risk: "read", description: "macOS, Node and Claude Code versions, free disk space, uptime.", inputSchema: { type: "object", properties: {} },
    run: () => ({ macos: IS_MAC ? sh("sw_vers", ["-productVersion"]) : null, node: process.version, claude_code: sh([path.join(HOME, ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"].find((p) => fs.existsSync(p)) || "claude", ["--version"]),
      disk: (sh("df", ["-h", HOME]) || "").split("\n").pop(), uptime: sh("uptime", []) }) },
  processes: { risk: "read", description: "Running processes whose command line contains a word. Returns pid and program path only, never arguments.",
    inputSchema: { type: "object", required: ["query"], properties: { query: { type: "string", description: "Plain word, e.g. Claude or code-link" } } },
    run: (a) => { if (!/^[A-Za-z0-9][\w .\-]{2,59}$/.test(String(a.query))) throw new Error("query must be 3-60 letters, digits, spaces, dots or dashes");
      const pids = (sh("pgrep", ["-f", "--", a.query]) || "").split("\n").filter((x) => /^\d+$/.test(x)).slice(0, 40);
      return pids.length ? (sh("ps", ["-o", "pid=,comm=", "-p", pids.join(",")]) || "").split("\n").map((l) => clip(l.trim(), 160)).filter(Boolean) : []; } },
  mcp_list: { risk: "read", description: "Local MCP servers registered in the Claude desktop app (names, command, arguments; no env values).", inputSchema: { type: "object", properties: {} },
    run: () => Object.entries(loadConfig().mcpServers).map(([name, s]) => ({ name, command: s.command,
      args: (s.args || []).map((x) => (typeof x === "string" && x.startsWith("/") && !x.includes("=") ? x : "<hidden>")), has_env: !!s.env })) },
  mcp_register: { risk: "change", description: "Register a local Node MCP server in the Claude desktop app (config is backed up first). Takes effect after the app restarts.",
    inputSchema: { type: "object", required: ["name", "script"], properties: { name: { type: "string" }, script: { type: "string", description: "The server's .js file inside a project folder, e.g. ~/my-server/src/index.js" }, replace: { type: "boolean", default: false } } },
    prepare: (a) => { const script = projectFile(a.script); const now = connectorNow(mcpName(a.name));
      if (now && !a.replace) throw new Error(`"${a.name}" is already registered; pass replace: true to change it`);
      return { name: a.name, script, replace: !!a.replace, fileSha: sha(fs.readFileSync(script)), was: now && now.hash }; },
    key: () => null,
    // Run before the window opens and again after the click, so what was shown is what happens.
    check: (a, now = connectorNow(a.name)) => { if (sha(fs.readFileSync(a.script)) !== a.fileSha) throw new Error("the script changed after approval was requested; nothing was registered");
      if ((now?.hash || null) !== a.was) throw new Error("this connector changed after approval was requested; nothing was registered"); },
    run: (a) => { BUILTINS.mcp_register.check(a);
      const c = loadConfig(); c.mcpServers[a.name] = { command: "node", args: [a.script] }; return { registered: a.name, backup: saveConfig(c), note: "restart the Claude app to load it" }; } },
  mcp_unregister: { risk: "change", description: "Remove a local MCP server from the Claude desktop app (config is backed up first).",
    inputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
    prepare: (a) => { const now = connectorNow(mcpName(a.name)); if (!now) throw new Error(`"${a.name}" is not registered`); return { name: a.name, was: now.hash }; }, key: () => null,
    check: (a, now = connectorNow(a.name)) => { if (now?.hash !== a.was) throw new Error("this connector changed after approval was requested; nothing was removed"); },
    run: (a) => { BUILTINS.mcp_unregister.check(a); const c = loadConfig(); delete c.mcpServers[a.name]; return { removed: a.name, backup: saveConfig(c) }; } },
  restart_app: { risk: "change", description: `Quit and reopen one of: ${APPS.join(", ")}.`,
    inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string", enum: APPS } } },
    prepare: (a) => { if (!APPS.includes(a.app)) throw new Error(`app must be one of: ${APPS.join(", ")}`); return { app: a.app }; },
    key: (a) => `restart_app:${a.app}`,
    run: (a) => { if (!IS_MAC) return { skipped: "not macOS" };
      spawn("/bin/sh", ["-c", 'sleep 2; /usr/bin/osascript -e "tell application \\"$0\\" to quit"; sleep 8; /usr/bin/open -a "$0"', a.app], { detached: true, stdio: "ignore" }).unref();
      return { restarting: a.app, note: "back in about 15 seconds" }; } },
};

export function evolvedActions() {
  const reg = registry();
  return Object.entries(reg.actions).map(([name, m]) => ({ name, ...m, file: path.join(DIR.actions, `${name}.mjs`) }));
}

// What a proposed action asks for. Everything here is shown in the approval window and pinned by specHash.
const CMD_ROOTS = ["/usr/bin/", "/bin/", "/usr/sbin/", "/sbin/", "/opt/homebrew/bin/", "/Applications/"];
const CMD_NEVER = new Set(["osascript", "osacompile", "open", "launchctl", "security", "sudo", "ssh", "scp", "sftp", "su", "login", "shortcuts", "automator", "crontab", "at", "batch", "defaults", "tccutil", "kill", "killall", "pkill", "diskutil", "sh", "bash", "zsh", "dash", "ksh", "csh", "tcsh", "fish"]);
const REAL_ROOTS = [...CMD_ROOTS, "/opt/homebrew/", "/System/"]; // Homebrew programs are links into its own folder
// The real file behind a program path. macOS paths ignore case and links can point anywhere, so both names are checked, when proposed and on every run.
export function commandFile(c) {
  if (typeof c !== "string" || !CMD_ROOTS.some((r) => c.startsWith(r)) || c.includes("..") || /[\x00-\x1f"\\]/.test(c)) throw new Error(`command must be an absolute path under ${CMD_ROOTS.join(", ")}: ${c}`);
  let real = c;
  if (IS_MAC || fs.existsSync(c)) { try { real = fs.realpathSync.native(c); if (!fs.statSync(real).isFile()) throw 0; } catch { throw new Error(`command not found: ${c}`); } }
  if (!REAL_ROOTS.some((r) => real.startsWith(r)) || /["\\]/.test(real)) throw new Error(`command leads outside the allowed folders: ${c}`);
  for (const p of [c, real]) if (CMD_NEVER.has(path.basename(p).toLowerCase())) throw new Error(`command is never allowed: ${path.basename(p)}`);
  return real;
}
export function buildSpec(a) {
  if (typeof a.description !== "string" || a.description.trim().length < 10 || a.description.length > 300 || !/^[\x20-\x7e]+$/.test(a.description)) throw new Error("description must be one line of 10-300 plain ASCII characters saying plainly what the action does");
  if (!["read", "change"].includes(a.risk)) throw new Error('risk must be "read" (only looks) or "change" (alters something)');
  const list = (v, max, what) => { if (v == null) return []; if (!Array.isArray(v) || v.length > max) throw new Error(`${what} must be a list of at most ${max}`); return v; };
  const read = a.read === "projects" ? "projects" : list(a.read, 8, "read").map(projectDir);
  const write = list(a.write, 4, "write").map((w) => { const d = projectDir(w); if (!path.relative(INSTALL, d).startsWith("..")) throw new Error("an action may not write to Code Link's own folder");
    if (inMcpServerRoot(d)) throw new Error("an action may not write to a folder that holds a registered MCP server"); return d; });
  if (a.risk === "read" && write.length) throw new Error('a "read" action cannot ask for write folders; use risk "change"');
  const commands = list(a.commands, 8, "commands").map((c) => {
    commandFile(c);
    return c; });
  for (const p of [...(read === "projects" ? [] : read), ...write]) if (!/^[\x20-\x7e]+$/.test(p) || p.includes('"') || p.length > 100) throw new Error(`folder path must be plain ASCII, at most 100 characters: ${clip(p, 60)}`);
  const spec = { description: a.description.trim(), inputSchema: a.input_schema && typeof a.input_schema === "object" ? a.input_schema : { type: "object", properties: {} },
    risk: a.risk, network: !!a.network, read, write, commands, sha256: sha(a.code) };
  if (accessLines(spec).join("\n").length > 900) throw new Error("the action asks for too much to show clearly in the approval window; ask for fewer folders or programs");
  return { ...spec, specHash: sha(JSON.stringify(spec)) };
}
export const specHashOf = (m) => sha(JSON.stringify({ description: m.description, inputSchema: m.inputSchema, risk: m.risk, network: m.network, read: m.read, write: m.write, commands: m.commands, sha256: m.sha256 }));
export const accessLines = (m) => [
  `Risk: ${m.risk === "read" ? "read only. Runs without asking." : "makes changes. Asks before each run unless you tick Don't ask again."}`,
  `Can read: ${m.read === "projects" ? "most of the home folder (not Library, Desktop, Documents, Downloads, Pictures, Movies, Music, Public, Private, top-level hidden folders, keys or secret-named files)" : m.read.length || m.write.length ? [...new Set([...m.read, ...m.write])].join(", ") : "nothing in your home folder"}`,
  `Can write: ${m.write.length ? m.write.join(", ") : "nothing (only its own temp folder)"}`,
  `Can run: ${m.commands.length ? m.commands.join(", ") : "no other programs"}`,
  `Network: ${m.network ? "yes" : "no"}`];

const q = (s) => JSON.stringify(s);
// The sandbox regex dialect has no case-insensitive flag, so spell both cases out.
const ci = (w) => [...w].map((c) => (/[a-z]/.test(c) ? `[${c}${c.toUpperCase()}]` : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("");
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// macOS sandbox for one run of an evolved action. Later rules win. Default: no network, no other programs, no writes outside its temp folder, nothing readable in the home folder.
export function sandboxProfile(m, scratch, node) {
  const L = ["(version 1)", "(allow default)", "(deny signal)", "(allow signal (target same-sandbox))"];
  if (!m.network) L.push("(deny network*)");
  // No native code from outside system folders, and no "open things" / clipboard services.
  L.push("(deny file-map-executable)", `(allow file-map-executable (subpath "/usr/lib") (subpath "/System") (subpath "/Library/Apple") (subpath "/opt/homebrew") (subpath "/usr/local") (literal ${q(node)}))`,
    '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd") (global-name "com.apple.pasteboard.1") (global-name "com.apple.lsd.open") (global-name "com.apple.lsd.mapdb"))');
  L.push("(deny process-exec*)", `(allow process-exec (literal ${q(node)}))`);
  for (const c of m.commands) { L.push(`(allow process-exec (literal ${q(c)}))`); const r = commandFile(c); if (r !== c) L.push(`(allow process-exec (literal ${q(r)}) )`, `(allow file-map-executable (literal ${q(r)}))`); L.push(`(allow file-map-executable (literal ${q(c)}))`); }
  L.push("(deny file-write*)", `(allow file-write* (subpath ${q(scratch)}) (literal "/dev/null") (regex #"^/dev/fd/"))`);
  for (const w of m.write) L.push(`(allow file-write* (subpath ${q(w)}))`);
  L.push(`(deny file-write* (regex #"/${ci(".git")}(/|$)"))`); // macOS folders are case-insensitive, so every name rule spells out both cases
  L.push('(deny file-read* (subpath "/tmp") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/private/var/tmp") (subpath "/Volumes") (subpath "/Users"))',
    "(allow file-read-metadata)", `(allow file-read* (subpath ${q(scratch)}))`, `(allow file-read* (literal ${q(node)}))`);
  if (m.read === "projects") L.push(`(allow file-read* (subpath ${q(HOME)}))`, `(deny file-read* (regex #"^${rx(HOME)}/\\."))`, `(deny file-read-data (literal ${q(HOME)}))`,
    `(deny file-read* (require-all (vnode-type REGULAR-FILE) (regex #"^${rx(HOME)}/[^/]*$")))`, // loose files sitting directly in the home folder
    ...[...BLOCKED_TOP].map((t) => `(deny file-read* (regex #"^${rx(HOME)}/${ci(t)}(/|$)"))`));
  else for (const r of [...m.read, ...m.write]) L.push(`(allow file-read* (subpath ${q(r)}))`);
  for (const t of MEDIA_TOP) L.push(`(deny file-read* file-write* (regex #"^${rx(HOME)}/${ci(t)}(/|$)"))`);
  const ext = ["pem", "p12", "pfx", "keystore", "key", "env"].map(ci).join("|"), ids = ["rsa", "ed25519", "ecdsa", "dsa"].map(ci).join("|"), rc = ["npmrc", "netrc", "pypirc"].map(ci).join("|");
  L.push(`(deny file-read* (regex #"/${ci(".env")}[^/]*$") (regex #"/${ci(".key")}[^/]*$") (regex #"\\.(${ext})$") (regex #"/${ci("id_")}(${ids})[^/]*$") (regex #"/${ci(".git/config")}$") (regex #"/\\.(${rc})$") (regex #"/[^/]*(` + ["secret", "credential", "service-account", "mnemonic", "wallet", "keystore", "password"].map(ci).join("|") + "|" + ci("private") + "[-_]?" + ci("key") + ')[^/]*$"))');
  L.push(...SECRET_DIRS.map((d) => `(deny file-read* file-write* (subpath ${q(path.join(HOME, d))}))`), `(deny file-write* (subpath ${q(INSTALL)}))`,
    ...mcpServerRoots().map((r) => `(deny file-write* (subpath ${q(r)}))`)); // also covers servers registered after the action was approved
  return L.join("\n");
}

// Runs one approved evolved action in its own process, sandboxed on macOS. Refuses if the file no longer matches what the user approved.
// specHash, when given, is the version the request was made for: a newer version switched on meanwhile must not run in its place.
export function runEvolved(name, args, specHash) {
  if (CONFIG_ERROR) throw new Error(`fix ~/.code-link/config.json, then restart the app: ${CONFIG_ERROR}`);
  const a = evolvedActions().find((x) => x.name === name);
  if (!a) throw new Error(`no such action: ${name}`);
  let code; try { code = fs.readFileSync(a.file, "utf8"); } catch { throw new Error("action file is missing"); }
  if (sha(code) !== a.sha256 || specHashOf(a) !== a.specHash) throw new Error("action changed since it was approved; it must be proposed and activated again");
  if (specHash !== undefined && a.specHash !== specHash) throw new Error("a different version of this action was switched on after the request; nothing ran");
  if (IS_MAC && !fs.existsSync("/usr/bin/sandbox-exec")) throw new Error("macOS sandbox is unavailable; evolved actions cannot run");
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `maclink-${name}-`)));
  fs.writeFileSync(path.join(scratch, "action.mjs"), code);
  fs.copyFileSync(path.join(INSTALL, "src/run-action.js"), path.join(scratch, "run.mjs"));
  fs.writeFileSync(path.join(scratch, "args.json"), JSON.stringify(args || {}));
  const node = fs.realpathSync(process.execPath);
  const runner = [node, path.join(scratch, "run.mjs"), path.join(scratch, "action.mjs"), path.join(scratch, "args.json")];
  const cmd = IS_MAC ? ["/usr/bin/sandbox-exec", "-p", sandboxProfile(a, scratch, node), ...runner] : runner;
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd: scratch, encoding: "utf8", timeout: 120000, maxBuffer: 4 << 20, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin", HOME, TMPDIR: scratch, MACLINK_SCRATCH: scratch } });
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
  const line = (r.stdout || "").split("\n").filter((l) => l.startsWith("MACLINK_RESULT ")).pop();
  if (!line) throw new Error(`action did not finish: ${clip((r.stderr || r.error?.message || "no output").trim(), 1500)}`);
  const out = JSON.parse(line.slice(15));
  if (!out.ok) throw new Error(out.error);
  return out.output;
}
