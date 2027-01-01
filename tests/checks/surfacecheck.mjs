// The full-screen buttons as a touch surface, with real (simulated) fingers
// in Chromium.  Playing: many fingers at once, tapped as fast as they go,
// held while others tap - every press lands once, in order, and nothing is
// left on.  Arranging: a button carried onto another changes places with it,
// put down anywhere it stays there, the next one snaps beside it with a gap,
// titles get a row of their own, pages and pieces are added, removed and
// undone.  Scratch data.
//
//   node tests/checks/surfacecheck.mjs       W=1280 H=800 for another screen,
//                                     PART=play or PART=arrange for half of it
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
  ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright/index.mjs"));
}
const PORT = +(process.env.SURFACECHECK_PORT || 8867), BASE = `http://127.0.0.1:${PORT}/`;
const PART = process.env.PART || "", W = +(process.env.W || 1920), H = +(process.env.H || 1080), SHOTS = process.env.SHOTS || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "  ok   " : "  FAIL ") + name + (ok ? "" : "  " + (typeof extra === "string" ? extra : JSON.stringify(extra)))); if (!ok) fails++; };

const srv = spawn(process.platform === "win32" ? "python" : "python3", ["-m", "app.main"], { stdio: "ignore",
  env: { ...process.env, PORT: String(PORT), CONSOLE_DATA_DIR: mkdtempSync(join(tmpdir(), "haze-surface-")),
    CONSOLE_AUTOSAVE: "false", DMX_HOST: "127.0.0.1", AUTO_UPDATE: "false" } });
const done = (c) => { try { srv.kill(); } catch {} process.exit(c); };
for (let i = 0; ; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} if (i > 200) { console.log("the desk didn't start"); done(2); } await sleep(250); }
const act = (a, params = {}) => fetch(BASE + "api/console", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: a, params }) }).then((r) => r.json()).then((j) => j.result || j);
const quick = async () => (await (await fetch(BASE + "api/console")).json()).quick;

// a page of sixteen: eight held, eight that stay on, each with a light of its
// own; page 2 with a few
await act("add_heads", { query: "LED PAR", qty: 16 });
const COL = ["#ff0000", "#00ff00", "#0000ff", "#ffaa00", "#00ffff", "#ff00ff", "#ffffff", "#7a00ff"];
await act("quick_layout", { page: 1, cols: 8, rows: 4 });
for (let i = 1; i <= 32; i++) await act("quick_set", { page: 1, slot: i, clear: true });
for (let i = 0; i < 8; i++) {
  await act("quick_set", { page: 1, slot: i + 1, button: { kind: "colour", label: `Hold ${i + 1}`, mode: "hold", colour: COL[i], target: { heads: [i + 1] } } });
  await act("quick_set", { page: 1, slot: i + 9, button: { kind: i % 2 ? "fx" : "colour", fx: "rainbow", label: `Stay ${i + 1}`, mode: "latch", colour: COL[i], target: { heads: [i + 9] } } });
}

for (let i = 1; i <= 4; i++) await act("quick_set", { page: 2, slot: i, button: { kind: "flash", label: `Page 2 ${i}`, target: { all: true } } });

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true });
const p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errs = [], sent = [];
p.on("pageerror", (e) => errs.push(e.message));
p.on("request", (r) => {
  if (!r.url().endsWith("/api/console") || r.method() !== "POST") return;
  try { const j = JSON.parse(r.postData()); if (j.action === "quick_press") sent.push({ id: j.params.id, down: j.params.down, seq: j.params.seq }); } catch {}
});
process.on("uncaughtException", async (e) => { console.log("  FAIL it stopped: " + String(e).split("\n").slice(0, 4).join(" "), errs); if (SHOTS) await p.screenshot({ path: join(SHOTS, "stopped.png") }).catch(() => {}); done(1); });
await p.addInitScript(() => { try { sessionStorage.setItem("haze.venuepick", "1"); localStorage.setItem("haze.noLockAsk", "1"); } catch {} });
await p.goto(BASE + "?window=playbacks");
await p.waitForSelector("#qb-grid .qbtn[data-id]");
await sleep(800);
const cdp = await ctx.newCDPSession(p);
const pts = new Map();
const send = (type) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [...pts.values()] });
const down = (id, x, y) => { pts.set(id, { id, x, y }); return send("touchStart"); };
const move = (id, x, y) => { pts.set(id, { id, x, y }); return send("touchMove"); };
// (an end with a finger in it lifts that one, the others stay)
const up = (id) => { const was = pts.get(id); pts.delete(id); return cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: was ? [was] : [] }); };
const L = (sel, text) => p.locator(sel, text ? { hasText: text } : {}).first();
const mid = async (l) => { const r = await l.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2, r]; };
const tap = async (l, wait = 350) => { const [x, y] = await mid(l); await down(1, x, y); await sleep(30); await up(1); await sleep(wait); };
const glide = async (x, y, x2, y2, n = 8) => { for (let i = 1; i <= n; i++) { await move(1, x + (x2 - x) * i / n, y + (y2 - y) * i / n); await sleep(16); } };
const carry = async (from, to, hold = 180) => { await down(1, ...from); await glide(...from, ...to); await sleep(hold); await up(1); await sleep(550); };
const shot = (n) => (SHOTS ? p.screenshot({ path: join(SHOTS, `${n}.png`) }) : null);
const active = async () => ((await quick()).active || []).map((x) => x.id || x).sort();
const cell = (s) => L(`#qb-grid [data-slot="${s}"]`);
const tile = (name) => p.locator("#qb-grid .qbtn[data-id]").filter({ has: p.locator("b", { hasText: new RegExp(`^${name}(\\D|$)`) }) }).first();
const at = async (label) => (await quick()).buttons.find((b) => b.label === label);
const box = async (name) => (await tile(name).boundingBox());

await tap(L("#qb-full"), 900);
check("one press opens the surface", await p.evaluate(() => document.body.classList.contains("surface")));
await shot("1-play");

// ------------------------------------------------------------- playing
const playing = async () => {
const hold = [], stay = [];
for (let i = 1; i <= 8; i++) { hold.push(await mid(tile(`Hold ${i}`))); stay.push(await mid(tile(`Stay ${i}`))); }
const idOf = Object.fromEntries((await quick()).buttons.map((b) => [b.label, b.id]));
const inOrder = () => sent.every((r, i) => !i || r.seq > sent[i - 1].seq);

// ten fingers, eight held and two hammering
sent.length = 0;
for (let i = 0; i < 8; i++) await down(i + 1, hold[i][0], hold[i][1]);
await sleep(250);
check("eight fingers hold eight buttons at once", (await active()).length === 8, await active());
for (let i = 0; i < 25; i++) for (const f of [0, 1]) { await down(9 + f, stay[f * 3][0], stay[f * 3][1]); await up(9 + f); }
await settle();
const both = await active();
check("two more tap away 25 times each: the eight stay held", hold.every((_, i) => both.includes(idOf[`Hold ${i + 1}`])), both);
check("...every tap counts: 25 taps end on", both.includes(idOf["Stay 1"]) && both.includes(idOf["Stay 4"]), both);
for (let i = 0; i < 8; i++) await up(i + 1);
await settle();
check("the eight let go: only what was latched is left", JSON.stringify(await active()) === JSON.stringify([idOf["Stay 1"], idOf["Stay 4"]].sort()), await active());
check("every press sent once, in order", sent.filter((r) => r.down).length === 58 && inOrder(), sent.length);
await tap(tile("Stay 1"), 60); await tap(tile("Stay 4"), 300);

// spamming: fingers come and go in any order, never two on one button
let seed = 7; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
const all = [...hold.map((m, i) => ["Hold " + (i + 1), m]), ...stay.map((m, i) => ["Stay " + (i + 1), m])];
const on = new Map(), hits = {};
sent.length = 0;
const t0 = Date.now(); let n = 0;
while (n < 300) {
  const f = 1 + rnd(9);
  if (on.has(f)) { on.delete(f); await up(f); continue; }
  const free = all.filter(([k]) => ![...on.values()].includes(k)), [k, m] = free[rnd(free.length)];
  on.set(f, k); hits[k] = (hits[k] || 0) + 1; n++;
  await down(f, m[0] + rnd(41) - 20, m[1] + rnd(41) - 20);
  // (a finger rolls a little while it is down)
  if (rnd(3) === 0) await move(f, m[0] + rnd(41) - 20, m[1] + rnd(41) - 20);
}
for (const f of [...on.keys()]) await up(f);
const ms = Date.now() - t0;
await settle();
const downs = {}; for (const r of sent) if (r.down) downs[r.id] = (downs[r.id] || 0) + 1;
check(`300 presses with nine fingers in ${(ms / 1000).toFixed(1)} s: each lands once`, all.every(([k]) => (downs[idOf[k]] || 0) === (hits[k] || 0)), { hits, downs });
const want = all.filter(([k]) => k.startsWith("Stay") && (hits[k] || 0) % 2).map(([k]) => idOf[k]).sort();
check("...no hold left on, each latch as its presses say", JSON.stringify(await active()) === JSON.stringify(want), { now: await active(), want });
check("...and the screen shows the same", await p.evaluate(() => [...document.querySelectorAll("#qb-grid .qbtn.on")].map((e) => e.dataset.id).sort().join()) === want.join());
check("...in the order they were pressed", inOrder());
await act("quick_release_all"); await sleep(300);

// one fingertip read as two contacts; and two real fingers side by side
const h1 = hold[0], h2 = hold[1], edge = (h1[2].x + h1[2].width + h2[2].x) / 2;
sent.length = 0;
const gap = h2[2].x - h1[2].x - h1[2].width;
await down(1, edge - gap / 2 - 3, h1[1]); await down(2, edge + gap / 2 + 3, h1[1]); await sleep(120);
check("a fingertip on the edge, seen as two: one button", (await active()).length === 1, await active());
await up(2); await up(1); await sleep(200);
await down(1, edge - 24, h1[1]); await down(2, edge + 24, h1[1]); await sleep(120);
check("two fingers close together on two buttons: both", (await active()).length === 2, await active());
await up(1); await up(2); await sleep(250);
check("...both let go", (await active()).length === 0, await active());
// a key along the foot, tapped while another finger holds a button
await down(1, h1[0], h1[1]);
const vw = await mid(L(".sf-key", "View"));
await down(2, vw[0], vw[1]); await sleep(40); await up(2); await sleep(250);
check("a key tapped while another finger holds: it answers, once", await p.locator(".menu").count() === 1 && (await active()).length === 1, await active());
await p.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))); await up(1); await sleep(250);
sent.length = 0;
// (the first finger rests; the second one plays beside it)
await down(1, h1[0], h1[1]); for (let i = 0; i < 10; i++) { await down(2, h2[0], h2[1]); await up(2); } await sleep(250);
check("a finger resting on a button never stops its neighbour", sent.filter((r) => r.down && r.id === idOf["Hold 2"]).length === 10 && (await active()).length === 1, sent.length);
// a page turned under a held finger lets it go
await p.evaluate(() => document.querySelector('.sf-pages [data-page="2"]').click()); await sleep(500);
await up(1); await sleep(300);
check("a page turned under a held finger leaves nothing on", (await active()).length === 0, await active());
await p.evaluate(() => document.querySelector('.sf-pages [data-page="1"]').click()); await sleep(500);

};

// ----------------------------------------------------------- arranging
const settle = async () => { for (let i = 0; i < 40; i++) { const a = JSON.stringify(await active()); await sleep(120); if (a === JSON.stringify(await active())) return; } };
const arranging = async () => {
await tap(L(".sf-edit"), 700);
const step = async (label, times) => { for (let i = 0; i < times; i++) await tap(L(`.sf-step[aria-label="${label}"] button >> nth=-1`), 260); };
const c = async (name) => (await mid(tile(name))).slice(0, 2);
await carry(await c("Hold 1"), await c("Hold 4"));
check("carried onto another: they change places", (await at("Hold 1")).slot === 4 && (await at("Hold 4")).slot === 1, [await at("Hold 1"), await at("Hold 4")]);
await tap(L(".sf-bar .sf-key", "Undo"), 600);
check("Undo brings both back", (await at("Hold 1")).slot === 1 && (await at("Hold 4")).slot === 4);
await carry(await c("Hold 1"), (await mid(cell(17))).slice(0, 2));
check("carried onto an empty place: it goes there", (await at("Hold 1")).slot === 17);

// put down anywhere, the next one beside it
await tap(L(".sf-snap"), 250);
const e1 = (await mid(cell(20)))[2];
await carry(await c("Hold 1"), [e1.x + e1.width * 0.85, e1.y + e1.height * 0.72]);
const f1 = await at("Hold 1"), b1 = await box("Hold 1");
check("Snap off: it stays right where it was let go", !!f1.at && Math.abs(b1.x + b1.width / 2 - (e1.x + e1.width * 0.85)) < 6 && Math.abs(b1.y + b1.height / 2 - (e1.y + e1.height * 0.72)) < 6, [f1.at, b1]);
await tap(L(".sf-snap"), 250);
await carry(await c("Hold 2"), [b1.x + b1.width * 1.62, b1.y + b1.height * 0.62]);
const b2 = await box("Hold 2"), pg = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#qb-grid")).columnGap));
check("Snap on: the next one goes beside it, level, the page's gap between them", !!(await at("Hold 2")).at && Math.abs(b2.x - b1.x - b1.width - pg) < 1.5 && Math.abs(b2.y - b1.y) < 1.5, [b1, b2, pg]);
await shot("2-beside");
await carry(await c("Hold 3"), [b1.x + b1.width * 0.55, b1.y + b1.height * 1.62]);
const b3 = await box("Hold 3"), over = (a, b) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
const boxes = await p.$$eval("#qb-grid .qbtn[data-id]", (l) => l.map((e) => { const r = e.getBoundingClientRect(); return { n: e.textContent, x: r.x, y: r.y, width: r.width, height: r.height }; }));
const near = []; for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) { const a = boxes[i], b = boxes[j]; const dx = Math.max(a.x - b.x - b.width, b.x - a.x - a.width), dy = Math.max(a.y - b.y - b.height, b.y - a.y - a.height); if (Math.max(dx, dy) < pg - 1.5) near.push([a.n, b.n, dx, dy]); }
check("nothing lies on anything, and a gap everywhere", !over(b3, b1) && !near.length, near);
await tap(L(".sf-done"), 700);
sent.length = 0; const q1 = await c("Hold 1"), q2 = await c("Hold 2");
for (let i = 0; i < 10; i++) { await down(1, ...q1); await down(2, ...q2); await up(1); await up(2); }
await settle();
check("the free ones play like the others", sent.filter((r) => r.down).length === 20 && !(await active()).length, sent.length);
await tap(L(".sf-edit"), 600);
await tap(tile("Hold 1")); await tap(L(".sf-pick .sf-key", "To the grid"), 600);
check("back to the grid", !(await at("Hold 1")).at, await at("Hold 1"));

// its corner sizes it
await tap(tile("Hold 6"));
const r6 = (await mid(tile("Hold 6")))[2];
await carry([r6.x + r6.width - 9, r6.y + r6.height - 9], [r6.x + r6.width - 9, r6.y + r6.height * 1.9]);
check("its corner makes it two high", ((await at("Hold 6")).h || 1) === 2, await at("Hold 6"));
await tap(L(".sf-bar .sf-key", "Undo"), 500);

// a title over the buttons
await act("quick_layout", { page: 1, rows: 5, keep: true }); await sleep(500);
const slot5 = (await at("Hold 5")).slot;
await tap(L(".sf-add"), 700); await tap(L(".qa-tabs button", "Text"), 400);
await tap(L(".qa-piece.band"), 900);
check("a new title asks for its words", await p.locator(".qt-words").isVisible());
await p.fill(".qt-words", "Drops and hits"); await tap(L(".modal .btn.primary"), 800);
const t1 = await at("Drops and hits");
check("...and they are on the page", !!t1, (await quick()).buttons.filter((b) => b.kind === "label"));
await shot("3-title");
const tb = await mid(tile("Drops and hits")), h7 = await mid(tile("Hold 7"));
check("a title's row is lower than a row of buttons", tb[2].height < h7[2].height * 0.95, [tb[2].height, h7[2].height]);
await tap(L('.qe.adding .x, .adding [aria-label="Close"]'), 500);
await tap(tile("Drops and hits")); await tap(L(".sf-pick .sf-key", "Text"), 500);
await p.fill(".qt-words", "Hits\nhold them"); await tap(L(".modal .btn.primary"), 700);
check("its words change by a tap", !!(await at("Hits\nhold them")), (await quick()).buttons.filter((b) => b.kind === "label"));

// solid colours
await tap(L(".sf-pages .on"), 400);
await tap(L(".menu button", "Solid colours"), 800);
const look = await p.evaluate(() => { const l = [...document.querySelectorAll("#qb-grid .qbtn[data-id]:not(.qlabel)")]; return [l.length, l.filter((e) => e.classList.contains("qsolid")).length, new Set(l.map((e) => getComputedStyle(e).backgroundColor)).size]; });
check("solid colours on this page: every button, each its own", look[0] === look[1] && look[2] >= 6, look);
await shot("4-solid");

// pages, pieces, off the page
const m5 = await c("Hold 5"), key2 = await mid(L('.sf-pages [data-page="2"]')), n2 = (await quick()).buttons.filter((b) => b.page === 2).length;
await down(1, ...m5); await glide(...m5, key2[0], key2[1]); await sleep(750);
check("held over a page's key: that page opens", await p.locator('.sf-pages [data-page="2"].on').count() === 1);
const last = await mid(p.locator("#qb-grid [data-slot]").last());
await glide(key2[0], key2[1], last[0], last[1]); await sleep(150); await up(1); await sleep(700);
check("...and it lands there", (await at("Hold 5")).page === 2 && (await quick()).buttons.filter((b) => b.page === 2).length === n2 + 1, await at("Hold 5"));
await tap(L(".sf-pages .sf-new"), 700); await p.locator(".np-cards button", { hasText: "Empty" }).click(); await tap(L(".modal button", "Add this page"), 900);
const np = await p.evaluate(() => +document.querySelector(".sf-pages .on").dataset.page);
check("a new page opens", np >= 2 && !(await quick()).buttons.some((b) => b.page === np), np);
if (!(await p.locator(".qa").count())) await tap(L(".sf-add"), 700);
await tap(L(".qa-tabs button", "Sliders"), 500);
await carry((await mid(L(".qa-piece"))).slice(0, 2), (await mid(cell(4))).slice(0, 2));
await tap(p.locator(".qa-piece").nth(1), 500);
check("a fader carried in, the next one by a tap", (await quick()).buttons.filter((b) => b.page === np && b.kind === "fader").length === 2, (await quick()).buttons.filter((b) => b.page === np));
await tap(L(".sf-done"), 700); await shot("5-faders");
const fd = L("#qb-grid .qfader"), [fx, , fr] = await mid(fd), val = () => fd.locator(".qval").textContent(), v0 = await val();
await down(1, fx, fr.y + fr.height * 0.6); await sleep(60); const v1 = await val();
for (let i = 1; i <= 6; i++) { await move(1, fx, fr.y + fr.height * (0.6 + i * 0.05)); await sleep(16); }
const v2 = await val(); await up(1); await sleep(400);
check("a fader held anywhere doesn't jump, then follows", v0 === v1 && v2 !== v1, [v0, v1, v2]);
await tap(L(".sf-edit"), 600);
const nb = (await quick()).buttons.length, fm = (await mid(fd)).slice(0, 2);
await down(1, ...fm); await move(1, fm[0] + 20, fm[1] + 20); await sleep(80);
const bin = await mid(L(".sf-drop")); await glide(fm[0] + 20, fm[1] + 20, bin[0], bin[1]); await up(1); await sleep(600);
check("carried onto Remove: gone", (await quick()).buttons.length === nb - 1);
};
// the group sliders under the buttons: plain, one finger each, held anywhere
const sliding = async () => {
  for (const [i, name] of ["Front", "Back", "Sides"].entries()) await act("group_create", { name, heads: [i * 2 + 1, i * 2 + 2] });
  await sleep(700);
  const groups = async () => (await p.evaluate(() => [...document.querySelectorAll("#grp-masters .qval")].map((e) => parseInt(e.textContent, 10))));
  const desk = async () => p.evaluate(async () => { const { state } = await import("/app/core/store.js"); return [1, 2, 3].map((n) => state.lite.group_masters[n]); });
  const g = (i) => p.locator("#grp-masters .master.grp").nth(i);
  check("three groups, three sliders, no picture in them", await p.locator("#grp-masters .master.grp").count() === 3 && await p.locator("#grp-masters canvas, #grp-masters svg").count() === 0);
  await shot("6-groups");
  const a = (await mid(g(0)))[2], b = (await mid(g(2)))[2];
  // (one by its name, one by its slot)
  await down(1, a.x + a.width * 0.7, a.y + 12); await down(2, b.x + b.width * 0.8, b.y + b.height * 0.7); await sleep(80);
  check("two fingers down: neither jumps", JSON.stringify(await groups()) === "[100,100,100]", await groups());
  for (let i = 1; i <= 8; i++) { await move(1, a.x + a.width * (0.7 - i * 0.05), a.y + 12); await move(2, b.x + b.width * (0.8 - i * 0.03), b.y + b.height * 0.7); await sleep(16); }
  await up(1); await up(2); await sleep(700);
  const [x, y, z] = await groups();
  check("...each follows its own finger, the one between stays", x > 30 && x < 65 && y === 100 && z > 55 && z < 85 && z > x, [x, y, z]);
  check("...and the lights follow: the desk has the same levels", JSON.stringify(await desk()) === JSON.stringify([x, y, z]), [await desk(), [x, y, z]]);
  await tap(g(0), 60); await tap(g(0), 700);
  check("two quick taps: full again", (await groups())[0] === 100 && (await desk())[0] === 100, await groups());
  const c = (await mid(g(1).locator(".m-colour")));
  await tap(g(1).locator(".m-colour"), 400);
  check("a finger on its colour opens nothing while you play", await p.locator(".menu").count() === 0 && c[2].width > 0);
  for (const n of [1, 2, 3]) await act("group_delete", { n: 1 });
  await sleep(400);
};
if (PART !== "arrange") await playing();
if (PART !== "arrange") await sliding();
if (PART !== "play") await arranging();
check("no errors on the page", !errs.length, errs);
await browser.close();
console.log(fails ? `${fails} check(s) failed` : "The show surface is ok.");
done(fails ? 1 : 0);
