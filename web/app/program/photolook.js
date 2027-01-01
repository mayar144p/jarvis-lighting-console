// Make it look like this: a photo of another show (a festival stage, a
// club you liked, a mood picture).  Two ways, so it works without an AI:
//  * its main colours, picked here in the browser: one click puts a colour
//    on the selected lights, or all of them spread across the selection;
//  * with an AI that sees pictures: the whole look - colours by where they
//    are, beams or washes, how bright, the movement - built on this rig.
import { selected } from "../core/store.js";
import { run } from "../core/actions.js";
import { count, h, modal, toast } from "../core/ui.js";

const hex2 = (n) => n.toString(16).padStart(2, "0");
const toHex = ([r, g, b]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** The photo's main colours: the bright, coloured pixels grouped by hue
 *  (lights in a dark room are what matter, not the black around them),
 *  each group's colour pushed to full brightness as a light would make it.
 *  Exported for the test. */
export function mainColours(rgba, max = 5) {
  const bins = new Map();
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    if (hi < 70) continue;                                  // the dark around the lights
    const sat = hi ? (hi - lo) / hi : 0;
    let hue = 0;
    if (hi !== lo) {
      if (hi === r) hue = ((g - b) / (hi - lo) + 6) % 6;
      else if (hi === g) hue = (b - r) / (hi - lo) + 2;
      else hue = (r - g) / (hi - lo) + 4;
    }
    const key = sat < 0.18 ? "white" : String(Math.round(hue * 4) % 24);  // 15-degree hue bins
    const w = (hi / 255) * (sat < 0.18 ? 0.6 : 1 + sat);
    const bin = bins.get(key) || { w: 0, r: 0, g: 0, b: 0 };
    bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
    bins.set(key, bin);
  }
  const total = [...bins.values()].reduce((a, x) => a + x.w, 0) || 1;
  // shades of one colour (bins next to each other) are one colour
  const merged = [];
  for (const [key, x] of [...bins.entries()].sort((a, b) => b[1].w - a[1].w)) {
    const near = key !== "white" && merged.find(([k]) => k !== "white"
      && Math.min(Math.abs(+k - +key), 24 - Math.abs(+k - +key)) <= 2);
    if (near) { const y = near[1]; y.w += x.w; y.r += x.r; y.g += x.g; y.b += x.b; }
    else merged.push([key, { ...x }]);
  }
  return merged.sort((a, b) => b[1].w - a[1].w)
    .filter(([, x]) => x.w / total > 0.04).slice(0, max)
    .map(([key, x]) => {
      let rgb = [x.r / x.w, x.g / x.w, x.b / x.w];
      const top = Math.max(...rgb) || 1;
      rgb = rgb.map((v) => Math.round((v / top) * 255));         // as a light makes it: full
      return { hex: key === "white" ? "#ffffff" : toHex(rgb), share: Math.round((x.w / total) * 100) };
    });
}

async function pixels(file) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  const k = Math.min(1, 160 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return { url: img.src, data: c.getContext("2d").getImageData(0, 0, c.width, c.height).data };
}

const LOOK_ASK = "Make the lights look like this photo of a show: read its look (the colours and where they are - back, front, floor, overhead - beams or washes, haze, how bright, any movement or strobe) and build it on this rig, then tell me what you matched and what this rig can't do.";

async function spread(colours) {
  const sel = [...selected()];
  if (!sel.length) { toast("Select the lights first (All, a group, or click them)", "bad"); return; }
  for (let i = 0; i < colours.length; i++) {
    const part = sel.filter((_, j) => j % colours.length === i);
    if (!part.length) continue;
    await run("select_heads", { heads: part }, { silentError: true });
    await run("set_colour", { hex: colours[i].hex }, { silentError: true });
  }
  await run("select_heads", { heads: sel }, { silentError: true });
  toast(`${colours.length} colours spread across ${count(sel.length, "light")}`, "ok");
}

export function openPhotoLook() {
  const inp = h("input", { type: "file", accept: "image/*" });
  inp.addEventListener("change", async () => {
    const f = inp.files[0];
    if (!f) return;
    let px;
    try { px = await pixels(f); } catch (e) { toast("Couldn't read that picture", "bad"); return; }
    const cols = mainColours(px.data);
    const sw = cols.map((c) => h("button.photo-sw", { style: { background: c.hex, flexGrow: Math.max(8, c.share) }, title: `${c.hex} · ${c.share}% of the light in the photo: put it on the selected lights`,
      onclick: () => (selected().length ? run("set_colour", { hex: c.hex }, { toast: true }) : toast("Select the lights first", "bad")) }, h("span", `${c.share}%`)));
    const ai = h("button.btn.primary", { onclick: async () => {
      close();
      const m = await import("../copilot/copilot.js");
      const went = await m.askWithPhoto(f, LOOK_ASK);
      if (went === "blind") toast("The AI answering now can't see pictures: choose one that does in Settings → AI.", "bad");
      else if (!went) toast("Copying the whole look needs an AI that can see", "bad", 6000, { label: "Set up the AI…", run: () => import("../shell/settings.js").then((m) => m.openSettings("ai")) });
    } }, "Copy the whole look");
    const close = modal({
      title: "Make it look like this", wide: true,
      body: h("div.photo-look",
        h("img.photo-prev", { src: px.url, alt: "Your photo" }),
        h("div",
          h("section", h("h3", cols.length ? "Its colours" : "No coloured light found in this photo"),
            cols.length ? h("div.photo-sws", ...sw) : null,
            cols.length ? h("p.quiet", "The wider, the more of it in the photo. Click one to put it on the selected lights.") : null,
            cols.length > 1 ? h("button.btn", { onclick: () => spread(cols) }, "Spread them over the selected lights") : null),
          h("section", h("h3", "The whole look"),
            h("p.quiet", "The AI reads where each colour is, beams or washes, and the movement, and builds it with your lights."), ai))),
      foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Close")],
      onClose: () => URL.revokeObjectURL(px.url),
    });
  });
  inp.click();
}
