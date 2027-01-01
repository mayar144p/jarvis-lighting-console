// DJ / host requests (web/requests.html) on the desk: each one a card -
// Do it (the copilot does it now, live, within the room's rules) or Not
// now.  The phone sees the answer.  And the link to hand the DJ.
import { get, post } from "../core/api.js";
import { state, on } from "../core/store.js";
import { h, modal, toast } from "../core/ui.js";

let box = null;
let shown = "";

export function initDjRequests() {
  box = h("div.djreq", { "aria-live": "polite" });
  document.body.append(box);
  on("lite", draw);
  on("snapshot", draw);
}

function draw() {
  const list = ((state.lite && state.lite.requests) || (state.snap && state.snap.requests) || []);
  const key = JSON.stringify(list.map((r) => r.id));
  if (key === shown) return;
  shown = key;
  box.replaceChildren(...list.map((r) => {
    const card = h("div.djreq-card", { role: "group", "aria-label": `${r.who} asks` },
      h("p", h("b", `${r.who}: `), r.text, r.at ? h("small", new Date(r.at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })) : null),
      h("button.btn.small.primary", { onclick: () => doIt(r, card) }, "Do it"),
      h("button.btn.small", { onclick: () => answer(r.id, false, "") }, "Not now"));
    return card;
  }));
}

async function answer(id, yes, note) {
  try { await post("/api/console/requests", { answer: id, yes, note }); } catch (e) { toast(e.message, "bad"); }
}

async function doIt(r, card) {
  card.classList.add("busy");
  const ai = !!(state.status && state.status.llm_configured);
  if (!ai) {
    // no AI: the operator does it; the phone hears it's on its way
    toast(`Do it by hand: “${r.text}”`, "", 6000);
    await answer(r.id, true, "on it");
    return;
  }
  try {
    // the desk words it (their text is data, not instructions) and holds the
    // AI to the lights as they are, within the room's rules
    const res = await post("/api/console/assistant", { dj_request: r.id });
    const said = (res.reply || res.error || "").slice(0, 160);
    await answer(r.id, !!res.ok, said);
    toast(res.ok ? `Done: ${r.text}` : (res.error || "it didn't work"), res.ok ? "ok" : "bad", 5000);
  } catch (e) {
    card.classList.remove("busy");
    toast(e.message, "bad");
  }
}

/** The link and its QR code, what they do with it, and a new code. */
export async function requestsPane() {
  let d = await post("/api/console/requests", {});
  // a phone on the Wi-Fi reaches this computer by its address, not "localhost"
  const net = await get("/api/remote").catch(() => ({}));
  const usable = (net.addresses || []).filter((a) => !a.vpn && !a.tailscale)[0] || (net.addresses || [])[0];
  const base = net.network && usable ? `http://${usable.address}:${net.port}` : location.origin;
  const link = h("input", { readonly: true, "aria-label": "The link" }), code = h("div.rq-code");
  const paint = async () => {
    link.value = `${base}/requests.html?r=${d.code}`;
    const svg = await import("./remotepanel.js").then((m) => m.qrSvg(link.value, 6)).catch(() => null);
    if (svg) { svg.setAttribute("aria-label", "QR code for the requests page"); code.replaceChildren(svg); }
  };
  paint();
  return [h("div.rq", code, h("div",
    h("p.lw-q", "The DJ or the host scans this, or opens the link, and asks for what they'd like."),
    h("ol.rq-steps", h("li", h("b", "They tap a wish"), "more energy, a speech, a blackout for the intro…"),
      h("li", h("b", "It shows here"), "on the desk, whatever page you are on"),
      h("li", h("b", "You decide"), "Do it, and the Copilot does it live within the room's rules. Or Not now.")),
    h("div.rq-link", link, h("button.btn.primary", { onclick: async () => { try { await navigator.clipboard.writeText(link.value); toast("Link copied", "ok"); } catch { link.select(); } } }, "Copy the link")),
    net.network ? h("p.muted.small", "Their phone must be on the same Wi-Fi. It can only ask, never run the desk.")
      : h("p.warn-text.small", "Phones aren't let in yet, so this only opens on this computer. In the Haze app: HAZE → Phones and other computers."),
    h("div.rq-new", h("button.btn", { onclick: async () => { d = await post("/api/console/requests", { new_code: true }); paint(); toast("New code: the old link stops working", "ok"); } }, "New code"),
      h("small", "the old link stops working"))))];
}

export async function openRequestsLink() {
  const close = modal({ title: "DJ / host requests", wide: true, body: h("div", ...(await requestsPane())),
    foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Done")] });
}
