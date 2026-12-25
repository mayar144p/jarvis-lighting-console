// The desk page shows the app's questions in its own boxes, and a show file
// is saved where the operator picks.  Only these calls cross over; the page
// gets nothing else from Electron.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("hazeDesk", {
  ready: () => ipcRenderer.send("desk:ready"),
  onAsk: (fn) => ipcRenderer.on("desk:ask", (_e, q) => fn(q)),
  answer: (id, index) => ipcRenderer.send("desk:answer", id, index),
  // letting phones and other computers in: how it stands, and on / off / code / firewall
  others: { get: () => ipcRenderer.invoke("others:get"), do: (what) => ipcRenderer.invoke("others:do", String(what)) },
  // the monitors: which part of the desk each one shows, and a number on each
  screens: { get: () => ipcRenderer.invoke("screens:get"), set: (want) => ipcRenderer.invoke("screens:set", want), number: () => ipcRenderer.send("screens:number") },
  // Windows' own touch swipes: "windows" (as they are), "full" (off while full screen), "never"
  swipes: { get: () => ipcRenderer.invoke("swipes:get"), set: (how) => ipcRenderer.invoke("swipes:set", String(how)) },
  // the app asks the page to show something ("others", "screens")
  onDo: (fn) => ipcRenderer.on("desk:do", (_e, what) => fn(String(what))),
  // a Save as box, then the bytes written there: the path, or null (cancelled)
  saveAs: (name, bytes) => ipcRenderer.invoke("desk:saveAs", name, bytes),
  // the system's own box to pick a folder: its path, or null (cancelled)
  pickFolder: (title) => ipcRenderer.invoke("desk:pickFolder", String(title || "")),
  // no system title bar: the page draws minimise / maximise / close and the
  // HAZE menu itself (wincontrols.js)
  // NDI video over the network (desktop/ndi.js): sources to show, and the
  // 3D view out.  A frame is {name, w, h, data: RGBA} or {name, error}.
  ndi: {
    status: () => ipcRenderer.invoke("ndi:status"),
    sources: () => ipcRenderer.invoke("ndi:sources"),
    watch: (name) => ipcRenderer.send("ndi:watch", String(name)),
    unwatch: (name) => ipcRenderer.send("ndi:unwatch", String(name)),
    onFrame: (fn) => ipcRenderer.on("ndi:frame", (_e, f) => fn(f)),
    setOut: (cfg) => ipcRenderer.invoke("ndi:setOut", cfg),
    onOut: (fn) => ipcRenderer.on("ndi:out", (_e, s) => fn(s)),
    canSend: (yes) => ipcRenderer.send("ndi:canSend", !!yes),
    frame: (w, h, data, fps) => ipcRenderer.send("ndi:frame", w, h, data, fps),
  },
  win: {
    platform: process.platform,
    act: (what) => ipcRenderer.send("win:do", String(what)),
    onState: (fn) => ipcRenderer.on("win:state", (_e, s) => fn(s)),
    menu: () => ipcRenderer.invoke("win:menu"),
    pick: (id) => ipcRenderer.send("win:run", String(id)),
  },
});
