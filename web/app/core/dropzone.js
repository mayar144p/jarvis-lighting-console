// A place to drop a file, or to press and choose one: the same everywhere a
// window wants a file (a patch sheet, a light's manual, a rider ...).
import { h, toast } from "./ui.js";
import { icon } from "./icons.js";

/** `accept`: as an <input>'s; `title`: "Drop the manual here"; `hint`: what
 *  kinds; `onFile(file)`: read it, and give back a word about it. */
export function dropZone({ accept = "", title, hint = "", onFile }) {
  const file = h("input", { type: "file", accept, hidden: true });
  const says = h("b", title), more = h("small", hint);
  const el = h("button.dropz", { type: "button", onclick: () => file.click() }, icon("upload"), h("span", says, more));
  const take = async (f) => {
    if (!f) return;
    const kinds = accept.split(",").filter((x) => x.startsWith("."));
    if (kinds.length && !kinds.some((x) => f.name.toLowerCase().endsWith(x)) && !(accept.includes("image/*") && f.type.startsWith("image/"))) {
      toast(`This takes ${kinds.join(" or ")} files${accept.includes("image/*") ? " and photos" : ""}`, "bad"); return;
    }
    says.textContent = f.name;
    more.textContent = "Reading it…";
    el.classList.add("got");
    try { more.textContent = (await onFile(f)) || "Press to choose another"; } catch (e) { more.textContent = `Couldn't read it: ${e.message}`; }
  };
  file.addEventListener("change", () => { take(file.files && file.files[0]); file.value = ""; });
  el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("over"); });
  el.addEventListener("dragleave", () => el.classList.remove("over"));
  el.addEventListener("drop", (e) => { e.preventDefault(); el.classList.remove("over"); take(e.dataTransfer.files[0]); });
  return h("div.dropz-box", el, file);
}
