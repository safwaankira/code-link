#!/usr/bin/env node
// Child process that runs one evolved action file and prints its result as a single marked line.
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const [file, argsFile] = process.argv.slice(2);
try {
  const args = JSON.parse(fs.readFileSync(argsFile, "utf8"));
  const mod = await import(pathToFileURL(file).href);
  if (typeof mod.default !== "function") throw new Error("action must `export default async function (args)`");
  const output = await mod.default(args);
  console.log("MACLINK_RESULT " + JSON.stringify({ ok: true, output: output ?? null }));
} catch (e) {
  console.log("MACLINK_RESULT " + JSON.stringify({ ok: false, error: String(e && e.message || e) }));
}
