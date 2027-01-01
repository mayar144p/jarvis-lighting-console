// The desktop app (desktop/), end to end: it starts the engine hidden on a
// private port with a private key, shows the desk, refuses requests without
// the key, puts a part of the desk on each monitor (HAZE -> Screens), and stops the
// engine cleanly when it closes.  Runs on scratch data, never data/.
//
//   cd desktop && npm install && cd .. && node tests/checks/desktopcheck.mjs
//   (Linux with no screen: xvfb-run -a node tests/checks/desktopcheck.mjs)
//   DESKTOP_EXE=path/to/Haze.exe node tests/checks/desktopcheck.mjs   (a built app)
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, networkInterfaces } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

let _electron;
try { ({ _electron } = await import("playwright")); } catch {
  ({ _electron } = await import(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright/index.mjs"));
}
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DESK = join(ROOT, "desktop");
// DESKTOP_EXE: check an installed / built app (Haze.exe) instead of the repo's
const PACKED = process.env.DESKTOP_EXE || "";
const exe = PACKED || join(DESK, "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : "electron");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "  ok   " : "  FAIL ") + name + (ok ? "" : "  " + extra)); if (!ok) fails++; };

const env = { ...process.env, CONSOLE_DATA_DIR: mkdtempSync(join(tmpdir(), "haze-desk-")), CONSOLE_AUTOSAVE: "false",
  DMX_HOST: "127.0.0.1", AUTO_UPDATE: "false", ELECTRON_USER_DATA: "",
  // as on an operator's PC: PYTHON names a folder with no Python in it - the app must find the real one
  PYTHON: mkdtempSync(join(tmpdir(), "haze-not-python-")) };
// CHECKS_GPU=1: the computer's graphics card; otherwise software drawing
// (servers / cloud with no GPU), like the other browser checks
const GPU = process.env.CHECKS_GPU === "1";
const UD = mkdtempSync(join(tmpdir(), "haze-desk-ud-"));
const args = [...(process.platform === "linux" ? ["--no-sandbox"] : []),
  ...(GPU ? ["--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]),
  `--user-data-dir=${UD}`, ...(PACKED ? [] : [DESK])];
const app = await _electron.launch({ executablePath: exe, args, env, timeout: 90000 });
const win = await app.firstWindow({ timeout: 90000 });
await win.waitForSelector("#app", { timeout: 60000 });
const url = win.url();
const base = url.replace(/\?.*$/, "");
check("the desk opens in the app's own window", /^http:\/\/127\.0\.0\.1:\d+\/$/.test(base), url);
check("the engine is on a free port, not the usual 8787", !base.endsWith(":8787/"), base);
const noKey = await fetch(base + "api/console", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: "blackout", params: {} }) }).then((r) => r.status).catch((e) => String(e));
check("anything else without the key is refused", noKey === 401 || noKey === 403, String(noKey));
const r = await win.evaluate(async () => {
  const j = await fetch("/api/console", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "add_heads", params: { query: "Moving Head", qty: 2 } }) }).then((x) => x.json());
  return j.result || j;
});
check("the desk works through the app (patch 2 lights)", r && r.ok, JSON.stringify(r).slice(0, 200));
let linked = false;
for (let i = 0; i < 60 && !linked; i++) { linked = await win.evaluate(() => document.querySelector("#fx-count")?.textContent.trim() === "2"); if (!linked) await sleep(500); }
check("the window's live link to the engine works (the list shows them)", linked);

// Windows: Settings -> Screen & 3D offers to turn the touch swipes off (the
// "Allow Edge swipe" policy; "Always off" asks for admin, so not pressed here)
if (process.platform === "win32") {
  await win.evaluate(() => import("/app/shell/settings.js").then((m) => m.openSettings("screen")));
  const cards = await win.waitForSelector(".set-pane .ow-ways.cards button.on", { timeout: 10000 }).then((x) => x.textContent()).catch((e) => String(e));
  check("touch: Settings says what Windows' swipes do, and offers to change it", /Off while Haze fills|Always off/.test(cards), cards);
  await win.keyboard.press("Escape");
}

// a save (photo, export, bug report) lands in Downloads - no Save As box in the middle of the desk
const DL = mkdtempSync(join(tmpdir(), "haze-dl-"));
await app.evaluate(({ app: a }, dir) => a.setPath("downloads", dir), DL);
await win.evaluate(() => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["hello"], { type: "text/plain" }));
  a.download = "haze-save-check.txt";
  a.click();
});
let saved = false;
for (let i = 0; i < 20 && !saved; i++) { saved = existsSync(join(DL, "haze-save-check.txt")); if (!saved) await sleep(250); }
check("a save goes straight into Downloads (no Save As box)", saved, DL);

// no system title bar: the desk's own bar has minimise / maximise / close and
// the app's own things under HAZE
const frame = await win.evaluate(() => ({ frameless: document.documentElement.classList.contains("frameless"),
  btns: [...document.querySelectorAll(".topbar .win-ctl .win-btn")].map((b) => b.getAttribute("aria-label")),
  drag: getComputedStyle(document.querySelector(".topbar")).getPropertyValue("-webkit-app-region") }));
check("no system title bar: minimise, maximise and close are on the desk's own top bar",
  frame.frameless && (process.platform === "darwin" || frame.btns.join(",") === "Minimise,Maximise,Close") && frame.drag === "drag", JSON.stringify(frame));
if (process.platform !== "darwin") {
  // (a test screen may have no window manager to maximise with: what reaches
  // the app is checked, and on a real desktop the window too)
  await app.evaluate(({ ipcMain }) => { globalThis.__winDo = []; ipcMain.on("win:do", (_e, w) => globalThis.__winDo.push(w)); });
  await win.click(".topbar .win-btn.max");
  await sleep(1200);
  const asked = await app.evaluate(() => globalThis.__winDo.join(","));
  const real = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized());
  check("the bar's Maximise asks the app to maximise the window", asked === "max", asked);
  if (real) await win.click(".topbar .win-btn.max");
  await sleep(600);
}
await win.click("#haze-btn");
await sleep(600);
const hazeMenu = await win.evaluate(() => document.querySelector(".menu").innerText);
check("HAZE has the app's own things too (Screens, close)", /Screens/.test(hazeMenu) && /Close Haze/.test(hazeMenu), hazeMenu.slice(0, 300));

// Screens: a part of the desk for each monitor.  (Three monitors are made up
// here, side by side on the test's one screen, so the choosing and the
// placing are the real thing.)
await app.evaluate(({ screen }) => {
  const d = screen.getPrimaryDisplay(), b = d.bounds;
  const fake = [0, 1, 2].map((i) => { const r = { x: b.x + i * 1100, y: b.y, width: 1100, height: 700 }; return { ...d, id: i ? 9000 + i : d.id, bounds: r, workArea: r, touchSupport: i === 2 ? "available" : "unavailable" }; });
  screen.getAllDisplays = () => fake;
});
await win.locator(".menu button", { hasText: "Screens" }).click();
await win.waitForSelector(".scr-mon", { timeout: 10000 });
check("HAZE -> Screens draws the monitors and what each shows", (await win.locator(".scr-mon").count()) === 3 && /whole desk/i.test(await win.locator(".scr-mon").first().textContent()));
if (process.env.SHOTS) await win.screenshot({ path: join(process.env.SHOTS, "desktop-screens.png") });
await win.getByText("Spread it out for me").click();
check("...spread out: the desk, the 3D on the second, playing on the touch screen",
  (await win.locator(".scr-what").allTextContents()).join() === "The whole desk,3D view,Playing", (await win.locator(".scr-what").allTextContents()).join());
await win.locator(".scr-mon").first().click();
await win.locator(".scr .ow-ways button", { hasText: "Programming" }).click();
await win.getByText("Use these screens").click();
await sleep(6000);
const wins = app.windows();
const parts = await Promise.all(wins.map(async (w) => new URL(w.url()).searchParams.get("window") || "main"));
check("Use these screens opens a window per part of the desk", ["desk", "playbacks", "stage"].every((p) => parts.includes(p)) && !parts.includes("main"), parts.join(","));
const at = await app.evaluate(({ BrowserWindow }) => Object.fromEntries(BrowserWindow.getAllWindows().map((w) => [new URL(w.webContents.getURL()).searchParams.get("window") || "main", w.getNormalBounds()])));
check("...each on its own monitor", at.desk.x < 1100 && at.stage.x >= 1100 && at.stage.x < 2200 && at.playbacks.x >= 2200, JSON.stringify(at));
for (const w of wins) {
  const part = new URL(w.url()).searchParams.get("window");
  await w.waitForSelector("#app", { timeout: 60000 });
  await sleep(1500);
  const seen = await w.evaluate(() => {
    const vis = (sel) => { const e = document.querySelector(sel); return !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== "none"; };
    return { stage: vis(".stage-wrap"), prog: vis(".programmer"), fixtures: vis(".fixtures"), pb: vis(".playbacks"), canvas: !!document.querySelector("#stage canvas") };
  });
  const want = { stage: { stage: true, prog: false, fixtures: false, pb: false },
    desk: { stage: false, prog: true, fixtures: true, pb: false },
    playbacks: { stage: false, prog: false, fixtures: false, pb: true } }[part];
  if (want) check(`the ${part} window shows only its part`, Object.entries(want).every(([k, v]) => seen[k] === v), JSON.stringify(seen));
  if (part === "stage" && process.platform !== "darwin") {
    check("the 3D window has its own minimise / maximise / close and menu",
      await w.evaluate(() => document.querySelectorAll("#vis-bar .win-ctl .win-btn").length === 4));
  }
  if (part === "desk" || part === "playbacks") check(`the ${part} window draws no 3D (one per computer)`, !seen.canvas);
  if (process.env.SHOTS) await w.screenshot({ path: join(process.env.SHOTS, `desktop-${part}.png`) });
}

// Ctrl+R / F5 don't reload during a show
const desk = wins.find((w) => new URL(w.url()).searchParams.get("window") === "desk");
if (desk) {
  await desk.evaluate(() => { window.__still = 1; });
  await desk.keyboard.press("Control+r");
  await desk.keyboard.press("F5");
  await sleep(1500);
  check("Ctrl+R and F5 don't reload a window", await desk.evaluate(() => window.__still === 1));
  // a touch screen: no swipe "back" (no history, the switches) and no pinch zoom
  const t = await app.evaluate(({ app: a, BrowserWindow }) => ({
    pinch: a.commandLine.hasSwitch("disable-pinch"), swipe: a.commandLine.getSwitchValue("overscroll-history-navigation"),
    back: BrowserWindow.getAllWindows().some((w) => w.webContents.navigationHistory.canGoBack()) }));
  check("touch: no swipe back, no pinch zoom, no page to go back to", t.pinch && t.swipe === "0" && !t.back, JSON.stringify(t));
  if (process.platform === "win32") {
    // full screen locks every Windows touch gesture, and puts them back after
    // (Windows' own read-backs, in touchlock.log - a finger can't be tested here)
    const reg = () => (spawnSync("reg", ["query", "HKCU\\Control Panel\\Desktop", "/v", "TouchGestureSetting"], { encoding: "utf8" }).stdout || "");
    const before = reg();
    const logOf = () => { try { return readFileSync(join(UD, "touchlock.log"), "utf8"); } catch { return ""; } };
    check("Windows keeps each window's \"no edge swipes while full screen\" (set from the app itself)",
      /edge swipes while full screen locked/.test(logOf()) && !/NOT locked/.test(logOf()), logOf().slice(-400));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true));
    await sleep(2500);
    check("full screen: three- and four-finger gestures off", /TouchGestureSetting\s+REG_DWORD\s+0x0\b/i.test(reg()), reg() + logOf().slice(-300));
    const wisp = spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Wisp\\Touch"], { encoding: "utf8" }).stdout || "";
    check("full screen: Windows 11's left and right edge swipes off",
      /Left_Edgy_Enabled\s+REG_DWORD\s+0x0\b/i.test(wisp) && /Right_Edgy_Enabled\s+REG_DWORD\s+0x0\b/i.test(wisp), wisp);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false));
    await sleep(2500);
    check("out of full screen: the setting is back as it was", reg() === before, `${before} -> ${reg()}`);
  }
}

// closing: the engine stops cleanly (not killed)
const pid = await app.evaluate(() => process.pid);
await app.evaluate(({ app: a }) => a.quit());
await sleep(5000);
const gone = await fetch(base + "api/status").then(() => false).catch(() => true);
check("closing the app stops the engine", gone);
void pid;
try { await app.close(); } catch { /* already closed */ }

// HAZE -> Phones and other computers, as an operator does it: switched on in
// its window, the desk starts again and answers the network, locked with the
// code the window shows; a "phone" page that opens the address with the code
// typed in lower case gets in; a new code signs it out; off is off
const app2 = await _electron.launch({ executablePath: exe, args, env: { ...env, CONSOLE_AUTOSAVE: "true" }, timeout: 90000 });
let win2 = await app2.firstWindow({ timeout: 90000 });
await win2.waitForSelector("#app", { timeout: 60000 });
const shot = async (name) => { if (process.env.SHOTS) await win2.screenshot({ path: join(process.env.SHOTS, `desktop-${name}.png`) }); };
const othersOpen = () => win2.waitForFunction(() => document.querySelector(".modal .oth-top input"), null, { timeout: 45000 }).then(() => true).catch(() => false);
await win2.click("#haze-btn");
await win2.locator(".menu button", { hasText: "Phones and other computers" }).click();
check("HAZE -> Phones and other computers opens, switched off", await othersOpen() && !(await win2.isChecked(".oth-top input")));
await shot("others-off");
const turn = async (on) => {
  const old = win2.url();
  await win2.click(".oth-top input");
  await win2.waitForFunction((o) => location.href !== o, old, { timeout: 45000 }).catch(() => {});
  return othersOpen();
};
const back = await turn(true);
check("switched on: the desk starts again and the window comes back by itself, switched on", back && await win2.isChecked(".oth-top input"));
await win2.waitForSelector(".oth-say.code code", { timeout: 15000 }).catch(() => {});
await shot("others-on");
const CODE = (await win2.locator(".oth-say.code code").textContent().catch(() => "")).replace(/[^A-Z0-9]/g, "");
const PORT = Number(new URL(win2.url()).port);
const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal);
const where = `http://${lan ? lan.address : "127.0.0.1"}:${PORT}/`;
check("...with an address to open and a code to type", CODE.length === 10 && PORT > 0, `${CODE.length} ${win2.url()}`);
const st = async (k) => fetch(where + "api/console", { headers: k ? { "X-Haze-Token": k } : {} })
  .then((r) => r.status).catch((e) => String(e));
check("from the network, no code is refused", (await st("")) === 401, String(await st("")));
check("from the network, the pairing code gets in", (await st(CODE)) === 200, String(await st(CODE)));
const phone = await app2.evaluate(async ({ BrowserWindow }, url) => {
  const w = new BrowserWindow({ show: false, width: 420, height: 860, webPreferences: { partition: "phone" } });
  await w.loadURL(url);
  for (let i = 0; i < 40; i++) {
    const ok = await w.webContents.executeJavaScript("!!document.querySelector('#statusbar') && /connected/i.test(document.body.innerText) && !location.search.includes('code')");
    if (ok) { w.destroy(); return true; }
    await new Promise((r) => setTimeout(r, 500));
  }
  const t = await w.webContents.executeJavaScript("location.href + ' ' + document.body.innerText.slice(0, 200)");
  w.destroy();
  return t;
}, `${where}?code=${CODE.slice(0, 5)}-${CODE.slice(5)}`.toLowerCase());
check("a phone opening the address with the code gets the desk (code taken out of the address)", phone === true, String(phone));
await win2.locator(".oth-foot button", { hasText: "New code" }).click();
await win2.locator(".modal button", { hasText: "Make a new code" }).click();
await win2.waitForFunction((c) => { const e = document.querySelector(".oth-say.code code"); return e && e.textContent.replace(/[^A-Z0-9]/g, "") !== c; }, CODE, { timeout: 45000 }).catch(() => {});
check("New code: the old code no longer gets in", (await st(CODE)) === 401, String(await st(CODE)));
await win2.click(".oth-top input");
await win2.locator(".modal button", { hasText: "Stop letting them in" }).click();
await win2.waitForFunction(() => { const e = document.querySelector(".modal .oth-top input"); return e && !e.checked; }, null, { timeout: 45000 }).catch(() => {});
check("switched off: the desk no longer answers the network", (await othersOpen()) && !(await win2.isChecked(".oth-top input")) && (await st("")) !== 401, String(await st("")));
// the engine stops by itself (a crash in a show): it starts again by itself,
// once; when it stops again soon after, Haze's own window asks
if (process.platform !== "win32") {
  const mine = () => spawnSync("pgrep", ["-P", String(app2.process().pid), "-f", "app/main.py"], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean);
  const kill = () => { for (const pid of mine()) process.kill(+pid, "SIGKILL"); };
  const isBack = async () => { for (let i = 0; i < 80; i++) { if (mine().length === 1 && await win2.evaluate(() => /connected/i.test((document.querySelector("#st-feed") || {}).textContent || "")).catch(() => false)) return true; await sleep(500); } return false; };
  const was = mine().join();
  kill();
  await sleep(1500);
  check("the engine stopped: it starts again by itself, nobody has to press anything", await isBack() && mine().join() !== was, mine().join());
  check("...and says so in a line at the top, in nobody's way", /Haze stopped at .* and started again/.test(await win2.waitForSelector('#hintbars [data-key="carried"]', { timeout: 15000 }).then((e) => e.innerText()).catch((e) => String(e)))
    && !(await win2.evaluate(() => !!document.querySelector(".modal"))));
  if (process.env.SHOTS) await win2.screenshot({ path: join(process.env.SHOTS, "dk-again.png") });
  await sleep(1000);
  const seen = app2.waitForEvent("window", { timeout: 15000 }).catch(() => null);
  kill();
  const box = await seen;
  const said = box ? await box.waitForSelector("button.lit", { timeout: 10000 }).then(() => box.evaluate(() => document.body.innerText)).catch((e) => String(e)) : "";
  check("stopped again soon after: Haze's own window asks, with Start it again", /Haze stopped again\. The lights hold their last look\./.test(said) && /Start it again/.test(said) && /Close Haze/.test(said), said);
  if (process.env.SHOTS && box) await box.screenshot({ path: join(process.env.SHOTS, "dk-stopped.png") });
  await sleep(2500);
  check("...and it doesn't start by itself this time", !mine().length, mine().join());
  if (box) await box.evaluate(() => document.querySelector("button.lit").click()).catch(() => {});
  let back = false;
  for (let i = 0; i < 80 && !back; i++) { back = mine().length === 1 && await win2.evaluate(() => /connected/i.test((document.querySelector("#st-feed") || {}).textContent || "")).catch(() => false); if (!back) await sleep(500); }
  check("...pressed, the desk is back", back);
  check("...and the window is gone", await app2.evaluate(({ BrowserWindow: W }) => W.getAllWindows().every((w) => !/^data:/.test(w.webContents.getURL()))));
}
await app2.evaluate(({ app: a }) => a.quit());
await sleep(4000);
try { await app2.close(); } catch { /* already closed */ }
console.log(fails ? `${fails} failed` : "all ok");
process.exit(fails ? 1 : 0);
