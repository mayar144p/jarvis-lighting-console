// What the screens DO, in a real browser on scratch data - the behaviour,
// not the source text: each part opens the real desk, clicks what an
// operator clicks, and checks what they'd see and what the desk did.
//
//   node tests/checks/behave.mjs            (CI runs it with the screen check)
//
// Replaces the selftest checks that read a .js file for a word: those pass
// when the word is there and the screen is broken.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
  ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright/index.mjs"));
}
const PORT = +(process.env.BEHAVE_PORT || 8871), BASE = `http://127.0.0.1:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "  ok   " : "  FAIL ") + name + (ok ? "" : "  " + String(extra).slice(0, 300))); if (!ok) fails++; };

try { await fetch(BASE); console.log(`something is already on port ${PORT} - stop it (an earlier run?) or set BEHAVE_PORT`); process.exit(2); } catch { /* free */ }
const DATA = mkdtempSync(join(tmpdir(), "haze-behave-"));
// the installed app's update check, as if a newer Haze were already found
writeFileSync(join(DATA, "update_check.json"), JSON.stringify({ checked: Date.now() / 1000, available: true, latest: "9.9.0",
  url: "https://example.invalid/Haze.exe", page: "https://example.invalid/r", notes: "test" }));
const srv = spawn(process.platform === "win32" ? "python" : "python3", ["-m", "app.main"], { stdio: "ignore",
  env: { ...process.env, PORT: String(PORT), CONSOLE_DATA_DIR: DATA, CONSOLE_AUTOSAVE: "false", DMX_HOST: "127.0.0.1",
    AUTO_UPDATE: "false", HAZE_VERSION: "0.1.0", HAZE_PACKED: "1" } });
const done = (c) => { try { srv.kill(); } catch {} process.exit(c); };
// a step that throws still stops the desk (a left-over desk on the port answered the next run)
process.on("uncaughtException", (e) => { console.log("  FAIL", e.message.split("\n")[0]); done(1); });
process.on("unhandledRejection", (e) => { console.log("  FAIL", String(e && e.message || e).split("\n")[0]); done(1); });
for (let i = 0; ; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} if (i > 200) { console.log("the desk didn't start"); done(2); } await sleep(250); }
const post = (u, b) => fetch(BASE + u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const act = (a, params = {}) => post("api/console", { action: a, params }).then((j) => j.result || j);
const snap = () => fetch(BASE + "api/console").then((r) => r.json()).then((j) => j.state || j);

await act("venue_template", { name: "lounge" });
await act("add_heads", { query: "moving head", qty: 2 });
await act("add_heads", { query: "LED PAR", qty: 4 });
await act("select_heads", { heads: [3, 4] }); await act("set_intensity", { level: 70 }); await act("record_cue", { playback: 1 });
await act("clear_programmer");

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
await p.addInitScript(() => { try { sessionStorage.setItem("haze.venuepick", "1"); localStorage.setItem("haze.noLockAsk", "1"); } catch (e) { /* fine */ } });
await p.goto(BASE); await sleep(3500);
const closeModals = async () => { for (let i = 0; i < 4 && await p.locator(".modal-scrim").count(); i++) { await p.keyboard.press("Escape"); await sleep(80); } for (const x of await p.locator(".modal .icon-x").all()) await x.click().catch(() => {}); await sleep(300); };

// -- Match the real room: crosses, light by light, and the phone's part --------
console.log("Match the real room");
await p.evaluate(() => { import("/app/room/matchroom.js").then((m) => m.openMatchRoom([1])); });
await sleep(1500);
await p.waitForFunction(() => document.querySelectorAll(".mr-mark").length >= 4, null, { timeout: 10000 }).catch(() => {});   // (a busy computer takes longer)
check("first the crosses, each with how far it is from the wall and the stage", (await p.locator(".mr-mark").count()) === 4
  && /m from the (left|right) wall/.test(await p.locator(".mr-mark").first().innerText()), await p.locator(".mr-side").innerText().catch(() => "no window"));
{ // a cross dragged on the plan is measured anew
  const where = async () => p.locator(".mr-mark").first().innerText();
  const w0 = await where();
  // (the plan is drawn again when the desk reports: ask until it stands still)
  let bx = null;
  for (let i = 0; i < 20 && !bx; i++) { bx = await p.locator('.mp [data-mark="0"] .mp-hit').boundingBox().catch(() => null); if (!bx) await sleep(150); }
  await p.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2); await p.mouse.down();
  await p.mouse.move(bx.x + bx.width / 2 + 40, bx.y + bx.height / 2 + 30, { steps: 4 }); await p.mouse.up(); await sleep(700);
  check("...a cross dragged somewhere free is measured anew", (await where()) !== w0, w0);
}
await p.locator(".mr-go").click(); await sleep(900);
// the arrows move THIS light - not the selection (another light selected here)
await act("select_heads", { heads: [3] }); await sleep(400);
const channelsOf = async () => {
  const r = await fetch(BASE + "api/console/channels?heads=1").then((x) => x.json());
  return JSON.stringify((((r.heads || [])[0] || {}).channels || []).filter((c) => /^(pan|tilt)/.test(c.role)).map((c) => c.value));
};
const pan0 = await channelsOf();
await p.locator(".mp-arrow.right").click(); await sleep(300); await p.locator(".mp-arrow.right").click(); await sleep(700);
check("the arrows move the light being matched, even with another light selected", (await channelsOf()) !== pan0, pan0);
const pan1 = await channelsOf();
await p.keyboard.press("ArrowDown"); await sleep(700);
check("...the keyboard's arrows too", (await channelsOf()) !== pan1, pan1);
const markNow = async () => p.locator(".mr-big b").innerText().catch(() => "");
const m0 = await markNow();
await p.locator(".mr-go").click(); await sleep(900);
check("'It's on the cross' goes on to the light's next cross", (await markNow()) !== m0 && (await p.locator(".mr-dots .got").count()) === 1, `${m0} -> ${await markNow()}`);
for (let i = 0; i < 6 && (await p.locator(".mr-big").count()); i++) { await p.locator(".mr-go").click(); await sleep(700); }
check("once it is sure: the check, and the light keeps how it really hangs", /Do they all meet/.test(await p.locator(".mr-side").innerText())
  && !!((await snap()).patch || []).find((x) => x.head_no === 1 && x.match), await p.locator(".mr-side").innerText());
await closeModals(); await sleep(500);
check("closing the window gives the light back", !((await fetch(BASE + "api/console?lite=1").then((r) => r.json())).matching), "");
await act("match_forget", { heads: [1] });

// -- the Copilot's first look ------------------------------------------------
console.log("Copilot");
await p.evaluate(() => import("/app/copilot/copilot.js").then((m) => (m.openCopilot || m.toggleCopilot || (() => {}))()));
await sleep(800);
const opened = await p.locator("#ai-suggest").count();
if (opened) {
  const sug = await p.locator("#ai-suggest").innerText().catch(() => "");
  check("it opens with what it can do and suggestions for this desk", /What should the lights do/.test(sug) && (await p.locator("#ai-suggest .ai-look .rig-thumb").count()) >= 3 && (await p.locator("#ai-suggest .ai-ask").count()) >= 2, sug.slice(0, 120));
  await p.locator("#ai-suggest .ai-look").first().click();
  check("a suggestion tapped is put in the box, not sent", ((await p.locator("#ai-text").inputValue()) || "").length > 5, "");
  // a request without an AI: a preview on the desk, the picture of it in the answer, and Throw away puts it all back
  const held = () => fetch(BASE + "api/console").then((r) => r.json()).then((s) => JSON.stringify([s.programmer, (s.fx || []).length]));
  const was = await held();
  await p.locator("#ai-text").fill("everything red at 40%"); await p.locator("#ai-send").click();
  await p.waitForSelector(".msg.bot:not(.ai-working) .ai-did", { timeout: 8000 }).catch(() => {});
  await p.waitForSelector("#ai-pv:not([hidden])", { timeout: 4000 }).catch(() => {});
  const said = await p.locator(".msg.bot").last().innerText().catch(() => "");
  check("the answer shows the rig as it is now and what was done, in plain words", (await p.locator(".msg.bot .ai-pic").count()) === 1 && /Colour/.test(said) && /40%/.test(said) && !/head\(s\)|select_|#ff0000/i.test(said), said);
  check("...it is a preview, with Keep and Throw away over the box", (await p.locator("#ai-pv").isVisible()) && (await p.locator("#ai-pv .btn").allInnerTexts()).join() === "Keep,Throw away" && /In the preview/.test(said), JSON.stringify([await p.locator("#ai-pv").innerText(), await p.locator("#ai-pv .btn").allInnerTexts(), said]));
  await p.locator("#ai-pv .btn", { hasText: "Throw away" }).click(); await sleep(700);
  check("...Throw away puts everything back", (await held()) === was && !(await p.locator("#ai-pv").isVisible()) && /Thrown away/.test(await p.locator(".msg.bot").last().innerText()), "");
  await p.locator("#ai-text").fill("everything blue at 60%"); await p.keyboard.press("Enter"); await p.waitForSelector("#ai-pv:not([hidden])", { timeout: 8000 }).catch(() => {});
  await p.locator("#ai-pv .btn", { hasText: "Keep" }).click(); await sleep(700);
  check("...Keep keeps it", (await held()) !== was && /Kept/.test(await p.locator(".msg.bot").last().innerText()), "");
  await p.locator(".msg.bot .ai-take").last().click(); await sleep(700);
  check("...and Take it back undoes it", (await held()) === was && /Undone/.test(await p.locator(".msg.bot").last().innerText()), "");
  await p.locator("#ai-new").click(); await sleep(400);
  check("New chat starts again from the suggestions", (await p.locator("#ai-suggest .ai-look").count()) >= 3 && !(await p.locator("#ai-log").isVisible()), "");
  check("...with the chat before to go on with", (await p.locator(".ai-before .ai-chat").count()) === 1, "");
  await p.locator("#ai-chats").click(); await sleep(500);
  check("the chats: listed under this show", (await p.locator("#ai-list .ai-chat").count()) === 1, "");
  await p.locator("#ai-list .ai-chat-go").first().click(); await sleep(600);
  check("...opened again, everything said is there", (await p.locator("#ai-log .msg.user").count()) === 2 && (await p.locator("#ai-log .msg.bot").count()) === 2, "");
  await p.locator("#ai-new").click(); await sleep(300);
}

// -- Cues: a cue that goes on by itself, the others still wait for GO -------
console.log("Cues");
await act("select_heads", { heads: [3, 4] }); await act("set_intensity", { level: 40 }); await act("record_cue", { playback: 1, name: "Second" });
await act("clear_programmer");
await p.evaluate(() => import("/app/shell/workspaces.js").then((m) => m.usePage("cues"))); await sleep(900);
const pb1 = async () => ((await snap()).playbacks || []).find((x) => x.n === 1);
await p.locator(".cue-then select").first().selectOption("auto"); await sleep(900);
{ const l = await pb1(), last = l.stack.length - 1;
  check("'Next by itself after' on one cue: the list plays by itself, the other cues still wait for GO", l.follow.on && l.stack[0].follow_s > 0 && l.stack[last].follow_s === 0,
    JSON.stringify(l.stack.map((x) => x.follow_s)));
  await act("edit_cue", { playback: 1, cue: 1, follow: 1 }); await act("cue_go", { playback: 1, cue: 1 }); await sleep(500);
  const on = () => p.locator(".cue-table tr.sel .cue-grip b").innerText().catch(() => "");
  const a = await on(); await sleep(1500);
  check("...and the page shows which cue is on as it moves on by itself", a === "1" && (await on()) === "2", `${a} -> ${await on()}`);
  await act("edit_cue", { playback: 1, cue: 1, fade: 4 }); await sleep(500);
  check("a next cue that comes before this one has faded in is said", /before this one has faded in/.test(await p.locator(".cue-table").innerText()), "");
  await act("playback_release", { playback: 1 }); await act("follow_set", { playback: 1, on: false }); await act("edit_cue", { playback: 1, cue: 1, fade: 0 }); }

// -- several things in a row ---------------------------------------------------
console.log("A button that does several things");
{ await p.evaluate(() => import("/app/buttons/quickbuttons.js").then((m) => m.newButton("several"))); await p.locator(".st-can").first().waitFor();
  const add = async (t) => { if (!(await p.locator(".st-can").count())) await p.locator(".st-more").click(); await p.locator(".st-can", { hasText: t }).first().click(); await sleep(120); };
  await add("Set the master"); await p.locator(".st-row input").last().fill("60");
  await add("Wait"); await p.locator(".st-row.wait input").fill("1");
  await add("Set the master"); await p.locator(".st-row input").last().fill("80");
  check("two steps and the wait between them, numbered 1 and 2", (await p.locator(".st-row").count()) === 3 && (await p.locator(".st-row:not(.wait) .st-grip").allInnerTexts()).join() === "1,2", "");
  await p.locator(".st-row:not(.wait) .st-grip").last().focus(); await p.keyboard.press("ArrowUp"); await sleep(120);
  check("the up key moves a step up, and stays on it", (await p.locator(".st-row").nth(1).locator("input").inputValue()) === "80" && await p.evaluate(() => document.activeElement === document.querySelectorAll(".st-grip")[1]), "");
  await p.keyboard.press("ArrowDown"); await sleep(120);
  await p.locator(".qb-inspector-foot button", { hasText: "Save" }).click(); await sleep(600);
  const b = (await snap()).quick.buttons.find((x) => x.kind === "several");
  check("saved with its three steps", !!b && b.steps.map((x) => x.action).join() === "master,wait,master", JSON.stringify(b));
  await act("quick_press", { id: b.id, down: true }); await sleep(250);
  check("pressed: the first happens at once, and the button is on", (await snap()).master === 60 && (await snap()).quick.active.includes(b.id), String((await snap()).master));
  await sleep(1300);
  check("...the second after its second, and it is off again", (await snap()).master === 80 && !(await snap()).quick.active.includes(b.id), String((await snap()).master));
  await act("master", { level: 100 }); await act("quick_clear", { id: b.id }); await closeModals(); }

// -- the timeline: the light along the song -----------------------------------
console.log("Position");
{ const made = await act("add_heads", { query: "Moving Head Spot", qty: 2 });
  const mv = made.heads; await act("select_heads", { heads: mv }); await act("set_intensity", { level: 100 });
  await p.evaluate(() => import("/app/shell/workspaces.js").then((m) => m.usePage("program"))); await p.click('#prog-tabs [data-tab="position"]');
  await p.locator('.aim-head [data-k="room"]').click().catch(() => {});
  await p.locator(".ar-note").waitFor({ state: "hidden", timeout: 30000 }).catch(() => {});
  const at = async () => { const v = (await snap()).programmer.values || {}; return mv.map((n) => [v[n] && v[n].pan, v[n] && v[n].tilt]); };
  const bx = await p.locator(".ar-pic").boundingBox();
  check("your room is there to point on", bx.width > 200 && await p.evaluate(() => { const c = document.querySelector(".ar-pic"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let hi = 0; for (let i = 0; i < d.length; i += 4000) hi = Math.max(hi, d[i]); return hi > 30; }), JSON.stringify(bx));
  await p.mouse.move(bx.x + bx.width * 0.4, bx.y + bx.height * 0.6); await p.mouse.down(); await sleep(250); await p.mouse.up(); await sleep(500);
  const one = await at();
  check("a spot pressed on it: both lights point there", one.every((v) => typeof v[0] === "number") && one[0][0] !== undefined, JSON.stringify(one));
  await p.mouse.move(bx.x + bx.width * 0.4, bx.y + bx.height * 0.6); await p.mouse.down(); await p.mouse.move(bx.x + bx.width * 0.7, bx.y + bx.height * 0.7, { steps: 8 }); await sleep(200); await p.mouse.up(); await sleep(600);
  const two = await at();
  check("...and dragged, they follow", two.every((v, i) => v[0] !== one[i][0]), JSON.stringify([one, two]));
  await p.locator(".mv-spot").first().hover(); await sleep(900);
  check("resting on a place shows it, and the lights don't move", await p.evaluate(() => import("/app/core/store.js").then((m) => !!m.state.peek)) && JSON.stringify(await at()) === JSON.stringify(two));
  await p.locator(".mv-spot").first().click(); await sleep(500);
  check("...pressed, they go there", JSON.stringify(await at()) !== JSON.stringify(two));
  await p.locator('.aim-head [data-k="hand"]').click(); await sleep(400);
  const pd = await p.locator("#pad").boundingBox(); await p.mouse.click(pd.x + pd.width * 0.7, pd.y + pd.height * 0.4); await sleep(500);
  const three = await at();
  check("pan and tilt: a press puts both lights at the same place of their travel", Math.abs(three[0][0] - three[1][0]) < 2, JSON.stringify(three));
  await p.locator('.ph-ax[data-axis="tilt"] .btn').last().click(); await sleep(400);
  const four = await at();
  check("...an arrow moves them a step", four[0][1] > three[0][1] && four[0][0] === three[0][0], JSON.stringify([three, four]));
  await p.locator('.aim-head [data-k="room"]').click();
  await act("clear_programmer"); await act("clear_selection");
}
console.log("Timeline");
{ const tr = (await act("timeline_track", { kind: "cue", playback: 1 })).id;
  await act("timeline_set", { length: 30 });
  await act("timeline_clip", { track: tr, t: 0, cue: 1 }); await act("timeline_clip", { track: tr, t: 15, cue: 2 });
  await p.evaluate(() => import("/app/shell/workspaces.js").then((m) => m.usePage("timeline"))); await sleep(2200);
  const lit = await p.evaluate(() => { const c = document.querySelector(".tl-light"); if (!c) return 0; const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 200) n++; return n / (d.length / 4); });
  check("the light along the song is drawn", lit > 0.1, String(lit));
  check("...the whole song is in sight, each cue as long as it stands", await p.evaluate(() => { const s = document.querySelector("#tl-scroll"), w = [...document.querySelectorAll(".tl-clip.cue")].map((x) => x.offsetWidth); return s.scrollWidth <= s.clientWidth + 1 && w.length === 2 && Math.abs(w[0] - w[1]) < 6; }), "");
  const bx = await p.locator(".light-lane").boundingBox(), before = await fetch(BASE + "api/console").then((r) => r.json()).then((s) => JSON.stringify([s.programmer, s.playbacks.map((x) => x.active)]));
  await p.mouse.move(bx.x + bx.width * 0.7, bx.y + 20); await sleep(900);
  const peek = await p.evaluate(() => import("/app/core/store.js").then((m) => m.state.peek && m.state.peek.name));
  check("...resting on it shows that moment on the picture of the rig, and the lights don't change", /^0:2\d$/.test(peek || "")
    && before === await fetch(BASE + "api/console").then((r) => r.json()).then((s) => JSON.stringify([s.programmer, s.playbacks.map((x) => x.active)])), String(peek));
  await p.mouse.move(5, 5); await act("timeline_track", { id: tr, remove: true }); }

// -- Check the show: the Checklist finds what is wrong, each with its key ------
console.log("Check the show");
await p.evaluate(() => import("/app/shell/showcheck.js").then((m) => m.openShowCheck())); await sleep(1500);
const found = await p.locator("#ck-found").innerText().catch(() => "");
check("Check the show opens the Checklist with what the desk found", /to put right/i.test(found) && !/DMX_HOST|\(s\)|playback/i.test(found), found.slice(0, 200));
const noKey = await p.locator("#ck-found .ck-items > .ck-item:not(.info)").evaluateAll((els) => els.filter((x) => !x.querySelector(".btn")).map((x) => x.innerText.split("\n")[0]));
check("...each with a key that puts it right", !noKey.length, noKey.join(" | "));
await p.evaluate(() => import("/app/shell/workspaces.js").then((m) => m.usePage("program"))); await sleep(400);

// -- the problems list: click one to see it in full, with its fix --------------
console.log("Problems");
await p.evaluate(() => import("/app/core/api.js").then((m) => m.noteError("/api/console/autoshow: Designing a whole show needs the AI: Settings -> AI (a key, or the offline AI)")));
await sleep(300);
await p.locator("#err-btn").click(); await sleep(300);
await p.locator(".menu button, .menu .menu-item").filter({ hasText: "The AI isn't set up" }).first().click(); await sleep(500);
const m = await p.locator(".modal").last().innerText();
check("a problem opens in full, in words, with the fix", /AI isn't set up/.test(m) && /Set up the AI/.test(m), m.slice(0, 200));
await closeModals();

// -- What the AI has learned -----------------------------------------------------
console.log("What the AI has learned");
await p.evaluate(() => import("/app/copilot/ailearning.js").then((m) => m.openLearning())); await sleep(1000);
await p.locator(".ai-learn input.input").fill("warm white for speeches");
await p.locator(".ai-learn-tell button", { hasText: "Remember" }).click(); await sleep(800);
check("a note typed in is kept and shown", /warm white for speeches/.test(await p.locator(".ai-learn").innerText()), "");
check("...for every show, and this one has no name yet: only this show can't be picked", (await p.locator(".ai-learn-box option").nth(1).isDisabled()) && /In every show/.test(await p.locator(".ai-learn-all").innerText()), "");
await p.locator(".modal label.check", { hasText: "Learn from what I do" }).locator("input").uncheck(); await sleep(600);
check("Learn from what I do, switched off, reaches the desk", (await post("api/console/assistant", { learning: true })).paused === true, "");
await p.locator(".ai-learn-row button", { hasText: "Forget" }).first().click(); await sleep(600);
check("Forget takes the note away", !(await post("api/console/assistant", { learning: true })).notes.length, "");
await p.locator("#toasts .btn", { hasText: "Undo" }).first().click(); await sleep(600);
check("...and Undo in the notice, clicked with the mouse, brings it back", (await post("api/console/assistant", { learning: true })).notes.length === 1, "");
await post("api/console/assistant", { learning: true, op: "forget_all" });
await closeModals();

// -- Settings: strobe safety; the update check ---------------------------------
console.log("Settings");
await p.evaluate(() => import("/app/shell/settings.js").then((m) => m.openSettingsAt("safety"))); await sleep(1200);
const strobe = p.locator("label.check", { hasText: "At most 3 flashes a second" }).locator("input");
check("the strobe safety switch is there", (await strobe.count()) === 1, "");
if (await strobe.count()) {
  await strobe.check(); await sleep(800);
  check("...and on, the desk caps every strobe at 3 a second", +((await snap()).strobe_cap || 0) === 3, "");
}
const offer = p.locator("label.check", { hasText: "Offer to lock when I go live" }).locator("input");
await offer.setChecked(false);
check("the offer to lock when going live is switched here, not in the padlock's panel", (await p.evaluate(() => localStorage.getItem("haze.noLockAsk"))) === "1", "");
await closeModals();
{ // every page fits its window, also on the smallest screen the desk is made for
  const was = p.viewportSize(), long = [];
  for (const [width, height] of [[1280, 720], [1440, 900]]) {
    await p.setViewportSize({ width, height });
    for (const k of ["look", "screen", "safety", "backup", "ai"]) {
      await p.evaluate((x) => import("/app/shell/settings.js").then((m) => m.openSettings(x)), k); await sleep(500);
      const [a, b] = await p.locator(".settings > .set-pane").evaluate((e) => [e.scrollHeight, e.clientHeight]);
      if (a > b + 1) long.push(`${k} at ${width}x${height}: ${a}/${b}`);
      await closeModals();
    }
  }
  await p.setViewportSize(was);
  check("no page of Settings needs scrolling, at 1280x720 and at 1440x900", !long.length, long.join(", "));
}

// -- the tempo, a button's speed and the lock: panels under their keys ----------
console.log("The tempo's, the speed's and the lock's panels");
{
  const page0 = await p.evaluate(() => document.body.dataset.page);
  const pop = p.locator(".pop"), tempoNow = async () => (await snap()).tempo;
  await p.click("#tempo-more"); await sleep(300);
  await pop.locator(".tp-bpm input").fill("128"); await p.keyboard.press("Enter"); await sleep(600);
  check("the BPM is typed where it stands", Math.round((await tempoNow()).bpm) === 128, JSON.stringify(await tempoNow()));
  await pop.locator("button", { hasText: "Half" }).click(); await sleep(500);
  const half = Math.round((await tempoNow()).bpm);
  await pop.locator("button", { hasText: "Double" }).click(); await sleep(500);
  check("Half and Double, and the panel stays open between them", half === 64 && Math.round((await tempoNow()).bpm) === 128 && await pop.isVisible(), `${half}`);
  await pop.locator('.tp-speed [data-v="0.5"]').click(); await sleep(600);
  const slow = await snap();
  check("the speed of every effect by one press; it no longer follows the tempo, and the panel says so", slow.speed_master === 0.5 && !slow.tempo.follow
    && !(await pop.locator(".tp-speed input[type=checkbox]").isChecked()) && (await pop.locator(".tp-pct input").inputValue()) === "50", `${slow.speed_master}`);
  await pop.locator(".tp-speed input[type=checkbox]").check(); await sleep(600);
  check("...and with the switch on, the tempo sets it again", Math.abs((await snap()).speed_master - 128 / 120) < 0.02, `${(await snap()).speed_master}`);
  await p.keyboard.press("Escape"); await sleep(200);
  check("Esc closes it", !(await pop.count()), "");
  await act("tempo_set", { bpm: 120 });

  const first = ((await snap()).quick.buttons || []).find((x) => (x.page || 1) === 1 && x.slot === 1);
  await act("quick_set", { page: 1, slot: 1, button: { kind: "fx", fx: "rainbow", mode: "latch", label: "Wave" } });
  await p.click('#nav [data-page="play"]'); await sleep(700);
  const tile = p.locator(".qbtn:visible", { hasText: "Wave" }).first(), id = await tile.getAttribute("data-id");
  const mine = async () => (await snap()).quick.buttons.find((x) => x.id === id);
  await tile.click({ button: "right" }); await sleep(300);
  await pop.locator('[data-v="2"]').click(); await sleep(500);
  await pop.locator("input[type=checkbox]").check(); await sleep(500);
  check("a button's speed and Keeps its own speed, in one opening", (await mine()).rate === 2 && (await mine()).free === true, JSON.stringify(await mine()));
  await p.keyboard.press("Escape");
  await act("quick_set", first ? { page: 1, slot: 1, button: first } : { page: 1, slot: 1, clear: true });

  const lock = async () => (await act("status")).lock;
  await p.click("#lock-btn"); await sleep(300);
  await pop.locator('[data-k="locked"]').click(); await sleep(600);
  check("Locked by one press in the padlock's panel", (await lock()) === "locked" && !(await pop.count()), (await lock()));
  await p.click("#lock-btn"); await sleep(300);
  await pop.locator('[data-k="design"]').click(); await sleep(600);
  check("...and open again", (await lock()) === "design", (await lock()));
  await act("set_lock", { state: "operate", password: "door" }); await sleep(500);
  await p.click("#lock-btn"); await sleep(300);
  check("with a password, what is looser says it asks for it", /asks for the password/.test(await pop.locator('[data-k="design"]').innerText()), "");
  await pop.locator('[data-k="design"]').click(); await sleep(400);
  await p.locator(".modal input").last().fill("door"); await p.keyboard.press("Enter"); await sleep(700);
  check("...and does", (await lock()) === "design", (await lock()));
  await p.click(`#nav [data-page="${page0}"]`); await sleep(500);
}
check("a newer Haze shows by the name", /Haze 9\.9\.0 is out/.test(await p.locator(".update-pill").innerText().catch(() => "")), "");

// -- talking with the copilot (Google's side stood in for) ----------------------
console.log("Talking with the copilot");
await p.evaluate(() => import("/app/copilot/copilot.js").then((m) => m.openCopilot())); await sleep(300);
check("with no AI the box says so, and what it can still do", /No AI: short requests only/.test(await p.locator("#ai-status").innerText()), "");
await p.route("**/api/console/assistant", async (route) => {
  const b = JSON.parse(route.request().postData() || "{}");
  if (b.live_voice) return route.fulfill({ json: { ok: true, ws: "wss://stand-in.invalid/live", setup: { setup: { model: "models/x" } } } });
  if (b.session === "voice") return route.fulfill({ json: { ok: true, reply: "Amber on the VIP.", steps: [{ action: "set_colour", ok: true, summary: "Colour amber on 4 head(s)" }] } });
  return route.continue();
});
await p.evaluate(() => {
  window.__sent = [];
  // the microphone: a quiet tone; Google: a stand-in that hears, asks the desk, answers
  navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(); const o = c.createOscillator(); const d = c.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; };
  window.WebSocket = class {
    constructor(url) { this.url = url; this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 50); }
    send(x) {
      const m = JSON.parse(x); window.__sent.push(Object.keys(m)[0]);
      const say = (o) => setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify(o) }), 30);
      if (m.setup) {
        say({ setupComplete: {} });
        say({ serverContent: { inputTranscription: { text: "warm on the VIP please" } } });
        say({ toolCall: { functionCalls: [{ id: "c1", name: "do_on_desk", args: { request: "warm on the VIP please" } }] } });
      }
      if (m.toolResponse) { say({ serverContent: { outputTranscription: { text: "Done - amber on the VIP." } } }); say({ serverContent: { turnComplete: true } }); }
    }
    close() { this.readyState = 3; }
  };
  return import("/app/core/store.js").then((s) => { if (s.state.status) { s.state.status.llm_configured = true; s.state.status.ai = { ...(s.state.status.ai || {}), mode: "online" }; } s.emit("snapshot", s.state.snap); });
});
await p.evaluate(() => import("/app/copilot/copilot.js").then((m) => m.openCopilot()));
await p.locator("#ai-mic").click(); await sleep(2700);
const log = await p.locator("#ai-log").innerText();
const sent = await p.evaluate(() => window.__sent);
check("a talk: what you said, what the desk did, and its answer show in the conversation",
  /warm on the VIP please/.test(log) && /Colour amber on 4 lights/.test(log) && /Done - amber on the VIP/.test(log), log.slice(-300));
check("...the voice got the desk's answer back, and the microphone is going out",
  sent.includes("toolResponse") && sent.includes("realtimeInput"), sent.join(","));
check("...a line over the box says it is listening, with End", /End/.test(await p.locator("#ai-talking").innerText()), "");
await p.locator("#ai-mic").click(); await sleep(500);
check("...and the microphone tapped again ends it", !(await p.locator("#ai-talking").isVisible()) && !(await p.locator("#ai-mic").evaluate((x) => x.classList.contains("on"))), "");
await p.unroute("**/api/console/assistant");

// -- a sparkle machine: its own Sparks section, its heights by name, a shot at the one picked --
console.log("Sparkle machine");
await p.evaluate(() => import("/app/copilot/copilot.js").then((m) => m.closeCopilot())); await closeModals();
const ins = await post("api/fixtures/library/install", { src: "ofl", key: "showven/sparkular.json" });
const sp = (await act("add_heads", { fixture_id: ins.fixture.id, qty: 1 })).heads[0];
await act("select_heads", { heads: [sp] }); await sleep(1200);
await p.locator('[data-tab="sfx"]:visible').first().click(); await sleep(800);
const pane = await p.locator("#sfx-pane").innerText();
check("it has its own Sparks section with Height 1 to Height 10 (not 'Height' ten times)",
  /\bSparks\b/.test(pane) && /Height 1\b/.test(pane) && /Height 10/.test(pane) && !/CO2 \/ flames/.test(pane), pane.slice(0, 200));
await act("fx_arm", { state: true }); await sleep(600);
await p.locator("#sfx-pane .fx-shots:not(.fx-limit) .chip", { hasText: /^Height 10$/ }).click();
await p.locator("#sfx-pane .chip", { hasText: /^3 s$/ }).click(); await sleep(400);
const rep = await fetch(BASE + "api/console/channels?heads=" + sp).then((r) => r.json());
const fountain = (((rep.heads || [])[0] || {}).channels || []).find((c) => c.role === "fx_fire") || {};
check("a quick shot after picking Height 10 fires at Height 10 (232-255), not the lowest", fountain.value >= 232, JSON.stringify(fountain));
await act("fx_kill");
// a cold spark machine from its manual's chart: the programmer shows it channel by channel
const chart3 = "CH1 0-255 0-99: Preheating Off\n100-255: Preheating On\nCH2 0-255 0-50: Stop Spraying Effect\n51-180: Low-Level Spraying\n181-255: High-Level Spraying\nCH3 0-255 0-99: No Function\n100-255: Remove Preheating Consumables";
const rd = await post("api/fixtures/from_manual", { text: chart3, manufacturer: "Behave", model: "Spark 3ch", offline: true });
const sv = await post("api/fixtures/from_manual/save", { draft: rd.draft });
const sp3 = (await act("add_heads", { fixture_id: sv.fixture.id, qty: 1 })).heads[0];
await act("select_heads", { heads: [sp3] }); await act("fx_arm", { state: true }); await sleep(1500);
await p.locator('[data-tab="sfx"]:visible').first().click(); await sleep(800);
const pane3 = await p.locator("#sfx-pane").innerText();
check("a spark machine read from its manual shows each channel by its own name and state",
  /CH1\s*Preheating\s*On - kept on by the desk/.test(pane3) && /CH2\s*Spraying\s*Stopped/.test(pane3) && /CH3\s*Remove Preheating Consumables\s*Off - maintenance only/.test(pane3), pane3.slice(0, 300));
check("...its spray heights are Low-Level / High-Level, and the cleaning channel is no show control",
  (await p.locator("#sfx-pane .fx-shots:not(.fx-limit) .chip", { hasText: /^Low-Level$/ }).count()) === 1 && !/\nSetting\n/.test(pane3), "");
check("...the heater has its own switch, and the armed bar doesn't talk about lasers",
  (await p.locator("#sfx-pane .fx-chan button", { hasText: "Heater off" }).count()) === 1 && /nothing fires until you fire it/.test(pane3) && !/laser/i.test(pane3.split("\n")[0]), "");
// a low ceiling: Never higher than Low-Level - then even a High shot sprays low
await p.locator("#sfx-pane .fx-limit .chip", { hasText: /^Low-Level$/ }).click(); await sleep(900);
const highChip = p.locator("#sfx-pane .fx-shots:not(.fx-limit) .chip", { hasText: /^High-Level$/ });
await act("fx_fire", { heads: [sp3], height: 100, owner: "behave" }); await sleep(300);
const rep3 = await fetch(BASE + "api/console/channels?heads=" + sp3).then((r) => r.json());
const spray = ((((rep3.heads || [])[0] || {}).channels || []).find((c) => c.role === "fx_fire") || {}).value;
check("Never higher than Low-Level: the High chip can't be picked, and even a High shot sprays low (51-180)",
  (await highChip.isDisabled()) && spray >= 51 && spray <= 180, `${spray}`);
await act("fx_fire", { heads: [sp3], down: false, owner: "behave" });
await act("fx_kill");

// -- how do I...?  answered from the guide (no AI key here), nothing changed --
console.log("How do I...?");
const rigBefore = JSON.stringify(((await snap()).patch || []).map((x) => [x.head_no, x.x, x.y, x.z]));
await p.evaluate(() => import("/app/copilot/copilot.js").then((m) => m.openCopilot())); await sleep(600);
await p.locator("#ai-text").fill("help me align the lights");
await p.locator("#ai-send").click(); await sleep(1500);
const card = p.locator(".guide-card").last();
const ans = await card.innerText().catch(() => "");
check("'help me align the lights' gets a card: the topic, where it is, and numbered steps",
  /Matching the real room/.test(ans) && (await card.locator(".gc-where .gc-ui", { hasText: "Match…" }).count()) === 1
  && (await card.locator(".gc-step").count()) >= 5 && !/\*\*/.test(ans), ans.slice(0, 200));
check("...the first 4 steps show, the rest behind 'Show all'", (await card.locator(".gc-step:visible").count()) === 4
  && (await card.locator(".gc-more").count()) === 1, "");
await card.locator(".gc-more").click();
await card.locator(".gc-tick input").first().check(); await card.locator(".gc-tick input").nth(1).check();
check("...steps tick off and the bar shows how far you are", /2 of 5 done/.test(await card.locator(".gc-count").innerText()), "");
await p.click('#nav [data-page="room"]'); await sleep(800);
await card.locator(".gc-where .gc-ui", { hasText: "Match…" }).click(); await sleep(300);
check("...tapping a button name lights that button up on the screen",
  (await p.locator("button.gc-pulse", { hasText: "Match…" }).count()) >= 1, "");
check("...and nothing on the rig changed", JSON.stringify(((await snap()).patch || []).map((x) => [x.head_no, x.x, x.y, x.z])) === rigBefore, "");
// -- help wherever you are ------------------------------------------------------
console.log("Help: the card's buttons, the coach, search, What's this?, hints, undo history");
check("the card has Open it for me and Show me step by step",
  (await card.locator("button", { hasText: "Open it for me" }).count()) === 1 && (await card.locator("button", { hasText: "Show me step by step" }).count()) === 1, "");
check("...a lighting word in it has its meaning on hover", (await card.locator("abbr.gc-term").count()) >= 1,
  await card.locator("abbr.gc-term").count());
await card.locator("button", { hasText: "Show me step by step" }).click(); await sleep(500);
const coachTxt = await p.locator(".coach").innerText().catch(() => "");
check("the coach shows step 1 of 5 and lights the button it names on the screen",
  /step 1 of 5/i.test(coachTxt) && (await p.locator(".coach-lit").count()) === 1, coachTxt.slice(0, 120));
await p.locator(".coach button", { hasText: "Next" }).click(); await sleep(300);
check("...Next goes to step 2", /step 2 of 5/i.test(await p.locator(".coach").innerText()), "");
await p.keyboard.press("Escape"); await sleep(300);
check("...Esc stops it, and nothing stays lit", (await p.locator(".coach").count()) === 0 && (await p.locator(".coach-lit").count()) === 0, "");
await card.locator("button", { hasText: "Open it for me" }).click(); await sleep(1200);
check("Open it for me opens the Match window", (await p.locator(".mr").count()) === 1, "");
await closeModals();
await p.evaluate(() => import("/app/copilot/copilot.js").then((m) => m.closeCopilot())); await sleep(300);
const cmd = async (text) => {
  await p.evaluate((t) => import("/app/shell/cmdbar.js").then((m) => m.openCmdbar(t)), text); await sleep(500);
  const r = await p.locator("#cmd-results").innerText().catch(() => "");
  await p.keyboard.press("Escape"); await sleep(200);
  return r;
};
check("the command bar finds a guide topic ('strobe safety')", /How to: Strobe safety/.test(await cmd("strobe safety")), "");
check("...a lighting word ('gobo')", /What is .gobo.\?/.test(await cmd("gobo")), "");
check("...and a button on the screen now ('arrange')", /Show me: Arrange/.test(await cmd("arrange")), await p.locator(".cmdbar, .modal").last().innerText().catch(() => ""));
await p.evaluate(() => import("/app/shell/helpmode.js").then((m) => m.whatsThis())); await sleep(300);
await p.getByRole("button", { name: "Arrange in the 3D", exact: true }).first().click(); await sleep(1200);
const wt = await p.locator(".modal .guide-card").innerText().catch(() => "");
check("What's this? then a click on 'Arrange in the 3D' opens its card (and doesn't arrange)", /Arrange/.test(wt), wt.slice(0, 120));
await closeModals();
await p.evaluate(() => import("/app/shell/helpmode.js").then((m) => m.explainScreen())); await sleep(1200);
check("Explain this screen opens the card for the screen you're on", (await p.locator(".modal .guide-card").count()) === 1, "");
await closeModals();
// a hint when it looks stuck: blackout on with lights up
await act("select_heads", { heads: [5, 6] }); await act("set_intensity", { level: 80 }); await act("blackout", { state: 1 });
await sleep(8500);
const hint = await p.locator('.hintbar[data-key^="stuck-"]').first().innerText({ timeout: 3000 }).catch(() => "");
check("lights up under a blackout: a hint says so, with Release blackout", /Blackout is on/.test(hint), hint);
if (hint) await p.locator('.hintbar[data-key^="stuck-"] button', { hasText: "Release blackout" }).click();
await sleep(600);
check("...and its button fixes it", (await snap()).blackout === false, "");
await act("clear_programmer");
// the undo history in words
await act("select_heads", { heads: [5] }); await act("set_colour", { hex: "#ff0000" }); await act("set_intensity", { level: 40 });
await sleep(800);
await p.locator("#undo-more").click(); await sleep(300);
const um = await p.locator(".pop").innerText().catch(() => "");
check("the Undo history lists the last changes in words", /Go back/.test(um) && /Level · 1 light/.test(um) && /Colour · 1 light/.test(um), um.slice(0, 160));
const depth0 = (await snap()).undo.depth;
await p.locator(".un-list button", { hasText: "Colour" }).first().hover();
check("...resting on one lights all that would go with it, and says how many", await p.evaluate(() => { const l = [...document.querySelectorAll(".un-list button")], n = l.filter((b) => b.classList.contains("on")).length; return n > 0 && l[n - 1].matches(":hover") && (n === 1 || document.querySelector(".un-foot").textContent.includes(String(n))); }));
await p.locator(".un-list button", { hasText: "Colour" }).first().click(); await sleep(800);
check("...and undoes back to the one picked", (await snap()).undo.depth === depth0 - 2, `${depth0} -> ${(await snap()).undo.depth}`);
await act("clear_programmer");
// a question the guide can't answer is kept (on this computer)
await fetch(BASE + "api/howto?q=" + encodeURIComponent("how do I connect to spotify"));
const un = await fetch(BASE + "api/howto?unanswered=1").then((r) => r.json());
check("a question the guide couldn't answer is kept for filling the guide in", (un.unanswered || []).some((r) => /spotify/.test(r.q)), "");

// -- Effects: made one way, whatever they change; Spread; Saved -----------------
console.log("Effects, Spread and Saved");
{
  const prog = async (t) => { await p.evaluate(() => import("/app/shell/workspaces.js").then((m) => m.usePage("program"))); await p.click(`#prog-tabs [data-tab="${t}"]`); await sleep(700); };
  const mine = async () => ((await snap()).fx || []).filter((f) => (f.from || "programmer") === "programmer");
  const across = async (sel, share) => { const g = await p.locator(sel).first().boundingBox(); await p.mouse.move(g.x + 3, g.y + g.height / 2); await p.mouse.down(); await p.mouse.move(g.x + g.width * share, g.y + g.height / 2, { steps: 8 }); await p.mouse.up(); await sleep(500); };
  await closeModals(); await act("stop_fx"); await act("clear_programmer"); await act("select_all"); await prog("fx");
  await p.click('.fx-card[data-fx="rainbow"]'); await sleep(700);
  let fx = await mine();
  check("a tap on a tile starts it, and its knobs are beside it", fx.length === 1 && fx[0].lib === "rainbow" && await p.locator("#fx-params .sgraph").isVisible(), JSON.stringify(fx));
  await across("#fx-params .sgraph", 0.5);
  await p.selectOption("#fx-params .fx-beats", "4"); await sleep(400);
  fx = await mine();
  check("a drag across the lights spreads it one wave, and it locks to the bar", fx[0].params.spread === 360 && fx[0].params.beats === 4, JSON.stringify(fx[0].params));
  await p.click('.fx-card[data-fx="breathe"]'); await sleep(600);
  await p.locator("#fx-running .fx-run-n", { hasText: "Rainbow" }).click(); await sleep(400);
  await p.click('.fx-card[data-fx="alternate"]'); await sleep(700);
  fx = await mine();
  check("another shape of the same thing takes over, at its beat and spread; the rest plays on", fx.map((f) => f.lib).join() === "breathe,alternate" && fx[1].params.beats === 4 && fx[1].params.spread === 360, JSON.stringify(fx.map((f) => [f.lib, f.params])));
  await p.click("#prog-record"); await p.locator(".menu button, .menu-item", { hasText: "As an effect" }).first().click(); await sleep(300);
  await p.locator(".modal input").last().fill("Two by two"); await p.keyboard.press("Enter"); await sleep(600);
  await act("stop_fx"); await prog("desk");
  await p.locator(".fx-saved", { hasText: "Two by two" }).locator(".look-play").click(); await sleep(600);
  fx = await mine();
  check("saved by name, it plays from Saved as it was", fx.length === 1 && fx[0].lib === "alternate" && fx[0].params.beats === 4, JSON.stringify(fx));
  const saved = (await snap()).moves.find((m) => m.name === "Two by two");
  await act("quick_set", { page: 21, slot: 1, button: { kind: "move", move: saved.id, label: "TwoTwo", target: { all: true } } }); await sleep(500);
  await p.locator(".fx-saved", { hasText: "Two by two" }).locator(".look-more").click(); await sleep(200);
  await p.getByText("Where is this used?", { exact: true }).click(); await sleep(500);
  check("Where is this used? names the button that plays it", /TwoTwo/.test(await p.locator(".modal .wu-row").first().innerText().catch(() => "")), "");
  await p.locator(".wu-row").first().click(); await sleep(700);
  check("...and a tap goes there", await p.locator("#qb-grid", { hasText: "TwoTwo" }).isVisible(), "");
  await act("quick_set", { page: 21, slot: 1, clear: true }); await act("move_delete", { id: saved.id }); await act("stop_fx");
  await act("select_all"); await act("set_intensity", { level: 100 }); await prog("colour");
  const levels = async () => { const v = (await snap()).programmer.values; return Object.values(v).map((r) => r.dimmer).filter((x) => x !== undefined); };
  await p.click(".pv-spread"); await sleep(200);
  await across('.pv[data-attr="level"]', 0.9);
  const spread = await levels();
  check("Spread: a drag on Level opens it out over the lights", new Set(spread).size > 3 && Math.max(...spread) === 100, JSON.stringify(spread));
  await p.locator(".pv-tools button", { hasText: "No spread" }).click(); await sleep(400);
  check("...and No spread puts them back", new Set(await levels()).size === 1, JSON.stringify(await levels()));
  await p.click(".pv-spread"); await act("clear_programmer"); await act("clear_selection");
}

// -- Runs by itself: one page, one Stop --------------------------------------
console.log("Runs by itself");
{
  await closeModals(); await act("by_itself");
  await act("select_all");
  for (const hex of ["#ff0000", "#00ff00", "#0000ff"]) { await act("set_colour", { hex }); await act("set_intensity", { level: 100 }); await act("record_cue", { playback: 5, name: "AP " + hex }); }
  await act("clear_programmer"); await act("clear_selection");
  await p.click('#nav [data-page="auto"]'); await sleep(700);
  check("with nothing running it says so, and there is no Stop", /Nothing runs by itself/.test(await p.locator(".ra-now").innerText()), "");
  await p.locator("#ra-autopilot select").selectOption("5"); await sleep(500);
  await p.locator("#ra-autopilot header button").click(); await sleep(700);
  check("the autopilot starts from its list, its looks shown calm to big", (await snap()).autopilot.running === "looks" && await p.locator(".ap-tier .ap-look").count() === 3, JSON.stringify((await snap()).autopilot));
  await p.locator(".ap-tier .ap-look").last().click(); await sleep(600);
  check("a tap on a look plays it", (await snap()).playbacks.find((x) => x.n === 5).active === true && await p.locator(".ap-tier .ap-look.on").count() === 1, "");
  await p.locator("#ra-clock button", { hasText: "Add a time" }).click(); await sleep(200);
  await p.locator("#ra-clock input[type=time]").fill("03:00"); await p.locator("#ra-clock select").first().selectOption("blackout");
  await p.locator("#ra-clock button", { hasText: /^Add$/ }).click(); await sleep(700);
  check("a time added shows on the night's line and in the list", await p.locator(".sched-mark").count() === 1 && /Blackout/.test(await p.locator(".sched-row").innerText()), "");
  await p.click('#nav [data-page="program"]'); await sleep(400);
  await p.click("#op-pill"); await sleep(200); await p.getByText("Stop: I've got the lights").click(); await sleep(700);
  let bi = (await snap()).by_itself;
  check("the one Stop, from any page: the autopilot and the clock both stop", bi.on.length === 0 && bi.stopped.join() === "autopilot,clock" && !await p.locator("#op-pill").isVisible(), JSON.stringify(bi));
  await p.click('#nav [data-page="auto"]'); await sleep(500); await p.locator(".ra-stop").click(); await sleep(700);
  bi = (await snap()).by_itself;
  check("Start again brings both back", bi.on.join() === "autopilot,clock", JSON.stringify(bi));
  await act("by_itself"); for (const x of (await snap()).schedule.entries) await act("schedule", { remove: x.id });
  await act("playback_release_all"); await act("blackout", { state: 0 });
}

// -- The button editor: buttons of every kind, from before there was one Look ---
console.log("The button editor");
{
  const T = { all: true };
  const old = [
    { kind: "flash", label: "F", level: 80, colour: "#ff0000", fade_in: 0.5, target: T }, { kind: "strobe", label: "S", hz: 7, follow_fader: true, target: { all: true, split: "odd" } },
    { kind: "colour", label: "C", colour: "#0033ff", exclusive: "colours", target: T }, { kind: "kill", label: "K", fade_out: 1, target: T },
    { kind: "fx", label: "E", fx: "circle", params: { size: 40, arc: 180 }, order: "reverse", offset: { pan: 20 }, target: T },
    { kind: "custom", label: "D", dim: 25, mode: "latch", target: T }, { kind: "custom", label: "M", level: 90, dim: 95, colour: "#00ff40", hz: 5, mode: "latch", fx_list: [{ name: "rainbow", params: { speed: 2 } }], target: T },
    { kind: "custom", label: "V", values: { 1: { red: 200 } }, mode: "latch", hold: true, keeps: "Colour", target: T }, { kind: "preset", label: "P", preset: 3 },
    { kind: "blackout", label: "B" }, { kind: "fxkill", label: "X" }, { kind: "estop", label: "Z" }, { kind: "go", label: "G", playback: 2, cue: 3 }, { kind: "release", label: "R", playback: 2 },
    { kind: "cuelist", label: "Q", playback: 1 }, { kind: "folder", label: "O", to_page: 3 }, { kind: "label", label: "H", sits: "side" }, { kind: "fog", label: "Y", level: 40, seconds: 3 },
    { kind: "arm", label: "A" }, { kind: "tempo", label: "T" }, { kind: "fader", label: "N", control: { what: "speed" } }, { kind: "xy", label: "J", target: T },
  ];
  for (let i = 0; i < old.length; i++) await act("quick_set", { page: 20, slot: i + 1, button: old[i] });
  await p.evaluate(() => import("/app/shell/workspaces.js").then((m) => m.usePage("buttons")));
  await p.evaluate(() => import("/app/buttons/quickbuttons.js").then((m) => m.setPage(20))); await sleep(500);
  const mine = async () => (await snap()).quick.buttons.filter((x) => x.page === 20).map(({ pic, ...b }) => JSON.stringify(b, Object.keys(b).sort()) + JSON.stringify([b.target, b.params, b.fx_list, b.values, b.offset, b.control]));
  const before = await mine();
  for (let i = 1; i <= old.length; i++) {
    await p.locator(`#qb-grid [data-slot="${i}"]`).click(); await sleep(120);
    await p.locator("button.primary", { hasText: "Save" }).last().click(); await sleep(160);
  }
  const after = await mine();
  const off = before.filter((x, i) => x !== after[i]);
  check("a button of every kind, opened and saved, stays exactly what it was", before.length === old.length && !off.length, `${off[0]} -> ${after[before.indexOf(off[0])]}`);
  await p.locator(`#qb-grid [data-slot="${old.length + 1}"]`).click(); await sleep(300);
  await p.locator(".qb-inspector button", { hasText: "Set one up myself" }).click(); await sleep(300);
  check("a new button: ten kinds, Look first", (await p.locator(".qe-kind-opt").count()) === 10 && /^Look/.test(await p.locator(".qe-kind-opt").first().innerText()), "");
  await p.locator(".qe-kind-opt").first().click(); await sleep(150);
  await p.locator(".qe-seg button", { hasText: "Leave it" }).first().click();
  await p.locator('.qe-sw[title="#ff0000"]').first().click();
  await p.locator("select[aria-label='Add an effect']").selectOption({ label: "Circle" }); await sleep(150);
  await p.locator("button.primary", { hasText: "Save" }).last().click(); await sleep(400);
  const made = (await snap()).quick.buttons.find((x) => x.page === 20 && x.slot === old.length + 1) || {};
  check("a red circle from three taps, named by what it does, with its picture", made.label === "Red Circle" && made.colour === "#ff0000" && made.mode === "latch"
    && (made.fx_list || [])[0].name === "circle" && (made.pic || {}).lights.every((x) => x === "#ff0000"), JSON.stringify(made));
  await p.evaluate(() => import("/app/buttons/quickbuttons.js").then((m) => m.setPage(1)));
}

// -- Build a fixture yourself: no library file, no manual ----------------------
console.log("Build a fixture yourself");
await closeModals();
await p.evaluate(() => import("/app/shell/dialogs.js").then((m) => m.openAddDialog())); await sleep(800);
await p.locator(".modal button", { hasText: "Can't find it?" }).click(); await sleep(200);
await p.locator(".menu button", { hasText: "Build it yourself" }).click(); await sleep(500);
const bm = p.locator(".modal").last();
await bm.locator('input[placeholder^="e.g. Generic"]').fill("Behave");
await bm.locator('input[placeholder^="e.g. 7x10W"]').fill("Hand PAR");
await bm.locator("select").first().selectOption("rgbw"); await sleep(300);
await bm.locator("button", { hasText: "+ Add a channel" }).click(); await sleep(200);
const rowsN = await bm.locator(".chan-table tbody tr").count();
await bm.locator(".chan-table tbody tr").last().locator("select").selectOption("strobe");
await bm.locator(".chan-table tbody tr").last().locator("textarea").fill("0-9 No strobe\n10-255 Strobe slow to fast");
await bm.locator(".chan-table tbody tr").last().locator("textarea").dispatchEvent("change");
await bm.locator(".chan-table tbody tr").last().locator("button", { hasText: "▲" }).click(); await sleep(200);
const names = await bm.locator(".chan-table tbody tr td:nth-child(2) input").evaluateAll((els) => els.map((x) => x.value));
check("starting from RGBW, a channel added, named by what it does, and moved up a place",
  rowsN === 5 && JSON.stringify(names) === JSON.stringify(["Red", "Green", "Blue", "Strobe", "White"]), JSON.stringify(names));
await bm.locator("button", { hasText: "Save to library" }).click(); await sleep(1200);
const listTxt = await p.locator(".modal").last().innerText();
check("saved, it shows in the Add list, ready to add", /Hand PAR/.test(listTxt), listTxt.slice(0, 200));
const fx = await fetch(BASE + "api/fixtures?q=" + encodeURIComponent("Behave Hand PAR")).then((r) => r.json());
const item = (fx.results || [])[0];
const added = item ? await act("add_heads", { fixture_id: item.id, qty: 1 }) : {};
const hp = ((await snap()).patch || []).find((x) => x.model === "Hand PAR");
check("...and added to the rig, it has its channels in the order typed",
  !!hp && JSON.stringify(hp.map) === JSON.stringify(["red", "green", "blue", "strobe", "white"]), JSON.stringify(hp && hp.map));
await closeModals();

// -- Light output in the 3D: from the light's own menu, corrected from a data sheet --
console.log("Light output in the 3D");
await closeModals();
await p.evaluate(() => import("/app/lights/fixtures.js").then((m) => m.rowMenu(m.atPointer({ clientX: 500, clientY: 300 }), 3)));
await sleep(400);
await p.locator(".menu button", { hasText: "Address, type and channels" }).click(); await sleep(300);
const lmItem = p.locator(".menu button", { hasText: "Light output in the 3D" });
check("a light's menu has Light output in the 3D, with its lumens", (await lmItem.count()) === 1 && /lm/.test(await lmItem.innerText()), await p.locator(".menu").innerText().catch(() => ""));
await lmItem.click(); await sleep(900);
const lmBox = p.locator(".modal").last();
const lmText = await lmBox.innerText().catch(() => "");
check("...its dialog says how bright it is and where that comes from", /lumens/.test(lmText) && /(fixture file|estimated)/.test(lmText), lmText.slice(0, 200));
await lmBox.locator("input[type=number]").first().fill("5200");
await lmBox.locator("button", { hasText: "Save" }).click(); await sleep(900);
const allNow = (await snap()).patch || [];
const model3 = (allNow.find((y) => y.head_no === 3) || {}).model;
const parOut = allNow.filter((x) => x.model === model3);
check("...saved: every light of that model is that bright in the 3D", parOut.length > 1 && parOut.every((x) => x.photo && x.photo.lm === 5200 && x.photo.lm_from === "yours"),
  JSON.stringify(parOut.map((x) => x.photo)));
// (the desk window here has no 3D: the 3D's own window gets it)
const b3 = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
const p3 = await (await b3.newContext({ viewport: { width: 900, height: 600 } })).newPage();
await p3.addInitScript(() => { try { sessionStorage.setItem("haze.venuepick", "1"); localStorage.setItem("haze.noLockAsk", "1"); } catch (e) { /* fine */ } });
await p3.goto(BASE + "?window=stage");
let got3 = null;
for (let i = 0; i < 40 && !got3; i++) {
  await sleep(500);
  got3 = await p3.evaluate(() => { const s = window.hazeStage; const f = s && s.fixtures && s.fixtures.get(3); return f && f.data.photo ? f.data.photo : null; }).catch(() => null);
}
check("...and the 3D has it", !!got3 && got3.lm === 5200, JSON.stringify(got3));

// -- Programming straight from the 3D: a ring dragged, a colour dropped --------
console.log("Programming straight from the 3D");
{
  const have = (await snap()).patch.filter((x) => (x.map || []).includes("pan") && (x.map || []).includes("tilt") && (x.map || []).includes("red")).map((x) => x.head_no);
  const mv = have.length >= 3 ? have.slice(0, 3) : (await act("add_heads", { query: "moving head wash", qty: 3 })).heads;
  await act("clear_programmer"); await act("select_heads", { heads: mv.slice(0, 2) }); await sleep(900);
  const rings = () => p3.evaluate(() => [...document.querySelectorAll(".aim-ring")].filter((e) => !e.hidden).map((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, +e.dataset.head]; }));
  // (where it points on the floor, whatever table stands in its way)
  const lands = (n) => p3.evaluate((n) => { const s = window.hazeStage, l = s.landing(s.fixtures.get(n)), d = l.at.clone().sub(l.from), at = l.from.clone().addScaledVector(d, d.y < -0.1 ? -l.from.y / d.y : 1); return [at.x, at.y, at.z]; }, n);
  // (the 3D draws in software here: give a busy computer time for the rings)
  let rr = await rings();
  for (let i = 0; i < 24 && rr.length < 2; i++) { await sleep(300); rr = await rings(); }
  check("each selected moving light has a ring where its beam lands, lit or not", rr.length === 2, JSON.stringify(rr));
  const from = [await lands(mv[0]), await lands(mv[1])];
  const [cx, cy] = rr.find((r) => r[2] === mv[0]);
  await p3.mouse.move(cx, cy); await p3.mouse.down();
  for (let i = 1; i <= 8; i++) { await p3.mouse.move(cx - i * 5, cy + i * 2); await sleep(40); }
  await p3.mouse.up(); await sleep(3000);
  const to = [await lands(mv[0]), await lands(mv[1])];
  const by = to.map((t, i) => t.map((v, k) => v - from[i][k]));
  check("a ring dragged: the lights follow, keeping their shape", by[0][0] < -0.2 && Math.abs(by[0][0] - by[1][0]) < 0.25 && Math.abs(by[0][2] - by[1][2]) < 0.25,
    JSON.stringify(by.map((x) => x.map((v) => +v.toFixed(2)))));
  await act("undo"); await sleep(300);
  check("...one drag is one Undo", !((await snap()).programmer.values || {})[mv[0]], JSON.stringify(((await snap()).programmer.values || {})[mv[0]] || null));
  const third = await p3.evaluate((n) => { const s = window.hazeStage, i = s.fixtures.get(n); i.pick.updateWorldMatrix(true, false); const v = i.holder.position.clone().setFromMatrixPosition(i.pick.matrixWorld).project(s.camera);
    const r = s.renderer.domElement.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }, mv[2]);
  const hit = await p3.evaluate(([x, y]) => window.hazeStage.headAt(x, y), third);
  const green = await p3.locator('.lc-c[aria-label="Green"]').boundingBox();
  await p3.mouse.move(green.x + 8, green.y + 8); await p3.mouse.down(); await p3.mouse.move(third[0] - 30, third[1] + 20, { steps: 5 }); await p3.mouse.move(third[0], third[1], { steps: 4 }); await sleep(150);
  await p3.mouse.up(); await sleep(700);
  const vals = (await snap()).programmer.values || {};
  check("a colour dragged off the card onto a light: that light alone takes it", hit && (vals[hit] || {}).green > 200 && !(vals[mv[0]] || {}).green, `${hit} ${JSON.stringify(vals)}`.slice(0, 200));
  await p3.locator('.lc-c[aria-label="Red"]').click(); await sleep(500);
  const v2 = (await snap()).programmer.values || {};
  check("...tapped: the selected lights take it", mv.slice(0, 2).every((n) => (v2[n] || {}).red > 200), JSON.stringify(v2).slice(0, 200));
  await act("clear_programmer"); await act("clear_selection"); await sleep(500);
  check("nothing selected: no rings, no card", (await rings()).length === 0 && !(await p3.locator("#light-card").isVisible()), "");
}

// -- The DJ dragged into a corner; the lights that point at the DJ follow ------
console.log("The DJ in a corner, and the lights that point at the DJ");
{
  const st = async () => (await snap()), booth = async () => (await st()).venue.objects.find((o) => o.kind === "dj_booth");
  if (!(await booth())) await act("venue_set", { kind: "dj" });
  const mv = (await st()).patch.filter((x) => (x.map || []).includes("pan") && (x.map || []).includes("tilt")).slice(0, 2).map((x) => x.head_no);
  const was = await booth();
  await act("select_heads", { heads: mv }); await act("aim_at", { x: was.x, y: (was.y || 0) + 1.2, z: was.z }); await act("clear_selection");
  const before = JSON.stringify((await st()).programmer.values);
  await p3.click("#arrange-btn", { timeout: 20000 }); await sleep(500); await p3.click("[data-cam=top]", { timeout: 20000 }); await sleep(1000);
  const scr = (x, z) => p3.evaluate(([x, z]) => { const s = window.hazeStage, v = s.camera.position.clone().set(x, 0, z).project(s.camera), r = s.renderer.domElement.getBoundingClientRect(); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; }, [x, z]);
  const R = await p3.evaluate(() => { const r = window.hazeStage.room; return [r.x0, r.x1, r.z0, r.z1]; });
  const a = await scr(was.x, was.z), c = await scr(R[1] - 1, R[3] - 1);
  await p3.mouse.click(a[0], a[1]); await sleep(700);
  check("the DJ booth clicked: a small plan with nine places, the one it is at lit", (await p3.locator(".dj-at button").count()) === 9 && (await p3.locator(".dj-at .on").count()) <= 1, "");
  await p3.mouse.move(a[0], a[1]); await p3.mouse.down(); await p3.mouse.move((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, { steps: 5 }); await p3.mouse.move(c[0], c[1], { steps: 6 }); await sleep(200); await p3.mouse.up(); await sleep(1200);
  const now3 = await booth();
  check("dragged into the front right corner: it looks out of the corner, all of it in the room", Math.abs(now3.rot - 135) < 1 && now3.x > was.x + 1 && now3.x < R[1] - 0.5 && now3.z < R[3] - 0.5, JSON.stringify(now3));
  check("...the maps and the 3D say the same way", Math.abs((((await st()).venue_orient.front + now3.rot + 540) % 360) - 180) < 0.5, JSON.stringify((await st()).venue_orient));
  check("...the lights that pointed at the DJ are turned to the new place, and it says so", JSON.stringify((await st()).programmer.values) !== before && /point there again/.test(await p3.locator("#toasts").innerText()), "");
  await act("undo"); await sleep(400);
  check("...one Undo: the DJ and the lights as they were", JSON.stringify(await booth()) === JSON.stringify(was) && JSON.stringify((await st()).programmer.values) === before, "");
  await p3.locator('.dj-at [aria-label="Left wall"]').click(); await sleep(700);
  check("a place tapped on the small plan: the DJ stands there", (await booth()).rot === -90, JSON.stringify(await booth()));
  await act("undo");

  // the desk's window (no 3D in it) and the 3D's own: asked from one, done in the other
  console.log("The desk and the 3D's own window");
  {
    const d = await p3.context().newPage(), bad = []; d.on("pageerror", (e) => bad.push(String(e)));
    await d.goto(BASE); await d.waitForFunction(() => import("/app/view3d/view3d.js").then((m) => m.sees3d()), null, { timeout: 20000 });
    await p3.evaluate(() => { window.stillHere = 1; });
    await d.evaluate(() => import("/app/view3d/view3d.js").then((m) => m.in3d("truss")));
    await p3.waitForFunction(() => /truss/i.test((document.querySelector("#arr-sheet") || {}).innerText || ""), null, { timeout: 15000 });
    check("Add truss on the desk opens it in the 3D window, which isn't loaded again", await p3.evaluate(() => window.stillHere === 1), "");
    const got = await d.evaluate(() => import("/app/view3d/view3d.js").then(async (m) => [String(await m.ask3d("photo", 320)).slice(0, 11), Array.isArray(await m.ask3d("lux", null))]));
    check("...and the desk gets the 3D's picture and its light readings (the Copilot's eyes)", got[0] === "data:image/" && got[1], JSON.stringify(got));
    // Where the DJ is: dragged into a corner, and back with its own Undo
    await d.evaluate(() => import("/app/room/djplan.js").then((m) => m.openWhereDj())); await d.locator("[data-g=dj] .dw-hit").waitFor();
    const home = await booth(), h0 = await d.locator("[data-g=dj] .dw-hit").boundingBox(), w = await d.locator(".dw-svg .rb-wall").boundingBox();
    await d.mouse.move(h0.x + h0.width / 2, h0.y + h0.height / 2); await d.mouse.down(); await d.mouse.move(w.x + w.width / 2, w.y + w.height / 2, { steps: 4 }); await d.mouse.move(w.x + 10, w.y + w.height - 10, { steps: 4 }); await d.mouse.up(); await d.locator(".dw-said", { hasText: "DJ is moved" }).waitFor({ timeout: 8000 }).catch(() => {});
    const put = await booth();
    check("Where the DJ is: dragged into the front left corner, the DJ looks out of it and says what went along", Math.abs(put.rot + 135) < 1 && /DJ is moved/.test(await d.locator(".dw-said").innerText()), JSON.stringify(put));
    await d.locator(".dw-said button").click(); await sleep(600);
    check("...its Undo puts everything back", JSON.stringify(await booth()) === JSON.stringify(home) && bad.length === 0, bad.join(" | "));
    await d.close();
  }

  // the Position tab's picture: a big room, closer, a press while closer
  console.log("Position: the picture of the room in a big room, and closer");
  await act("venue_room", { width: 40, depth: 60, height: 12 }); await act("select_heads", { heads: mv });
  await p3.setViewportSize({ width: 1440, height: 900 }); await p3.goto(BASE); await sleep(1500);
  await p3.evaluate(() => import("/app/shell/workspaces.js").then((m) => m.usePage("program"))); await p3.click('#prog-tabs [data-tab="position"]');
  await p3.locator(".ar-note").waitFor({ state: "hidden", timeout: 30000 }); await sleep(800);
  const pic = await p3.locator(".ar-pic").boundingBox(), spot = async (u, v) => { await p3.mouse.click(pic.x + pic.width * u, pic.y + pic.height * v); await sleep(900); return (await p3.evaluate(() => import("/app/program/aimroom.js").then((m) => m.whereOnPicture()))); };
  const near = (r, u, v) => r.length === mv.length && r.every((q) => Math.hypot((q[0] - u) * pic.width, (q[1] - v) * pic.height) < 12);
  const one = await spot(0.55, 0.7);
  check("pressed: the lights land under the pointer", near(one, 0.55, 0.7), JSON.stringify(one));
  await p3.mouse.move(pic.x + pic.width * 0.5, pic.y + pic.height * 0.6); for (let i = 0; i < 4; i++) { await p3.mouse.wheel(0, -120); await sleep(60); }
  const two = await spot(0.4, 0.6);
  check("closer by the wheel, pressed again: still under the pointer", near(two, 0.4, 0.6), JSON.stringify(two));
  await p3.click('[aria-label="The whole rig again"]'); await act("undo"); await act("undo"); await act("undo");
  await act("clear_programmer"); await act("clear_selection");
}
await b3.close();

// -- Patterns only on lights they suit ------------------------------------------
console.log("Effects: patterns only on lights they suit");
{
  await closeModals(); await p.evaluate(() => import("/app/shell/workspaces.js").then((m) => m.usePage("program")));
  const col = (await snap()).patch.filter((x) => (x.map || []).includes("red") && !(x.pixgrid && x.pixgrid.cols * x.pixgrid.rows >= 6)).map((x) => x.head_no);
  const tiles = () => p.evaluate(() => [...document.querySelectorAll("#pix-pane .fx-card b")].map((x) => x.textContent));
  await act("select_heads", { heads: col.slice(0, 1) }); await p.click('#prog-tabs [data-tab="fx"]'); await sleep(700);
  check("one normal light: no patterns, pictures or panel tools", (await tiles()).length === 0, (await tiles()).join());
  await act("select_heads", { heads: col.slice(0, 4) }); await sleep(700);
  const t = await tiles();
  check("a few normal lights: the ones that run along them, no letters, rings or panel tools", t.includes("Gradient") && t.includes("Waves") && !t.some((x) => /Scrolling|Rings|panel|wall/i.test(x)), t.join());
  await act("clear_selection");
}

// -- What most desks never have, only once it is there -------------------------
console.log("Hue, NDI and timecode: only once they are there");
{
  await closeModals(); await p.click('#nav [data-page="connect"]'); await sleep(600);
  const lines = () => p.evaluate(() => [...document.querySelectorAll(".cn-row")].map((x) => x.dataset.k));
  check("Connect lists none of them at first", !(await lines()).some((k) => ["hue", "video", "timecode"].includes(k)), (await lines()).join());
  await p.click(".cn-else"); await sleep(150); await p.locator(".menu button", { hasText: "Timecode" }).click(); await sleep(500);
  check("...Something else… brings one, open at its settings", (await lines()).includes("timecode") && /The timeline follows/.test(await p.locator(".cn-pane").innerText()), (await lines()).join());
}
await act("output_set", { head: 3, clear: true });
await closeModals();

// -- The makers' 3D bodies: not signed in to GDTF Share, the 3D asks right there --
console.log("The makers' 3D bodies (GDTF Share sign-in)");
await closeModals();
const bodiesRun = p.evaluate(() => import("/app/view3d/stagepanel.js").then((m) => m.realBodies()));
let signTxt = "";
for (let i = 0; i < 20 && !/Sign in to GDTF Share/.test(signTxt); i++) { await sleep(300); signTxt = await p.locator(".modal").last().innerText().catch(() => ""); }
const signBox = p.locator(".modal").last();
check("not signed in, the 3D's real bodies ask for a GDTF Share sign-in right there",
  /Sign in to GDTF Share/.test(signTxt) && /gdtf-share\.com/.test(signTxt) && (await signBox.locator("input[type=password]").count()) === 1, signTxt.slice(0, 240));
await signBox.locator("button", { hasText: /^Sign in$/ }).click(); await sleep(400);
check("...signing in with nothing typed says what it needs", /user and password/.test(await signBox.innerText().catch(() => "")), "");
await signBox.locator("button", { hasText: "Cancel" }).click(); await sleep(400);
const ranOut = await Promise.race([bodiesRun.then(() => "done"), sleep(3000).then(() => "stuck")]);
check("...cancelled, it stops there", ranOut === "done" && (await p.locator(".modal").count()) === 0, ranOut);
await closeModals();

const laid = await p.evaluate(() => import("/app/copilot/guidecard.js").then((m) => {
  const v = m.replyView("Lines the real lights up with the desk.\n1. Room → **Match…**\n2. Nudge it onto the mark, press **It's on the mark ✓**\n- tip: *Fine* for the last bit");
  return { steps: v.querySelectorAll(".gc-step").length, names: v.querySelectorAll(".gc-ui").length, seps: v.querySelectorAll(".gc-sep").length,
    stars: /\*/.test(v.textContent) };
}));
check("an AI answer is laid out too: numbered steps, button names as buttons, '→' as a breadcrumb",
  laid.steps === 2 && laid.names === 2 && laid.seps === 1 && !laid.stars, JSON.stringify(laid));
await p.evaluate(() => import("/app/copilot/copilot.js").then((m) => m.closeCopilot()));

// -- Show keys act when touched, and fast taps all count --
console.log("Fast presses: BLACKOUT, GO, the programmer's contents");
await closeModals();
await p.evaluate(() => document.querySelector('#nav [data-page="program"]').click()); await sleep(600);
await act("blackout", { state: 0 }); await sleep(400);
const bo = await p.locator("#bo-btn").boundingBox();
await p.mouse.move(bo.x + bo.width / 2, bo.y + bo.height / 2);
await p.mouse.down();
const litAtOnce = await p.evaluate(() => document.querySelector("#bo-btn").classList.contains("on"));
await sleep(150);
const deskOnWhileHeld = (await snap()).blackout;
await p.mouse.up();
check("BLACKOUT lights the moment it is touched, and acts before the finger lifts", litAtOnce && deskOnWhileHeld === true, `${litAtOnce} ${deskOnWhileHeld}`);
for (let i = 0; i < 11; i++) { await p.mouse.down(); await sleep(35); await p.mouse.up(); await sleep(35); }
await sleep(700);
const boScreen = await p.evaluate(() => document.querySelector("#bo-btn").classList.contains("on"));
check("...twelve fast taps end off, on the desk and on the screen (none lost)", (await snap()).blackout === false && !boScreen, `${(await snap()).blackout} ${boScreen}`);
await act("blackout", { state: 0 });
await act("select_heads", { heads: [3, 4] }); await act("set_intensity", { level: 50 }); await act("set_colour", { hex: "#ff0000" }); await sleep(800);
const inFoot = await p.evaluate(() => { const x = document.querySelector("#prog-in"); return !x.hidden && !!x.closest("#prog-acts") && x.querySelectorAll(".prog-in-chip .x").length; });
check("what the programmer holds sits in its foot row beside Clear, each kind with its ×", inFoot >= 2, String(inFoot));
// the colour disc: the bottom of it is cyan, and both lights take it; one light
// changed after that has a spot of its own
await p.click('#prog-tabs [data-tab="colour"]'); await sleep(400);
const disc = await p.locator("#picker-canvas").boundingBox();
await p.mouse.click(disc.x + disc.width / 2, disc.y + disc.height * 0.93); await sleep(700);
const held = async (role) => { const s = (await snap()).programmer || {}; return [3, 4].map((n) => { const x = s[n] || {}; const v = x[role]; return v && typeof v === "object" ? v.value ?? v.v : v; }); };
const hexNow = await p.inputValue("#hex-in"), [hr, hg, hb] = [1, 3, 5].map((i) => parseInt(hexNow.slice(i, i + 2), 16));
check("a tap at the bottom of the colour disc is cyan", hr < 60 && hg > 200 && hb > 200, `${hexNow} ${JSON.stringify(await held("red"))}`);
await act("select_heads", { heads: [4] }); await act("set_colour", { hex: "#ff0000" }); await act("select_heads", { heads: [3, 4] }); await sleep(700);
check("two lights in two colours: the field says so instead of naming one", (await p.inputValue("#hex-in")) === "" && /^2 colours/.test(await p.getAttribute("#hex-in", "placeholder")), await p.getAttribute("#hex-in", "placeholder"));
await act("clear_programmer"); await act("clear_selection");

// Program -> Also show -> Cues: a slim row, a tap on a cue goes to it, GO goes on
const spare = ((await snap()).playbacks || []).filter((x) => !(x.stack || []).length).pop().n;
for (const [name, hex] of [["Strip one", "#ff0000"], ["Strip two", "#00ff00"], ["Strip three", "#0000ff"]]) {
  await act("select_heads", { heads: [3, 4] }); await act("set_intensity", { level: 60 }); await act("set_colour", { hex });
  await act("record_cue", { playback: spare, name });
}
await act("clear_programmer"); await act("clear_selection");
await p.click('#pb-mode [data-mode="faders"]'); await sleep(500);
await p.click("#pb-slim .cs-list"); await p.locator(".menu button", { hasText: new RegExp(`^${spare}\\b`) }).first().click(); await sleep(500);
const at = async () => (await snap()).playbacks.find((x) => x.n === spare).index;
await p.locator("#pb-slim .cs-cues li button", { hasText: "Strip two" }).click(); await sleep(700);
const second = await at();
await p.click("#pb-slim .go"); await sleep(700);
const third = await at(), low = (await p.locator("#pb-slim").boundingBox()).height;
check("Cues under the programmer: one slim row; a tap on a cue goes to it, GO goes on", second === 1 && third === 2 && low < 130 && !(await p.locator("#pb-strip").isVisible()), `${second} ${third} ${low}`);
await p.click('#pb-slim .cs-keys [aria-label="Stop"]'); await sleep(500);
check("...and Stop lets the list go", !(await snap()).playbacks.find((x) => x.n === spare).active);
// a menu's own parts: a name typed over, a choice and a number in place, the arrows
{
  const list = async () => (await snap()).playbacks.find((x) => x.n === spare), open = async () => { await p.evaluate(async (n) => { const s = document.querySelector(`.pb[data-pb="${n}"] [aria-label="Cue list ${n}: more"]`); s.scrollIntoView(); s.click(); }, spare); await sleep(300); };
  await p.click('#nav [data-page="cues"]'); await sleep(700); await open();
  await p.locator(".menu .mt-name").fill("Late set"); await p.keyboard.press("Escape"); await sleep(400);
  check("a menu's name: Esc leaves it as it was", (await list()).name !== "Late set", (await list()).name);
  await open(); await p.locator(".menu .mt-name").fill("Late set"); await p.keyboard.press("Enter"); await sleep(500);
  check("...Enter keeps it, and the menu stays", (await list()).name === "Late set" && await p.locator(".menu").count() === 1, (await list()).name);
  await p.locator(".menu .mx button", { hasText: "This list alone" }).click(); await sleep(400);
  await p.locator(".menu .mn input").fill("1.5"); await p.locator("#statusbar").click({ position: { x: 5, y: 5 } }); await sleep(500);
  const l = await list();
  check("...a choice and a number take there, and a press beside the menu keeps the number", !!(l.bind || {}).swop && l.xfade_s === 1.5 && await p.locator(".menu").count() === 0, JSON.stringify([l.bind, l.xfade_s]));
  await p.click("#haze-btn"); await sleep(300); await p.keyboard.press("Home"); await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown");
  check("the arrow keys go through a menu's lines", await p.evaluate(() => document.activeElement && document.activeElement.id) === "help-btn");
  await p.keyboard.press("Escape");
}

check("no page errors", !errors.length, errors.join(" | "));
await browser.close();
console.log(fails ? `${fails} failed` : "all ok");
done(fails ? 1 : 0);
