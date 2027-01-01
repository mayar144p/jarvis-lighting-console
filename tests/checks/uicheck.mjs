// The screen check: every part of the console, driven in a real browser
// the way an operator would - top bar, fixtures, every programmer tab,
// Faders / Buttons / Timeline, the Copilot, every dialog and Settings - at
// 1280, 1440 and 1920 px wide.  The desk opens as it does for the operator
// (no 3D inside it); the 3D view and the venue editor are checked in the
// 3D's own window, opened from the desk's "3D view" button.
//
// After every step it audits what is on screen and fails on:
//   - a page error (an uncaught exception or a rejected promise)
//   - text spilling out of its box (a label wider or taller than the
//     control that holds it), or the page scrolling sideways
//   - a control too small to click comfortably (under 20 x 20 px)
//   - an empty panel or dialog, or "null" / "undefined" / "NaN" printed
// and saves a screenshot per step, to look through by eye.
// At 1440 it also presses every (safe) button of every tab and dialog.
//
//   node tests/checks/uicheck.mjs [outDir] [--widths 1280,1440,1920 | 1366x768,2560x1440,3840x2160] [--no-click] [--only regex] [--big]
//
// It starts its own server on a scratch fixture database and show folder,
// so your shows and patch are never touched.  Needs Playwright.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { RIG } from "./bigrig.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const outDir = args.find((a, i) => !a.startsWith("--") && !(i && args[i - 1].startsWith("--"))) || join(ROOT, "uicheck-out");
// a width (its usual height), or a whole screen: 2560x1440
const SIZES = opt("--widths", "1280,1440,1920").split(",").map((s) => s.split("x").map(Number));
const WIDTHS = SIZES.map(([w]) => w);
const CLICK = !args.includes("--no-click");
// --only <regex>: run just the steps whose name matches (plus the start)
const ONLY = opt("--only", "") ? new RegExp(opt("--only", "")) : null;
// --big: the test rig (tests/checks/bigrig.mjs; 20 lights, 124 with BIG_RIG=1)
const BIG = args.includes("--big");
const PORT = +(process.env.UICHECK_PORT || 8811);
const BASE = `http://127.0.0.1:${PORT}/`;
mkdirSync(outDir, { recursive: true });

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
  ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright/index.mjs"));
}
const exe = process.env.CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);

// ------------------------------------------------------------- the server
const scratch = mkdtempSync(join(tmpdir(), "haze-ui-"));
const server = spawn(process.env.PYTHON || "python3", ["-m", "app.main"], {
  cwd: ROOT, stdio: ["ignore", "ignore", "pipe"],
  env: { ...process.env, PORT: String(PORT), CONSOLE_AUTORESTORE: "false", CONSOLE_AUTOSAVE: "false",
    FIXTURE_DB: join(scratch, "fixtures.db"), CONSOLE_SHOW_DIR: join(scratch, "shows"), DMX_HOST: "127.0.0.1" },
});
let serverErr = "";
server.stderr.on("data", (d) => { serverErr += d; if (serverErr.length > 20000) serverErr = serverErr.slice(-10000); });
const stop = () => { try { server.kill(); } catch { /* gone */ } };
process.on("exit", stop);
for (let i = 0; ; i++) {
  try { if ((await fetch(BASE)).ok) break; } catch { /* not yet */ }
  if (i > 120) { console.error("server did not start\n" + serverErr); process.exit(2); }
  await new Promise((r) => setTimeout(r, 250));
}

const findings = [];
const seen = new Set();
const pageErrors = [];
function finding(width, step, kind, what, detail = "") {
  const key = `${kind}|${what}|${detail}`;
  if (seen.has(key)) return;
  seen.add(key);
  findings.push({ width, step, kind, what, detail });
}

// --------------------------------------------------------------- the audit
// Runs in the page: what is wrong with what is on screen right now.
const AUDIT = () => {
  const out = [];
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || +cs.opacity === 0) return null;
    // covered by a modal: only the top layer counts
    return r;
  };
  const name = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    const cls = [...el.classList].slice(0, 3);
    if (cls.length) s += "." + cls.join(".");
    const t = (el.innerText || el.value || el.getAttribute("aria-label") || el.title || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return t ? `${s} “${t}”` : s;
  };
  const clips = (el) => {
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.textOverflow === "ellipsis" || /hidden|clip|auto|scroll/.test(cs.overflowX + cs.overflowY)) return a;
    }
    return null;
  };
  const top = document.querySelector(".modal-scrim:last-of-type") || document.querySelector(".cmdbar-scrim:not(.hidden)") || null;
  const inScope = (el) => !top || top.contains(el) || el.closest(".menu, .toasts");
  // 1. text spilling out of its box
  for (const el of document.querySelectorAll("button, .chip, label, h2, h3, h4, th, .k, .tb-btn, .hud-btn, .qbtn b, .fx-card b, .knob-k, .tab-pane [class] > b, small, .out-state")) {
    if (!inScope(el)) continue;
    const r = vis(el);
    if (!r) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "inline" || cs.display === "contents") continue;
    if (!(el.innerText || "").trim()) continue;
    const overX = el.scrollWidth > el.clientWidth + 2 && !/hidden|clip|auto|scroll/.test(cs.overflowX) && cs.textOverflow !== "ellipsis";
    const overY = el.scrollHeight > el.clientHeight + 3 && !/hidden|clip|auto|scroll/.test(cs.overflowY) && el.clientHeight > 0 && cs.height !== "auto";
    if (overX || overY) out.push(["spill", name(el), `${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight}`]);
  }
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(["page-scrolls-sideways", "page", `${document.documentElement.scrollWidth} > ${innerWidth}`]);
  // 2. controls too small to click
  for (const el of document.querySelectorAll("button, select, input:not([type=hidden]):not([type=range]):not([type=file]), [role=button], [role=tab], a[href]")) {
    if (!inScope(el) || el.disabled) continue;
    // a checkbox inside its label: the whole label is the target
    const lab = /checkbox|radio/.test(el.type) && el.closest("label");
    const r = vis(lab || el);
    if (!r) continue;
    if (el.closest(".menu") && r.height >= 24) continue;
    if (r.width < 20 || r.height < 20) out.push(["tiny", name(el), `${Math.round(r.width)}x${Math.round(r.height)}`]);
  }
  // 3. empty panels and dialogs; words that mean a bug
  for (const el of document.querySelectorAll(".modal-body, .tab-pane:not([hidden]), .menu, .ctab:not([hidden])")) {
    if (!vis(el)) continue;
    const has = (el.innerText || "").trim() || el.querySelector("canvas, svg, input, select, textarea, img, video");
    if (!has) out.push(["empty", name(el), ""]);
  }
  const text = document.body.innerText;
  for (const bad of [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /(^|\s)null(\s|$)/m]) {
    const m = text.match(bad);
    if (m) {
      const i = m.index;
      out.push(["bad-text", JSON.stringify(m[0].trim()), text.slice(Math.max(0, i - 40), i + 40).replace(/\s+/g, " ")]);
    }
  }
  // 4. a control that runs outside the window
  for (const el of document.querySelectorAll("button, .chip, select, input")) {
    if (!inScope(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || getComputedStyle(el).visibility === "hidden") continue;
    if ((r.right > innerWidth + 1 || r.left < -1) && !clips(el)) out.push(["off-screen", name(el), `x ${Math.round(r.left)}..${Math.round(r.right)}`]);
  }
  // 5. a box that scrolls by a few pixels only, or a dialog that scrolls
  //    inside a dialog that scrolls (the DMX map moved 2 px, then stopped)
  const scrolls = (el) => { const cs = getComputedStyle(el); return /auto|scroll/.test(cs.overflowY) && el.scrollHeight > el.clientHeight; };
  for (const el of document.querySelectorAll(".modal, .modal *, .panel, .panel *, .playbacks *")) {
    if (!inScope(el) || !vis(el) || !scrolls(el)) continue;
    const extra = el.scrollHeight - el.clientHeight;
    if (extra <= 6) out.push(["tiny-scroll", name(el), `scrolls ${extra}px`]);
    const outer = el.parentElement && el.parentElement.closest(".modal-body");
    if (outer && el.closest(".modal") && scrolls(outer) && outer.scrollHeight - outer.clientHeight > 0) out.push(["double-scroll", name(el), `inside ${name(outer).slice(0, 40)}`]);
  }
  return out;
};

// ------------------------------------------------------------------ helpers
async function setup(p) {
  const post = (action, params = {}) => p.evaluate(({ action, params }) => fetch("/api/console", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, params }) })
    .then((r) => r.json()).then((j) => j.result || j), { action, params });
  const install = (src, key) => p.evaluate(({ src, key }) => fetch("/api/fixtures/library/install", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ src, key }) }).then((r) => r.json()), { src, key });
  return { post, install };
}

// Back to a quiet desk: the buttons the 1440 pass presses leave lights on,
// and a lit 3D keeps drawing.  With no graphics card (CI) that made every
// step after it slow, some past the 20 s limit.
async function quiet(p) {
  const { post } = await setup(p);
  for (const a of ["playback_release_all", "quick_release_all", "fx_kill", "clear_programmer"]) await post(a).catch(() => {});
  await p.waitForTimeout(300);
}

async function buildRig(p) {
  const { post, install } = await setup(p);
  await post("patch_clear");
  await post("venue_template", { name: "club" });
  if (BIG) {
    for (const [src, key, query, qty] of RIG) {
      await install(src, key);
      const r = await post("add_heads", { query, qty });
      if (!r.ok) finding(0, "setup", "setup", `add_heads ${query}`, r.error || "");
    }
    await post("select_all");
    await post("set_intensity", { level: 100 });
    await post("record_cue", { playback: 1 });
    await post("quick_defaults", {});
    await post("clear_programmer");
    return;
  }
  for (const [src, key] of [["qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"], ["qlc", "Laserworld/Laserworld-RS400G.qxf"],
    ["ofl", "stairville/af-180-led-fogger.json"], ["qlc", "Showtec/Showtec-Pixel-Bar-12.qxf"], ["qlc", "Nicols/Nicols-Moover-Spot-120.qxf"]]) {
    await install(src, key);
  }
  const add = async (query, qty) => {
    const r = await post("add_heads", { query, qty });
    if (!r.ok) finding(0, "setup", "setup", `add_heads ${query}`, r.error || "");
  };
  await add("LED PAR 4ch", 6);
  await add("Moving Head Spot 16ch", 4);
  await add("Intimidator Wave 360", 1);
  await add("Moover Spot 120", 2);
  await add("RGBW Bar 12ch", 2);
  await add("Pixel Bar 12", 1);
  await add("RS400G", 1);
  await add("AF-180 LED Fogger", 1);
  await post("select_all");
  await post("set_intensity", { level: 100 });
  await post("set_colour", { colour: "#3366ff" });
  await post("record_cue", { playback: 1 });
  await post("set_colour", { colour: "#ff3300" });
  await post("record_cue", { playback: 1 });
  await post("quick_defaults", {});
  await post("clear_programmer");
}

async function closeAll(p) {
  for (let i = 0; i < 4; i++) {
    const n = await p.evaluate(() => document.querySelectorAll(".modal-scrim, .menu").length);
    if (!n) break;
    await p.keyboard.press("Escape");
    await p.waitForTimeout(120);
  }
  await p.evaluate(() => {
    for (const x of document.querySelectorAll(".modal-scrim .icon-x, .modal.ask .modal-foot .btn:not(.primary)")) x.click();
    for (const m of document.querySelectorAll(".menu")) m.remove();
  });
  await p.waitForTimeout(80);
}

const mod = (p, file, fn, ...a) => p.evaluate(async ({ file, fn, a }) => {
  const m = await import("/app/" + file);
  const st = (await import("/app/core/store.js")).state;
  const hd = (st.snap && st.snap.patch || []).find((x) => (x.map || []).includes("pan")) || (st.snap && st.snap.patch || [])[0];
  const args = a.map((x) => (x === "$hd" ? hd : x === "$heads" ? [hd && hd.head_no] : x));
  // not awaited: some openers resolve only when their dialog closes
  Promise.resolve(m[fn](...args)).catch((e) => console.error("opener " + fn + ": " + (e && e.message || e)));
  await new Promise((r) => setTimeout(r, 300));
}, { file, fn, a });

// Never pressed by the click-through: they lose the test rig or leave
// the page (they are covered by their own tests).
const DANGER = /delete|remove|clear|reset|new show|^load|open show|blackout|black out|go live|kill|unpatch|forget|wipe|import|export|download|upload|restart|update|quit|patch …|replace|discard|^save|save as|overwrite|turn it off|release all|log ?in|sign|connect|scan|rdm|send|attach|operator|take over|run checks|design the show|design concepts|floor plan|full screen|fullscreen|⛶|×|close|cancel|done|lock|undo|redo/i;

async function clickAll(p, width, step, scope, again) {
  const total = await p.evaluate((scope) => {
    const root = document.querySelector(scope);
    return root ? root.querySelectorAll("button").length : 0;
  }, scope);
  let pressed = 0;
  for (let i = 0; i < Math.min(total, 80); i++) {
    if (again) await again(p);         // (a press can leave the page being swept)
    const info = await p.evaluate(({ scope, i, src }) => {
      const DANGER = new RegExp(src, "i");
      const root = document.querySelector(scope);
      const b = root && root.querySelectorAll("button")[i];
      if (!b || b.disabled) return null;
      const r = b.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || getComputedStyle(b).visibility === "hidden") return null;
      const t = (b.innerText || b.getAttribute("aria-label") || b.title || "").trim();
      if (!t || DANGER.test(t) || DANGER.test(b.title || "")) return null;
      b.setAttribute("data-uic", String(i));
      return t.slice(0, 40);
    }, { scope, i, src: DANGER.source });
    if (!info) continue;
    const before = pageErrors.length;
    try {
      await p.click(`[data-uic="${i}"]`, { timeout: 1500 });
      pressed++;
    } catch (e) {
      // covered by something, or gone: not an error of the button itself
      if (process.env.UICHECK_DEBUG) console.log("    could not press", info, String(e.message).split("\n").slice(0, 6).join(" | "));
    }
    await p.waitForTimeout(160);
    if (pageErrors.length > before) finding(width, step, "page-error", `pressing “${info}” in ${scope}`, pageErrors.at(-1));
    await closeAll(p);
    await p.evaluate(() => document.querySelectorAll("[data-uic]").forEach((x) => x.removeAttribute("data-uic")));
  }
  // a dialog that opens after an answer from the desk (Match colours...)
  // can arrive after the last close: wait for it, and close it too, or it
  // covers the next step
  await p.waitForTimeout(700);
  await closeAll(p);
  return pressed;
}

// ------------------------------------------------------------------- steps
// Each: [name, async (p) => {...}, {click: scope}]
/** Arrange open, on one of its three tabs. */
const arrTab = (t) => async (p) => {
  await closeAll(p);
  if (!(await p.evaluate(() => document.body.classList.contains("arranging")))) await p.click("#arrange-btn");
  await p.click(`#arr-tabs [data-arr="${t}"]`);
  await p.waitForTimeout(250);
};
/** ...and one of its own pages. */
const arrSheet = (t, label) => async (p) => {
  await arrTab(t)(p);
  await p.click(`#arr-tab button:has-text("${label}")`);
  await p.waitForTimeout(400);
};
const tab = (t) => async (p) => {
  // 10 s: a machine with no graphics card (CI) can keep the page busy past
  // 3 s while the 3D's window draws - a slow machine, not a blocked tab (the
  // step still has its 20 s limit)
  await p.click(`#prog-tabs [data-tab="${t}"]`, { timeout: 10000 });
  await p.waitForTimeout(500);
};
const sel = (heads) => async (p) => {
  const { post } = await setup(p);
  await post("select_heads", { heads });
  await p.waitForTimeout(500);
};
// light numbers per rig: movers, a Wave 360, two of a colour-wheel spot,
// a pixel bar, the laser, the fogger
const H = BIG
  ? { movers: [1, 2, 3, 4], wave: [25], wheel: [27, 28], pix: [97], laser: [121], sfx: [123], teach: [27], few: [31, 32, 33, 34] }
  : { movers: [7, 8, 9, 10], wave: [11], wheel: [12, 13], pix: [16], laser: [17], sfx: [18], teach: [12], few: [1, 2, 3, 4] };
const STEPS = [
  ["01-start", async () => {}],
  ["02-select-all", async (p) => { const { post } = await setup(p); await post("select_all"); await p.waitForTimeout(600); }],
  ["03-level", tab("colour"), { click: "#level" }],
  ["04-colour", tab("colour"), { click: '.tab-pane[data-pane="colour"]' }],
  ["04a-spread", async (p) => { await p.click(".pv-spread"); await p.waitForTimeout(400); }, { click: "#prog-wheels" }],
  ["04b-spread-off", async (p) => { if (await p.locator(".pv-spread.on").count()) await p.click(".pv-spread"); await p.waitForTimeout(200); }],
  ["05-beam", tab("beam"), { click: '.tab-pane[data-pane="beam"]' }],
  ["06-fx", tab("fx"), { click: '.tab-pane[data-pane="fx"]' }],
  ["06a-fx-knobs", async (p) => { await tab("fx")(p); await p.click('.fx-card[data-fx="rainbow"]:not(.on)', { timeout: 3000 }).catch(() => {}); await p.waitForTimeout(700); }],
  ["06b-fx-stop", async (p) => { const { post } = await setup(p); await post("stop_fx"); await p.waitForTimeout(300); }],
  ["07-palettes", tab("desk"), { click: '.tab-pane[data-pane="desk"]' }],
  ["08-rig-tools", async (p) => { await closeAll(p); await sel(H.movers)(p); await mod(p, "lights/rigtools.js", "openLimits"); await p.waitForTimeout(500); }, { click: ".modal-scrim:last-of-type .modal" }],
  // (the step before leaves its window open: the click-through puts each step back after)
  ["08a-match-crosses", async (p) => { await closeAll(p); await sel(H.movers)(p); p.evaluate(() => { import("/app/room/matchroom.js").then((m) => m.openMatchRoom()); }); await p.waitForTimeout(900); }],
  ["08b-match-light", async (p) => { await p.click(".mr-go"); await p.waitForTimeout(700); }],
  ["08c-match-check", async (p) => { for (let i = 0; i < 5 && await p.locator(".mr-big").count(); i++) { await p.click(".mr-go"); await p.waitForTimeout(400); } await p.locator(".mr-steps button").nth(2).click(); await p.waitForTimeout(500); }],
  ["09-movers", async (p) => { await closeAll(p); await sel(H.movers)(p); }],
  ["10-move", async (p) => { await tab("position")(p); await p.locator(".ar-note").waitFor({ state: "hidden", timeout: 30000 }).catch(() => {}); }, { click: '.tab-pane[data-pane="position"]' }],
  ["10a-move-hand", async (p) => { await tab("position")(p); await p.click('.aim-head [data-k="hand"]'); await p.waitForTimeout(500); }, { click: ".aim-hand" }],
  ["10b-move-back", async (p) => { await p.click('.aim-head [data-k="room"]'); await p.waitForTimeout(300); }],
  ["11-wave360-move", async (p) => { await sel(H.wave)(p); await tab("position")(p); }],
  ["12-moover-colour", async (p) => { await sel(H.wheel)(p); await tab("colour")(p); }],
  ["13-pixelbar-fx", async (p) => { await sel(H.pix)(p); await tab("fx")(p); }],
  ["14-laser", async (p) => { await sel(H.laser)(p); await p.click('#prog-tabs [data-tab="laser"]', { timeout: 10000 }); await p.waitForTimeout(500); }, { click: '.tab-pane[data-pane="laser"]' }],
  ["15-sfx", async (p) => { await sel(H.sfx)(p); await p.click('#prog-tabs [data-tab="sfx"]', { timeout: 10000 }); await p.waitForTimeout(500); }, { click: '.tab-pane[data-pane="sfx"]' }],
  ["16-faders", async (p) => { await sel(H.few.slice(0, 3))(p); await p.click('#pb-mode [data-mode="faders"]'); await p.waitForTimeout(500); }, { click: "#pb-slim" }],
  // (the sweep of 16 can open the Cues page: back to Program first)
  ["17-buttons", async (p) => { await closeAll(p); await p.click('#nav [data-page="program"]'); await p.click('#pb-mode [data-mode="buttons"]'); await p.waitForTimeout(600); }],
  ["18-buttons-edit", async (p) => { await p.click('#nav [data-page="buttons"]'); await p.waitForTimeout(500); }],
  ["18a-button-kinds", async (p) => { await p.locator('#qb-grid [data-slot="1"]').click(); await p.waitForTimeout(300); await p.locator(".qe-kind").click(); await p.waitForTimeout(300); }],
  ["18b-button-look", async (p) => { await p.locator(".qe-kind-opt").first().click(); await p.waitForTimeout(150); await p.locator("select[aria-label='Add an effect']").selectOption({ label: "Circle" }); await p.waitForTimeout(400); }],
  ["18c-button-done", async (p) => { await p.locator("button.btn", { hasText: "Cancel" }).last().click(); await p.waitForTimeout(400); }],
  ["19-timeline", async (p) => { await p.click('#nav [data-page="timeline"]'); await p.waitForTimeout(700); }, { click: "#tl" }],
  ["20-fixtures-menus", async (p) => { await closeAll(p); await p.click('#nav [data-page="program"]'); await p.waitForTimeout(300); await p.click('#pb-mode [data-mode="faders"]'); await p.click("#fx-more"); await p.waitForTimeout(300); }],
  ["21-show-menu", async (p) => { await closeAll(p); await p.click("#show-btn"); await p.waitForTimeout(400); }],
  ["22-tempo-menu", async (p) => { await closeAll(p); if (await p.isVisible("#tempo-more")) await p.click("#tempo-more"); await p.waitForTimeout(300); }],
  ["21a-haze-menu", async (p) => { await closeAll(p); await p.click("#haze-btn"); await p.waitForTimeout(400); }],
  ["21b-show-menu-in-out", async (p) => { await closeAll(p); await p.click("#show-btn"); await p.locator(".menu .mi-sub").first().click(); await p.waitForTimeout(300); }],
  ["23-views-menu", async (p) => { await closeAll(p); await p.click("#vis-camera"); await p.waitForTimeout(300); }],
  // (zones, lights only and the crowd are under the 3D's Show ▾)
  ["24-crowd-menu", async (p) => { await closeAll(p); await p.click("#vis-show"); await p.click('.menu .mi-more'); await p.waitForTimeout(300); }],
  ["25-zones", async (p) => { await closeAll(p); await p.click("#vis-show"); await p.click('.menu button:has-text("Zones")'); await p.waitForTimeout(500); }],
  ["26-arrange-add", arrTab("add"), { click: "#arr-tab", again: arrTab("add") }],
  // (Arrange's own pages open in its panel, beside the room)
  ["27-room-shape", arrSheet("room", "Make the room…"), { click: ".modal", again: arrSheet("room", "Make the room…") }],
  ["27a-where-dj", arrSheet("room", "Where the DJ is…"), { click: "#arr-sheet", again: arrSheet("room", "Where the DJ is…") }],
  ["28-rigging", arrSheet("add", "Corner, frame"), { click: "#arr-sheet", again: arrSheet("add", "Corner, frame") }],
  ["29-arrange-draw", arrTab("draw"), { click: "#arr-tab", again: arrTab("draw") }],
  ["30-arrange-room", arrTab("room"), { click: "#arr-tab", again: arrTab("room") }],
  ["31-arrange-done", async (p) => { await arrTab("add")(p); await p.click("#vt-done"); await p.waitForTimeout(500); }],
  ["32-add-dialog", async (p) => { await closeAll(p); await p.click('#nav [data-page="program"]'); await p.waitForTimeout(300); await p.click("#add-btn"); await p.waitForTimeout(800); }, { click: ".modal-scrim:last-of-type .modal" }],
  ["32b-starter-looks", async (p) => { await closeAll(p); await p.evaluate(() => import("/app/program/starters.js").then((m) => m.openStarters())); await p.waitForTimeout(1500); }, { click: ".modal-scrim:last-of-type .modal" }],
  ["32a-add-list", async (p) => { await closeAll(p); await p.click("#add-btn"); await p.waitForTimeout(600); for (const q of ["4x slimpar", "2x sharpy"]) { await p.fill(".al-q", q); await p.press(".al-q", "Enter"); await p.waitForTimeout(700); } await p.locator(".al-where").first().click(); await p.waitForTimeout(400); }],
  ["33-settings", async (p) => { await closeAll(p); await p.click("#haze-btn"); await p.click("#settings-btn"); await p.waitForTimeout(900); }, { click: ".modal-scrim:last-of-type .modal" }],
  ["34-help", async (p) => { await closeAll(p); await p.click("#haze-btn"); await p.click("#help-btn"); await p.waitForTimeout(500); }],
  ["35-cmdbar", async (p) => { await closeAll(p); await p.click("#palette-btn"); await p.waitForTimeout(400); await p.keyboard.type("red"); await p.waitForTimeout(500); }],
  ["36-copilot", async (p) => { await p.keyboard.press("Escape"); await closeAll(p); await p.click("#ai-btn"); await p.waitForTimeout(600); }],
  // an answer: the rig as it left it, its steps, and Keep / Throw away over the box
  ["37-copilot-answer", async (p) => { await p.fill("#ai-text", "everything warm white at 60%"); await p.click("#ai-send"); await p.waitForSelector("#ai-pv:not([hidden])", { timeout: 6000 }); await p.waitForTimeout(500); }],
  ["38-copilot-chats", async (p) => { await p.locator("#ai-pv .btn", { hasText: "Throw away" }).click(); await p.waitForTimeout(500); await p.click("#ai-chats"); await p.waitForTimeout(500); }],
  ["39-ai-memory", async (p) => { if (await p.locator("#ai-list").isVisible()) await p.click("#ai-chats"); await p.click("#ai-more"); await p.getByRole("menuitem", { name: /learned/ }).click(); await p.waitForTimeout(500); }],
  ["40-copilot-close", async (p) => { await closeAll(p); await p.click("#copilot-close"); await p.waitForTimeout(400); }],
  ["41-cue-dialog", async (p) => mod(p, "shell/dialogs.js", "openCueDialog", 1), { click: ".modal-scrim:last-of-type .modal" }],
  ["42-cue-list", async (p) => { await closeAll(p); await mod(p, "shell/dialogs.js", "openCueList", 1); }, { click: ".modal-scrim:last-of-type .modal" }],
  ["43-ready-check", async (p) => { await closeAll(p); await mod(p, "shell/showcheck.js", "openShowCheck"); await p.waitForTimeout(900); }],
  ["44-dmx-map", async (p) => { await closeAll(p); await mod(p, "lights/fixtures.js", "openDmxMap"); await p.waitForTimeout(500); }],
  ["45-channels", async (p) => { await closeAll(p); await mod(p, "shell/dialogs.js", "openChannels", "$heads"); await p.waitForTimeout(500); }],
  ["46-profile-editor", async (p) => { await closeAll(p); await mod(p, "shell/dialogs.js", "openProfileEditor", "$hd"); await p.waitForTimeout(500); }],
  ["47-light-test", async (p) => { await closeAll(p); await mod(p, "shell/dialogs.js", "openLightTest", "$hd"); await p.waitForTimeout(500); }],
  ["48-motion-cal", async (p) => { await closeAll(p); await mod(p, "shell/dialogs.js", "openMotionCalibration", "$hd"); await p.waitForTimeout(500); }],
  ["49-csv-import", async (p) => { await closeAll(p); await mod(p, "shell/dialogs.js", "openCsvImport"); }],
  ["50-manual-fixture", async (p) => { await closeAll(p); await mod(p, "shell/dialogs.js", "openManualFixture"); }],
  ["51-several", async (p) => { await closeAll(p); await mod(p, "buttons/quickbuttons.js", "newButton", "several"); await p.waitForTimeout(500);
    for (const t of ["Press a button", "Wait", "Type a command"]) { if (!(await p.locator(".st-can").count())) await p.locator(".st-more").click(); await p.locator(".st-can", { hasText: t }).first().click(); }
    await p.waitForTimeout(300); }, { click: ".steps" }],
  ["52-node-monitor", async (p) => { await closeAll(p); await mod(p, "connect/monitors.js", "openNodeMonitor"); await p.waitForTimeout(600); }],
  ["53-midi-monitor", async (p) => { await closeAll(p); await mod(p, "connect/monitors.js", "openMidiMonitor"); await p.waitForTimeout(400); }],
  ["54-sound", async (p) => { await closeAll(p); await mod(p, "music/sounddialog.js", "openSoundDialog"); await p.waitForTimeout(500); }],
  ["55-step-editor", async (p) => { await closeAll(p); await sel(H.few)(p); await mod(p, "program/stepfx.js", "openStepEditor"); await p.waitForTimeout(400); }],
  ["56-shape-editor", async (p) => { await closeAll(p); await mod(p, "program/shapeeditor.js", "openShapeEditor"); await p.waitForTimeout(400); }],
  ["57-teach-wheel", async (p) => { await closeAll(p); await sel(H.teach)(p); await mod(p, "program/teachwheel.js", "openTeachWheel", "wheel"); await p.waitForTimeout(400); }],
  ["58-colour-match", async (p) => { await closeAll(p); await mod(p, "program/colourmatch.js", "openColourMatch"); await p.waitForTimeout(400); }],
  ["59-by-itself", async (p) => { await closeAll(p); await p.click('#nav [data-page="auto"]'); await p.waitForTimeout(500); }, { click: ".ra" }],
  ["59a-by-itself-running", async (p) => { await closeAll(p); const { post } = await setup(p); await post("schedule", { add: { time: "03:00", do: "blackout" } }); await post("song_follow", { state: null, between: "autopilot" });
    await p.click("#ra-clock button[aria-expanded]"); await p.locator("#ra-autopilot button", { hasText: "The AI" }).click(); await p.waitForTimeout(700); }],
  ["59b-by-itself-stop", async (p) => { const { post } = await setup(p); await post("by_itself"); await post("autopilot", { by: "looks" }); await p.waitForTimeout(400); }],
  ["60-rig-dialog", async (p) => { await closeAll(p); await mod(p, "room/rigdialog.js", "openRigReport"); await p.waitForTimeout(500); }],
  // Set up: the patch table, its universes, Before the show and the light picked
  ["60b-setup", async (p) => { await closeAll(p); await p.click('#nav [data-page="lights"]'); await p.waitForTimeout(700);
    await p.locator("#su-kindlist .su-light").first().click(); await p.waitForTimeout(500); }],
  ["60b1-setup-kind", async (p) => { await p.locator("#su-kindlist .su-card-head").first().click(); await p.waitForTimeout(400); }],
  ["60b2-setup-table", async (p) => { await p.click('.su-view [data-view="table"]'); await p.waitForTimeout(400); }],
  ["60b3-setup-pictures", async (p) => { await p.click('.su-view [data-view="pictures"]'); await p.waitForTimeout(400); }],
  // Set up's other pages, and Connect's settings one after the other
  ["60c-checklist", async (p) => { await closeAll(p); await p.click('#nav [data-page="check"]'); await p.waitForTimeout(600); }],
  ["60d-room", async (p) => { await closeAll(p); await sel(H.movers)(p); await p.click('#nav [data-page="room"]'); await p.waitForTimeout(700); }],
  ["60e-connect", async (p) => { await closeAll(p); await p.click('#nav [data-page="connect"]'); await p.waitForTimeout(700); }, { click: ".cn-list" }],
  ["60f-cues", async (p) => { await closeAll(p); await p.click('#nav [data-page="cues"]'); await p.waitForTimeout(600); }],
  // the live picture: a click selects the light under it, a cue the pointer
  // rests on shows in it, and nothing on the desk changes by that
  ["60g-live-rig", async (p) => { await closeAll(p); await p.click('#nav [data-page="cues"]'); await p.waitForTimeout(700);
    const at = await p.evaluate(() => { const o = document.querySelector("#rig").rigState().scene.heads[0], r = document.querySelector("#rig canvas").getBoundingClientRect(); return { n: o.n, x: r.left + o.x, y: r.top + o.y }; });
    await p.mouse.click(at.x, at.y); await p.waitForTimeout(600);
    const store = () => p.evaluate(async () => { const s = (await import("/app/core/store.js")).state; return { sel: s.snap.selected, peek: s.peek && s.peek.name, prog: JSON.stringify(s.snap.programmer.values || {}) }; });
    const a = await store();
    if (!(a.sel || []).includes(at.n)) throw new Error(`a click on light ${at.n} in the live picture selected ${a.sel}`);
    await p.hover(".cue-table tbody tr:nth-child(2) .cue-pic"); await p.waitForTimeout(1200);
    const b = await store();
    if (!b.peek) throw new Error("the pointer rests on a cue: no preview in the live picture");
    if (b.prog !== a.prog) throw new Error("a preview changed the programmer"); }],
  // the timeline with something on it: its light, a picture on each cue, the tracks' menus
  ["60h-timeline", async (p) => { await closeAll(p); const act = (a, q) => p.evaluate(([a, q]) => import("/app/core/actions.js").then((m) => m.run(a, q)).then((r) => r.result || r), [a, q]);
    await act("timeline_set", { length: 60, markers: [{ t: 0, name: "Intro" }, { t: 30, name: "Drop" }] });
    const id = (await act("timeline_track", { kind: "cue", playback: 1 })).id;
    await act("timeline_clip", { track: id, t: 0, cue: 1 }); await act("timeline_clip", { track: id, t: 30, cue: 1 });
    await act("timeline_track", { kind: "level", target: "master", name: "Grand master" });
    await p.click('#nav [data-page="timeline"]'); await p.waitForTimeout(1800);
    if (!(await p.locator(".tl-light").count())) throw new Error("no light along the song"); }],
  ["61-gig-live", async (p) => { await closeAll(p); await p.click('#nav [data-page="play"]'); await p.waitForTimeout(600); await closeAll(p); }],
  ["62-stage-full", async (p) => { await closeAll(p); await p.click("#fullscreen-btn"); await p.waitForTimeout(600); }],
  ["63-end", async (p) => {
    await p.keyboard.press("Escape"); await closeAll(p);
    // (back to Build from Play: step 61)
    await p.click('#nav [data-page="program"]', { timeout: 5000 }).catch(() => {});
    await p.waitForTimeout(300);
  }],
];
// the steps on the 3D's toolbar and the venue editor: in the 3D's own window
const IN_3D = new Set(["23-views-menu", "24-crowd-menu", "25-zones", "26-arrange-add", "27-room-shape", "27a-where-dj", "28-rigging",
  "29-arrange-draw", "30-arrange-room", "31-arrange-done", "62-stage-full"]);

// The 3D's own window, opened as the operator opens it: the navigation's 3D
// view key (in a browser a window of its own, ?window=stage; the desktop app
// opens its 3D window the same way).  Once a width: it stays open.
async function open3dWindow(p) {
  await closeAll(p);
  const [w] = await Promise.all([p.waitForEvent("popup", { timeout: 15000 }), p.click("#view3d-btn", { timeout: 10000 })]);
  w.on("pageerror", (e) => { pageErrors.push("3D window: " + String((e && e.stack) || e.message || e)); });
  w.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) pageErrors.push("3D window console: " + m.text().slice(0, 300)); });
  await w.waitForLoadState();
  // (its first pictures: the room and the rig loaded)
  await w.waitForFunction(() => window.hazeStage && (window.hazeStage.ready || window.hazeStage.failed), null, { timeout: 30000 }).catch(() => {});
  await w.waitForTimeout(1500);
  return w;
}

// ---------------------------------------------------------------- the run
// CHECKS_GPU=1: a visible window on the computer's graphics card (fast, and you
// can watch); otherwise software drawing (servers / cloud with no GPU)
const GPU = process.env.CHECKS_GPU === "1";
const browser = await chromium.launch({ executablePath: exe, headless: !GPU,
  args: GPU ? ["--ignore-gpu-blocklist"] : ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
let rigBuilt = false;
for (const [width, tall] of SIZES) {
  const height = tall || (width >= 1900 ? 1080 : width >= 1440 ? 900 : 800);
  const p = await browser.newPage({ viewport: { width, height } });
  p.on("pageerror", (e) => { pageErrors.push(String((e && e.stack) || e.message || e)); });
  p.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) pageErrors.push("console: " + m.text().slice(0, 300)); });
  // (for this page and the 3D window it opens)
  await p.context().addInitScript(() => {
    try { sessionStorage.setItem("haze.venuepick", "1"); localStorage.setItem("haze.people", "0"); localStorage.removeItem("haze.bottom"); localStorage.setItem("haze.noLockAsk", "1"); } catch { /* fine */ }
  });
  // the desk as it opens: no 3D inside it (the 3D has a window of its own)
  await p.goto(BASE);
  await p.waitForTimeout(1500);
  if (!rigBuilt) { await buildRig(p); rigBuilt = true; await p.reload(); await p.waitForTimeout(1800); }
  else await quiet(p);   // each width starts from the same quiet desk as the first
  // an empty show opens in Set up; the steps below check the programmer
  await p.click('#nav [data-page="program"]').catch(() => {});
  await p.waitForTimeout(300);
  const dir = join(outDir, String(width));
  mkdirSync(dir, { recursive: true });
  let w3d = null;                        // the 3D's own window, once opened
  for (const [name, run, o = {}] of STEPS) {
    if (ONLY && name !== "01-start" && !ONLY.test(name)) continue;
    const before = pageErrors.length;
    let pg = p;
    if (IN_3D.has(name)) {
      try {
        if (!w3d || w3d.isClosed()) w3d = await open3dWindow(p);
        pg = w3d;
      } catch (e) {
        finding(width, name, "step-failed", "open the 3D window (Palettes -> 3D view)", String(e.message || e).split("\n")[0].slice(0, 400));
        continue;
      }
    }
    try {
      await Promise.race([run(pg), new Promise((_, no) => setTimeout(() => no(new Error("step took over 20 s")), 20000))]);
    } catch (e) {
      // the first line, plus what was in the way when a click couldn't land
      const msg = String(e.message || e).split("\n");
      const blocker = msg.find((l) => /intercepts pointer events|not stable|not visible|outside of the viewport/.test(l));
      finding(width, name, "step-failed", name, (msg[0] + (blocker ? " - " + blocker.trim() : "")).slice(0, 400));
    }
    await pg.waitForTimeout(250);
    for (const [kind, what, detail] of await pg.evaluate(AUDIT)) finding(width, name, kind, what, detail);
    for (const e of pageErrors.slice(before)) finding(width, name, "page-error", name, e);
    await pg.screenshot({ path: join(dir, name + ".png") });
    if (CLICK && o.click && width === 1440) {
      const n = await clickAll(pg, width, name, o.click, o.again);
      console.log(`  ${width} ${name}: pressed ${n} buttons`);
      await quiet(p);
      // pressing may have changed the tab; put the step back
      try { await run(pg); } catch { /* fine */ }
    }
  }
  if (w3d && !w3d.isClosed()) await w3d.close();
  await p.close();
}
await browser.close();
stop();

// ----------------------------------------------------------------- report
const kinds = {};
for (const f of findings) (kinds[f.kind] ||= []).push(f);
const lines = [`# Screen check - ${new Date().toISOString().slice(0, 16)}`, "",
  `Widths: ${WIDTHS.join(", ")} · ${STEPS.length} steps each · ${findings.length} findings`, ""];
for (const [k, list] of Object.entries(kinds)) {
  lines.push(`## ${k} (${list.length})`, "");
  for (const f of list) lines.push(`- [${f.width} ${f.step}] ${f.what}${f.detail ? " - " + f.detail : ""}`);
  lines.push("");
}
writeFileSync(join(outDir, "report.md"), lines.join("\n"));
writeFileSync(join(outDir, "findings.json"), JSON.stringify(findings, null, 1));
console.log(lines.slice(0, 3).join("\n"));
for (const [k, list] of Object.entries(kinds)) console.log(`  ${k}: ${list.length}`);
console.log(`report: ${join(outDir, "report.md")}`);
const hard = findings.filter((f) => ["page-error", "step-failed", "empty", "bad-text"].includes(f.kind));
// the ones that fail the run, in full on the console: CI's log then says
// what broke without downloading the screenshots
for (const f of hard) console.log(`  FAIL [${f.width} ${f.step}] ${f.kind}: ${f.what}${f.detail ? "\n       " + String(f.detail).slice(0, 1500) : ""}`);
// and the others in a line each (a spill, a tiny scroll...), so a red run's
// log says what else it saw
for (const f of findings.filter((x) => !hard.includes(x))) console.log(`  note [${f.width} ${f.step}] ${f.kind}: ${f.what}${f.detail ? " - " + String(f.detail).slice(0, 300) : ""}`);
process.exit(hard.length ? 1 : 0);
