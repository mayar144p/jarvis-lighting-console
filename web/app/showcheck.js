// What the desk found wrong, on the Checklist (Set up): the rig, the room,
// the show and the output looked over by itself (app/doctor.py), each thing
// with the lights it is about and the key that puts it right.  "Check the
// show" anywhere - the Show menu, the box at the top, the check-in - leads
// here: it is the one place that says what is wrong.
import { h, toast, confirmBox } from "./ui.js";
import { state } from "./store.js";
import { run } from "./actions.js";
import { icon } from "./icons.js";
import { lightPic } from "./lightpics.js";

const lazy = (mod, fn, ...args) => () => import(mod).then((m) => m[fn](...args));
const patch = () => (state.snap || {}).patch || [];
const headOf = (i) => patch().find((x) => x.head_no === (i.heads || [])[0]);
const test = ["Test one…", (i) => headOf(i) && import("./lightdialogs.js").then((m) => m.openLightTest(headOf(i)))];

// put right one kind of light at a time: with several, each kind has the key
const PER_KIND = new Set(["change_type", "profile", "light_test"]);
// what each `do` opens: its keys, the first the one to press
const FIXES = {
  add: [["Add lights…", lazy("./dialogs.js", "openAddDialog")]],
  dmx_map: [["Show the addresses…", lazy("./fixtures.js", "openDmxMap")]],
  change_type: [["Choose the light…", (i) => import("./fixtures.js").then((m) => m.openChangeType(i.heads))], test],
  profile: [["Name the channels…", (i) => headOf(i) && import("./dialogs.js").then((m) => m.openProfileEditor(headOf(i)))]],
  light_test: [test],
  groups: [["Make one per kind", makeGroups]],
  cue_list: [["Open the cues", (i) => import("./cuedialogs.js").then((m) => m.openCueList(i.playback || 1))]],
  record: [["Record a cue…", lazy("./cuedialogs.js", "openCueDialog")]],
  save: [["Save the show…", () => import("./dialogs.js").then((m) => m.saveShow())]],
  room: [["Open the room", () => import("./workspaces.js").then((m) => m.usePage("room"))]],
  output: [["Choose where it goes…", lazy("./settings.js", "openSettingsAt", "output")]],
  go_live: [["Go live…", lazy("./topbar.js", "goLive")]],
  floor_safe: [],
};

async function makeGroups() {
  const kinds = new Map();
  for (const x of patch()) kinds.set(x.model, [...(kinds.get(x.model) || []), x.head_no]);
  for (const [name, heads] of kinds) if (!(await run("group_create", { name, heads })).ok) return;
  toast(`${kinds.size} group${kinds.size === 1 ? "" : "s"} made, one per kind of light`, "ok");
}

let found = null;                 // the last answer
let asked = null;                 // the snapshot it was asked for
let busy = false, timer = 0;

/** Look again (at most every second or so, and only while the page is up). */
export function lookAgain(box, now = false) {
  if (!box || busy || (!now && asked === state.snap)) return;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (!box.isConnected) return;
    busy = true; asked = state.snap;
    const r = await run("ready_check", {}, { silentError: true }).catch(() => ({}));
    busy = false;
    if (r.ok) { found = r; paint(box); }
  }, now ? 0 : found ? 1200 : 0);
}

/** The part of the Checklist it draws in. */
export function foundBox() {
  const box = h("section.ck-found", { id: "ck-found", "aria-label": "What the desk found", "aria-live": "polite" });
  if (found) paint(box); else box.append(h("p.ck-looking", "Looking over the rig and the show…"));
  return box;
}

const MARK = { bad: ["✕", "won't work"], warn: ["!", "to look at"], info: ["i", "good to know"] };
function row(i, box) {
  const keys = [];
  if (i.act) {
    keys.push([i.act.label || "Fix it", async () => {
      if (i.act.ask && !(await confirmBox(i.act.label.replace("…", ""), i.act.ask, { ok: "Go on" }))) return;
      const r = await run(i.act.action, i.act.params || {}, { toast: true });
      if (r.ok) lookAgain(box, true);
    }]);
  }
  keys.push(...(FIXES[i.do] || []));
  const mine = new Set(i.heads || []);
  const kinds = new Map();
  for (const x of patch()) if (mine.has(x.head_no)) kinds.set(`${x.model}|${x.mode}`, [...(kinds.get(`${x.model}|${x.mode}`) || []), x]);
  const each = PER_KIND.has(i.do) && kinds.size > 1;
  const kind = (of) => {
    const heads = of.map((x) => x.head_no);
    return h("div.ck-kind", lightPic(of[0], "ck-pic"),
      h("button.ck-kind-name", { type: "button", title: `Select ${heads.length > 1 ? "them" : "it"}`, onclick: () => run("select_heads", { heads }) },
        h("b", of[0].model), h("small", `${heads.length > 1 ? "Lights" : "Light"} ${spans(heads)}`)),
      each ? h("button.btn", { type: "button", onclick: () => keys[0][1]({ ...i, heads }) }, keys[0][0]) : null);
  };
  return h("li.ck-item." + i.level,
    h("i.su-mark." + i.level, { role: "img", "aria-label": MARK[i.level][1] }, MARK[i.level][0]),
    h("div.ck-item-text", h("b", i.title), i.detail ? h("p", i.detail) : null),
    each ? h("span") : h("div.ck-item-keys", ...keys.slice(0, 2).map(([label, fn], k) => h("button.btn" + (k ? ".ghost" : ""), { type: "button", onclick: () => fn(i) }, label))),
    kinds.size ? h("div.ck-kinds", ...[...kinds.values()].map(kind)) : null);
}
// 1, 2, 3, 7 -> "1-3, 7"
const spans = (ns) => ns.reduce((out, n) => {
  const last = out[out.length - 1];
  if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]);
  return out;
}, []).map(([a, z]) => (a === z ? a : z === a + 1 ? `${a}, ${z}` : `${a}-${z}`)).join(", ");

function paint(box) {
  // (what a row of the checklist says already isn't said twice)
  const all = (found.items || []).filter((i) => i.level !== "ok" && !i.step);
  const key = JSON.stringify(all);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const open = box.querySelector("details") && box.querySelector("details").open;
  const main = all.filter((i) => i.level !== "info"), more = all.filter((i) => i.level === "info");
  box.classList.toggle("clear", !main.length);
  box.replaceChildren(
    h("div.ck-group-head", h("h3", main.length ? `${main.length} thing${main.length > 1 ? "s" : ""} to put right` : "Nothing to put right"),
      main.length ? null : h("span", icon("go"), "The lights, the room, the cues and the output are in order.")),
    main.length ? h("ul.ck-items", ...main.map((i) => row(i, box))) : null,
    more.length ? h("details.ck-more", { open }, h("summary", `Good to know (${more.length})`), h("ul.ck-items", ...more.map((i) => row(i, box)))) : null);
}

/** "Check the show", from anywhere: the Checklist, looked over again. */
export async function openShowCheck() {
  (await import("./workspaces.js")).usePage("check");
  for (let i = 0; i < 20 && !document.getElementById("ck-found"); i++) await new Promise((ok) => setTimeout(ok, 50));
  const box = document.getElementById("ck-found");
  if (!box) return;
  lookAgain(box, true);
  box.scrollIntoView({ block: "nearest" });
}
