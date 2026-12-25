// The keys that PLAY the show - Space for GO, X for blackout, the number keys,
// a button's or a cue list's own key - wait for the operator to turn them on
// (Settings -> Screen & 3D, on this computer): the desk is played with the
// pointer and the touch screen, and a stray key must not fire the rig.
//
// The usual keys that only edit are always on: Ctrl+Z, Ctrl+S, Ctrl+A,
// Ctrl+C / V / D, Delete on what is picked, Ctrl+K and / for the box on top.
// So are typing in a box, Enter, Esc and the arrows on a slider.
export function shortcutsOn() {
  try { return localStorage.getItem("haze.shortcuts") === "1"; } catch (e) { return false; }
}
export function setShortcuts(on) {
  try { localStorage.setItem("haze.shortcuts", on ? "1" : "0"); } catch (e) { /* a private window */ }
}
