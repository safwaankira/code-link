#!/usr/bin/env node
// Per-request helper: asks the user in a window when needed, then performs the request and records the result.
// The window is the only way to approve; no tool can answer it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { IS_MAC, INSTALL, DIR, BUILTINS, registry, updateRegistry, lockFile, unlockFile, connectorNow, readJson, writeJson, runEvolved, evolvedActions, sha, specHashOf, log } from "./mac-core.js";
import { describe, page, plain } from "./window.js";

const dir = process.argv[2];
const req = readJson(path.join(dir, "req.json"));
const finish = (result) => { writeJson(path.join(dir, "result.json"), { ...result, finishedAt: new Date().toISOString() });
  log({ action: req.action, kind: req.kind, status: result.status, error: result.error }); process.exit(0); };

// One window at a time.
function takeTurn() {
  const fd = lockFile("window.lock", 7200, 500, () => writeJson(path.join(dir, "state.json"), { queued: true }));
  if (fd === null) finish({ status: "expired", note: "other approval windows stayed open for an hour" });
  fs.rmSync(path.join(dir, "state.json"), { force: true });
  return fd;
}
function ask(view) {
  if (!IS_MAC) return process.env.MAC_LINK_TEST_APPROVE || "deny"; // tests only; unreachable on a Mac
  const file = path.join(dir, "window.html");
  fs.writeFileSync(file, page(view), { mode: 0o600 });
  let r = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", path.join(INSTALL, "src/window.jxa"), file], { encoding: "utf8", timeout: 1900000 });
  fs.rmSync(file, { force: true });
  const answer = (r.stdout || "").trim();
  if (["allow", "remember", "expired", "deny"].includes(answer)) return answer;
  log({ action: req.action, kind: "window", status: "error", error: `${answer === "failed" ? "the window did not open" : "the window closed without an answer"}: ${(r.stderr || answer || "no output").trim().slice(0, 300)}` });
  // Only a window that never appeared may fall back. One that was up and then died, hung or was killed got no answer, so that is a no.
  if (answer !== "failed") return "deny";
  // Fall back to the system dialog, which offers no "don't ask again".
  const text = plain(view);
  if (!text) finish({ status: "error", error: "the approval window could not open, and the plain system dialog can't show all of this request; nothing was done" });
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
  const builtin = Object.hasOwn(BUILTINS, req.action) ? BUILTINS[req.action] : null;
  const remembered = () => !!(req.key && !String(req.key).startsWith("mcp_") && registry().allow[req.key]);
  // Decided here and now, not from the request: the action or your choice may have changed since it was written.
  const action = () => { const a = evolvedActions().find((x) => x.name === req.action);
    if (!a) throw new Error(`${req.action} is no longer switched on`);
    if (a.specHash !== req.specHash) throw new Error("a different version of this action was switched on after the request; nothing ran");
    return a; };
  const mustAsk = () => req.kind === "activate" || (builtin ? !remembered() : action().risk !== "read" && !remembered());
  if (mustAsk()) {
    const turn = takeTurn();
    if (mustAsk()) { // another request may have been answered with "don't ask again" while this one waited
      const meta = req.kind === "activate" ? proposal() : builtin ? connectorNow(req.args.name) : action();
      if (req.kind === "activate" && !meta) finish({ status: "error", error: changed });
      builtin?.check?.(req.args, meta);
      const view = describe(req, meta), answer = ask(view);
      if (answer === "expired") finish({ status: "expired", note: "nobody answered the window in time" });
      if (!["allow", "remember"].includes(answer)) finish({ status: "denied" });
      if (answer === "remember" && view.remember && req.key) updateRegistry((r) => { if (!builtin && r.actions[req.action]?.specHash !== req.specHash) throw new Error("the action changed while the window was open; nothing ran"); r.allow[req.key] = true; });
    }
    unlockFile(turn);
  }
  if (req.kind === "activate") {
    // Everything the window showed (code, risk, network, folders, programs) is pinned by specHash; a proposal changed meanwhile is refused.
    const meta = proposal();
    if (!meta) finish({ status: "error", error: changed });
    updateRegistry((r) => {
      fs.writeFileSync(path.join(DIR.actions, `${req.action}.mjs`), meta.code, { mode: 0o600 });
      r.actions[req.action] = { description: meta.description, inputSchema: meta.inputSchema, risk: meta.risk, network: meta.network, read: meta.read, write: meta.write, commands: meta.commands,
        sha256: meta.sha256, specHash: req.specHash, activatedAt: new Date().toISOString() };
      delete r.allow[`evolved:${req.action}`];
    });
    finish({ status: "done", output: { activated: req.action, risk: meta.risk } });
  }
  const output = builtin ? builtin.run(req.args) : runEvolved(req.action, req.args, req.specHash);
  finish({ status: "done", output });
} catch (e) { finish({ status: "error", error: String(e && e.message || e) }); }
