#!/usr/bin/env node
// Per-request helper: asks the user in a native dialog when needed, then performs the request and records the result.
// The dialog is the only way to approve; no tool can answer it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { IS_MAC, DIR, BUILTINS, registry, saveRegistry, readJson, writeJson, runEvolved, sha, specHashOf, log, clip } from "./mac-core.js";

const dir = process.argv[2];
const req = readJson(path.join(dir, "req.json"));
const finish = (result) => { writeJson(path.join(dir, "result.json"), { ...result, finishedAt: new Date().toISOString() });
  log({ action: req.action, kind: req.kind, status: result.status, error: result.error }); process.exit(0); };

function ask(text, buttons) {
  if (!IS_MAC) return process.env.MAC_LINK_TEST_APPROVE || "Deny"; // tests only; unreachable on a Mac
  const script = ["on run argv", "try", "activate", "end try",
    `set r to display dialog (item 1 of argv) with title "Mac Link" buttons {${buttons.map((b) => `"${b}"`).join(", ")}} default button "Deny" with icon caution giving up after 300`,
    'if gave up of r then return "Expired"', "return button returned of r", "end run"];
  const r = spawnSync("/usr/bin/osascript", [...script.flatMap((l) => ["-e", l]), text], { encoding: "utf8", timeout: 320000 });
  return (r.stdout || "").trim() || "Deny";
}

try {
  if (req.needsApproval) {
    const answer = ask(clip(req.dialogText, 1600), req.kind === "activate" ? ["Deny", "Activate"] : ["Deny", "Allow once", "Always allow"]);
    if (answer === "Expired") finish({ status: "expired", note: "nobody answered the dialog within 5 minutes" });
    if (!["Allow once", "Always allow", "Activate"].includes(answer)) finish({ status: "denied" });
    if (answer === "Always allow") { const r = registry(); r.allow[req.key] = true; saveRegistry(r); }
  }
  if (req.kind === "activate") {
    const p = path.join(DIR.proposals, req.action);
    const meta = readJson(path.join(p, "meta.json")); const code = fs.readFileSync(path.join(p, "action.mjs"), "utf8");
    // Everything the dialog showed (code, risk, network, folders, programs) is pinned by specHash; a proposal changed meanwhile is refused.
    if (!meta || sha(code) !== meta.sha256 || specHashOf(meta) !== req.specHash) finish({ status: "error", error: "the proposal changed after the dialog was shown; nothing was activated" });
    fs.writeFileSync(path.join(DIR.actions, `${req.action}.mjs`), code, { mode: 0o600 });
    const r = registry(); r.actions[req.action] = { description: meta.description, inputSchema: meta.inputSchema, risk: meta.risk, network: meta.network, read: meta.read, write: meta.write, commands: meta.commands,
      sha256: meta.sha256, specHash: req.specHash, activatedAt: new Date().toISOString() };
    delete r.allow[`evolved:${req.action}`]; saveRegistry(r);
    finish({ status: "done", output: { activated: req.action, risk: meta.risk } });
  }
  const output = BUILTINS[req.action] ? BUILTINS[req.action].run(req.args) : runEvolved(req.action, req.args);
  finish({ status: "done", output });
} catch (e) { finish({ status: "error", error: String(e && e.message || e) }); }
