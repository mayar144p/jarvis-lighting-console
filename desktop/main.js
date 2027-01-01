// Haze as a desktop app (docs/BACKLOG.md A9 step 1).
//
// Nothing is rewritten: this starts the same Python engine, hidden, on a
// free port that only this computer can reach, with a private key shared
// at start-up, and shows the same screens in the app's own windows - one
// per monitor (HAZE -> Screens).  Closing the app stops the engine cleanly.
//
//   cd desktop && npm install && npm start      (or run-desktop.bat / .sh)
"use strict";
const { app, BrowserWindow, Menu, dialog, ipcMain, powerSaveBlocker, screen, session, shell } = require("electron");

// A touch screen is the desk's control surface, not a web page: a sideways
// swipe must not go "back" a page, a pinch must not zoom it (set before the
// app is ready; the page's CSS and guard() below back this up)
app.commandLine.appendSwitch("overscroll-history-navigation", "0");
app.commandLine.appendSwitch("disable-pinch");
app.commandLine.appendSwitch("disable-features", "OverscrollHistoryNavigation,TouchpadOverscrollHistoryNavigation");
const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

// The desk's own folder (shows, settings, saved windows) was named "Jarvis"
// before the desk was called Haze: it moves to "Haze" once, before anything
// reads it; if it can't be moved (in use), the desk keeps using it there.
(function moveOldFolder() {
  try {
    const appData = app.getPath("appData");
    const neu = path.join(appData, "Haze"), old = path.join(appData, "Jarvis");
    if (fs.existsSync(neu) || !fs.existsSync(old)) return;
    try { fs.renameSync(old, neu); } catch { app.setPath("userData", old); }
  } catch { /* the default folder */ }
})();

// Installed: the engine's files and a Python of its own sit in the app's
// resources (see .github/workflows/desktop.yml).  From the repo: the repo.
const PACKED = app.isPackaged;
const ROOT = PACKED ? path.join(process.resourcesPath, "engine") : path.join(__dirname, "..");
const TOKEN = crypto.randomBytes(24).toString("hex");
const STATE_FILE = () => path.join(app.getPath("userData"), "windows.json");

// the parts of the desk a window can show (?window=... in web/app/main.js)
const PARTS = {
  main: { q: "", title: "Haze" },
  stage: { q: "stage", title: "Haze - 3D view" },
  desk: { q: "desk", title: "Haze - Lights and Program" },
  playbacks: { q: "playbacks", title: "Haze - Cue lists and buttons" },
};

let engine = null, base = "", quitting = false, restarting = false, again = "", saved = {};
let engineUp = false;                         // it has answered since it was started
let key = TOKEN;                              // what the engine's requests must carry
const open = new Map();                       // part -> BrowserWindow
const reopen = new Set();                     // the windows to open next time

// ---------------------------------------------------------------- engine
// This computer only: the same port every time (8788, remembered; the
// first free one after it if something else has it).  The desk keeps its screen settings -
// window layouts, looks, text size, quality - per address, so a new port
// at every start (as it was) came back with all of them reset.
function localPort() {
  // (its own port, not 8787 - a desk server started by hand sits there)
  const want = +saved._localPort || 8788;
  const tryPort = (p) => new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(0));
    s.listen(p, "127.0.0.1", () => s.close(() => resolve(p)));
  });
  return (async () => {
    for (const p of [want, ...Array.from({ length: 20 }, (_, i) => 8788 + i)]) {   // eslint-disable-line no-await-in-loop
      if (await tryPort(p)) { if (saved._localPort !== p) { saved._localPort = p; saveState(); } return p; }
    }
    return freePort();
  })();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// The first Python that really runs.  Not just $PYTHON: on some computers
// it names a folder (...\Python312\Scripts), and on Windows "python" can be
// the Microsoft Store stand-in, which runs nothing.  HAZE_PYTHON wins.
function findPython() {
  const win = process.platform === "win32";
  const tries = [];
  const own = path.join(process.resourcesPath, "python", win ? "python.exe" : "bin/python3");
  if (PACKED && fs.existsSync(own)) return [own, []];   // the installer's own Python
  for (const v of [process.env.HAZE_PYTHON, process.env.PYTHON]) {
    if (!v) continue;
    let p = v.replace(/^"|"$/g, "");
    try { if (fs.statSync(p).isDirectory()) p = path.join(p, win ? "python.exe" : "python3"); } catch { continue; }
    tries.push([p, []]);
  }
  tries.push(...(win ? [["python", []], ["py", ["-3"]], ["python3", []]] : [["python3", []], ["python", []]]));
  for (const [cmd, pre] of tries) {
    const r = spawnSync(cmd, [...pre, "-c", "import sys; print(sys.version_info[0])"], { windowsHide: true, encoding: "utf8", timeout: 15000 });
    if (r.status === 0 && String(r.stdout).trim() === "3") return [cmd, pre];
  }
  return null;
}

// Installed, the shows, fixtures, settings (.env) and inbox live in the
// user's own folder (AppData\Roaming\Haze): they survive updates and a
// reinstall.  From the repo: the repo's data/ and .env (made from
// .env.example the first time).
function userFolders() {
  if (!PACKED) {
    const env = path.join(ROOT, ".env");
    if (!fs.existsSync(env)) {
      try { fs.copyFileSync(path.join(ROOT, ".env.example"), env); } catch { /* no example: defaults */ }
    }
    return {};
  }
  const ud = app.getPath("userData");
  const env = path.join(ud, ".env");
  if (!fs.existsSync(env)) {
    try { fs.copyFileSync(path.join(ROOT, ".env.example"), env); } catch { /* none bundled */ }
  }
  const want = { CONSOLE_DATA_DIR: path.join(ud, "data"), CONSOLE_ENV_FILE: env,
    CONSOLE_INBOX: path.join(ud, "fixtures_inbox"), AUTO_UPDATE: "false",
    CONSOLE_LLAMA_DIR: path.join(process.resourcesPath, "llama") };      // the offline AI's engine
  // the installer's "Include the offline AI" tick: handed to the desk, which
  // downloads the model in the background (and forgets the note once it has it)
  const tick = path.join(ud, "offline-ai-wanted");
  if (fs.existsSync(tick)) {
    try {
      const dir = path.join(process.env.CONSOLE_DATA_DIR || want.CONSOLE_DATA_DIR, "ai");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "wanted.json"), JSON.stringify({ from: "installer", at: new Date().toISOString() }));
      fs.unlinkSync(tick);
    } catch { /* the desk offers it in Settings -> AI instead */ }
  }
  // a value already set (the checks run on scratch data) wins
  return Object.fromEntries(Object.entries(want).filter(([k]) => !process.env[k]));
}

// Phones and tablets (HAZE -> Phones and other computers): off, the engine answers
// this computer only, on a new free port each time, with a private key.  On,
// it answers the network on a fixed port, and the key is a short pairing
// code the operator types on the phone once.
const desk = () => (saved._desk = saved._desk || { remotes: false, port: 8787, code: "" });
const CODE_ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";       // no 0/O, 1/I/L
const newCode = () => Array.from({ length: 10 }, () => CODE_ABC[crypto.randomInt(CODE_ABC.length)]).join("");
const showCode = (c) => `${c.slice(0, 5)}-${c.slice(5)}`;
function portOr(want) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(freePort()));
    s.listen(want, "0.0.0.0", () => s.close(() => resolve(want)));
  });
}
// a Tailscale (or other CGNAT-range VPN) address: 100.64.0.0/10
const isTailscale = (a) => { const [x, y] = a.split(".").map(Number); return x === 100 && y >= 64 && y <= 127; };
// a home / venue network's address (192.168.x, 10.x, 172.16-31.x): a phone on the Wi-Fi reaches it
const isLan = (a) => { const [x, y] = a.split(".").map(Number); return x === 192 && y === 168 || x === 10 || x === 172 && y >= 16 && y <= 31; };
// adapters that aren't the Wi-Fi / network cable, by their Windows / Mac name
const VIRTUAL = /vpn|radmin|hamachi|zerotier|virtual|vbox|vmware|hyper-v|vethernet|wsl|docker|bridge100|utun|tailscale/i;
// The addresses another device could use, the Wi-Fi / cable one first.  A
// VPN's own (Radmin VPN 26.x, Hamachi 25.x) only works from that VPN: a
// phone on the Wi-Fi opening it just keeps loading - so it goes last, said so.
function lanAddresses() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list || [])
    .filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => ({ a: i.address, name })));
  const rank = ({ a, name }) => (isLan(a) && !VIRTUAL.test(name) ? 0 : isLan(a) ? 1 : isTailscale(a) ? 2 : 3);
  return all.sort((p, q) => rank(p) - rank(q)).map((x) => x.a);
}
const isVpn = (a) => !isLan(a) && !isTailscale(a);

// Windows Firewall: the other computer reaches the desk only once Windows
// lets the port in.  Its own "allow?" question covers private networks
// only, a home network is often set "Public", and a dismissed question
// isn't asked again - the page then just never loads on the other
// computer.  One rule for the desk's port, from this network and Tailscale
// only (never the open internet), added after Windows' admin prompt.
const fwName = (port) => `Haze desk (port ${port})`;
// and the desk's name on the network (haze.local, app/connect/mdns.py): phones ask for it on UDP 5353
const FW_NAME_RULE = "Haze desk (its name on the network)";
const fwRule = (name) => process.platform !== "win32"
  || spawnSync("netsh", ["advfirewall", "firewall", "show", "rule", `name=${name}`], { windowsHide: true }).status === 0;
function firewallHasRule(port) {
  return fwRule(fwName(port)) && fwRule(FW_NAME_RULE);
}
function firewallAllow(port) {
  const rules = [];
  if (!fwRule(fwName(port))) rules.push(`netsh advfirewall firewall add rule name="${fwName(port)}" dir=in action=allow protocol=TCP localport=${port} profile=any remoteip=LocalSubnet,100.64.0.0/10`);
  if (!fwRule(FW_NAME_RULE)) rules.push(`netsh advfirewall firewall add rule name="${FW_NAME_RULE}" dir=in action=allow protocol=UDP localport=5353 profile=any remoteip=LocalSubnet`);
  if (!rules.length) return true;
  // the admin prompt (once, for both): the rules added by an elevated cmd, waited for
  const ps = `Start-Process -FilePath cmd.exe -ArgumentList '/c ${rules.join(" & ").replace(/'/g, "''")}' -Verb RunAs -Wait -WindowStyle Hidden`;
  spawnSync("powershell.exe", ["-NoProfile", "-Command", ps], { windowsHide: true });
  return firewallHasRule(port);
}

// ---------------------------------------------------- a window of its own
// What Haze has to say while the desk's page can't say it (the engine isn't
// running yet, or not any more): a small dark window in the desk's look,
// never the system's grey box.  say(words): a turning ring; ask(q): resolves
// with the pressed button's name.  q: { title, text, tick, buttons: [[name, label, "lit" | "small" | ""]] }
function hazeBox() {
  const win = [BrowserWindow.getFocusedWindow(), ...open.values()].find((w) => w && !w.isDestroyed());
  const at = (win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()).workArea;
  const box = new BrowserWindow({ x: Math.round(at.x + at.width / 2 - 240), y: Math.round(at.y + at.height / 2 - 130), width: 480, height: 260, title: "Haze", icon: path.join(__dirname, "res", "icon.png"),
    frame: false, resizable: false, minimizable: false, maximizable: false, closable: false, fullscreenable: false, alwaysOnTop: true, show: false, backgroundColor: "#1b1c1e",
    webPreferences: { sandbox: true, contextIsolation: true } });
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  let faces = "", mark = "";
  try {
    faces = [400, 600].map((n) => `@font-face{font-family:Haze;font-weight:${n};src:url(data:font/woff2;base64,${fs.readFileSync(path.join(ROOT, "web/vendor/fonts", `barlow-semi-condensed-latin-${n}-normal.woff2`)).toString("base64")})}`).join("");
    mark = fs.readFileSync(path.join(ROOT, "web/icons/icon.svg"), "utf8");
  } catch { /* the system's letters, no mark */ }
  const show = async (inside) => {
    if (box.isDestroyed()) return;
    // charset: without it Windows reads the "…" as "â€¦"
    await box.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html><meta charset='utf-8'><title>Haze</title><style>${faces}
      *{box-sizing:border-box} body{margin:0;padding:24px;overflow:hidden;background:#1b1c1e;box-shadow:inset 0 0 0 1px #3a3d41;color:#eceae4;font:15px/1.45 Haze,'Segoe UI',system-ui,sans-serif;user-select:none;-webkit-app-region:drag}
      main{display:grid;grid-template-columns:48px 1fr;gap:0 18px;align-items:start} svg{width:48px;height:48px;display:block}
      h1{margin:0;font-size:20px;font-weight:600;line-height:1.3} p{margin:6px 0 0;color:#a9a7a1}
      .wait{align-items:center} .wait p{display:flex;align-items:center;gap:10px;margin:0;color:#eceae4;font-size:17px}
      i{width:16px;height:16px;border:2px solid #3a3d41;border-top-color:#f1ede2;border-radius:50%;animation:t 1s linear infinite} @keyframes t{to{transform:rotate(1turn)}}
      .tick{display:flex;align-items:center;gap:10px;margin-top:12px;padding:10px 12px;border-radius:5px;background:#101112;color:#eceae4}
      .tick b{display:grid;place-items:center;width:18px;height:18px;border-radius:3px;background:#f1ede2;color:#141516;font-size:14px;line-height:1}
      footer{display:flex;align-items:center;gap:8px;margin-top:24px} footer span{flex:1}
      button{min-height:38px;padding:0 16px;border:0;border-radius:5px;background:#2b2d30;color:#eceae4;font:600 15px Haze,'Segoe UI',system-ui,sans-serif;-webkit-app-region:no-drag}
      button:hover{background:#36393d} .lit{background:#f1ede2;color:#141516} .lit:hover{background:#fff} .small{padding:0 8px;background:none;color:#a9a7a1;font-weight:400}
      button:focus-visible{outline:2px solid #f1ede2;outline-offset:2px}</style>${inside.replace("<main", `<main data-box`).replace("{mark}", mark)}
      <script>let n=0;for(const b of document.querySelectorAll("button"))b.onclick=()=>{document.title="pick:"+b.name+":"+(++n)};const l=document.querySelector(".lit");if(l)l.focus()</script>`)).catch(() => {});
    if (box.isDestroyed()) return;
    const high = await box.webContents.executeJavaScript("Math.ceil(document.querySelector('main').getBoundingClientRect().height + (document.querySelector('footer') ? document.querySelector('footer').getBoundingClientRect().height + 24 : 0) + 48)").catch(() => 260);
    if (box.isDestroyed()) return;
    box.setBounds({ x: Math.round(at.x + at.width / 2 - 240), y: Math.round(at.y + at.height / 2 - high / 2), width: 480, height: high });
    box.show();
  };
  return {
    say: (words) => show(`<main class="wait">{mark}<p><i></i>${esc(words)}</p></main>`),
    ask: (q) => new Promise((resolve) => {
      const picked = (_e, title) => {
        const m = /^pick:(\w+):/.exec(title);
        if (!m) return;
        box.webContents.off("page-title-updated", picked);
        resolve(m[1]);
      };
      box.webContents.on("page-title-updated", picked);
      show(`<main>{mark}<div><h1>${esc(q.title)}</h1><p>${esc(q.text)}</p>${q.tick ? `<div class="tick"><b>✓</b>${esc(q.tick)}</div>` : ""}</div></main><footer>${
        q.buttons.map(([name, label, how], i) => `${i === 1 ? "<span></span>" : ""}<button name="${name}" class="${how || ""}">${esc(label)}</button>`).join("")}</footer>`);
    }),
    close: () => { if (!box.isDestroyed()) box.destroy(); },
  };
}

// The engine can't make its report when it is the one that stopped: the
// browser opens a new one with the version in it, and the log is shown in
// its folder, to drag in or not.
const REPO = "mayar144p/haze-lighting-console";              // (as app/system/bugreport.py)
function reportEngine(what, log) {
  const body = `${what}\n\nHaze ${app.getVersion()}, ${process.platform} ${os.release()}\n\nWhat was going on when it happened:\n\n\n(Drag ${path.basename(log)} in here: its folder is open.)`;
  shell.openExternal(`https://github.com/${REPO}/issues/new?title=${encodeURIComponent(what)}&body=${encodeURIComponent(body)}`).catch(() => {});
  if (fs.existsSync(log)) shell.showItemInFolder(log);
}
const LOG = () => path.join(app.getPath("userData"), "engine.log"), OLD_LOG = () => path.join(app.getPath("userData"), "engine-stopped.log");

// The engine started, and when it doesn't start: what to do about it, asked
// until it runs (true) or the operator closes Haze (false).
async function startAsking(box = null) {
  for (;;) {
    try {
      await startEngine();
      if (box) box.close();
      return true;
    } catch (e) {
      await stopEngine();
      box = box || hazeBox();
      for (let pick = ""; pick !== "again";) {
        pick = await box.ask(e.python ? {
          title: "Haze needs Python once", text: process.platform === "win32" ? "It is free. In its installer, tick this first:" : "It is free. Install it, then try again.",
          tick: process.platform === "win32" ? "Add python.exe to PATH" : "", buttons: [["close", "Close Haze"], ["python", "Get Python", "lit"], ["again", "Try again"]],
        } : { title: "Haze didn't start", text: "Your shows are safe. Try it again; if it stays like this, report it.",
          buttons: [["report", "Report it", "small"], ["close", "Close Haze"], ["again", "Try again", "lit"]] });
        if (pick === "python") shell.openExternal("https://www.python.org/downloads/").catch(() => {});
        if (pick === "report") reportEngine("Haze didn't start", LOG());
        if (pick === "close") { box.close(); return false; }
      }
      box.say("Starting Haze…");
    }
  }
}

// The engine ended by itself, perhaps in the middle of a show: said in
// Haze's own window over the desk.  It starts again by itself, on the same
// cue (app/engine/standby.py carry_on), once: stopping again within a few
// minutes means it would go on doing so, and then the operator decides.
let stoppedBox = null, againAt = 0;
async function engineStopped() {
  if (stoppedBox) return;
  try { fs.copyFileSync(LOG(), OLD_LOG()); } catch { /* no log */ }    // (starting again writes a new one)
  stoppedBox = hazeBox();
  if (!againAt || Date.now() - againAt > 5 * 60000) {
    againAt = Date.now();
    stoppedBox.say("Haze stopped. Starting it again…");
    const box = stoppedBox;
    await restartEngine(box, "1");
    stoppedBox = null;
    return;
  }
  for (let pick = ""; pick !== "again";) {
    pick = await stoppedBox.ask({ title: "Haze stopped again. The lights hold their last look.", text: "Your show is saved. Start it again, then press Go live.",
      buttons: [["report", "Report it", "small"], ["close", "Close Haze"], ["again", "Start it again", "lit"]] });
    if (pick === "report") reportEngine("Haze stopped by itself", OLD_LOG());
    if (pick === "close") { stoppedBox.close(); stoppedBox = null; quitting = true; app.quit(); return; }
  }
  stoppedBox.say("Starting Haze…");
  const box = stoppedBox;
  await restartEngine(box, "2");          // (its lock comes back, playing is up to the operator)
  stoppedBox = null;
}

// Haze from the repo brings itself up to date every time it opens, like
// tools/update.py fast-forwards to the latest version (never with
// local edits; your data is never touched).  If the update changed the app
// itself, it opens again on the new version.  The installed app has no
// repo to update from, so it skips this.
async function selfUpdate() {
  if (PACKED || !fs.existsSync(path.join(ROOT, ".git"))) return;
  // AUTO_UPDATE=false (as the engine reads it): no check, no "Checking" window
  if (/^(false|0|no|off)$/i.test(String(process.env.AUTO_UPDATE || "").trim())) return;
  const found = findPython();
  if (!found) return;
  const splash = hazeBox();
  splash.say("Looking for a new version…");
  const run = (cmd, args, opts = {}) => new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: ROOT, windowsHide: true, ...opts });
    let out = "";
    p.stdout && p.stdout.on("data", (d) => { out += d; });
    p.on("error", () => resolve(""));
    p.on("exit", () => resolve(out));
  });
  const out = await run(found[0], [...found[1], "tools/update.py"]);
  try { fs.writeFileSync(path.join(app.getPath("userData"), "update.log"), out); } catch { /* not fatal */ }
  const m = /updated (\w+) -> (\w+)/.exec(out);
  if (m) {
    const changed = await run("git", ["diff", "--name-only", m[1], m[2], "--", "desktop/"]);
    if (/desktop\/package(-lock)?\.json/.test(changed)) {
      // npm on Windows is a .cmd: run it through cmd.exe ourselves (shell:true
      // with an argument list is what printed Node's DEP0190 warning)
      if (process.platform === "win32") await run(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm install --no-audit --no-fund"], { cwd: __dirname });
      else await run("npm", ["install", "--no-audit", "--no-fund"], { cwd: __dirname });
    }
    if (changed.trim()) {                     // the app itself changed: open the new one
      splash.close();
      app.releaseSingleInstanceLock();      // or the new one would find this one still open
      app.relaunch();
      app.exit(0);
      return new Promise(() => {});
    }
  }
  splash.close();
}

// set by the installer build from the repo's REPORT_RELAY variable
function relayBuiltIn() {
  try {
    const r = require("./package.json").reportRelay || {};
    return { url: String(r.url || ""), key: String(r.key || "") };
  } catch { return { url: "", key: "" }; }
}

async function startEngine() {
  const remote = desk().remotes && desk().code;
  const port = remote ? await portOr(desk().port) : await localPort();
  key = remote ? desk().code : TOKEN;
  const found = findPython();
  if (!found) throw Object.assign(new Error("Python 3 wasn't found"), { python: !PACKED });
  engineUp = false;
  const [py, pre] = found;
  const log = fs.createWriteStream(LOG(), { flags: "w" });
  engine = spawn(py, [...pre, "app/main.py"], {
    cwd: ROOT, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    // HOST: this computer only (or the network, for phones).  CONSOLE_TOKEN:
    // the key.  The engine shuts down cleanly when our end of its stdin closes.
    env: { ...process.env, ...userFolders(), HOST: remote ? "0.0.0.0" : "127.0.0.1", PORT: String(port),
      CONSOLE_TOKEN: key, HAZE_DESKTOP: "1", PYTHONUNBUFFERED: "1", HAZE_AGAIN: again || "",
      // this app's version, and that it's the installed one: the desk checks
      // whether a newer Haze is out (app/system/updates.py)
      HAZE_VERSION: app.getVersion(), HAZE_PACKED: PACKED ? "1" : "",
      // the report relay this installer was built with (HAZE -> Report a
      // bug: Send report, no GitHub account); a desk's own .env still wins
      HAZE_REPORT_RELAY: relayBuiltIn().url, HAZE_REPORT_RELAY_KEY: relayBuiltIn().key },
  });
  engine.stdout.pipe(log);
  engine.stderr.pipe(log);
  let died = null;
  engine.once("exit", (code) => {
    died = code ?? -1;
    if (engineUp && !quitting && !restarting) engineStopped();
  });
  engine.once("error", () => { died = -1; });       // (Python didn't start)
  base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 240 && died === null; i++) {          // up to a minute
    try { if ((await fetch(base + "api/status")).ok) { engineUp = true; return; } } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("the engine didn't answer");
}

const engineGone = () => !engine || engine.pid === undefined || engine.exitCode !== null || engine.signalCode !== null;
/** `back`: it starts again at once, and carries on with what plays. */
function stopEngine(back = false) {
  if (engineGone()) return Promise.resolve();
  return new Promise((resolve) => {
    const hard = setTimeout(() => { try { engine.kill(); } catch { /* gone */ } resolve(); }, 8000);
    engine.once("exit", () => { clearTimeout(hard); resolve(); });
    if (back) engine.stdin.write("r");
    engine.stdin.end();                       // the clean way: it saves and stops
  });
}

// --------------------------------------------------------------- windows
function loadState() {
  try { saved = JSON.parse(fs.readFileSync(STATE_FILE(), "utf8")) || {}; } catch { saved = {}; }
}
function saveState() {
  try { fs.writeFileSync(STATE_FILE(), JSON.stringify(saved, null, 1)); } catch { /* not fatal */ }
}
function onScreen(b) {
  return b && screen.getAllDisplays().some(({ workArea: d }) =>
    b.x < d.x + d.width && b.x + b.width > d.x && b.y < d.y + d.height && b.y + b.height > d.y);
}

// where a window goes the first time: the 3D on the second
// monitor (full screen), playbacks on the third, the programmer on the first
function defaultPlace(part) {
  const ds = screen.getAllDisplays();
  const pick = { stage: ds[1], playbacks: ds[2], desk: ds[0], main: ds[0] }[part] || ds[0];
  const d = pick.workArea;
  return { bounds: { x: d.x + 40, y: d.y + 40, width: Math.min(1440, d.width - 80), height: Math.min(900, d.height - 80) },
    full: part === "stage" && ds.length > 1 };
}

function openPart(part) {
  if (open.has(part)) { open.get(part).focus(); return open.get(part); }
  const mem = saved[part];
  const place = mem && onScreen(mem.bounds) ? mem : defaultPlace(part);
  const win = new BrowserWindow({
    ...place.bounds, title: PARTS[part].title, backgroundColor: "#070b10", show: false,
    icon: path.join(__dirname, "res", "icon.png"), minWidth: 1024, minHeight: 600,
    // no system title bar: the desk's own top bar is the bar (drag it to move
    // the window; minimise, maximise and close at its right end).  A Mac
    // keeps its three window dots, over the top bar's left corner.
    ...(process.platform === "darwin" ? { titleBarStyle: "hidden", trafficLightPosition: { x: 12, y: 15 } } : { frame: false }),
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, preload: path.join(__dirname, "preload.js") },
  });
  open.set(part, win);
  reopen.add(part);
  win.loadURL(base + (PARTS[part].q ? `?window=${PARTS[part].q}` : ""));
  win.once("ready-to-show", () => {
    if (place.full) win.setFullScreen(true);
    else if (place.max) win.maximize();
    // a window opened from the desk comes to the front, not behind it
    if (part === "stage" && saved._stageOnTop) win.setAlwaysOnTop(true, "floating");
    win.show();
    win.moveTop();
    win.focus();
  });
  const tellState = () => { if (!win.isDestroyed()) win.webContents.send("win:state", { max: win.isMaximized(), full: win.isFullScreen(), top: win.isAlwaysOnTop() }); };
  for (const ev of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "always-on-top-changed"]) win.on(ev, tellState);
  win.webContents.on("did-finish-load", tellState);
  const remember = () => {
    if (win.isDestroyed()) return;
    saved[part] = { bounds: win.isFullScreen() || win.isMaximized() ? win.getNormalBounds() : win.getBounds(), full: win.isFullScreen(), max: win.isMaximized() };
    saveState();
  };
  win.on("moved", remember);
  win.on("resized", remember);
  win.on("enter-full-screen", remember);
  win.on("leave-full-screen", remember);
  win.on("maximize", remember);
  win.on("unmaximize", remember);
  win.on("close", (e) => {
    remember();
    // the last window closes the desk: ask, so a stray click can't end a show
    if (quitting || open.size !== 1) return;
    e.preventDefault();
    confirmQuit(win).then((yes) => { if (yes && !win.isDestroyed()) win.close(); });
  });
  win.on("closed", () => {
    open.delete(part);
    if (!quitting) reopen.delete(part);        // closing the last one keeps it for next time
    if (!open.size) app.quit();
  });
  guard(win.webContents);
  watchFullScreen(win);
  win.webContents.on("did-start-loading", () => pageUp.delete(win.webContents));   // asks wait for the new page
  return win;
}

// ---------------------------------------------------------------- questions
// The app's questions show inside the desk page, in its own look (preload.js
// + deskbridge.js).  A window whose page isn't up yet gets the system box.
const pageUp = new WeakSet();
const asks = new Map();
let askNo = 0;
ipcMain.on("desk:ready", (e) => pageUp.add(e.sender));
// The show's name -> Bring in, send out -> Save everything to a file: the operator picks where (a USB
// stick, another drive) - not straight into Downloads like other saves
ipcMain.handle("desk:saveAs", async (e, name, bytes) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const safe = String(name || "show.haze").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || "show.haze";
  const r = await dialog.showSaveDialog(win, {
    title: "Save the show and everything it needs",
    defaultPath: path.join(app.getPath("documents"), safe),
    filters: [{ name: "Haze show (everything)", extensions: ["haze"] }],
  });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, Buffer.from(bytes));
  return r.filePath;
});
ipcMain.handle("desk:pickFolder", async (e, title) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: String(title || "Pick a folder").slice(0, 80), properties: ["openDirectory", "createDirectory"] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});
ipcMain.on("desk:answer", (_e, id, index) => {
  const done = asks.get(id);
  if (done) { asks.delete(id); done(Number.isInteger(index) ? index : -1); }
});

function waitForPage(wc, ms) {
  if (pageUp.has(wc)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = setInterval(() => {
      if (wc.isDestroyed() || pageUp.has(wc) || Date.now() - t0 > ms) { clearInterval(tick); resolve(!wc.isDestroyed() && pageUp.has(wc)); }
    }, 100);
  });
}

// q: { title, message, detail, buttons, primary, cancel, danger, type }
// resolves with the pressed button's index (closing the box is `cancel`)
async function ask(win, q) {
  win = win && !win.isDestroyed() ? win : [...open.values()][0];
  const cancel = q.cancel ?? 0;
  if (win && !win.isDestroyed()) {
    const wc = win.webContents;
    if (await waitForPage(wc, 8000)) {
      if (win.isMinimized()) win.restore();
      win.focus();
      const id = ++askNo;
      // the page reloading or the window going away answers `cancel`
      let drop;
      const gone = new Promise((resolve) => {
        asks.set(id, resolve);
        drop = () => { if (asks.delete(id)) resolve(cancel); };
        wc.on("did-start-loading", drop);
        wc.on("destroyed", drop);
      });
      wc.send("desk:ask", { id, ...q, cancel });
      const i = await gone;
      if (!wc.isDestroyed()) { wc.off("did-start-loading", drop); wc.off("destroyed", drop); }
      return i < 0 ? cancel : i;
    }
  }
  const r = await dialog.showMessageBox(win, {
    type: q.type || "info", buttons: q.buttons, defaultId: q.primary ?? 0, cancelId: cancel,
    message: q.message || q.title, detail: q.detail || "",
  });
  return r.response;
}

let quitAsk = null;
function confirmQuit(win) {
  if (!quitAsk) {
    quitAsk = ask(win, {
      title: "Close Haze?", type: "question", pic: "quit", buttons: ["Keep the desk open", "Close Haze"], primary: 0, cancel: 0, danger: 1,
      detail: "The show is saved. The lights stop getting DMX from this computer.",
    }).then((r) => { if (r === 1) quitting = true; return r === 1; })
      .finally(() => { quitAsk = null; });
  }
  return quitAsk;
}

// keys that would close or reload a window belong to the desk during a
// show; links to other sites open in the normal browser
function guard(wc) {
  wc.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    const k = input.key.toLowerCase(), mod = input.control || input.meta;
    if (k === "f5" || (mod && (k === "r" || k === "w"))) e.preventDefault();
  });
  wc.on("will-navigate", (e, url) => { if (!url.startsWith(base)) { e.preventDefault(); shell.openExternal(url); } });
  // no zoom by pinch, and no page to go "back" to: a stray swipe stays in the show
  wc.on("did-finish-load", () => {
    wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
    try { wc.navigationHistory.clear(); } catch { /* an older Electron: the switches above */ }
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(base)) return { action: "allow" };
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
}

// ---------------------------------------------------------------- touch
// On a touch screen a swipe in from an edge leaves the show: Task View (left),
// the notifications (right), the taskbar (bottom).  The sure way to stop it
// on Windows 10 and 11 is the "Allow Edge swipe" policy off, as kiosks do:
// Settings -> Screen & 3D -> Windows' touch swipes, "Always off" (asks for admin once,
// starts after signing back in; the other choices put it back).  (Windows' per-window
// "no edge gestures while full screen" switch only works set from inside
// the app's own process, and Microsoft lists it for Windows 8 / 10 only.)
function powershell(script, opts = {}) {
  // -EncodedCommand: the script as UTF-16LE base64, so nothing in it needs quoting
  const enc = Buffer.from(script, "utf16le").toString("base64");
  return spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc],
    { windowsHide: true, stdio: "ignore", ...opts });
}
const EDGE_KEY = "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\EdgeUI";
// Windows 11's three- and four-finger touch gestures (switch apps, show the
// desktop): Settings > Bluetooth & devices > Touch, kept per user here (no
// administrator needed; starts after signing back in)
const FINGERS_KEY = "HKCU\\Control Panel\\Desktop";
// ---- full screen = every Windows touch gesture locked ---------------------
// While a desk window is full screen (the buttons page, or HAZE -> Screens)
// Windows' touch gestures are locked, and back as they were when it leaves:
//  - edge swipes: the window's own "no edge gestures while full screen"
//    switch (System.EdgeGesture.DisableTouchWhenFullscreen).  Windows only
//    keeps it set from the window's own process, so it is set here, through
//    koffi (calls into Windows from the app itself) - a helper process's
//    setting was dropped;
//  - Windows 11's own per-user switches (Settings > Bluetooth & devices >
//    Touch): swipes in from the left and right edges, and the three- and
//    four-finger gestures (switch apps, show the desktop) - off while full
//    screen and put back exactly as they were after (at the next start if
//    the app stopped while full screen).  No administrator needed.
// What Windows took is written to touchlock.log in the app's data folder.
// The whole-computer lock (Settings -> Screen & 3D, admin once) stays the sure way.
const gestureLock = () => saved._gestureLock !== false;   // (Settings: on by default)
let ffi;                                       // undefined: not loaded yet; null: none here
function winApi() {
  if (ffi !== undefined) return ffi;
  ffi = null;
  if (process.platform !== "win32") return ffi;
  try {
    const koffi = require("koffi");
    koffi.struct("JGUID", { d1: "uint32", d2: "uint16", d3: "uint16", d4: koffi.array("uint8", 8) });
    koffi.struct("JPKEY", { fmtid: "JGUID", pid: "uint32" });
    koffi.struct("JPROPVAR", { vt: "uint16", r1: "uint16", r2: "uint16", r3: "uint16", val: "int64", pad: "int64" });
    // (what a window's store hands back: Windows keeps these values as text)
    koffi.struct("JPROPVARP", { vt: "uint16", r1: "uint16", r2: "uint16", r3: "uint16", p: "void *", pad: "int64" });
    const ole32 = koffi.load("ole32.dll");
    const shell32 = koffi.load("shell32.dll"), user32 = koffi.load("user32.dll");
    ffi = {
      koffi,
      free: ole32.func("void __stdcall CoTaskMemFree(void *p)"),
      getStore: shell32.func("long __stdcall SHGetPropertyStoreForWindow(void *hwnd, JGUID *riid, _Out_ void **ppv)"),
      settingChange: user32.func("intptr_t __stdcall SendMessageTimeoutW(intptr_t hwnd, uint32 msg, uintptr_t wp, const char16_t *lp, uint32 flags, uint32 ms, _Out_ uintptr_t *res)"),
      GetValue: koffi.proto("long __stdcall JGetValue(void *self, JPKEY *key, _Out_ JPROPVARP *pv)"),
      SetValue: koffi.proto("long __stdcall JSetValue(void *self, JPKEY *key, JPROPVAR *pv)"),
      Commit: koffi.proto("long __stdcall JCommit(void *self)"),
      Release: koffi.proto("uint32 __stdcall JRelease(void *self)"),
    };
  } catch (e) { touchLog(`no Windows calls here: ${e.message}`); }
  return ffi;
}
const guid = (s) => {
  const h = s.replace(/-/g, "");
  return { d1: parseInt(h.slice(0, 8), 16), d2: parseInt(h.slice(8, 12), 16), d3: parseInt(h.slice(12, 16), 16),
    d4: Array.from({ length: 8 }, (_, i) => parseInt(h.slice(16 + i * 2, 18 + i * 2), 16)) };
};
function touchLog(line) {
  try { fs.appendFileSync(path.join(app.getPath("userData"), "touchlock.log"), `${new Date().toISOString()} ${line}\n`); } catch { /* not fatal */ }
}
// the window's switch; returns what Windows reads back (1 on, 0 off, <0 refused)
function edgeSwitch(win, on) {
  const api = winApi();
  if (!api || !win || win.isDestroyed()) return -9;
  try {
    const { koffi } = api;
    const b = win.getNativeWindowHandle();
    const hwnd = b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0));
    const out = [null];
    const hex = (n) => "0x" + (Number(n) >>> 0).toString(16);
    const hr = api.getStore(hwnd, guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), out);
    if (hr !== 0 || !out[0]) { touchLog(`edge switch: no property store (${hex(hr)}, ${typeof out[0]})`); return -2; }
    const store = out[0];
    const fns = koffi.decode(koffi.decode(store, "void *"), koffi.array("void *", 8));
    const key = { fmtid: guid("32CE38B2-2C9A-41B1-9BC5-B3784394AA44"), pid: 2 };
    const set = koffi.call(fns[6], api.SetValue, store, key, { vt: 11, r1: 0, r2: 0, r3: 0, val: on ? -1 : 0, pad: 0 });
    const commit = koffi.call(fns[7], api.Commit, store);
    const got = {};
    const get = koffi.call(fns[5], api.GetValue, store, key, got);
    koffi.call(fns[2], api.Release, store);
    // read back: a boolean, or (as Windows keeps a window's values) its text
    let back = null;
    if (got.vt === 11) back = Number(BigInt.asIntN(16, BigInt(koffi.address ? koffi.address(got.p) : 0))) !== 0;
    if (got.vt === 31 && got.p) {
      try { back = koffi.decode(got.p, "char16_t", -1); } catch { back = "?"; }
      try { api.free(got.p); } catch { /* a few bytes */ }
    }
    touchLog(`edge switch: hwnd ${hwnd} set ${hex(set)} commit ${hex(commit)} get ${hex(get)} vt ${got.vt} reads ${JSON.stringify(back)}`);
    if (set !== 0 || commit !== 0) return -1;
    if (typeof back === "string") return /^(-1|1|true)$/i.test(back.trim()) ? 1 : (/^(0|false)$/i.test(back.trim()) ? 0 : 1);
    return back === null ? 1 : (back ? 1 : 0);   // set and committed: Windows took it
  } catch (e) { touchLog(`edge switch failed: ${e.message}`); return -3; }
}
// tell Windows (and the shell) a setting changed, so it is read again now
function settingChanged() {
  const api = winApi();
  if (!api) return;
  for (const what of ["TouchGestureSetting", "Control Panel\\Desktop", "Software\\Microsoft\\Wisp\\Touch"]) {
    try { api.settingChange(0xffff, 0x001a, 0, what, 0x0002, 1000, [0]); } catch { /* not fatal */ }
  }
}
// the per-user touch switches full screen turns off: [key, value]
const WISP_KEY = "HKCU\\Software\\Microsoft\\Wisp\\Touch";
const TOUCH_SWITCHES = { fingers: [FINGERS_KEY, "TouchGestureSetting"],
  left: [WISP_KEY, "Left_Edgy_Enabled"], right: [WISP_KEY, "Right_Edgy_Enabled"] };
function readSwitch(name) {
  const [key, value] = TOUCH_SWITCHES[name];
  const r = spawnSync("reg", ["query", key, "/v", value], { windowsHide: true, encoding: "utf8" });
  const m = r.status === 0 && new RegExp(`${value}\\s+REG_DWORD\\s+0x([0-9a-f]+)`, "i").exec(r.stdout || "");
  return m ? parseInt(m[1], 16) : null;      // null: never set (Windows' default: on)
}
function writeSwitch(name, v) {
  const [key, value] = TOUCH_SWITCHES[name];
  if (v === null) spawnSync("reg", ["delete", key, "/v", value, "/f"], { windowsHide: true });
  else spawnSync("reg", ["add", key, "/v", value, "/t", "REG_DWORD", "/d", String(v), "/f"], { windowsHide: true });
}
let gesturesLocked = false;
function lockGestures(on) {
  if (process.platform !== "win32" || on === gesturesLocked) return;
  gesturesLocked = on;
  if (on) {
    if (!("_fingersWere" in saved)) {
      saved._fingersWere = readSwitch("fingers");
      saved._touchWere = Object.fromEntries(["left", "right"].map((n) => [n, readSwitch(n)]));
      saveState();
    }
    for (const n of Object.keys(TOUCH_SWITCHES)) writeSwitch(n, 0);
    settingChanged();
  } else if ("_fingersWere" in saved) {
    putTouchBack();
  }
  touchLog(`full screen ${on ? "on" : "off"}: three/four fingers ${readSwitch("fingers") === 0 ? "off" : "on"}, `
    + `left edge ${readSwitch("left") === 0 ? "off" : "on"}, right edge ${readSwitch("right") === 0 ? "off" : "on"}`);
}
// the operator's own touch switches, as they were before full screen
function putTouchBack() {
  writeSwitch("fingers", saved._fingersWere);
  for (const [n, v] of Object.entries(saved._touchWere || {})) writeSwitch(n, v);
  delete saved._fingersWere;
  delete saved._touchWere;
  saveState();
  settingChanged();
}
// a desk window went in or out of full screen: lock while any one is
function fullScreenChanged() {
  const any = gestureLock() && [...open.values()].some((w) => !w.isDestroyed() && w.isFullScreen());
  lockGestures(any);
}
function watchFullScreen(win) {
  if (process.platform !== "win32") return;
  win.once("ready-to-show", () => {
    if (gestureLock()) touchLog(`window ${win.getTitle()}: edge swipes while full screen ${edgeSwitch(win, true) === 1 ? "locked" : "NOT locked"}`);
  });
  for (const ev of ["enter-full-screen", "leave-full-screen", "enter-html-full-screen", "leave-html-full-screen", "closed"]) {
    win.on(ev, () => setTimeout(fullScreenChanged, 50));
  }
}
function setGestureLock(on) {
  saved._gestureLock = on;
  saveState();
  for (const w of open.values()) edgeSwitch(w, on);
  fullScreenChanged();
  menu();
}

function fingersOff() {
  const r = spawnSync("reg", ["query", FINGERS_KEY, "/v", "TouchGestureSetting"], { windowsHide: true, encoding: "utf8" });
  return r.status === 0 && /TouchGestureSetting\s+REG_DWORD\s+0x0\b/i.test(r.stdout || "");
}
function setFingers(on) {
  // (the computer-wide lock is what full screen puts back afterwards, too)
  if ("_fingersWere" in saved) { saved._fingersWere = on ? 1 : 0; saveState(); }
  spawnSync("reg", ["add", FINGERS_KEY, "/v", "TouchGestureSetting", "/t", "REG_DWORD", "/d", on ? "1" : "0", "/f"], { windowsHide: true });
  return fingersOff() === !on;
}
function machineSwipesOff() {
  const r = spawnSync("reg", ["query", EDGE_KEY, "/v", "AllowEdgeSwipe"], { windowsHide: true, encoding: "utf8" });
  return r.status === 0 && /AllowEdgeSwipe\s+REG_DWORD\s+0x0\b/i.test(r.stdout || "");
}
async function machineSwipes(lock) {
  const win = BrowserWindow.getFocusedWindow();
  const yes = await ask(win, lock ? {
    title: "Stop Windows swipes?",
    message: "No swipe can bring Windows over the show, in any app.",
    detail: "Windows asks for an OK, and you sign out and in once.",
    buttons: ["Cancel", "Stop them"], primary: 1, cancel: 0,
  } : {
    title: "Let Windows swipes back?",
    message: "Swipes from the edge and with three or four fingers work again.",
    detail: "Windows asks for an OK, and you sign out and in once.",
    buttons: ["Cancel", "Let them back"], primary: 1, cancel: 0,
  });
  if (yes !== 1) return;
  const fingers = setFingers(!lock);              // per user: no administrator needed
  // Windows 11's own per-user left / right edge switches too
  for (const n of ["left", "right"]) {
    writeSwitch(n, lock ? 0 : null);
    if (saved._touchWere) saved._touchWere[n] = lock ? 0 : null;
  }
  settingChanged();
  const args = lock ? ["add", EDGE_KEY, "/v", "AllowEdgeSwipe", "/t", "REG_DWORD", "/d", "0", "/f"]
    : ["delete", EDGE_KEY, "/v", "AllowEdgeSwipe", "/f"];
  const list = args.map((a) => `'${a.replace(/'/g, "''")}'`).join(",");
  for (let again = true; again;) {
    await new Promise((resolve) => {
      powershell(`Start-Process reg.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList ${list}`)
        .on("exit", resolve).on("error", resolve);
    });
    again = false;
    if (machineSwipesOff() === lock) await ask(win, { title: lock ? "Windows swipes are off" : "Windows swipes are back", message: "Sign out and in once for it to start.", buttons: ["OK"], cancel: 0 });
    else again = await ask(win, { title: fingers ? "Half done" : "Nothing changed", pic: "warn", message: fingers ? "Windows didn't get the OK for swipes from the edge." : "Windows didn't get the OK.",
      buttons: ["Leave it", "Try again"], primary: 1, cancel: 0 }) === 1;
  }
  menu();
}

// HAZE -> Screens: which part of the desk each monitor shows (drawn by the
// page, web/app/shell/screens.js).  A part has one window; a monitor shows one part,
// or nothing (free for other programs).  The 3D can also float: a window of
// its own in front of the desk, on the same monitor.
const displays = () => screen.getAllDisplays().slice().sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
function displayOf(win) {
  const b = win.getBounds(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  const far = (d) => Math.hypot(Math.max(d.bounds.x - x, 0, x - d.bounds.x - d.bounds.width), Math.max(d.bounds.y - y, 0, y - d.bounds.y - d.bounds.height));
  return displays().sort((a, c) => far(a) - far(c))[0];
}
function screensState() {
  const primary = screen.getPrimaryDisplay().id, on = {};
  for (const part of ["main", "desk", "playbacks", "stage"]) {
    const w = open.get(part);
    if (w && !w.isDestroyed()) (on[displayOf(w).id] = on[displayOf(w).id] || []).push(part);
  }
  const wins = [...open.entries()].filter(([part]) => !(part === "stage" && saved._stageOnTop));
  return { fill: wins.some(([, w]) => w.isFullScreen()), float: open.has("stage") && !!saved._stageOnTop,
    screens: displays().map((d, i) => ({ id: d.id, n: i + 1, name: d.label || "", primary: d.id === primary, touch: d.touchSupport === "available",
      x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height, scale: d.scaleFactor,
      part: (on[d.id] || []).find((q) => !(q === "stage" && saved._stageOnTop)) || null })) };
}
const later = (ms) => new Promise((r) => setTimeout(r, ms));
async function placeOn(win, d, full) {
  if (win.isFullScreen()) { win.setFullScreen(false); await later(250); }
  if (win.isMaximized()) { win.unmaximize(); await later(60); }
  const a = d.workArea;
  win.setBounds({ x: a.x + 40, y: a.y + 40, width: Math.max(1024, Math.min(1440, a.width - 80)), height: Math.max(600, Math.min(900, a.height - 80)) });
  if (full) win.setFullScreen(true); else win.maximize();
}
// want: {screens: {monitor id: part or null}, float, fill}
async function setScreens(from, want) {
  const all = displays(), put = new Map();
  for (const d of all) {
    const part = (want.screens || {})[d.id];
    if (PARTS[part] && !put.has(part)) put.set(part, d);
  }
  // (one monitor always keeps the controls)
  if (!["main", "desk", "playbacks"].some((q) => put.has(q))) return false;
  const float = !!want.float && !put.has("stage");
  saved._stageOnTop = float;
  for (const [part, d] of put) {
    let w = open.get(part);
    if (!w) {
      const a = d.workArea;
      saved[part] = { bounds: { x: a.x + 40, y: a.y + 40, width: Math.min(1440, a.width - 80), height: Math.min(900, a.height - 80) }, full: !!want.fill, max: !want.fill };
      w = openPart(part);
    } else {
      if (part === "stage") w.setAlwaysOnTop(false);
      if (displayOf(w).id !== d.id || w.isFullScreen() !== !!want.fill) await placeOn(w, d, !!want.fill);
    }
  }
  if (float) {
    const w = open.get("stage");
    if (w) { if (w.isFullScreen()) w.setFullScreen(false); w.setAlwaysOnTop(true, "floating"); }
    else {
      const a = displayOf(from && !from.isDestroyed() ? from : [...open.values()][0]).workArea, wide = Math.max(1024, Math.round(a.width * 0.45));
      saved.stage = { bounds: { x: a.x + a.width - wide - 40, y: a.y + 80, width: wide, height: Math.max(600, Math.round(wide * 0.6)) }, full: false };
      openPart("stage");
    }
  }
  for (const [part, w] of [...open]) {
    if (put.has(part) || (part === "stage" && float)) continue;
    reopen.delete(part); quitting = true; w.close(); quitting = false;
  }
  saveState();
  menu();
  return true;
}
// a big number on each monitor for a moment: which is which
function numberScreens() {
  for (const [i, d] of displays().entries()) {
    const w = new BrowserWindow({ x: Math.round(d.bounds.x + d.bounds.width / 2 - 150), y: Math.round(d.bounds.y + d.bounds.height / 2 - 150), width: 300, height: 300,
      frame: false, resizable: false, focusable: false, skipTaskbar: true, show: false, alwaysOnTop: true, backgroundColor: "#0f1011", webPreferences: { sandbox: true } });
    w.setAlwaysOnTop(true, "screen-saver");
    w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(`<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0f1011;color:#f2ede1;font:600 190px 'Segoe UI',system-ui,sans-serif">${i + 1}</body>`));
    w.once("ready-to-show", () => w.showInactive());
    setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 2500);
  }
}
ipcMain.handle("screens:get", () => screensState());
ipcMain.handle("screens:set", (e, want) => setScreens(BrowserWindow.fromWebContents(e.sender), want || {}));
ipcMain.on("screens:number", () => numberScreens());

// Windows' own swipes (Settings -> Screen & 3D): left alone, off while a desk
// window is full screen, or off on this computer altogether
ipcMain.handle("swipes:get", () => (process.platform !== "win32" ? null : machineSwipesOff() ? "never" : gestureLock() ? "full" : "windows"));
ipcMain.handle("swipes:set", async (_e, how) => {
  if (process.platform !== "win32") return;
  if ((how === "never") !== machineSwipesOff()) await machineSwipes(how === "never");
  if (how !== "never") setGestureLock(how === "full");
});

// The app's own items: they are in the desk's HAZE menu, top left (the
// windows have no system title bar or menu bar), and in the app menu ("Desk").
function deskItems() {
  return [
    { id: "screens", label: "Screens…", click: () => showInDesk(BrowserWindow.getFocusedWindow(), "screens") },
    { id: "phones", label: "Phones and other computers…", click: () => showInDesk(BrowserWindow.getFocusedWindow(), "others") },
    { type: "separator" },
    { id: "quit", label: "Close Haze", accelerator: "CmdOrCtrl+Q", click: async () => { if (await confirmQuit(BrowserWindow.getFocusedWindow())) app.quit(); } },
  ];
}
// the page's own window controls and HAZE menu (preload.js)
ipcMain.on("win:do", (e, what) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || win.isDestroyed()) return;
  if (what === "min") win.minimize();
  else if (what === "max") { if (win.isFullScreen()) win.setFullScreen(false); else if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
  else if (what === "full") win.setFullScreen(!win.isFullScreen());
  else if (what === "close") win.close();
});
ipcMain.handle("win:menu", () => deskItems().map((x) => (x.type === "separator" ? "-"
  : { id: x.id, label: x.label, checked: x.type === "checkbox" ? !!x.checked : undefined,
    keys: x.accelerator ? x.accelerator.replace("CmdOrCtrl", process.platform === "darwin" ? "Cmd" : "Ctrl") : "" })));
ipcMain.on("win:run", (_e, id) => {
  if (id === "stage") { openPart("stage"); return; }      // the desk's own 3D view key
  const item = deskItems().find((x) => x.id === id);
  if (item && item.click) Promise.resolve(item.click(null)).then(() => menu()).catch(() => {});
});

function menu() {
  const mac = process.platform === "darwin";
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: "appMenu" }] : []),
    { label: "Desk", submenu: deskItems().map(({ id, ...x }) => x) },
    { label: "View", submenu: [
      { role: "togglefullscreen", label: "Full screen", accelerator: "F11" },
      { role: "zoomIn", label: "Bigger" }, { role: "zoomOut", label: "Smaller" }, { role: "resetZoom", label: "Normal size" },
      ...(PACKED ? [] : [{ type: "separator" }, { role: "toggleDevTools", accelerator: "CmdOrCtrl+Shift+I" }]),
    ] },
  ]));
}

// every request the app's windows make to the engine carries its key
function trustEngine() {
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [base + "*"] }, (d, cb) => {
    d.requestHeaders["X-Haze-Token"] = key;
    cb({ requestHeaders: d.requestHeaders });
  });
}

// Saves (a photo, a video, an export, a bug report) go straight into the
// Downloads folder, as in a browser - not a Save As box in the middle of
// the desk.  A bug report's zip is then shown in its folder, ready to drag
// into the GitHub page that opened in the browser.
function quietDownloads() {
  session.defaultSession.on("will-download", (_e, item) => {
    const dir = app.getPath("downloads");
    const name = path.basename(item.getFilename() || "haze-download");
    const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
    let file = path.join(dir, name);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${stem} (${i})${ext}`);
    item.setSavePath(file);
    item.once("done", (_ev, state) => {
      if (state === "completed" && /^haze-report-/.test(name)) shell.showItemInFolder(file);
    });
  });
}

// the engine started again with new settings; the windows follow it
async function restartEngine(box = null, carryOn = "") {
  restarting = true;
  await stopEngine(carryOn === "asked");
  again = carryOn;
  let up = false;
  try { up = await startAsking(box); } finally { restarting = false; again = ""; }
  if (!up) { quitting = true; app.quit(); return; }
  trustEngine();
  for (const [part, w] of open) { pageUp.delete(w.webContents); w.loadURL(base + (PARTS[part].q ? `?window=${PARTS[part].q}` : "")); }
}

// HAZE -> Phones and other computers: a window of the desk page
// (web/app/connect/remotepanel.js), which asks for and changes this through
// preload.js.  Letting others in, stopping it and a new code start the engine
// again (the address and the key change), and the pages with it: the window
// comes back by itself on the page that asked.
function othersState() {
  const d = desk(), port = Number(new URL(base).port);
  return { on: !!d.remotes, code: d.remotes ? d.code : "", port, firewall: d.remotes ? firewallHasRule(port) : true,
    addresses: lanAddresses().map((a) => ({ address: a, tailscale: isTailscale(a), vpn: isVpn(a) })) };
}
// one of the desk page's own windows, shown where the operator is (the 3D's
// window has none of them: the desk's window then)
async function showInDesk(win, what) {
  const not3d = [...open].filter(([part]) => part !== "stage").map(([, w]) => w);
  win = [not3d.includes(win) ? win : null, ...not3d, ...open.values()].find((w) => w && !w.isDestroyed());
  if (!win || !(await waitForPage(win.webContents, 20000))) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send("desk:do", what);
}
ipcMain.handle("others:get", () => othersState());
ipcMain.handle("others:do", async (e, what) => {
  const win = BrowserWindow.fromWebContents(e.sender), d = desk();
  if (what === "firewall") return firewallAllow(Number(new URL(base).port));
  if (what === "on") Object.assign(d, { remotes: true, code: d.code || newCode() });
  else if (what === "code") d.code = newCode();
  else if (what === "off") Object.assign(d, { remotes: false, code: "" });
  else return false;
  saveState();
  await restartEngine(null, "asked");         // (in the middle of a show: the same cue plays on)
  await showInDesk(win, "others");
  return true;
});

// ------------------------------------------------------------------- NDI
// Video over the network, in and out (ndi.js): a source (OBS, Resolume, a
// camera...) on the 3D's LED screens and over the lights; the 3D view out.
// The windows ask through preload.js; frames go to the window that asked.
const ndi = require("./ndi.js");
const ndiOut = () => (saved._ndiOut = saved._ndiOut || { on: false, name: "Haze 3D", size: "1280x720", fps: 30 });
const ndiSenders = new Map();       // webContents -> part ("stage", "main"...) of each window showing a 3D view
let ndiSender = null;               // the one whose 3D goes out
function ndiPick() {
  const o = ndiOut();
  let pick = null;
  if (o.on) {
    // the 3D window when it's open, else the window that offered first
    for (const [wc, part] of ndiSenders) if (!wc.isDestroyed() && part === "stage") { pick = wc; break; }
    if (!pick) for (const wc of ndiSenders.keys()) if (!wc.isDestroyed()) { pick = wc; break; }
  }
  ndiSender = pick;
  const [w, h] = String(o.size || "1280x720").split("x").map(Number);
  let st = { ok: true };
  if (o.on) st = ndi.outStart(o.name);
  else ndi.outStop();
  for (const win of open.values()) {
    if (win.isDestroyed()) continue;
    const wc = win.webContents;
    wc.send("ndi:out", { on: !!o.on && st.ok, name: o.name, w, h, fps: +o.fps || 30, sending: wc === pick, why: st.ok ? "" : st.why });
  }
  return st;
}
const partOf = (wc) => { for (const [part, win] of open) if (!win.isDestroyed() && win.webContents === wc) return part; return ""; };
ipcMain.handle("ndi:status", () => ({ ...ndi.status(), settings: ndiOut(), sending: !!ndiSender }));
ipcMain.handle("ndi:sources", () => ndi.sources());
ipcMain.on("ndi:watch", (e, name) => {
  const wc = e.sender;
  const r = ndi.watch(String(name), wc, (f) => { if (!wc.isDestroyed()) wc.send("ndi:frame", f); });
  if (!r.ok) wc.send("ndi:frame", { name: String(name), error: r.why });
  if (!wc.__ndiHooked) { wc.__ndiHooked = true; wc.once("destroyed", () => { ndi.unwatchAll(wc); ndiSenders.delete(wc); if (wc === ndiSender) ndiPick(); }); }
});
ipcMain.on("ndi:unwatch", (e, name) => ndi.unwatch(String(name), e.sender));
ipcMain.handle("ndi:setOut", (_e, cfg) => {
  const o = ndiOut();
  if (cfg && typeof cfg === "object") {
    if ("on" in cfg) o.on = !!cfg.on;
    if (typeof cfg.name === "string" && cfg.name.trim()) o.name = cfg.name.trim().slice(0, 60);
    if (["960x540", "1280x720", "1920x1080"].includes(cfg.size)) o.size = cfg.size;
    if ([25, 30, 50, 60].includes(+cfg.fps)) o.fps = +cfg.fps;
  }
  saveState();
  return { ...ndiPick(), settings: o };
});
// a window with a 3D view on screen can send it
ipcMain.on("ndi:canSend", (e, yes) => {
  const wc = e.sender;
  if (yes) ndiSenders.set(wc, partOf(wc)); else ndiSenders.delete(wc);
  if (!wc.__ndiHooked) { wc.__ndiHooked = true; wc.once("destroyed", () => { ndi.unwatchAll(wc); ndiSenders.delete(wc); if (wc === ndiSender) ndiPick(); }); }
  ndiPick();
});
ipcMain.on("ndi:frame", (e, w, h, data, fps) => { if (e.sender === ndiSender) ndi.outFrame(w, h, data, fps); });

// ------------------------------------------------------------------ start
// the app decides when it closes (the last desk window, asked first) -
// not Electron's default, which would end it when the update splash closes
app.on("window-all-closed", () => {});
const FIRST = app.requestSingleInstanceLock();
if (!FIRST) app.quit();                    // Haze is already open: that one comes forward
app.on("second-instance", () => { const w = [...open.values()][0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });

app.whenReady().then(async () => {
  if (!FIRST) return;
  loadState();
  // stopped while full screen last time: the operator's own touch setting back
  if (process.platform === "win32" && "_fingersWere" in saved) putTouchBack();
  await selfUpdate();
  if (!await startAsking()) { app.exit(1); return; }
  trustEngine();
  quietDownloads();
  // the desk's screens may use MIDI controllers (Web MIDI), full screen and
  // a microphone / line input (Sound: the beat, the drop) - audio only;
  // nothing else (camera, screen capture, location...) is ever granted
  const ALLOW = new Set(["midi", "midiSysex", "fullscreen", "clipboard-sanitized-write"]);
  const audioOnly = (d, unknownOk) => {
    const types = (d && (d.mediaTypes || (d.mediaType ? [d.mediaType] : []))) || [];
    return types.length > 0 && types.every((t) => t === "audio" || (unknownOk && t === "unknown"));
  };
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, details) =>
    cb(ALLOW.has(perm) || (perm === "media" && audioOnly(details, false))));
  // (the check also covers listing the inputs by name, which asks as "unknown")
  session.defaultSession.setPermissionCheckHandler((_wc, perm, _origin, details) =>
    ALLOW.has(perm) || (perm === "media" && audioOnly(details, true)));
  powerSaveBlocker.start("prevent-display-sleep");    // the screens stay awake during a show
  menu();
  const parts = Object.keys(saved).filter((p) => saved[p] && saved[p].open);
  if (parts.length) parts.forEach(openPart); else openPart("main");
});

// remember which windows were open, for next time
app.on("before-quit", () => {
  quitting = true;
  lockGestures(false);                          // the operator's own touch setting back
  for (const part of Object.keys(PARTS)) saved[part] = { ...(saved[part] || {}), open: reopen.has(part) };
  saveState();
});
app.on("will-quit", (e) => {
  try { ndi.shutdown(); } catch { /* not fatal */ }
  if (engineGone()) return;
  e.preventDefault();
  stopEngine().then(() => app.exit(0));
});
