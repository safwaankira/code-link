// The requests used by window.mjs (tests) and window-preview.mjs (look at the real windows). Nothing here runs an action.
import { HOME } from "../src/mac-core.js";
const V = `${HOME}/gingerbread-village`;
const blender = { name: "blender_render", description: "Renders one frame of a .blend file and saves the picture in the renders folder.", risk: "change", network: false, read: [V], write: [V], commands: ["/Applications/Blender.app/Contents/MacOS/Blender"],
  code: 'import path from "node:path";\n\nexport default async function (args) {\n  const file = path.resolve("scenes", String(args.file));\n  return { file };\n}\n' };
const check = { name: "check_packages", description: "Looks up which of your projects use an outdated package.", risk: "read", network: true, read: "projects", write: [], commands: [], code: "export default async function () {\n  return [];\n}\n" };
const run = (action, args, m) => [{ kind: "run", action, args }, m];
export const SAMPLES = {
  restart: run("restart_app", { app: "OpenBot" }),
  claude: run("restart_app", { app: "Claude" }),
  connector: run("mcp_register", { name: "dsh-link", script: `${HOME}/dsh-link-app/dist/index.js` }, { lines: ["node", "~/dsh-link/dist/index.js"], lost: ["DSH_PORT"] }),
  remove: run("mcp_unregister", { name: "dsh-link" }, { lines: ["node", "~/dsh-link/dist/index.js"], lost: [] }),
  run: run("blender_render", { file: "scenes/village.blend", frame: 1 }, blender),
  empty: run("check_packages", {}, { ...check, risk: "change" }),
  long: run("blender_render", { file: "scenes/village.blend", notes: "word ".repeat(700) }, blender),
  activate: [{ kind: "activate", action: "blender_render" }, blender],
  risky: [{ kind: "activate", action: "check_packages" }, check],
};
