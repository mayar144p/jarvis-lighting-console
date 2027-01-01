// The desktop app (Electron) asks its questions through the page, so they
// look like the rest of the desk.  In a normal browser this does nothing.
import { choiceBox } from "./ui.js";

export function initDeskBridge() {
  const desk = window.hazeDesk;
  if (!desk) return;
  desk.onAsk(async (q) => {
    const i = await choiceBox(q.title || "Haze", q);
    desk.answer(q.id, i);
  });
  // (the desktop app's own menu, or after it started the desk again: listened
  // for before the page says it is ready, or what is asked right away is lost)
  if (desk.onDo) desk.onDo((what) => {
    if (what === "others") import("../connect/remotepanel.js").then((m) => m.openOthers());
    if (what === "screens") import("../shell/screens.js").then((m) => m.openScreens());
  });
  desk.ready();
}
