// The group faders and their menu (Group faders...), in Chromium: on Play
// alone, on every page or hidden; dragged into another order by mouse, by
// finger and with the arrows; one hidden, one given a colour; still so after
// a reload, and the same on the phone remote.  Scratch data.
//
// And that nothing on any page is covered by them, wherever they stand.
//
//   node tests/checks/groupfaderscheck.mjs     all of it, its parts side by side;
//        ... menu | pages small | pages large  one part; SHOTS=folder keeps pictures
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
  ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright/index.mjs"));
}
const PORT = +(process.env.GROUPFADERSCHECK_PORT || 8869), BASE = `http://127.0.0.1:${PORT}/`, SHOTS = process.env.SHOTS || "";
const PART = process.argv[2] || "";
if (!PART) {
  const some = (part, port, size = "") => new Promise((r) => { let out = "";
    const c = spawn(process.execPath, [process.argv[1], part, size], { env: { ...process.env, GROUPFADERSCHECK_PORT: String(port) } });
    for (const s of [c.stdout, c.stderr]) s.on("data", (d) => { out += d; });
    c.on("close", (code) => { console.log(`${part} ${size}\n${out.trimEnd()}`); r(code); }); });
  const bad = (await Promise.all([some("menu", PORT), some("pages", PORT + 1, "small"), some("pages", PORT + 1001, "large")])).some(Boolean);
  console.log(bad ? "Something is wrong with the group faders." : "The group faders are ok.");
  process.exit(bad ? 1 : 0);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, name, extra = "") => { console.log((ok ? "  ok   " : "  FAIL ") + name + (ok ? "" : "  " + extra)); if (!ok) fails++; };

const srv = spawn(process.platform === "win32" ? "python" : "python3", ["-m", "app.main"], { stdio: "ignore",
  env: { ...process.env, PORT: String(PORT), CONSOLE_DATA_DIR: mkdtempSync(join(tmpdir(), "haze-groupfaders-")),
    CONSOLE_AUTOSAVE: "false", DMX_HOST: "127.0.0.1", AUTO_UPDATE: "false" } });
const done = (c) => { try { srv.kill(); } catch {} process.exit(c); };
for (let i = 0; ; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} if (i > 200) { console.log("the desk didn't start"); done(2); } await sleep(250); }
const act = (a, params = {}) => fetch(BASE + "api/console", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: a, params }) }).then((r) => r.json()).then((j) => j.result || j);
const rig = await act("add_heads", { query: "LED PAR", qty: 6 });
for (const [i, n] of ["Alpha", "Bravo", "Charlie", "Delta"].entries()) await act("group_create", { name: n, heads: [rig.heads[i]] });

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const errs = [];

// all of the page can still be used with them there: each button, field and
// fader that answers without them answers with them, on every page
const reach = () => {
  const mine = document.querySelector("#grp-dock"), got = {};
  for (const e of document.querySelectorAll("button, input, select, textarea, a[href], [role=button], [role=slider]")) {
    if (mine.contains(e) || e.closest("#pb-mode, #toasts") || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || e.getBoundingClientRect().width < 4) continue;
    const hit = () => { const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !t ? "off the screen" : t === e || e.contains(t) || t.contains(e) || (t.closest("label") && t.closest("label").contains(e)) ? "" : "under " + (t.id || t.className || t.tagName); };
    let under = hit();
    if (under) {
      e.scrollIntoView({ block: "center", inline: "center" });
      // (what a hand can't scroll goes back: a key out of sight there is out of reach)
      for (let a = e.parentElement; a; a = a.parentElement) { const s = getComputedStyle(a); if (!/auto|scroll/.test(s.overflowY) || a === document.body) a.scrollTop = 0; if (!/auto|scroll/.test(s.overflowX) || a === document.body) a.scrollLeft = 0; }
      under = hit();
    }
    const key = e.id || (e.getAttribute("aria-label") || e.title || e.textContent || "").trim().slice(0, 40);
    got[key] = key in got ? got[key] || under : under;
  }
  return got;
};
// the first of them: its name, its slider with some travel, and its level in full
const readable = () => {
  const o = document.querySelector("#grp-masters").getBoundingClientRect(), m = document.querySelector("#grp-masters .master");
  document.querySelector("#grp-masters").scrollTop = 0;
  const cut = [".qfader-name", ".qval", ".qslide"].filter((k) => { const r = m.querySelector(k).getBoundingClientRect(); return r.height < 8 || r.top < o.top - 1 || r.bottom > Math.min(o.bottom, innerHeight) + 1; });
  const s = m.querySelector(".qslide").getBoundingClientRect();
  return [...cut.map((k) => `a fader's ${k} is cut off`), ...(Math.max(s.width, s.height) < 60 ? [`its slider is ${Math.round(s.height)} px`] : [])];
};
async function covers(what, width, height) {
  const ways = [["hidden", { where: "off" }], ["bottom", {}], ["bottom, vertical", { way: "upright" }], ["side", { side: "side" }], ["side, vertical", { side: "side", way: "upright" }]];
  // (the small one is a touch screen: its keys are larger, so less fits)
  // without them first, each page once it stands still; then each way against that
  const off = {}, bad = {}, left = (m, now) => Object.keys(off[m]).filter((k) => !off[m][k] && now[k] !== "").map((k) => `${m}: ${k} ${now[k] ?? "is gone"}`);
  const look = async ([name, w]) => {
    const c = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1900 }), t = await c.newPage();
    bad[name] = [];
    t.on("pageerror", (e) => errs.push(e.message));
    await t.addInitScript((v) => { sessionStorage.setItem("haze.venuepick", "1"); localStorage.setItem("haze.noLockAsk", "1"); localStorage.setItem("haze.groupFaders", v); }, JSON.stringify({ where: "all", ...w }));
    await t.goto(BASE); await t.waitForSelector("#grp-masters .master", { state: "attached", timeout: 20000 }); await sleep(1500); await t.keyboard.press("Escape");
    for (const m of ["check", "lights", "room", "connect", "program", "program with buttons", "cues", "buttons", "timeline", "play"]) {
      if (m === "program with buttons") await t.click('#pb-mode [data-mode="buttons"]'); else await t.evaluate(async (k) => { (await import("/app/shell/workspaces.js")).usePage(k); }, m);
      let now, was, wrong = [];
      for (let i = 0; i < 16; i++) {
        await sleep(350);
        now = await t.evaluate(reach);
        const same = JSON.stringify(now) === was;
        was = JSON.stringify(now);
        if (w.where !== "off") wrong = [...left(m, now), ...(await t.evaluate(readable)).map((x) => `${m}: ${x}`)];
        if (same && (w.where === "off" ? i > 3 : !wrong.length)) break;
      }
      if (w.where === "off") off[m] = now; else bad[name].push(...wrong);
      if (SHOTS) await t.screenshot({ path: join(SHOTS, `${what}-${width}-${w.where || (w.side || "bottom") + (w.way || "")}-${m}.png`.replaceAll(" ", "")) });
    }
    await c.close();
  };
  await look(ways[0]);
  await Promise.all(ways.slice(1).map(look));
  const count = Object.values(off).reduce((n, o) => n + Object.values(o).filter((v) => !v).length, 0);
  check(count > 300, `${what}, ${width}x${height}: ${count} buttons, fields and faders on the nine pages to look for`);
  for (const [name] of ways.slice(1)) check(!bad[name].length, `...none covered by the group faders: ${name}`, `${bad[name].length}: ${bad[name].slice(0, 6).join("; ")}`);
}
if (PART === "pages") {
  process.on("uncaughtException", (e) => { console.log("  FAIL it stopped: " + String(e).split("\n").slice(0, 4).join(" ")); done(1); });
  for (const n of ["Echo", "Bar area with a long name"]) await act("group_create", { name: n, heads: [rig.heads[4]] });
  await act("select_heads", { heads: rig.heads });
  await act("set_intensity", { level: 100 });
  const size = process.argv[3] === "large" ? [1920, 1080] : [1280, 800];
  await covers("a few groups", ...size);
  for (let i = 0; i < 24; i++) await act("group_create", { name: `Extra ${i + 1}`, heads: [rig.heads[i % 6]] });
  await covers("many groups", ...size);
  check(!errs.length, "no errors on the pages", errs.join(" | "));
  await browser.close();
  done(fails ? 1 : 0);
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
p.on("pageerror", (e) => errs.push(e.message));
const shot = async (name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name + ".png") }); };
process.on("uncaughtException", async (e) => { console.log("  FAIL it stopped: " + String(e).split("\n").slice(0, 4).join(" "), errs); await shot("stopped").catch(() => {}); done(1); });
await p.addInitScript(() => { try { sessionStorage.setItem("haze.venuepick", "1"); localStorage.setItem("haze.noLockAsk", "1"); } catch {} });
await p.goto(BASE); await sleep(2500); await p.keyboard.press("Escape");
const page = (m) => p.evaluate(async (k) => { (await import("/app/shell/workspaces.js")).usePage(k); }, m).then(() => sleep(600));
const see = () => p.evaluate(() => { const d = document.querySelector("#grp-dock"), q = d.getBoundingClientRect(); return { w: q.width | 0, h: q.height | 0, tab: !document.querySelector('#pb-mode [data-mode="groups"]').hidden, names: [...d.querySelectorAll(".qfader-name")].map((x) => x.textContent).join() }; });

await page("lights"); check((await see()).w === 0, "to begin with: not on Lights");
await page("play"); check((await see()).w > 0, "on Play");
await p.click("#grp-set"); await sleep(300);
const names = () => p.$$eval(".gf-row .gf-name", (l) => l.map((x) => x.textContent).join());
const pt = async (i) => { const q = await (await p.$$(".gf-row"))[i].boundingBox(); return [q.x + 15, q.y + q.height / 2]; };
let [x, y] = await pt(3), [, y0] = await pt(0);
await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, (y + y0) / 2, { steps: 6 }); await shot("carry");
await p.mouse.move(x - 260, y0 - 4, { steps: 6 }); await p.mouse.up(); await sleep(400);      // (a hand slides off the list: the row comes along)
check(await names() === "Delta,Alpha,Bravo,Charlie", "dragged to the top", await names());
check((await see()).names === "Delta,Alpha,Bravo,Charlie", "the faders follow");
const cdp = await ctx.newCDPSession(p);
[x, y] = await pt(0); [, y0] = await pt(2); x += 150;
const T = (t, l) => cdp.send("Input.dispatchTouchEvent", { type: t, touchPoints: l });
await T("touchStart", [{ x, y, id: 1 }]);
for (let i = 1; i <= 8; i++) { await T("touchMove", [{ x, y: y + (y0 + 6 - y) * i / 8, id: 1 }]); await sleep(20); }
await T("touchEnd", []); await sleep(400);
check(await names() === "Alpha,Bravo,Delta,Charlie", "a finger on its name carries it too", await names());
await p.focus(".gf-row .gf-grip"); await p.keyboard.press("ArrowDown"); await sleep(400);
check(await names() === "Bravo,Alpha,Delta,Charlie", "the arrows move it", await names());
check(await p.evaluate(() => document.activeElement.closest(".gf-row")?.querySelector(".gf-name").textContent) === "Alpha", "...and keep hold of it");
await p.click(".gf-row:nth-child(2) .gf-eye"); await sleep(400);
check((await see()).names === "Bravo,Delta,Charlie", "the eye hides one");
await p.click(".gf-row:nth-child(1) .gf-dot"); await sleep(300); await shot("colours");
await p.click(".gf-list .gc-sw > *:nth-child(5)"); await sleep(400);
const gs = await p.evaluate(async () => (await import("/app/core/store.js")).state.snap.groups);
check(gs.some((q) => q.name === "Bravo" && q.colour), "a colour picked there is kept", JSON.stringify(gs).slice(0, 160));
const dot = (el) => getComputedStyle(document.querySelector(el)).getPropertyValue("--c").trim();
check(!(await p.$(".gf-list .gc-sw")) && await p.evaluate(dot, ".gf-row:nth-child(1) .gf-dot") === await p.evaluate(dot, "#grp-masters .master"), "...the menu shows it too, and puts its colours away");
await act("group_faders", { hide: 3 }); await sleep(500);
check(await p.$eval('.gf-row[data-n="3"]', (r) => r.classList.contains("off")), "...and still follows what is changed elsewhere");
await act("group_faders", { show: 3 }); await sleep(400);
await p.click('.mk button:has-text("Every page")'); await sleep(300); await p.keyboard.press("Escape");
for (const m of ["check", "lights", "room", "connect", "cues", "buttons", "timeline", "play", "program"]) { await page(m); const s = await see(); check(s.w > 0 && s.names === "Bravo,Delta,Charlie" && !s.tab, `on ${m}`, `${s.w}x${s.h}`); }
await p.reload(); await sleep(2500); await p.keyboard.press("Escape"); await page("lights"); check((await see()).w > 0, "still there after a reload");
await p.keyboard.press("Control+k"); await p.keyboard.type("group faders"); await sleep(400); await shot("cmd"); await p.keyboard.press("Enter"); await sleep(500);
check(await p.$(".gf-list"), "the command box opens it");
await p.click(`.mk button:has-text("Hidden")`, { timeout: 3000 }); await sleep(200); check((await see()).w === 0, "hidden");
await p.click('.mk button:has-text("Side")'); await sleep(200);
check((await p.evaluate(() => localStorage.getItem("haze.groupFaders"))).includes('"side":"side"'), "a place chosen while hidden is kept for when they are back");
await p.click('.mk button:has-text("Bottom")');
await p.keyboard.press("Escape"); await page("play"); check((await see()).w === 0, "hidden on Play too");
await p.click("#qb-more"); await sleep(300); check(await p.$('.menu button:has-text("Group faders")'), "Play's menu has the way back");
await p.click('.menu button:has-text("Group faders")'); await sleep(300); await p.click('.mk button:has-text("On Play")'); await sleep(200); await p.keyboard.press("Escape");
check((await see()).w > 0, "back on Play");
await page("program"); check((await see()).tab, "Program has its tab again");

// what is kept on this screen is nonsense: as they come
await p.evaluate(() => localStorage.setItem("haze.groupFaders", '{"where":"zzz","side":7,"way":{}}'));
await p.reload(); await sleep(2500); await p.keyboard.press("Escape"); await page("play");
check((await see()).w > 0, "a setting that can't be read: on Play, as they come");

// none to show: Program's tab says why
await act("group_faders", { hide: [1, 2, 3, 4] }); await page("program"); await p.click('#pb-mode [data-mode="groups"]'); await sleep(500);
const told = await p.evaluate(() => { const e = document.querySelector("#grp-masters .dock-empty"), r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + 40, r.top + r.height / 2); return { w: Math.round(r.width), seen: at === e, says: e.textContent }; });
check(told.w > 300 && told.seen && /hidden/.test(told.says), "every one hidden: Program's tab says so", JSON.stringify(told));
await act("group_faders", { show: [2, 3, 4] }); await sleep(400); await p.click('#pb-mode [data-mode="buttons"]');

// at the side, standing up: each its own fader, none on top of another
await page("play"); await p.click("#grp-set"); await sleep(300);
await p.click('.mk button:has-text("Side")'); await p.click('.mk button:has-text("Vertical")'); await sleep(300); await p.keyboard.press("Escape"); await sleep(200);
const at = await p.evaluate(() => ({ side: document.querySelector("#grp-dock").getBoundingClientRect(), qb: document.querySelector("#qb").getBoundingClientRect(),
  each: [...document.querySelectorAll("#grp-masters .master")].map((m) => { const a = m.getBoundingClientRect(), s = m.querySelector(".qslide").getBoundingClientRect(), n = m.querySelector(".qfader-name").getBoundingClientRect(); return s.top >= n.bottom - 1 && s.bottom <= a.bottom && s.left >= a.left && s.right <= a.right && s.height > s.width; }) }));
check(at.each.length === 3 && at.each.every(Boolean), "upright at the side: every fader under its own name", JSON.stringify(at.each));
check(at.qb.right <= at.side.left + 1, "...and the page makes room for them", `${at.qb.right} ${at.side.left}`);
await shot("side");

// full screen: View opens the same menu; a finger there only plays
await p.click("#qb-full"); await sleep(900);
check(await p.evaluate(() => document.body.classList.contains("surface")), "full screen");
check(!(await p.isVisible("#grp-set")), "...no key for the menu beside the faders, where a finger plays");
await p.click('#sf button:has-text("View")'); await sleep(300);
await p.click('.menu button:has-text("Group faders")'); await sleep(300);
check(await p.isVisible(".gf-list"), "...View has it");
await p.click('.mk button:has-text("Bottom")'); await p.click('.mk button:has-text("Horizontal")'); await sleep(300); await p.keyboard.press("Escape"); await sleep(300);

// many groups: all in reach in rows, each with its name, its level, no picture
for (let i = 0; i < 20; i++) await act("group_create", { name: `Extra ${i + 1}`, heads: [rig.heads[i % 6]] });
await act("group_master", { group: 2, level: 40 });
await sleep(900);
const many = await p.evaluate(() => { const box = document.querySelector("#grp-masters"), o = box.getBoundingClientRect();
  return [...box.querySelectorAll(".master")].map((m) => { const a = m.getBoundingClientRect(), s = m.querySelector(".qslide").getBoundingClientRect();
    return { name: m.querySelector(".qfader-name").textContent, level: m.querySelector(".qval").textContent, pictures: m.querySelectorAll("canvas, img, svg").length,
      fits: a.left >= o.left - 1 && a.right <= o.right + 1 && m.querySelector(".qfader-name").getBoundingClientRect().height > 8, lying: s.width > s.height, top: Math.round(a.top) }; }); });
check(many.length === 23, "twenty more groups: a fader each", many.length);
check(new Set(many.map((m) => m.top)).size > 1 && many.every((m) => m.fits && m.lying), "...in rows, none off the side, every name there", JSON.stringify(many.filter((m) => !m.fits || !m.lying)));
check(many.every((m) => !m.pictures), "...no picture of lights in any");
check(many.find((m) => m.name === "Bravo").level === "40%", "...and the level the desk has", JSON.stringify(many[0]));
await shot("many");
await p.keyboard.press("Escape");

// the phone remote: the same groups, in the same order
const q = await ctx.newPage();
q.on("pageerror", (e) => errs.push("phone: " + e.message));
await q.setViewportSize({ width: 390, height: 800 });
await q.goto(BASE + "remote.html"); await sleep(1800);
await q.click('button:has-text("Faders")', { timeout: 5000 }); await sleep(600);
const ph = await q.$$eval(".rm-strips .rm-fader > b", (l) => l.map((z) => z.textContent).join());
check(ph.startsWith("Grand master,Bravo,Delta,Charlie,Extra 1,"), "the phone remote: the same groups, in the same order", ph);
if (SHOTS) await q.screenshot({ path: join(SHOTS, "phone.png") });
check(!errs.length, "no errors on the page", errs.join(" | "));
await browser.close();
done(fails ? 1 : 0);
