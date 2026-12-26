// What the approval window says: checks the words and the escaping. test/window-preview.mjs shows the real windows on a Mac.
import assert from "node:assert/strict";
import { describe, page, plain, visible } from "../src/window.js";
import { SAMPLES } from "./samples.mjs";
const view = (k) => describe(...SAMPLES[k]);
const get = (v, label) => v.rows.find((r) => r.label === label);
for (const k of Object.keys(SAMPLES)) { const v = view(k); assert.deepEqual(v.rows.map((r) => r.label), ["Reads", "Changes", "Runs", "Internet"], k); assert.ok(page(v).includes("Deny")); }
// connectors and new actions never offer "don't ask again"; restarts and runs do
for (const k of ["connector", "remove", "activate", "risky"]) assert.ok(!view(k).remember && !page(view(k)).includes('type="checkbox"'), k);
for (const k of ["restart", "claude", "run"]) assert.ok(view(k).remember && !page(view(k)).includes(" checked"), k);
// a folder it may change counts as one it may read
const only = describe({ kind: "activate", action: "w" }, { ...SAMPLES.activate[1], read: [] }); assert.deepEqual(get(only, "Reads").paths, ["~/gingerbread-village"]);
// risk is marked
assert.equal(get(view("risky"), "Internet").mark, "warn"); assert.match(get(view("risky"), "Internet").text, /send what it reads anywhere/); assert.match(JSON.stringify(view("risky")), /any time without asking/);
assert.equal(get(view("claude"), "Changes").mark, "warn"); assert.equal(get(view("run"), "Internet").text, "Blocked");
assert.deepEqual(view("empty").blocks[0].lines, ["Nothing"]);
// Claude's text can't become markup, hide characters or flip direction
const evil = describe({ kind: "activate", action: "x" }, { ...SAMPLES.activate[1], description: '<img src=x onerror=1>\u202Egnp', code: "</pre><script>1</script>\u200b" });
const h = page(evil); assert.ok(!h.includes("<img") && !h.includes("<script>1") && !/[\u202e\u200b]/.test(h)); assert.ok(h.includes("\\u{202e}") && h.includes("\\u{200b}"));
assert.equal(visible("a\u00a0b\u0007\n"), "a\\u{a0}b\\u{7}\\u{a}"); assert.equal(visible("x\ufe0f\u3164\u2800"), "x\\u{fe0f}\\u{3164}\\u{2800}"); assert.equal(visible("a\n\tb", true), "a\n\tb");
const args = describe({ kind: "run", action: "x", args: { '"><b>': "</div>\u2066" } }, SAMPLES.run[1]); assert.ok(!page(args).includes("<b>\"") && !page(args).includes("</div>\u2066"));
// the plain dialog shows everything or nothing
assert.ok(plain(view("connector")).includes("(!) Internet")); assert.equal(plain(view("long")), null); assert.equal(plain(view("activate")), null);
console.log("WINDOW ALL PASS");
