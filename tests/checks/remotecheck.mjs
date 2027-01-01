// The phone and tablet remote (web/remote.html), in a real browser at the
// sizes of the phones and tablets of the last ten years: it fits (no
// sideways scroll, every button a thumb wide), it plays the desk's buttons,
// the risky ones need a hold, and the bottom strip does what it says.
//
//   node tests/checks/remotecheck.mjs        (CI runs it with the screen check)
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
  ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright/index.mjs"));
}
const PORT = +(process.env.REMOTE_PORT || 8873), BASE = `http://127.0.0.1:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "  ok   " : "  FAIL ") + name + (ok ? "" : "  " + String(extra).slice(0, 300))); if (!ok) fails++; };

try { await fetch(BASE); console.log(`something is already on port ${PORT} - stop it or set REMOTE_PORT`); process.exit(2); } catch { /* free */ }
const DATA = mkdtempSync(join(tmpdir(), "haze-remote-"));
const srv = spawn(process.platform === "win32" ? "python" : "python3", ["-m", "app.main"], { stdio: "ignore",
  env: { ...process.env, PORT: String(PORT), CONSOLE_DATA_DIR: DATA, CONSOLE_AUTOSAVE: "false", CONSOLE_AUTORESTORE: "false", DMX_HOST: "127.0.0.1", AUTO_UPDATE: "false" } });
const done = (c) => { try { srv.kill(); } catch {} process.exit(c); };
process.on("uncaughtException", (e) => { console.log("  FAIL", e.message.split("\n")[0]); done(1); });
process.on("unhandledRejection", (e) => { console.log("  FAIL", String(e && e.message || e).split("\n")[0]); done(1); });
for (let i = 0; ; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} if (i > 200) { console.log("the desk didn't start"); done(2); } await sleep(250); }
const act = (a, params = {}) => fetch(BASE + "api/console", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: a, params }) }).then((r) => r.json()).then((j) => j.result || j);
const lite = () => fetch(BASE + "api/console?lite=1").then((r) => r.json());

// a show like a real one: headings over blocks, a heading per row, long names, a fader, CO2
await act("venue_template", { name: "club" });
await act("add_heads", { query: "LED PAR", qty: 4 });
const B = (page, slot, button) => act("quick_set", { page, slot, button });
await B(1, 1, { kind: "label", label: "Cobra 120's", w: 3 });
await B(1, 13, { kind: "flash", label: "FLASH", mode: "hold", target: { all: true } });
await B(1, 14, { kind: "colour", label: "Intimidator Wave 360 (L)", mode: "latch", colour: "#ff0000", target: { all: true } });
await B(1, 15, { kind: "sfx", label: "CO2", mode: "tap", target: { type: "co2" } });
await B(1, 25, { kind: "fader", label: "Strobe speed", control: { what: "master" } });
await B(2, 1, { kind: "label", label: "VIP" });
await B(2, 2, { kind: "colour", label: "Blue", mode: "latch", colour: "#0040ff", target: { all: true } });
await act("group_create", { name: "Left Stage", heads: [1, 2] });
await act("group_create", { name: "Right Stage", heads: [3, 4] });
await act("quick_layout", { page: 1, cols: 12, rows: 4 }).catch(() => {});
await act("quick_layout", { page: 2, cols: 12, rows: 4 }).catch(() => {});

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const dev = (w, hgt) => ({ viewport: { width: w, height: hgt }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const SIZES = [["iPhone SE (2016)", dev(320, 568)], ["small Android", dev(360, 640)], ["iPhone 6-8", dev(375, 667)],
  ["iPhone 12-15", dev(390, 844)], ["iPhone Pro Max", dev(430, 932)], ["phone on its side", dev(844, 390)],
  ["iPad", dev(768, 1024)], ["iPad on its side", dev(1180, 820)]];

console.log("Fits every phone and tablet");
for (const [name, d] of SIZES) {
  const ctx = await browser.newContext(d);
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
  await p.goto(BASE + "remote.html"); await sleep(1800);
  const m = await p.evaluate(() => {
    const tiles = [...document.querySelectorAll(".rm-btn")].map((e) => e.getBoundingClientRect());
    const strip = document.querySelector("#rm-strip").getBoundingClientRect();
    return { hscroll: document.documentElement.scrollWidth > innerWidth + 1, n: tiles.length,
      minW: Math.min(...tiles.map((r) => r.width)), minH: Math.min(...tiles.map((r) => r.height)),
      // (upright: along the bottom; a phone on its side: down the right edge)
      stripIn: innerWidth > innerHeight && innerHeight <= 520 ? strip.right >= innerWidth - 1 && strip.left > innerWidth * 0.7 && strip.height >= innerHeight - 1
        : strip.bottom <= innerHeight + 1 && strip.top > innerHeight / 2,
      clipped: [...document.querySelectorAll(".rm-btn b")].filter((e) => e.scrollHeight > e.clientHeight + 1).length,
      heads: [...document.querySelectorAll(".rm-head")].map((e) => e.textContent) };
  });
  check(`${name}: no sideways scroll, ${m.n} buttons at least 64 px, names whole, Blackout / Master / Release all at the bottom (on its side: down the right)`,
    !m.hscroll && m.n >= 3 && m.minW >= 64 && m.minH >= 56 && !m.clipped && m.stripIn, JSON.stringify(m));
  check(`${name}: no page errors`, !errs.length, errs.join(" | "));
  await ctx.close();
}

console.log("Plays the desk");
const ctx = await browser.newContext(dev(390, 844));
const p = await ctx.newPage();
const sent = [];
p.on("request", (r) => { if (r.method() === "POST" && /api\/console$/.test(r.url())) { try { sent.push(JSON.parse(r.postData())); } catch { /* fine */ } } });
await p.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
await p.goto(BASE + "remote.html"); await sleep(1800);
check("the block's heading is over its buttons", (await p.locator(".rm-head").first().innerText()).toUpperCase().includes("COBRA"));
const col = p.locator('.rm-btn[data-id="q1-14"]');
await col.dispatchEvent("pointerdown", { pointerId: 5, button: 0, isPrimary: true }); await col.dispatchEvent("pointerup", { pointerId: 5, button: 0 });
await sleep(700);
check("a tap on an on/off button turns it on at the desk", ((await lite()).quick_active || []).includes("q1-14"), JSON.stringify((await lite()).quick_active));
check("...and the tile shows it", await col.evaluate((e) => e.classList.contains("on")));

const co2 = p.locator('.rm-btn[data-id="q1-15"]');
const pressesOf = (id) => sent.filter((x) => x.action === "quick_press" && x.params.id === id && x.params.down).length;
await co2.dispatchEvent("pointerdown", { pointerId: 6, button: 0 }); await sleep(80); await co2.dispatchEvent("pointerup", { pointerId: 6, button: 0 });
await sleep(400);
check("a tap on CO2 fires it, the same as on the desk (ARM FX is the safety)", pressesOf("q1-15") === 1, String(pressesOf("q1-15")));

await p.locator("#rm-bo").click(); await sleep(600);
check("Blackout at the bottom blacks out the desk", (await lite()).blackout === true);
await p.locator("#rm-bo").click(); await sleep(600);
check("...and back", (await lite()).blackout === false);
const rel = p.locator("#rm-rel");
await rel.dispatchEvent("pointerdown", { pointerId: 8, button: 0 }); await sleep(900); await rel.dispatchEvent("pointerup", { pointerId: 8, button: 0 });
await sleep(700);
check("Release all, held, lets go of the buttons", !((await lite()).quick_active || []).includes("q1-14"), JSON.stringify((await lite()).quick_active));
check("no editing on the remote", !(await p.locator("text=/^Edit$/").count()));

// swipe to the next page
await p.evaluate(() => {
  const g = document.querySelector("#rm-grid");
  const ev = (type, x) => g.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: 400, pointerId: 9 }));
  ev("pointerdown", 330); ev("pointerup", 120);
});
await sleep(500);
check("a swipe turns the page", await p.locator('#rm-pages .rm-tab.on[data-p="2"]').count() === 1);
await ctx.close();

console.log("Arranging this phone's buttons");
{
  const ctx3 = await browser.newContext(dev(390, 844));
  const pa = await ctx3.newPage();
  await pa.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
  await pa.goto(BASE + "remote.html"); await sleep(1800);
  const deskBefore = JSON.stringify(((await fetch(BASE + "api/console").then((r) => r.json())).quick || {}).buttons.map((b) => [b.id, b.slot, b.label]));
  const order = () => pa.locator("#rm-grid [data-aid]").evaluateAll((els) => els.map((e) => e.dataset.aid));
  const o0 = await order();
  await pa.locator("#rm-more").click(); await sleep(300);
  await pa.locator(".rm-menu button", { hasText: "Arrange" }).click(); await sleep(500);
  check("⋯ → Arrange shows the bar: drag to move, this phone only", await pa.locator("#rm-arrange-bar").isVisible());
  const active0 = ((await lite()).quick_active || []).length;
  // drag the long-named colour button up in front of FLASH
  const from = await pa.locator('[data-aid="q1-14"]').boundingBox(), to = await pa.locator('[data-aid="q1-13"]').boundingBox();
  await pa.mouse.move(from.x + from.width / 2, from.y + 20); await pa.mouse.down();
  for (let i = 1; i <= 10; i++) { await pa.mouse.move(from.x + from.width / 2 + (to.x + 10 - from.x - from.width / 2) * i / 10, from.y + 20 + (to.y + 20 - from.y - 20) * i / 10); await sleep(30); }
  const mid = await pa.evaluate(() => ({ ghost: document.querySelectorAll(".rm-ghost").length, slot: !!document.querySelector(".rm-slot") }));
  check("dragging: a lifted copy follows the finger, a dashed slot shows where it lands", mid.ghost === 1 && mid.slot, JSON.stringify(mid));
  await sleep(250);                                  // (held still: the slot settles there, the others slide over)
  const slid = await pa.evaluate(() => [...document.querySelectorAll("#rm-grid [data-aid]")].some((e) => /transform/.test(e.style.transition)));
  check("...the other tiles slide out of the way (not jump)", slid);
  await pa.mouse.up(); await sleep(500);
  check("...let go, the copy glides in and is gone", await pa.evaluate(() => !document.querySelector(".rm-ghost") && !document.querySelector(".rm-slot")));
  const o1 = await order();
  check("a tile dragged in front of another moves there", o1.indexOf("q1-14") < o1.indexOf("q1-13") && o0.indexOf("q1-14") > o0.indexOf("q1-13"), `${o0} -> ${o1}`);
  check("...and arranging pressed nothing", ((await lite()).quick_active || []).length === active0);
  // size and hide
  await pa.locator('[data-aid="q1-13"] .rm-chip.size').click(); await sleep(400);
  check("the corner grip makes a tile bigger on this phone", /wide/.test(await pa.locator('[data-aid="q1-13"] .rm-chip.size').getAttribute("aria-label")));
  await pa.locator('[data-aid="q1-15"] .rm-chip.eye').click(); await sleep(400);
  await pa.locator("#rm-arrange-done").click(); await sleep(500);
  check("a hidden tile is gone once arranged", await pa.locator('[data-aid="q1-15"]').count() === 0);
  await pa.reload(); await sleep(1800);
  const o2 = await order();
  check("the phone keeps its layout after a reload", o2.indexOf("q1-14") < o2.indexOf("q1-13") && !o2.includes("q1-15"), o2.join(","));
  const deskAfter = JSON.stringify(((await fetch(BASE + "api/console").then((r) => r.json())).quick || {}).buttons.map((b) => [b.id, b.slot, b.label]));
  check("the desk's buttons didn't change", deskBefore === deskAfter);
  await pa.locator("#rm-more").click(); await sleep(300);
  await pa.locator(".rm-menu button", { hasText: "Arrange" }).click(); await sleep(400);
  await pa.locator("#rm-arrange-reset").click(); await sleep(400);
  await pa.locator("#rm-arrange-done").click(); await sleep(400);
  check("Reset puts the page back as the desk has it", JSON.stringify(await order()) === JSON.stringify(o0), (await order()).join(","));
  await ctx3.close();
}

console.log("Faders");
{
  const ctx2 = await browser.newContext(dev(375, 667));
  const pf = await ctx2.newPage();
  await pf.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
  await pf.goto(BASE + "remote.html"); await sleep(1800);
  const tab = pf.locator("#rm-views .rm-view", { hasText: "Faders" });
  check("a Faders tab when the show has groups", await tab.count() === 1);
  await tab.click(); await sleep(500);
  const names = await pf.locator(".rm-fader b").allInnerTexts();
  check("the grand master and a fader per group", names.join("|") === "Grand master|Left Stage|Right Stage", names.join("|"));
  const g = (await lite()).group_masters || {};
  const right = pf.locator('.rm-fader[data-key^="g"] input').nth(1);
  await right.evaluate((el) => { el.value = 40; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
  await sleep(700);
  const g2 = (await lite()).group_masters || {};
  check("moving a group's fader sets that group's master at the desk", Object.values(g2).includes(40) && JSON.stringify(g) !== JSON.stringify(g2), JSON.stringify(g2));
  check("no sideways scroll on the Faders tab", !(await pf.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  // hidden on this phone from the ⋯ menu, and still hidden after a reload
  await pf.setViewportSize({ width: 390, height: 844 }); await sleep(400);
  await pf.locator("#rm-more").click(); await sleep(300);
  await pf.locator(".rm-menu .rm-tabtoggle", { hasText: "Faders" }).click(); await sleep(400);
  const before = ((await lite()).quick_active || []).length;
  // (a tile clear of the menu, which comes up from the bottom)
  const tileUnder = await pf.locator("#rm-grid .rm-btn").first().boundingBox(), menuBox = await pf.locator(".rm-menu").boundingBox();
  check("the ⋯ menu comes up from the bottom, in reach of a thumb, whole on the screen",
    menuBox.y > 0 && Math.abs(menuBox.y + menuBox.height - pf.viewportSize().height) < 2 && tileUnder.y + tileUnder.height / 2 < menuBox.y, JSON.stringify([tileUnder, menuBox]));
  await pf.mouse.click(tileUnder.x + tileUnder.width / 2, tileUnder.y + tileUnder.height / 2); await sleep(500);
  check("a tap outside the ⋯ menu closes it without pressing the button under it",
    await pf.locator(".rm-menu").count() === 0 && ((await lite()).quick_active || []).length === before);
  check("⋯ → Faders tab hides it on this phone (back to Buttons)", await pf.locator("#rm-views .rm-view", { hasText: "Faders" }).count() === 0
    && await pf.locator("#rm-grid .rm-btn").count() > 0);
  await pf.reload(); await sleep(1800);
  check("...and it stays hidden after a reload", await pf.locator("#rm-views .rm-view", { hasText: "Faders" }).count() === 0);
  await pf.locator("#rm-more").click(); await sleep(300);
  await pf.locator(".rm-menu .rm-tabtoggle", { hasText: "Faders" }).click(); await sleep(400);
  check("...and comes back when shown again", await pf.locator("#rm-views .rm-view", { hasText: "Faders" }).count() === 1);
  await ctx2.close();
}

console.log("Group colours: the desk and the phone match");
{
  const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await desk.addInitScript(() => { try { sessionStorage.setItem("haze.venuepick", "1"); localStorage.setItem("haze.noLockAsk", "1"); } catch (e) { /* fine */ } });
  await desk.goto(BASE); await sleep(3000);
  await desk.click('#pb-mode [data-mode="groups"]').catch(() => {}); await sleep(300);
  const dots = desk.locator("#grp-masters .m-colour");
  check("each group fader on the desk has its colour dot", await dots.count() === 2, String(await dots.count()));
  await dots.nth(1).click(); await sleep(300);
  await desk.locator('.menu .gc-sw[aria-label="Red"], .menu .gc-sw [aria-label="Red"]').first().click(); await sleep(800);
  const snapG = await fetch(BASE + "api/console").then((r) => r.json()).then((j) => (j.groups || []).find((g) => g.name === "Right Stage"));
  check("picking Red saves it with the group", snapG && snapG.colour === "#ef4444", JSON.stringify(snapG));
  const fill = await desk.locator("#grp-masters .master.grp").nth(1).evaluate((el) => getComputedStyle(el).getPropertyValue("--c").trim());
  check("...and the desk's fader turns red", fill === "#ef4444", fill);
  const ph2 = await (await browser.newContext(dev(390, 844))).newPage();
  await ph2.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
  await ph2.goto(BASE + "remote.html"); await sleep(1500);
  await ph2.locator("#rm-views .rm-view", { hasText: "Faders" }).click(); await sleep(500);
  const tint = await ph2.locator('.rm-fader').nth(2).evaluate((el) => el.style.getPropertyValue("--tint"));
  check("the phone's Right Stage fader is red too", tint.replace(/\s/g, "") === "rgb(239,68,68)", tint);
}

console.log("A phone opening the desk");
const ph = await browser.newContext(dev(390, 844));
const pp = await ph.newPage();
await pp.goto(BASE); await sleep(1500);
check("gets the remote", /remote\.html/.test(pp.url()), pp.url());
await pp.goto(BASE + "?desk=1"); await sleep(1500);
check("...unless it asks for the full desk", !/remote\.html/.test(pp.url()), pp.url());
await ph.close();

// What a phone can do wrong: lose the Wi-Fi with a finger down, get locked
// mid-press, a cracked or wet screen touching by itself, a tap that couldn't
// be sent - and ARM / KILL FX kept out of reach of a stray touch.
console.log("Fail-safes");
{
  await fetch(BASE + "api/fixtures/library/install", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ src: "ofl", key: "magicfx/psyco2jet.json" }) });
  await act("add_heads", { query: "Psyco2Jet", qty: 1 });
  const fctx = await browser.newContext(dev(390, 844));
  const fp = await fctx.newPage();
  await fp.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
  await fp.goto(BASE + "remote.html"); await sleep(2000);
  const active = async () => (await lite()).quick_active || [];
  const flash = fp.locator('[data-id="q1-13"]');                    // FLASH: a hold button
  await act("quick_release_all");
  // 1. the Wi-Fi drops with a finger on FLASH: the desk lets go by itself
  await flash.dispatchEvent("pointerdown", { pointerId: 21, button: 0 }); await sleep(500);
  const on1 = (await active()).includes("q1-13");
  await fctx.setOffline(true);
  await sleep(4500);
  check("a finger on a hold button, then the phone loses the Wi-Fi: the desk lets go by itself (3 s)", on1 && !(await active()).includes("q1-13"), JSON.stringify(await active()));
  await fctx.setOffline(false); await sleep(2500);
  await flash.dispatchEvent("pointerup", { pointerId: 21, button: 0 }); await sleep(300);
  // 2. held while the phone keeps checking in: it stays on (a long hold is fine)
  await flash.dispatchEvent("pointerdown", { pointerId: 22, button: 0 }); await sleep(5000);
  check("...a long hold on a phone that's there stays on (it checks in every second)", (await active()).includes("q1-13"));
  // 3. the screen locks (or another app comes up) with the finger still down: let go at once
  await fp.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await sleep(600);
  check("...the phone locked or switched away mid-hold: let go at once", !(await active()).includes("q1-13"), JSON.stringify(await active()));
  await fp.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await flash.dispatchEvent("pointerup", { pointerId: 22, button: 0 }); await sleep(300);
  // 4. a tap that couldn't be sent (no Wi-Fi) isn't played later, when it comes back
  await fctx.setOffline(true);
  const colour = fp.locator('[data-id="q1-14"]');                   // an on/off colour button
  await colour.dispatchEvent("pointerdown", { pointerId: 23, button: 0 }); await colour.dispatchEvent("pointerup", { pointerId: 23, button: 0 });
  await sleep(500);
  await fctx.setOffline(false); await sleep(3500);
  check("a tap with no Wi-Fi isn't played later when it's back (nothing queued)", !(await active()).includes("q1-14"), JSON.stringify(await active()));
  // 5. a screen touching by itself: 300 touches, several fingers, random tiles, fast
  await act("quick_release_all"); await act("fx_arm", { state: false });
  const errs = [];
  fp.on("pageerror", (e) => errs.push(e.message));
  await fp.evaluate(async () => {
    const tiles = [...document.querySelectorAll("#rm-grid .rm-btn")];
    const down = new Map();
    for (let i = 0; i < 300; i++) {
      const id = 30 + (i % 5);
      const el = tiles[Math.floor(Math.random() * tiles.length)];
      if (down.has(id)) { down.get(id).dispatchEvent(new PointerEvent("pointerup", { pointerId: id, bubbles: true })); down.delete(id); }
      else { el.dispatchEvent(new PointerEvent("pointerdown", { pointerId: id, bubbles: true, button: 0 })); down.set(id, el); }
      if (i % 20 === 0) await new Promise((r) => setTimeout(r, 5));
    }
    for (const [id, el] of down) el.dispatchEvent(new PointerEvent("pointerup", { pointerId: id, bubbles: true }));
    for (const id of [30, 31, 32, 33, 34]) window.dispatchEvent(new PointerEvent("pointerup", { pointerId: id, bubbles: true }));
  });
  await sleep(2500);
  const st = await lite();
  const holds = (st.quick_active || []).filter((id) => ["q1-13"].includes(id));
  check("a screen touching by itself (300 touches): no hold button left on once the touching stops", !holds.length, JSON.stringify(st.quick_active));
  check("...no fire while the desk isn't armed (ARM FX is what stops a stray touch firing CO2)",
    !((st.sfx || {}).runs || []).length, JSON.stringify((st.sfx || {}).runs));
  check("...and no page errors", !errs.length, errs.join(" | "));
  // 6. ARM FX / KILL FX in the ⋯ menu: one tap does nothing, a second confirms
  await fp.reload(); await sleep(2000);
  await fp.locator("#rm-more").click(); await sleep(300);
  const armBtn = fp.locator(".rm-menu .rm-fxbtn.arm");
  check("⋯ has ARM FX and KILL FX (the show has effects), not on the page itself",
    await armBtn.count() === 1 && await fp.locator(".rm-menu .rm-fxbtn.kill").count() === 1 && await fp.locator("#rm-grid .rm-fxbtn").count() === 0);
  await armBtn.click(); await sleep(400);
  const box = await fp.locator(".rm-sheet").textContent().catch(() => "");
  const armed1 = !!((await lite()).sfx || {}).armed;
  await fp.locator(".rm-sheet-btns button", { hasText: "Cancel" }).click(); await sleep(300);
  const armed2 = !!((await lite()).sfx || {}).armed;
  await fp.locator("#rm-more").click(); await sleep(300);
  await fp.locator(".rm-menu .rm-fxbtn.arm").click(); await sleep(300);
  await fp.locator(".rm-sheet-arm").click(); await sleep(600);
  const st2 = (await lite()).sfx || {};
  check("...ARM FX as on the desk: its box with the safety words, Cancel arms nothing, ARM arms until disarmed",
    /nobody in front of them, no laser into the crowd/.test(box) && !armed1 && !armed2 && st2.armed && st2.armed_forever, JSON.stringify([armed1, armed2, st2.armed, st2.armed_forever]));
  await fp.locator("#rm-more").click(); await sleep(300);
  const kill = fp.locator(".rm-menu .rm-fxbtn.kill");
  await kill.click(); await sleep(400);
  const still = !!((await lite()).sfx || {}).armed;
  await kill.click(); await sleep(600);
  check("...KILL FX the same: one tap nothing, a second stops it all and disarms", still && !((await lite()).sfx || {}).armed);
  await fctx.close();
}

// The screen lock: tap the padlock to lock, hold it a second to unlock;
// locked, nothing but Blackout and the master answers - however it's touched.
console.log("Screen lock");
{
  const lctx = await browser.newContext(dev(390, 844));
  const lp = await lctx.newPage();
  await lp.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
  const sent = [];
  lp.on("request", (r) => { if (r.url().endsWith("/api/console") && r.method() === "POST") { try { sent.push(JSON.parse(r.postData())); } catch {} } });
  await lp.goto(BASE + "remote.html"); await sleep(2000);
  await act("quick_release_all"); await act("blackout", { state: false });
  const errs = [];
  lp.on("pageerror", (e) => errs.push(e.message));
  const presses = () => sent.filter((x) => x.action === "quick_press" && x.params.down).length;
  const lockBtn = lp.locator("#rm-lock");
  // locking while a button is held lets it go
  const flash = lp.locator('[data-id="q1-13"]');
  await flash.dispatchEvent("pointerdown", { pointerId: 41, button: 0 }); await sleep(400);
  const heldOn = ((await lite()).quick_active || []).includes("q1-13");
  await lockBtn.dispatchEvent("pointerdown", { pointerId: 42, button: 0 }); await lockBtn.dispatchEvent("pointerup", { pointerId: 42, button: 0 });
  await sleep(600);
  const st = await lp.evaluate(() => ({ locked: document.body.classList.contains("rm-locked"), veil: !document.querySelector("#rm-veil").hidden }));
  check("one tap on the padlock locks: the veil over the buttons", st.locked && st.veil, JSON.stringify(st));
  check("...what the phone held is let go as it locks", heldOn && !((await lite()).quick_active || []).includes("q1-13"));
  await flash.dispatchEvent("pointerup", { pointerId: 41, button: 0 });
  // nothing answers: tiles, tabs, pages, a swipe, the menu, Release all
  const n0 = presses();
  await lp.mouse.click(60, 400); await sleep(200);
  await lp.locator("#rm-views .rm-view", { hasText: "Faders" }).dispatchEvent("click").catch(() => {});
  await lp.locator("#rm-pages .rm-tab").nth(1).dispatchEvent("click").catch(() => {});
  await lp.evaluate(() => {
    const g = document.querySelector("#rm-grid");
    g.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 43, clientX: 300, clientY: 400, bubbles: true }));
    g.dispatchEvent(new PointerEvent("pointerup", { pointerId: 43, clientX: 40, clientY: 405, bubbles: true }));
  });
  await lp.locator("#rm-more").dispatchEvent("click");
  const rel = lp.locator("#rm-rel");
  await rel.dispatchEvent("pointerdown", { pointerId: 44, button: 0 }); await sleep(900); await rel.dispatchEvent("pointerup", { pointerId: 44, button: 0 });
  await sleep(500);
  const after = await lp.evaluate(() => ({ view: (document.querySelector("#rm-views .rm-view.on") || {}).textContent,
    page: (document.querySelector("#rm-pages .rm-tab.on") || {}).textContent, menu: !!document.querySelector(".rm-menu") }));
  check("locked: tiles, tabs, pages, a swipe, the ⋯ menu and Release all do nothing",
    presses() === n0 && after.view === "Buttons" && !after.menu && !sent.slice(-6).some((x) => x.action === "quick_release_all"),
    JSON.stringify({ sent: sent.slice(-4).map((x) => x.action), ...after }));
  // a storm of touches while locked: still nothing
  await lp.evaluate(() => {
    const tiles = [...document.querySelectorAll("#rm-grid .rm-btn, .rm-tab, .rm-view")];
    for (let i = 0; i < 300; i++) {
      const el = tiles[i % tiles.length], id = 50 + (i % 5);
      el.dispatchEvent(new PointerEvent("pointerdown", { pointerId: id, bubbles: true, button: 0 }));
      el.dispatchEvent(new PointerEvent("pointerup", { pointerId: id, bubbles: true }));
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
  });
  await sleep(800);
  check("...300 ghost touches while locked press nothing", presses() === n0, String(presses() - n0));
  // Blackout and the master still work
  await lp.locator("#rm-bo").click(); await sleep(600);
  const bo = (await lite()).blackout === true;
  await lp.locator("#rm-bo").click(); await sleep(600);
  await lp.locator("#rm-master").fill("40"); await lp.locator("#rm-master").dispatchEvent("input"); await lp.locator("#rm-master").dispatchEvent("change");
  await sleep(700);
  const master = (await lite()).master;
  check("...Blackout and the master still work while locked", bo && (await lite()).blackout === false && Math.round(master) === 40, JSON.stringify({ bo, master }));
  await lp.locator("#rm-master").fill("100"); await lp.locator("#rm-master").dispatchEvent("input"); await lp.locator("#rm-master").dispatchEvent("change"); await sleep(500);
  // stays locked through a reload; a tap on the padlock doesn't unlock, a held second does
  await lp.reload(); await sleep(2000);
  const still = await lp.evaluate(() => document.body.classList.contains("rm-locked"));
  await lockBtn.dispatchEvent("pointerdown", { pointerId: 45, button: 0 }); await sleep(150); await lockBtn.dispatchEvent("pointerup", { pointerId: 45, button: 0 });
  await sleep(1200);
  const afterTap = await lp.evaluate(() => document.body.classList.contains("rm-locked"));
  await lockBtn.dispatchEvent("pointerdown", { pointerId: 46, button: 0 }); await sleep(1250); await lockBtn.dispatchEvent("pointerup", { pointerId: 46, button: 0 });
  await sleep(300);
  const unlocked = await lp.evaluate(() => !document.body.classList.contains("rm-locked") && document.querySelector("#rm-veil").hidden);
  check("it stays locked after a reload; a tap on the padlock doesn't unlock, a one-second hold does", still && afterTap && unlocked, JSON.stringify({ still, afterTap, unlocked }));
  const n1 = presses();
  await flash.dispatchEvent("pointerdown", { pointerId: 47, button: 0 }); await sleep(200); await flash.dispatchEvent("pointerup", { pointerId: 47, button: 0 });
  await sleep(300);
  check("...unlocked, the buttons play again", presses() === n1 + 1, String(presses() - n1));
  check("...no page errors", !errs.length, errs.join(" | "));
  await lctx.close();
  // the padlock fits on the smallest phone and on its side; the veil covers the buttons there too
  for (const [name, d] of [["iPhone SE (2016)", dev(320, 568)], ["iPhone 12-15", dev(390, 844)], ["phone on its side", dev(844, 390)]]) {
    const c = await browser.newContext(d);
    const q = await c.newPage();
    await q.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); localStorage.setItem("haze.remote.locked", "1"); } catch (e) { /* fine */ } });
    await q.goto(BASE + "remote.html"); await sleep(1800);
    const m = await q.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const lk = r("#rm-lock"), v = r("#rm-veil"), g = r("#rm-grid");
      return { hscroll: document.documentElement.scrollWidth > innerWidth + 1, lockIn: lk.width >= 36 && lk.right <= innerWidth + 1 && lk.bottom <= innerHeight,
        covers: v.left <= g.left + 1 && v.top <= g.top + 1 && v.right >= g.right - 1 && v.bottom >= g.bottom - 1 };
    });
    check(`${name}: the padlock fits, the veil covers the buttons, no sideways scroll`, !m.hscroll && m.lockIn && m.covers, JSON.stringify(m));
    await c.close();
  }
}

console.log("Full screen at the first touch");
{
  const fctx = await browser.newContext(dev(390, 844));
  const fp = await fctx.newPage();
  await fp.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); } catch (e) { /* fine */ } });
  await fp.goto(BASE + "remote.html"); await sleep(1800);
  const was = await fp.evaluate(() => !!document.fullscreenElement);
  await fp.mouse.click(10, 300); await sleep(600);
  check("a phone's first touch takes the remote full screen (no browser bars)", !was && await fp.evaluate(() => !!document.fullscreenElement));
  await fctx.close();
  const mctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const mp = await mctx.newPage();
  await mp.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); } catch (e) { /* fine */ } });
  await mp.goto(BASE + "remote.html"); await sleep(1500);
  await mp.mouse.click(10, 300); await sleep(500);
  check("...but not a computer with a mouse", !(await mp.evaluate(() => !!document.fullscreenElement)));
  await mctx.close();
}

console.log("The desk's phone button");
{
  const dctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const d = await dctx.newPage();
  const derrs = [];
  d.on("pageerror", (e) => derrs.push(e.message));
  await d.goto(BASE); await sleep(3500);
  await d.click("#haze-btn"); await d.click("#phone-btn"); await sleep(1500);
  const m = await d.evaluate(() => {
    const box = document.querySelector(".modal .oth");
    return { open: !!box, title: [...document.querySelectorAll(".modal-head h2")].map((x) => x.textContent), text: box ? box.textContent : "" };
  });
  // (this desk answers only on this computer: the window says so, and how to let phones in)
  check("HAZE -> Phones and other computers opens (and says how to let them in)",
    m.open && m.title.includes("Phones and other computers") && /(Scan it with the camera|Only this computer can use the desk)/.test(m.text), JSON.stringify(m));
  check("...no page errors", !derrs.length, derrs.join(" | "));
  await dctx.close();
}

console.log("Matching the lights to the real room from the phone");
{
  await act("add_heads", { query: "moving head", qty: 2 });
  for (const [name, d] of [SIZES[0], SIZES[3], SIZES[5], SIZES[7]]) {
    const mctx = await browser.newContext(d), mp = await mctx.newPage();
    const errs = [];
    mp.on("pageerror", (e) => errs.push(e.message));
    await mp.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
    await mp.goto(BASE + "remote.html"); await sleep(1500);
    const fits = () => mp.evaluate(() => { const strip = document.querySelector("#rm-strip").getBoundingClientRect();
      const bs = [...document.querySelectorAll(".rm-mr button")].filter((b) => !b.closest(".rm-mr-marks")).map((b) => b.getBoundingClientRect());
      return bs.length > 0 && document.documentElement.scrollWidth <= innerWidth + 1 && bs.every((r) => r.width >= 40 && r.height >= 38 && r.top >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1
        && (r.bottom <= strip.top + 1 || r.right <= strip.left + 1)); });
    await act("match_room", { step: "start" }); await sleep(900);
    check(`${name}: the desk starts it and the phone turns to it, everything on the screen`, await fits());
    await mp.locator(".rm-mr-go").click(); await sleep(900);
    check(`${name}: ...the arrows and "It's on the cross" on the screen`, (await mp.locator(".mp-arrow").count()) === 4 && await fits());
    let moves = 0;
    mp.on("request", (r) => { if (/"step":"move"/.test(r.postData() || "")) moves++; });
    const pt = async () => JSON.stringify((((await fetch(BASE + "api/console/channels?heads=5,6").then((r) => r.json())).heads) || []).map((x) => x.channels.filter((k) => /^(pan|tilt)/.test(k.role)).map((k) => k.value)));
    const pt0 = await pt();
    const arrow = mp.locator(".mp-arrow.right");
    await arrow.dispatchEvent("pointerdown", { pointerId: 11, button: 0 }); await sleep(900); await arrow.dispatchEvent("pointerup", { pointerId: 11, button: 0 }); await sleep(400);
    check(`${name}: ...an arrow held moves the real light`, moves > 1 && (await pt()) !== pt0, `${moves} moves, ${pt0}`);
    await mp.locator(".rm-mr-go").click(); await sleep(700);
    check(`${name}: ...pressed, the desk goes on`, ((await lite()).matching || {}).heads.some((x) => x.got.length || x.off !== null));
    await act("match_room", { step: "stop" }); await sleep(900);
    check(`${name}: ...ended on the desk, the phone is back at its buttons`, (await mp.locator(".rm-mr").count()) === 0 && (await mp.locator(".rm-btn").count()) > 0 && !errs.length, errs.join(" | "));
    await mctx.close();
  }
}
// With real fingers (the browser's own touches, not made-up events): a swipe
// or a scroll never plays the button it starts on, a held button stays held
// however the finger slides, and GO plays once.
console.log("Played with a thumb");
{
  await act("quick_release_all"); await act("blackout", { state: false });
  const cue = async (name, colour) => { await act("clear_programmer"); await act("select_heads", { heads: [1, 2, 3, 4] }); await act("set_intensity", { level: 100 }); await act("set_colour", { hex: colour }); await act("record_cue", { playback: 1, name, fade: 0 }); };
  for (const [name, colour] of [["Doors", "#0040ff"], ["First song", "#ff8000"], ["Chorus", "#ff0080"], ["Encore", "#ffffff"]]) await cue(name, colour);
  await act("clear_programmer"); await act("clear_selection"); await act("playback_release", { playback: 1 });
  const tctx = await browser.newContext(dev(390, 844));
  const tp = await tctx.newPage();
  await tp.addInitScript(() => { try { localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });   // (the tip: never seen)
  const errs = [], sent = [];
  tp.on("pageerror", (e) => errs.push(e.message));
  tp.on("request", (r) => { if (r.url().endsWith("/api/console") && r.method() === "POST") { try { sent.push(JSON.parse(r.postData())); } catch {} } });
  await tp.goto(BASE + "remote.html"); await sleep(2200);
  const cdp = await tctx.newCDPSession(tp);
  const touch = (type, ...pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y, id = 1]) => ({ x, y, id })) });
  const mid = async (sel) => { const r = await tp.locator(sel).first().boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  const slide = async (a, b, n = 12) => { for (let i = 1; i <= n; i++) { await touch("touchMove", [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]); await sleep(12); } };
  const presses = (id, down) => sent.filter((x) => x.action === "quick_press" && x.params.id === id && !!x.params.down === down).length;
  const isOn = async (id) => ((await lite()).quick_active || []).includes(id);
  const pageOn = () => tp.evaluate(() => (document.querySelector("#rm-pages .rm-tab.on") || {}).dataset?.p);

  const lay = await tp.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect(), v = r("#rm-views"), d = r("#rm-strip"), g = r("#rm-grid");
    return { tabs: Math.abs(v.bottom - innerHeight) < 2, dock: Math.abs(d.bottom - v.top) < 2, room: g.height / innerHeight, over: g.bottom <= d.top + 1,
      small: [...document.querySelectorAll("#rm-views button, #rm-strip button, .rm-tab, #rm-more, #rm-lock")].filter((e) => { const b = e.getBoundingClientRect(); return b.width < 44 || b.height < 44; }).map((e) => e.textContent) };
  });
  check("the tabs are at the bottom with Blackout, the master and Release all over them, nothing under 44 px", lay.tabs && lay.dock && lay.over && lay.room > 0.75 && !lay.small.length, JSON.stringify(lay));
  check("the home-screen tip isn't on the first page: ⋯ carries a dot for it", await tp.locator("#rm-tip").count() === 0 && await tp.locator("#rm-more.new").count() === 1);

  const F = '.rm-btn[data-id="q1-13"]', L = '.rm-btn[data-id="q1-14"]';
  let at = await mid(L);
  await touch("touchStart", at); await sleep(15); await touch("touchEnd"); await sleep(400);
  check("a quick tap reaches the desk, once", await isOn("q1-14") && presses("q1-14", true) === 1, JSON.stringify(sent));
  await touch("touchStart", at); await sleep(15); await touch("touchEnd"); await sleep(400);
  check("...and the next one turns it off", !(await isOn("q1-14")));

  sent.length = 0;
  at = [330, (await mid(F))[1]];
  const under = await tp.evaluate(([x, y]) => (document.elementFromPoint(x, y).closest(".rm-btn") || { dataset: {} }).dataset.id, at);
  await touch("touchStart", at); await sleep(10); await slide(at, [120, at[1] + 6]);
  const shift = await tp.evaluate(() => [...document.querySelectorAll(".rm-page")].map((e) => Math.round(new DOMMatrix(getComputedStyle(e).transform).m41)));
  await touch("touchEnd"); await sleep(700);
  check("a swipe that starts on a button turns the page, following the finger, and plays nothing",
    !!under && await pageOn() === "2" && shift.some((x) => x < -100) && !sent.some((x) => x.action === "quick_press"), JSON.stringify([under, shift, await pageOn(), sent]));
  await touch("touchStart", [100, 500]); await sleep(10); await slide([100, 500], [320, 505]); await touch("touchEnd"); await sleep(700);
  check("...and back again", await pageOn() === "1");

  sent.length = 0;
  at = await mid(F);
  await touch("touchStart", at); await sleep(250); await slide(at, [at[0] + 160, at[1] + 180]); await sleep(300);
  check("a held button stays held however far the finger slides", await isOn("q1-13") && await pageOn() === "1" && presses("q1-13", true) === 1 && presses("q1-13", false) === 0, JSON.stringify(sent));
  const l2 = await mid(L), far = [at[0] + 160, at[1] + 180];
  await touch("touchStart", [...far, 1], [...l2, 2]); await sleep(60); await touch("touchEnd", [...l2, 2]); await sleep(400);
  check("...a second finger plays another button meanwhile", await isOn("q1-13") && await isOn("q1-14"), JSON.stringify((await lite()).quick_active));
  await touch("touchEnd"); await sleep(400);
  check("...and lifting lets go of it, once", !(await isOn("q1-13")) && presses("q1-13", false) === 1, JSON.stringify(sent));
  await touch("touchStart", at); await sleep(200); await touch("touchCancel"); await sleep(400);
  check("a touch the phone takes away lets go too", presses("q1-13", true) === 2 && !(await isOn("q1-13")));
  sent.length = 0;
  for (let i = 0; i < 12; i++) { await touch("touchStart", at); await sleep(12); await touch("touchEnd"); await sleep(18); }
  await sleep(600);
  check("twelve fast taps: twelve presses, twelve lets-go, nothing stuck", presses("q1-13", true) === 12 && presses("q1-13", false) === 12 && !(await isOn("q1-13")), JSON.stringify([presses("q1-13", true), presses("q1-13", false)]));
  await act("quick_release_all");

  // the picture of the rig folds away, and stays so
  await tp.locator("#rm-show").tap(); await sleep(400);
  const folded = await tp.locator("#rm-rig").isHidden();
  await tp.reload(); await sleep(2000);
  check("a tap on the show's name folds the live picture away, remembered", folded && await tp.locator("#rm-rig").isHidden());
  await tp.locator("#rm-show").tap(); await sleep(500);
  check("...and brings it back, drawn", await tp.evaluate(() => { const c = document.querySelector("#rm-rig canvas"); return c.width > 300 && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v) => v > 0); }));

  // cues: one list leads, one GO
  await tp.locator("#rm-views .rm-view", { hasText: "Cues" }).tap(); await sleep(700);
  sent.length = 0;
  const go = await tp.locator(".rm-go").boundingBox();
  check("one big GO within reach of the thumb, with what it brings on it", await tp.locator(".rm-go").count() === 1 && go.width > 240 && go.height >= 90 && go.y > 844 * 0.6 && /Doors/.test(await tp.locator(".rm-go").innerText()), JSON.stringify(go));
  await tp.locator(".rm-go").tap(); await sleep(500);
  const pb = async () => (await lite()).playbacks.find((x) => x.n === 1) || {};
  check("GO plays the first cue, once", (await pb()).active && (await pb()).index === 0 && sent.filter((x) => x.action === "cue_go").length === 1, JSON.stringify(sent));
  await tp.locator(".rm-cue", { hasText: "Encore" }).tap(); await sleep(300);
  check("a tap on a cue in the list only sets it up: nothing plays", (await pb()).index === 0 && /Encore/.test(await tp.locator(".rm-go").innerText()));
  await tp.locator(".rm-go").tap(); await sleep(500);
  check("...and GO then plays it", (await pb()).index === 3, JSON.stringify(await pb()));
  await tp.locator(".rm-gosmall button", { hasText: "Back" }).tap(); await sleep(400);
  check("Back goes back", (await pb()).index === 2, JSON.stringify(await pb()));
  await tp.locator(".rm-gosmall button", { hasText: "Release" }).tap(); await sleep(500);
  check("Release lets go of the list", !(await pb()).active);

  // a fader is moved, not jumped to
  await tp.locator("#rm-views .rm-view", { hasText: "Faders" }).tap(); await sleep(600);
  const val = () => tp.locator('.rm-fader[data-key^="g"] input').first().evaluate((e) => +e.value);
  const f = await tp.locator('.rm-fader[data-key^="g"]').first().boundingBox(), fx = f.x + f.width / 2;
  await touch("touchStart", [fx, f.y + f.height * 0.7]); await sleep(150); await touch("touchEnd"); await sleep(500);
  const stay = await val();
  await touch("touchStart", [fx, f.y + 100]); await slide([fx, f.y + 100], [fx, f.y + 260]); await touch("touchEnd"); await sleep(400);
  const low = await val();
  await touch("touchStart", [fx, f.y + 200]); await slide([fx, f.y + 200], [fx, f.y + 206], 3); await slide([fx, f.y + 206], [fx + 150, f.y + 206], 6); await slide([fx + 150, f.y + 206], [fx + 150, f.y + 246]); await touch("touchEnd"); await sleep(500);
  const fine = low - await val();
  await touch("touchStart", [fx, f.y + 200]); await sleep(40); await touch("touchEnd"); await sleep(80); await touch("touchStart", [fx, f.y + 200]); await sleep(40); await touch("touchEnd"); await sleep(500);
  check("a fader isn't moved by a mere touch, goes along with the finger, finer when it slides off sideways, and two taps bring 100%",
    stay === 100 && low < 80 && low > 20 && fine >= 1 && fine < 8 && await val() === 100, JSON.stringify([stay, low, fine, await val()]));
  check("...the desk has it", Object.values((await lite()).group_masters || {}).every((v) => v === 100 || v === 40), JSON.stringify((await lite()).group_masters));

  check("no page errors", !errs.length, errs.join(" | "));
  await tctx.close();

  const wide = await browser.newContext(dev(1180, 820));
  const wp = await wide.newPage();
  await wp.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
  await wp.goto(BASE + "remote.html"); await sleep(2000);
  const both = await wp.evaluate(() => { const g = document.querySelector("#rm-grid").getBoundingClientRect(), c = document.querySelector("#rm-side .rm-go"); return { go: !!c && c.getBoundingClientRect().left >= g.right - 1, tiles: document.querySelectorAll("#rm-grid .rm-btn").length, tab: [...document.querySelectorAll(".rm-view")].map((e) => e.textContent) }; });
  check("a big tablet shows the cues beside the buttons", both.go && both.tiles >= 3 && !both.tab.includes("Cues"), JSON.stringify(both));
  await wide.close();
}
await browser.close();

// One home-screen icon for every venue: a desk letting phones in answers to
// haze.local too; the remote, opened at the address, moves to the name (its
// layout and switches with it).  The browser here is told haze.local is this
// computer - as a phone that can look names up finds it.
console.log("One icon for every venue (the desk's name, haze.local)");
{
  const NP = PORT + 1, CODE = "ABCDE12345", NB = `http://127.0.0.1:${NP}/`;
  const DATA2 = mkdtempSync(join(tmpdir(), "haze-remote-name-"));
  const srv2 = spawn(process.platform === "win32" ? "python" : "python3", ["-m", "app.main"], { stdio: "ignore",
    env: { ...process.env, HOST: "0.0.0.0", CONSOLE_TOKEN: CODE, PORT: String(NP), CONSOLE_DATA_DIR: DATA2, CONSOLE_AUTOSAVE: "false", CONSOLE_AUTORESTORE: "false", DMX_HOST: "127.0.0.1", AUTO_UPDATE: "false" } });
  try {
    for (let i = 0; ; i++) { try { await fetch(NB); break; } catch {} if (i > 200) throw new Error("the second desk didn't start"); await sleep(250); }
    const info = await fetch(NB + "api/remote", { headers: { "X-Haze-Token": CODE } }).then((r) => r.json());
    check("a desk letting phones in has a name on the network", /^haze(-\d)?\.local$/.test(info.name || ""), JSON.stringify(info).slice(0, 200));
    await fetch(NB + "api/console", { method: "POST", headers: { "content-type": "application/json", "X-Haze-Token": CODE },
      body: JSON.stringify({ action: "venue_template", params: { name: "club" } }) });
    const club = await fetch(NB + "remote/manifest.webmanifest").then((r) => r.json());
    await fetch(NB + "api/console", { method: "POST", headers: { "content-type": "application/json", "X-Haze-Token": CODE },
      body: JSON.stringify({ action: "venue_save", params: { name: "Zyped Club" } }) });
    const named2 = await fetch(NB + "remote/manifest.webmanifest").then((r) => r.json());
    const page = await fetch(NB + "remote.html").then((r) => r.text());
    check("the home-screen icon is named after the venue (a template's stock name doesn't count)",
      club.short_name === "Haze" && named2.short_name === "Zyped Club" && /apple-mobile-web-app-title" content="Zyped Club"/.test(page),
      JSON.stringify([club.short_name, named2.short_name]));
    const hello = await fetch(NB + "hello.json").then((r) => r.json());
    check("...and says which desk it is to anyone who asks (not the code)", hello.haze === true && hello.id === info.id && !JSON.stringify(hello).includes(CODE), JSON.stringify(hello));
    const named = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: [`--host-resolver-rules=MAP ${info.name} 127.0.0.1`] });
    const nctx = await named.newContext(dev(390, 844));
    const np = await nctx.newPage();
    await np.addInitScript(() => { try { if (location.hostname === "127.0.0.1") { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); localStorage.setItem("haze.remote.hidden", '["timeline"]'); } } catch (e) { /* fine */ } });
    await np.goto(NB + "remote.html?code=" + CODE);
    for (let i = 0; i < 40 && new URL(np.url()).hostname !== info.name; i++) await sleep(250);
    await sleep(1500);
    const at = await np.evaluate(() => ({ host: location.hostname, url: location.href, connect: !document.querySelector("#rm-connect").hidden,
      dot: document.querySelector("#rm-dot").classList.contains("on"), carried: localStorage.getItem("haze.remote.hidden") }));
    check("the remote opened at the address moves to the desk's name, signed in (no code asked)", at.host === info.name && !at.connect && at.dot && !/code=|carry=/.test(at.url), JSON.stringify(at));
    check("...and this phone's own settings come with it", at.carried === '["timeline"]', at.carried);
    await named.close();
    // a phone that can't look names up: it stays at the address, and says so once
    const plain = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
    const pp = await (await plain.newContext(dev(390, 844))).newPage();
    await pp.addInitScript(() => { try { localStorage.setItem("haze.remote.tip", "1"); localStorage.setItem("haze.remote.autofull", "0"); } catch (e) { /* fine */ } });
    await pp.goto(NB + "remote.html?code=" + CODE);
    let st = {};
    for (let i = 0; i < 40; i++) {
      st = await pp.evaluate(() => ({ host: location.hostname, text: document.body.innerText }));
      if (/At another venue, scan the desk.s QR code again/.test(st.text)) break;
      await sleep(200);
    }
    check("...a phone that can't find the name stays at the address and says so", st.host === "127.0.0.1" && /At another venue, scan the desk.s QR code again/.test(st.text), st.host + " " + st.text.slice(0, 200));
    await plain.close();
  } finally { try { srv2.kill(); } catch {} }
}
console.log(fails ? `${fails} failed` : "all ok");
done(fails ? 1 : 0);
