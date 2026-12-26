// Shows the real approval windows on a Mac, with sample text. Whatever you click, nothing is run or saved.
// node test/window-preview.mjs            every window, one after another
// node test/window-preview.mjs risky      just one (restart, claude, connector, remove, run, empty, long, activate, risky)
// Add --seconds=5 to let each window close itself after 5 seconds.
import { spawnSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { INSTALL } from "../src/mac-core.js";
import { describe, page } from "../src/window.js";
import { SAMPLES } from "./samples.mjs";
const names = process.argv.slice(2).filter((a) => !a.startsWith("--")), secs = Number((process.argv.find((a) => a.startsWith("--seconds=")) || "").slice(10)) || 300;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maclink-preview-"));
for (const n of names.length ? names : Object.keys(SAMPLES)) {
  const f = path.join(tmp, "w.html"); fs.writeFileSync(f, page(describe(...SAMPLES[n]), { limitMs: secs * 1000 }));
  const r = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", path.join(INSTALL, "src/window.jxa"), f], { encoding: "utf8" });
  console.log(`${n}: ${(r.stdout || "").trim() || "no answer"} ${(r.stderr || "").trim()}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
