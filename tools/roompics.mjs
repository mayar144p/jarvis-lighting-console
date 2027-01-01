// The pictures of the ready-made rooms and the wall finishes (web/img/rooms):
// each room built by the desk itself, a small rig hung in it and lit, then
// photographed by the real 3D.  Run it again after changing a room, the
// furniture or the finishes:
//
//   node tools/roompics.mjs              all of them
//   node tools/roompics.mjs club brick   only these
//
// Its own desk on scratch data (CONSOLE_DATA_DIR); nothing of yours is touched.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
  ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright/index.mjs"));
}
const ROOT = join(dirname(fileURLToPath(import.meta.url)), ".."), OUT = process.env.ROOMPICS_OUT || join(ROOT, "web", "img", "rooms");
const only = process.argv.slice(2);
const want = (k) => !only.length || only.includes(k);
mkdirSync(OUT, { recursive: true });
const PORT = +(process.env.ROOMPICS_PORT || 8876), BASE = `http://127.0.0.1:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DATA = mkdtempSync(join(tmpdir(), "haze-rooms-"));
const srv = spawn(process.platform === "win32" ? "python" : "python3", ["-m", "app.main"], { cwd: ROOT, stdio: "ignore",
  env: { ...process.env, PORT: String(PORT), CONSOLE_DATA_DIR: DATA, FIXTURE_DB: join(DATA, "fixtures.db"), CONSOLE_SHOW_DIR: join(DATA, "shows"),
    CONSOLE_AUTOSAVE: "false", CONSOLE_AUTORESTORE: "false", DMX_HOST: "127.0.0.1", AUTO_UPDATE: "false", HAZE_NAME_ON_NETWORK: "false" } });
const done = (c) => { try { srv.kill(); } catch { /* gone */ } process.exit(c); };
process.on("uncaughtException", (e) => { console.log(e.stack || e.message); done(1); });
process.on("unhandledRejection", (e) => { console.log((e && e.stack) || String(e)); done(1); });
for (let i = 0; ; i++) {
  try { if ((await fetch(BASE)).ok) break; } catch { /* not yet */ }
  if (i > 200) { console.log("the desk didn't start"); done(2); }
  await sleep(250);
}
const act = async (action, params = {}) => {
  const r = await (await fetch(BASE + "api/console", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, params }) })).json();
  const out = r.result || r;
  if (out.ok === false) throw new Error(`${action}: ${out.error}`);
  return out;
};

// [colours, how many movers, camera, house light]: from up in a corner of
// the room, so its shape, its stage and what is in it all show
const ROOMS = {
  club: { spot: "#4f8dff", wash: "#ff2fa0", floor: "#7a3bff", n: 8, cam: [[6.6, 3.9, 18.6], [-1.2, 0.7, 4]] },
  small_club: { spot: "#ff9a3c", wash: "#ff3d2e", floor: "#ff7a1a", n: 5, cam: [[-4.3, 2.9, 12.3], [1.2, 0.5, 3.4]] },
  lounge: { spot: "#c58bff", wash: "#ff7a3c", floor: "#ff4fa3", n: 6, cam: [[-7.6, 4.3, 21.8], [1.5, 0, 8]] },
  basement: { spot: "#ff2b2b", wash: "#ff5a3c", floor: "#ff1a3d", n: 6, cam: [[4.9, 2.5, 14.8], [-1, 0.6, 3]] },
  warehouse: { spot: "#58e0ff", wash: "#3a5bff", floor: "#2b8cff", n: 14, cam: [[13, 6.8, 34], [-2.2, 1.2, 8]] },
  tent: { spot: "#ffd27a", wash: "#ff4fa3", floor: "#ff9a3c", n: 12, cam: [[-11, 7.5, 32], [2, 2, 8]] },
  concert: { spot: "#cfe0ff", wash: "#2b6bff", floor: "#2b6bff", n: 10, cam: [[9.8, 5.6, 27], [-1.4, 2, 6]] },
  theatre: { spot: "#ffd9a8", wash: "#ffb46b", floor: "#5a7bff", n: 8, cam: [[-6.6, 6, 23.5], [1, 1, 6]] },
  ballroom: { spot: "#ffc9e6", wash: "#ffb46b", floor: "#ff9ec7", n: 6, cam: [[8.8, 4.2, 21.6], [-1.6, 0, 8.5]] },
  outdoor: { spot: "#ffffff", wash: "#ff5a2b", floor: "#b23bff", n: 10, cam: [[-11.5, 5, 27], [1.4, 2.8, 5]], sky: "dusk" },
};
const FLOORS = ["concrete", "wood", "black", "tiles", "carpet", "grass"];
const WALLS = ["plaster", "brick", "concrete", "wood", "drape", "metal", "tiles"];

const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
  args: process.env.CHECKS_GPU === "1" ? ["--ignore-gpu-blocklist"] : ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 750 } });
await ctx.addInitScript(() => { try { sessionStorage.setItem("haze.venuepick", "1"); localStorage.setItem("haze.noLockAsk", "1"); } catch (e) { /* fine */ } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("page:", e.message));
await page.goto(BASE + "?window=stage");
await page.waitForFunction(() => window.hazeStage && window.hazeStage.ready, null, { timeout: 60000 });

/** The view drawn at 2x and kept as `name`.webp, `w` pixels wide. */
async function photo(name, w, ratio = 1.6) {
  const url = await page.evaluate(async ({ w, ratio }) => {
    const im = new Image();
    im.src = window.hazeStage.photo(1440);
    await im.decode();
    const c = document.createElement("canvas"), hgt = Math.round(w / ratio), cut = Math.min(im.height, im.width / ratio), wide = cut * ratio;
    c.width = w; c.height = hgt;
    const x = c.getContext("2d");
    x.imageSmoothingQuality = "high";
    x.drawImage(im, (im.width - wide) / 2, (im.height - cut) / 2, wide, cut, 0, 0, w, hgt);
    return c.toDataURL("image/webp", 0.84);
  }, { w, ratio });
  writeFileSync(join(OUT, name + ".webp"), Buffer.from(url.split(",")[1], "base64"));
  console.log("  " + name);
}
const look = (cam, opts) => page.evaluate(({ cam, opts }) => {
  const g = window.hazeStage;
  g.setOptions({ people: true, labels: false, haze: 0.3, ...opts });
  g.camera.fov = opts.fov || 58;
  g.camera.updateProjectionMatrix();
  g.setCamera({ pos: cam[0], target: cam[1] });
}, { cam, opts });

/** The room, a rig in it, and everything lit. */
async function light(key, R) {
  await act("patch_clear");
  await act("venue_template", { name: key });
  if (R.sky) await act("venue_room", { sky: R.sky });
  await act("venue_crowd", { density: 0.22 });
  const add = async (query, qty) => { try { return (await act("add_heads", { query, qty })).heads; } catch (e) { console.log("   ", e.message); return []; } };
  const spots = await add("moving head spot", R.n), wash = await add("moving head wash", Math.ceil(R.n / 2)), pars = await add("LED PAR 7ch", 6);
  const got = await (await fetch(BASE + "api/console")).json(), patch = (got.state || got).patch;
  const by = new Map(patch.map((h) => [h.head_no, h]));
  for (const [heads, hex] of [[spots, R.spot], [wash, R.wash], [pars, R.floor]]) {
    if (!heads.length) continue;
    await act("select_heads", { heads });
    await act("set_intensity", { level: 100 });
    await act("set_colour", { hex });
  }
  // the spots fan out over the floor, the washes light the stage
  const aim = async (heads, to) => {
    for (const n of heads) { const h = by.get(n); await act("select_heads", { heads: [n] }); await act("aim_at", to(h)); }
  };
  await aim(spots, (h) => ({ x: h.x * 1.7, y: 0, z: h.z + 5.5 + Math.abs(h.x) * 0.25 }));
  await aim(wash, (h) => ({ x: h.x * 0.5, y: 0.8, z: 1.6 }));
  await act("clear_selection");
  await sleep(1500);
}

for (const [key, R] of Object.entries(ROOMS)) {
  if (!want(key)) continue;
  await light(key, R);
  await look(R.cam, { house: R.house ?? 0.75, exposure: R.exposure ?? 0.3 });
  await sleep(2600);
  await look(R.cam, {});              // (a new room flies the view to its front first)
  await sleep(900);
  await photo(key, 720);
}
if (WALLS.some((k) => want("wall-" + k) || want(k))) {
  // a corner of a room, one light raking along the wall
  await act("patch_clear");
  await act("venue_template", { name: "small_club" });
  await act("add_heads", { query: "moving head spot", qty: 1, x: -3.3, y: 3.3, z: -0.1 });
  await act("select_all");
  await act("aim_at", { x: -2.35, y: 2.0, z: -1 });
  await act("set_intensity", { level: 5 });
  await act("set_colour", { hex: "#ffe9d2" });
  await act("clear_selection");
  await sleep(1200);
  let first = true;
  for (const k of WALLS) {
    if (!want("wall-" + k) && !want(k)) continue;
    await act("venue_room", { wall: k, ...({ plaster: { wall_colour: "#6d717a" }, drape: { wall_colour: "#363843" } }[k] || {}) });      // (the dark ones a little lighter, to show)
    const cam = [[-1.75, 2.05, 0.75], [-2.3, 2.02, -1]], opts = { house: 0.8, exposure: 0.5, people: false, haze: 0, fov: 34 };
    await sleep(first ? 2600 : 900);
    await look(cam, opts);
    await sleep(first ? 1200 : 300);
    await look(cam, opts);
    await sleep(900);
    first = false;
    await photo("wall-" + k, 240);
  }
}
if (FLOORS.some((k) => want("floor-" + k))) {
  await act("patch_clear");
  await act("venue_template", { name: "small_club" });
  await act("add_heads", { query: "moving head spot", qty: 1, x: -4, y: 2.2, z: 8 });
  await act("select_all");
  await act("aim_at", { x: -1.4, y: 0, z: 8.2 });
  await act("set_intensity", { level: 14 });
  await act("set_colour", { hex: "#ffe9d2" });
  await act("clear_selection");
  const cam = [[-1.1, 1.45, 9.5], [-1.35, 0, 8.3]], opts = { house: 0.9, exposure: 0.8, people: false, haze: 0, fov: 36 };
  await sleep(3500);
  for (const k of FLOORS) {
    if (!want("floor-" + k)) continue;
    await act("venue_room", { floor: k });
    await sleep(900);
    await look(cam, opts);
    await sleep(1100);
    await photo("floor-" + k, 240);
  }
}
// the sets for a corner of the room (app/room/roomsets.py), in a plain club
const SETS = { vip: { cam: [[-3.7, 2.9, 17.9], [0.2, 0.45, 22.1]], hex: "#ff9a5c" }, couch: { cam: [[-2.1, 1.95, 19], [0, 0.42, 22.05]], hex: "#ff9a5c" }, bar: { cam: [[-3.4, 1.9, 18.9], [-0.1, 0.62, 22.1]], hex: "#ffb46b" }, dj: { cam: [[-3.7, 2.2, 27.4], [0, 1, 22]], hex: "#4f9dff" } };
for (const [k, S] of Object.entries(SETS)) {
  if (!want("set-" + k)) continue;
  await act("patch_clear");
  await act("venue_template", { name: "warehouse", wall: "brick" });
  const now = await (await fetch(BASE + "api/console")).json();
  for (const o of (now.state || now).venue.objects) await act("venue_remove", { id: o.id });
  await act("venue_set", { kind: k, x: 0, z: 22 });
  const side = k === "dj" ? 1 : -1;
  for (const [x, z, hex, level] of [[-2.6, 22 + side * 4, S.hex, 55], [3, 22 + side * 3, "#fff1df", 30], [0, 22 - side * 3.2, S.hex, 50]]) {
    const n = (await act("add_heads", { query: "moving head wash", qty: 1, x, y: 6.5, z })).heads;
    await act("select_heads", { heads: n });
    await act("aim_at", { x: x * 0.25, y: 0.5, z: 22 });
    await act("set_intensity", { level });
    await act("set_colour", { hex });
  }
  await act("clear_selection");
  const opts = { house: 0.85, exposure: 0.6, people: false, haze: 0.06, fov: 42 };
  await look(S.cam, opts);
  await sleep(3400);
  await look(S.cam, opts);
  await sleep(1200);
  await photo("set-" + k, 480);
}
// the shows of New show (app/shows/showtemplates.py), each opened by the desk and playing
// (its own rig, a look on it that says what kind of night it is: [the group's
// name, colours along it, level], the moving ones fanned out or on a spot)
const SHOWS = {
  club: { cam: [[4.6, 2.6, 13.4], [-0.9, 1.7, 2]], rig: [["Beams", ["#19c8ff"], 100, "fan"], ["Washes", ["#ff1f9c"], 100, "stage"], ["PARs", ["#7a2bff", "#ff1f9c"], 100, ""]] },
  wedding: { cam: [[5.6, 3.1, 15.6], [-1.6, 1.1, 3]], house: 0.42, rig: [["Uplights", ["#ff9a4a"], 100, ""], ["Wash", ["#ffc48a"], 80, "stage"], ["Movers", ["#ffe2ee"], 100, "floor"]] },
  band: { cam: [[6.4, 3, 18.5], [-0.8, 2.6, 2]], rig: [["Back wash", ["#1f4dff"], 100, "fan"], ["Beams", ["#ffb14a"], 100, "fan"], ["Front", ["#ffd2a0"], 45, "stage"], ["Floor bars", ["#1f4dff"], 100, ""]] },
  theatre: { cam: [[-3.8, 3.3, 15.2], [0.5, 1.5, 1]], rig: [["FOH profiles", ["#ffe0b4"], 90, "stage"], ["Stage wash", ["#ff8a3c"], 80, "stage"], ["Back wash", ["#3a4dff"], 100, ""]] },
  mobile_dj: { cam: [[-4.8, 2.6, 13.4], [0.9, 1.4, 2]], house: 0.4, rig: [["Movers", ["#ff2bd0"], 100, "fan"], ["Wave", ["#19d2ff"], 100, "fan"], ["Uplights", ["#5a2bff"], 100, ""]] },
  corporate: { cam: [[4.8, 2.7, 13.8], [-1, 1.3, 2]], house: 0.42, rig: [["Stage key", ["#fff4e4"], 100, "stage"], ["Stage wash", ["#2f7dff"], 100, ""], ["Uplights", ["#0a6bff"], 100, ""], ["Movers", ["#19c0cc"], 100, "fan"]] },
};
for (const [k, S] of Object.entries(SHOWS)) {
  if (!want("show-" + k)) continue;
  await act("show_template", { name: k });
  await act("venue_crowd", { density: 0.25 }).catch(() => {});
  const st = await (await fetch(BASE + "api/console")).json(), snap = st.state || st, by = new Map(snap.patch.map((h) => [h.head_no, h]));
  for (const [name, hexes, level, to] of S.rig) {
    const g = snap.groups.find((x) => x.name === name);
    if (!g) { console.log("   no group " + name); continue; }
    await act("select_heads", { heads: g.heads });
    await act("set_intensity", { level });
    for (let i = 0; i < hexes.length; i++) {
      await act("select_heads", { heads: g.heads.filter((_, j) => j % hexes.length === i) });
      await act("set_colour", { hex: hexes[i] });
    }
    for (const [i, n] of (to ? g.heads : []).entries()) {
      const h = by.get(n), side = g.heads.length > 1 ? (i / (g.heads.length - 1)) * 2 - 1 : 0;
      if (!(h.map || []).includes("pan")) continue;
      await act("select_heads", { heads: [n] });
      await act("aim_at", to === "fan" ? { x: side * 7.5, y: 0, z: 7.5 - Math.abs(side) * 2.5 } : to === "floor" ? { x: side * 0.6, y: 0, z: 6 } : { x: h.x * 0.5, y: 0.8, z: 1.2 });
    }
  }
  await act("clear_selection");
  await sleep(1800);
  const opts = { house: S.house || 0.34, exposure: 0.5, haze: 0.4 };
  await look(S.cam, opts);
  await sleep(2600);
  await look(S.cam, opts);
  await sleep(900);
  await photo("show-" + k, 480);
}
await browser.close();
done(0);
