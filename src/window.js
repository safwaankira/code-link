// What an approval window says. describe() turns a request into plain facts; page() and plain() draw them.
// Everything Claude wrote (names, notes, inputs, code) is escaped, and only ever appears where it is labelled as Claude's.
import path from "node:path";
import crypto from "node:crypto";
import { HOME } from "./mac-core.js";

// Invisible and direction-changing characters are spelled out, so text can't look like something it isn't.
export const visible = (s, keepLines = false) => String(s).replace(/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|[^\S \n\t]/gu, (c) => (keepLines && (c === "\n" || c === "\t") ? c : `\\u{${c.codePointAt(0).toString(16)}}`));
const tilde = (p) => (p === HOME || p.startsWith(HOME + "/") ? "~" + p.slice(HOME.length) : p);
const row = (label, mark, text, paths) => ({ label, mark, text, paths });
const NONE = "none", ON = "on", WARN = "warn";

function accessRows(m) {
  const projects = m.read === "projects";
  const folders = projects ? [] : [...new Set([...m.read, ...m.write])].map(tilde); // a folder it may change is one it may read
  const reads = projects || folders.length > 0;
  return [
    projects ? row("Reads", WARN, "Most of your home folder. Not Library, Applications, Desktop, Documents, Downloads, Pictures, Movies, Music, Public, Private, hidden folders at the top level, or files with secret-looking names.")
      : folders.length ? row("Reads", ON, folders.length > 1 ? `${folders.length} folders` : null, folders) : row("Reads", NONE, "Nothing in your home folder"),
    m.write.length ? row("Changes", ON, "Can change or delete anything in", m.write.map(tilde)) : row("Changes", NONE, m.network ? "No files on this Mac" : "Nothing"),
    m.commands.length ? row("Runs", ON, m.commands.map((c) => path.basename(c)).join(", "), m.commands) : row("Runs", NONE, "No other programs"),
    m.network ? row("Internet", WARN, `Yes, and other apps on this Mac.${reads ? " It could send what it reads anywhere." : ""}`) : row("Internet", NONE, "Blocked"),
  ];
}
const inputs = (args) => { const e = Object.entries(args || {}); return e.length ? e.map(([k, v]) => `${k}: ${JSON.stringify(v)}`) : ["Nothing"]; };

const size = (code) => { const b = Buffer.byteLength(code); return b < 1000 ? `${b} bytes` : `${(b / 1000).toFixed(1)} KB`; };

// m: the action (its declared access) for "run" and "activate", or the connector as it is now for connector changes.
export function describe(req, m) {
  const a = req.args || {};
  if (req.kind === "activate") {
    const always = m.risk === "read", scary = m.read === "projects" || m.network;
    return { title: `Add “${m.name}” to Claude’s toolbox?`, sub: "Claude wrote this action. It’s off until you switch it on.", rows: accessRows(m), allow: "Switch on",
      blocks: [always && { warn: "Once it’s on, Claude can run this any time without asking you." },
        !scary && { note: "macOS blocks the rest of your home folder, other programs and the internet. System files stay readable." },
        { box: "Claude’s note, not checked by Mac Link", lines: [`“${m.description}”`], prose: true },
        { code: m.code, info: `${size(m.code)}. Won’t run if anyone edits it later.` }].filter(Boolean),
      foot: always ? null : "Claude will still ask before each run." };
  }
  if (req.action === "restart_app") {
    const self = a.app === "Claude";
    return { title: `Restart ${a.app}?`, sub: "Nothing happens unless you allow it.", allow: "Allow", blocks: [],
      rows: [row("Reads", NONE, "Nothing"), self ? row("Changes", WARN, "Closes the Claude app and opens it again after about 15 seconds. Running chats and connectors are cut off.")
        : row("Changes", ON, `Closes ${a.app}, then opens it again. Unsaved work could be lost.`),
        row("Runs", ON, `Only ${a.app}, when it reopens`), row("Internet", NONE, "Not used")],
      remember: `Don’t ask again. Claude can restart ${self ? "itself" : a.app} any time, until you tell it to ask again.` };
  }
  if (req.action === "mcp_register") {
    const old = m;
    return { title: old ? `Point “${a.name}” at this program?` : `Add the connector “${a.name}”?`, sub: "Only allow this if you trust the program.", allow: old ? "Use this program" : "Add connector",
      rows: [row("Reads", WARN, "Anything you can. Connectors have no sandbox."), row("Changes", WARN, "Claude’s connector list now (backed up first). Once it runs, anything you can."),
        row("Runs", ON, "This file, every time Claude opens. Starts after you restart Claude."), row("Internet", WARN, "Yes, if the program wants to")],
      blocks: [{ box: old ? "New program" : "Program", lines: [tilde(a.script)] }, old && { box: "Replaces", lines: old.lines },
        old && old.lost.length > 0 && { warn: `This also removes its saved settings: ${old.lost.join(", ")}. You may need to set them up again.` },
        { note: "Stays in place until you change it. Mac Link checks this file once, now. It can’t check later changes or other code it loads." }].filter(Boolean) };
  }
  if (req.action === "mcp_unregister") {
    const old = m;
    return { title: `Remove the connector “${a.name}”?`, sub: "Nothing happens unless you allow it.", allow: "Remove connector",
      rows: [row("Reads", ON, "Claude’s connector list"), row("Changes", WARN, "Claude’s connector list (backed up first). Claude loses this connector the next time it opens."), row("Runs", NONE, "No other programs"), row("Internet", NONE, "Not used")],
      blocks: [old && { box: "Removes", lines: old.lines }, old && old.lost.length > 0 && { warn: `This also removes its saved settings: ${old.lost.join(", ")}. You may need to set them up again.` },
        { note: "The program’s own files stay on this Mac." }].filter(Boolean) };
  }
  return { title: `Run “${req.action}”?`, sub: "You switched this action on earlier.", rows: accessRows(m), allow: "Allow",
    blocks: [{ box: "What Claude sent this time", lines: inputs(a) }], remember: "Don’t ask again. Claude can run this action any time, with any inputs, until you tell it to ask again." };
}

// For the plain system dialog, used only if the window can't open. null when it can't show everything: then the answer is no.
export function plain(v) {
  if (v.blocks.some((b) => b.code !== undefined)) return null; // new code is never switched on without a way to read it
  const out = [v.title, "", ...v.rows.map((r) => `${r.mark === WARN ? "(!) " : ""}${r.label}: ${[r.text, ...(r.paths || [])].filter(Boolean).join(" ")}`), ""];
  for (const b of v.blocks) out.push(b.warn ? `(!) ${b.warn}` : b.note ? b.note : `${b.box}: ${b.lines.join("; ")}`);
  if (v.foot) out.push(v.foot);
  const s = out.map((l) => visible(l)).join("\n");
  return s.length > 1600 ? null : s;
}

const esc = (s, lines) => visible(s, lines).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const breaks = (s) => esc(s).replace(/([/_])/g, "$1<wbr>");
const ICON = {
  none: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 12h12" stroke="var(--mut)" stroke-width="3" stroke-linecap="round"/></svg>',
  on: '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="6.5" fill="var(--ink)"/></svg>',
  warn: '<svg role="img" aria-label="Warning" viewBox="0 0 24 24"><path d="M12 2.5L23 21.5H1Z" fill="var(--red)" stroke="var(--red)" stroke-width="2" stroke-linejoin="round"/><path d="M12 9v5.5" stroke="var(--bg)" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="18.3" r="1.5" fill="var(--bg)"/></svg>',
};
const CSS = `
:root{color-scheme:light dark;--bg:#fff;--ink:#16181d;--mut:#5a5f69;--sub:#4a4f58;--line:#d5d8dd;--box:#eef0f3;--red:#9e1108;--redbg:#fdecea;--edge2:#8a8f98;--head:#ffd21f;--headink:#16181d;--headsub:#16181d;--mono:ui-monospace,Menlo,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#1e2127;--ink:#f4f5f7;--mut:#a9aeb8;--sub:#c3c8d1;--line:#3a3e47;--box:#2b2f37;--red:#ffa79c;--redbg:#3b2324;--edge2:#8d939e;--head:#15171b;--headink:#f4f5f7;--headsub:#c3c8d1}}
@media (prefers-contrast:more){:root{--mut:var(--ink);--sub:var(--ink);--line:var(--ink);--edge2:var(--ink)}}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{font:16px/24px -apple-system,sans-serif;background:var(--bg);color:var(--ink);display:flex;flex-direction:column;-webkit-user-select:none;user-select:none;cursor:default;overflow:hidden}
header{flex:none;background:var(--head);color:var(--headink);padding:18px 32px 20px;border-bottom:3px solid #16181d}
.tag{display:grid;grid-template-columns:1fr 30px 1fr;align-items:center;font-size:14px;margin-bottom:10px}.tag b{font-weight:700}.tag span{text-align:right}
.hole{width:30px;height:30px;border-radius:50%;background:#8a8f98;border:6px solid #16181d}
h1{margin:0 0 10px;font-size:32px;line-height:1.12;font-weight:800;letter-spacing:-.02em;text-wrap:balance;overflow-wrap:anywhere}header p{margin:0;font-size:15px;line-height:1.45;color:var(--headsub)}
@media (prefers-color-scheme:dark){header{border-top:8px solid #ffd21f;border-bottom:0;padding-top:14px}.hole{background:#1e2127;border-color:#ffd21f}}
main{flex:1 1 auto;min-height:0;overflow-y:auto;padding:16px 32px 0}main>*{margin:0 0 16px}
dl{border-bottom:1px solid var(--line)}dl>div{display:grid;grid-template-columns:26px 88px minmax(0,1fr);gap:12px;padding:9px 0;border-top:1px solid var(--line)}dl svg{width:24px;height:24px}
dt{font-weight:700}dd{margin:0;overflow-wrap:anywhere}.none{color:var(--mut)}.warn{color:var(--red)}dd code{display:block;font:13px/1.5 var(--mono);color:var(--mut)}dd code.big{font:inherit;color:inherit}
h2{margin:0 0 6px;font-size:14px;line-height:1.4;font-weight:700}.box{background:var(--box);border-radius:8px;padding:11px 14px;font:13.5px/1.6 var(--mono);overflow-wrap:anywhere;-webkit-user-select:text;user-select:text}.box:not(.prose),dd code,pre{direction:ltr;unicode-bidi:bidi-override}.prose{font:15px/1.5 -apple-system,sans-serif}
.alert{padding:12px 14px;border-radius:8px;background:var(--redbg);color:var(--red);font-size:15px;line-height:1.45;font-weight:600}.note{font-size:14.5px;line-height:1.45;color:var(--sub)}
.bar{display:flex;justify-content:space-between;align-items:center;gap:16px}.bar span{font-size:13px;line-height:1.4;text-align:right;color:var(--mut)}
pre{margin:12px 0 0;height:236px;overflow:auto;background:var(--box);border-radius:8px;padding:12px 14px;font:12.5px/1.55 var(--mono);-webkit-user-select:text;user-select:text}
footer{flex:none;padding:0 32px 18px}footer.more{border-top:1px solid var(--line);padding-top:16px}
label{display:flex;gap:12px;align-items:flex-start;font-size:15px;line-height:22px;margin-bottom:18px}input{width:20px;height:20px;margin:1px 0 0;flex:none;accent-color:var(--ink)}
.go{display:flex;gap:10px}button{font:700 16px -apple-system,sans-serif;border:2px solid var(--ink);border-radius:9px;background:var(--bg);color:var(--ink);min-height:46px;padding:6px 12px}.go button{flex:1}
#deny{background:var(--ink);color:var(--bg)}#show{flex:none;min-height:40px;padding:0 16px;font-size:15px;font-weight:600;border-color:var(--edge2)}
button[aria-disabled=true]{color:var(--mut);border-color:var(--line)}button:active{opacity:.75}
:focus-visible{outline:3px solid #2f80ff;outline-offset:2px}
#time{margin:12px 0 0;font-size:13px;line-height:1.5;color:var(--mut);font-variant-numeric:tabular-nums}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}`;

// Runs inside the window. Allow stays locked until the window has been in front for two seconds and everything has been scrolled into view.
const SCRIPT = `
const $=(i)=>document.getElementById(i),main=document.querySelector("main"),pre=$("code");
let answered=false,front=0,seen=false,left=LIMIT,last=Date.now(),said=0,height=0;
const ready=()=>front&&Date.now()-front>=2000&&seen;let early=false;
const say=(a)=>{if(!answered){answered=true;document.title=a}};
const look=()=>{const more=main.scrollHeight-main.clientHeight-main.scrollTop>4;document.querySelector("footer").classList.toggle("more",main.scrollHeight-main.clientHeight>4);if(!more&&front)seen=true};
const measure=()=>{const at=main.scrollTop;main.style.flex="none";main.style.height="0";const s=main.scrollHeight;main.style.flex="";main.style.height="";main.scrollTop=at;return s};
const size=()=>{document.querySelector("footer").classList.remove("more");const h=Math.ceil(document.querySelector("header").offsetHeight+measure()+document.querySelector("footer").offsetHeight);if(h!==height&&!answered){height=h;document.title="h="+h}};
const tick=()=>{if(answered)return;const now=Date.now(),reading=pre&&!pre.hidden&&now-start<CAP;if(!reading)left-=now-last;last=now;
 if(left<=0||now-start>=CAP)return say("expired");
 const s=Math.ceil(left/1000);look();
 $("allow").setAttribute("aria-disabled",String(!ready()));
 $("time").textContent=front&&!seen?"Scroll down to see everything first.":reading?"The timer is paused while you read the code.":"No answer in "+Math.floor(s/60)+":"+String(s%60).padStart(2,"0")+" counts as Deny.";
 for(const m of [15,60])if(!reading&&s<=m&&(!said||said>m)){said=m;$("live").textContent=m+" seconds left, then this counts as Deny.";break}};
const start=Date.now();
const focus=()=>{if(!front)front=Date.now();$("live").textContent=""},blur=()=>{front=0;tick()};
addEventListener("focus",focus);addEventListener("blur",blur);
$("deny").onclick=()=>say("deny");
// A press that began before Allow unlocked, or a held key, never counts.
addEventListener("pointerdown",()=>{early=!ready()},true);addEventListener("keydown",(e)=>{if(!e.repeat)early=!ready();else if(e.key==="Enter")early=true},true);
for(const t of ["pointerup","keyup"])addEventListener(t,()=>setTimeout(()=>{early=false},0),true);
$("allow").onclick=(e)=>{if(e.isTrusted&&!early&&ready())say($("rem")&&$("rem").checked?"remember":"allow")};
addEventListener("keydown",(e)=>{const t=document.activeElement;
 if(e.key==="Escape"||(e.key==="Enter"&&t!==$("allow")&&t!==$("show"))){e.preventDefault();if(!e.repeat&&front&&Date.now()-front>=1000)say("deny")}
 else if(e.key===" "&&t===$("deny")&&(e.repeat||!front||Date.now()-front<1000))e.preventDefault()});
if(pre)$("show").onclick=()=>{pre.hidden=!pre.hidden;$("show").textContent=pre.hidden?"Show the code":"Hide the code";$("show").setAttribute("aria-expanded",String(!pre.hidden));$("info").textContent=pre.hidden?$("info").dataset.t:"Read only";size();tick()};
addEventListener("contextmenu",(e)=>e.preventDefault());addEventListener("resize",look);
if(document.hasFocus())focus();$("deny").focus();tick();size();setInterval(tick,200);`;

export function page(v, { limitMs = 300000, capMs = 1800000 } = {}) {
  const nonce = crypto.randomBytes(16).toString("base64");
  const rows = v.rows.map((r) => `<div>${ICON[r.mark]}<dt class="${r.mark}">${esc(r.label)}</dt><dd class="${r.mark}">${r.text ? esc(r.text) : ""}${(r.paths || []).map((p) => `<code${r.label === "Runs" ? "" : ' class="big"'}>${breaks(p)}</code>`).join("")}</dd></div>`).join("");
  const blocks = v.blocks.map((b) => (b.warn ? `<p class="alert">${esc(b.warn)}</p>` : b.note ? `<p class="note">${esc(b.note)}</p>`
    : b.box ? `<section><h2>${esc(b.box)}</h2><div class="box${b.prose ? " prose" : ""}">${b.lines.map((l) => (b.prose ? esc(l) : breaks(l))).join("<br>")}</div></section>`
    : `<section><div class="bar"><button type="button" id="show" aria-expanded="false" aria-controls="code">Show the code</button><span id="info" data-t="${esc(b.info)}">${esc(b.info)}</span></div><pre id="code" tabindex="0" hidden>${esc(b.code, true)}</pre></section>`)).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'"><title></title><style nonce="${nonce}">${CSS}</style></head><body>
<header><div class="tag"><b>Mac Link</b><div class="hole" aria-hidden="true"></div><span>Asked by Claude</span></div><h1>${esc(v.title)}</h1><p>${esc(v.sub)}</p></header>
<main><dl>${rows}</dl>${blocks}${v.foot ? `<p class="note">${esc(v.foot)}</p>` : ""}</main>
<footer>${v.remember ? `<label><input type="checkbox" id="rem"><span>${esc(v.remember)}</span></label>` : ""}<div class="go"><button type="button" id="deny">Deny</button><button type="button" id="allow" aria-disabled="true">${esc(v.allow)}</button></div><p id="time"></p><div class="sr" id="live" role="status"></div></footer>
<script nonce="${nonce}">${SCRIPT.replace("LIMIT", String(limitMs)).replaceAll("CAP", String(capMs))}</script></body></html>`;
}
