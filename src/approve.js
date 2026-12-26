#!/usr/bin/env node
// Per-request helper: asks the user in a window when needed, then performs the request and records the result.
// The window is the only way to approve; no tool can answer it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { IS_MAC, INSTALL, MAC, DIR, BUILTINS, registry, saveRegistry, readJson, writeJson, runEvolved, evolvedActions, sha, specHashOf, log } from "./mac-core.js";
import { describe, page, plain } from "./window.js";

const dir = process.argv[2];
const req = readJson(path.join(dir, "req.json"));
const finish = (result) => { writeJson(path.join(dir, "result.json"), { ...result, finishedAt: new Date().toISOString() });
  log({ action: req.action, kind: req.kind, status: result.status, error: result.error }); process.exit(0); };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// One window at a time. On macOS the lock belongs to the open file, so it goes away with this process however it ends.
function takeTurn() {
  if (!IS_MAC) return;
  const O_EXLOCK = 0x20, O_NONBLOCK = 0x4;
  for (let i = 0; i < 7200; i++) {
    try { fs.openSync(path.join(MAC, "window.lock"), fs.constants.O_RDWR | fs.constants.O_CREAT | O_EXLOCK | O_NONBLOCK, 0o600); return; }
    catch (e) { if (e.code !== "EAGAIN" && e.code !== "EWOULDBLOCK") throw e; }
    if (i === 0) writeJson(path.join(dir, "state.json"), { queued: true });
    sleep(500);
  }
  finish({ status: "expired", note: "other approval windows stayed open for an hour" });
}
function ask(view) {
  if (!IS_MAC) return process.env.MAC_LINK_TEST_APPROVE || "deny"; // tests only; unreachable on a Mac
  const file = path.join(dir, "window.html");
  fs.writeFileSync(file, page(view), { mode: 0o600 });
  let r = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", path.join(INSTALL, "src/window.jxa"), file], { encoding: "utf8", timeout: 1900000 });
  fs.rmSync(file, { force: true });
  const answer = (r.stdout || "").trim();
  if (["allow", "remember", "expired", "deny"].includes(answer)) return answer;
  log({ action: req.action, kind: "window", status: "error", error: `the window did not open: ${(r.stderr || answer || "no output").trim().slice(0, 300)}` });
  // Fall back to the system dialog, which offers no "don't ask again".
  const text = plain(view);
  if (!text) finish({ status: "error", error: "the approval window could not open, and this request is too long for the plain dialog; nothing was done" });
  const script = ["on run argv", "try", "activate", "end try",
    'set r to display dialog (item 1 of argv) with title "Mac Link" buttons {"Deny", item 2 of argv} default button "Deny" with icon caution giving up after 300',
    'if gave up of r then return "expired"', 'if button returned of r is (item 2 of argv) then return "allow"', 'return "deny"', "end run"];
  r = spawnSync("/usr/bin/osascript", [...script.flatMap((l) => ["-e", l]), text, view.allow], { encoding: "utf8", timeout: 320000 });
  return (r.stdout || "").trim() || "deny";
}
// The proposal exactly as it is on disk now, or null if it isn't the one this request is about.
function proposal() {
  const p = path.join(DIR.proposals, req.action), meta = readJson(path.join(p, "meta.json"));
  let code; try { code = fs.readFileSync(path.join(p, "action.mjs"), "utf8"); } catch { return null; }
  return meta && sha(code) === meta.sha256 && specHashOf(meta) === req.specHash ? { ...meta, name: req.action, code } : null;
}

try {
  const changed = "the proposal changed after you were asked; nothing was activated";
  if (req.needsApproval) {
    takeTurn();
    // Another request may have been answered with "don't ask again" while this one waited its turn.
    if (!(req.key && registry().allow[req.key])) {
      const meta = req.kind === "activate" ? proposal() : BUILTINS[req.action] ? null : evolvedActions().find((x) => x.name === req.action);
      if (meta === undefined) finish({ status: "error", error: `${req.action} is no longer switched on` });
      if (req.kind === "activate" && !meta) finish({ status: "error", error: changed });
      const view = describe(req, meta), answer = ask(view);
      if (answer === "expired") finish({ status: "expired", note: "nobody answered the window in time" });
      if (!["allow", "remember"].includes(answer)) finish({ status: "denied" });
      if (req.kind === "run" && meta) { const now = evolvedActions().find((x) => x.name === req.action); // what was shown must be what runs
        if (!now || now.specHash !== meta.specHash) finish({ status: "error", error: "the action changed while the window was open; nothing ran" }); }
      if (answer === "remember" && req.key && view.remember) { const r = registry(); r.allow[req.key] = true; saveRegistry(r); }
    }
  }
  if (req.kind === "activate") {
    // Everything the window showed (code, risk, network, folders, programs) is pinned by specHash; a proposal changed meanwhile is refused.
    const meta = proposal();
    if (!meta) finish({ status: "error", error: changed });
    fs.writeFileSync(path.join(DIR.actions, `${req.action}.mjs`), meta.code, { mode: 0o600 });
    const r = registry(); r.actions[req.action] = { description: meta.description, inputSchema: meta.inputSchema, risk: meta.risk, network: meta.network, read: meta.read, write: meta.write, commands: meta.commands,
      sha256: meta.sha256, specHash: req.specHash, activatedAt: new Date().toISOString() };
    delete r.allow[`evolved:${req.action}`]; saveRegistry(r);
    finish({ status: "done", output: { activated: req.action, risk: meta.risk } });
  }
  const output = BUILTINS[req.action] ? BUILTINS[req.action].run(req.args) : runEvolved(req.action, req.args);
  finish({ status: "done", output });
} catch (e) { finish({ status: "error", error: String(e && e.message || e) }); }
