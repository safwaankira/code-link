#!/usr/bin/env node
// Stand-in for the claude CLI: reads the prompt on stdin, prints stream-json events.
let p = ""; process.stdin.on("data", (c) => (p += c)); process.stdin.on("end", async () => {
  const a = process.argv.slice(2);
  if (a.includes("--version")) { console.log("0.0.0 (fake)"); return; }
  const sid = a.includes("--resume") ? a[a.indexOf("--resume") + 1] : "11111111-2222-3333-4444-555555555555";
  const say = (o) => console.log(JSON.stringify(o));
  say({ type: "system", subtype: "init", session_id: sid, model: a.includes("--model") ? a[a.indexOf("--model") + 1] : "fake-model" });
  say({ type: "assistant", session_id: sid, message: { content: [{ type: "tool_use", name: "Read", input: {} }, { type: "text", text: "working on: " + p.trim() }] } });
  if (p.includes("SLOW")) await new Promise((r) => setTimeout(r, 30000));
  if (p.includes("CRASH")) { console.error("boom"); process.exit(3); }
  say({ type: "result", subtype: "success", is_error: false, session_id: sid, result: `done: ${p.trim()} | cwd=${process.cwd()} | args=${a.join(" ")} | env=${process.env.CLAUDE_CODE_EFFORT_LEVEL},${process.env.CLAUDE_CODE_DISABLE_ULTRATHINK}`, num_turns: 1, duration_ms: 5, total_cost_usd: 0.001 });
});
if (process.argv.includes("--version")) { console.log("0.0.0 (fake)"); process.exit(0); }
