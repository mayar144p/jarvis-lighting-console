// Talk to the Copilot: hold the mic, speak, let go - the words go in like
// typed ones.  (A tap: a talk back and forth when there is an AI for it, else
// it listens until the next tap.)  The browser's own speech recognition when it has one (Chrome);
// otherwise the sound is recorded here and the AI writes down what was said
// (/api/console/transcribe).  Hands stay on the faders.
import { post } from "../core/api.js";
import { toast } from "../core/ui.js";

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let srBroken = false;            // (Electron has the object but no service behind it)

// ---- recording: 16 kHz mono WAV, which the AI takes ------------------------
async function recorder() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const src = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(node);
  node.connect(ctx.destination);
  return {
    async stop() {
      node.disconnect(); src.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      const rate = ctx.sampleRate;
      await ctx.close();
      return wav(chunks, rate);
    },
  };
}

function wav(chunks, rate) {
  const len = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(len);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  const to = 16000, step = rate / to, n = Math.floor(len / step);
  const buf = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (p, s) => { for (let i = 0; i < s.length; i++) buf.setUint8(p + i, s.charCodeAt(i)); };
  str(0, "RIFF"); buf.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt ");
  buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, 1, true);
  buf.setUint32(24, to, true); buf.setUint32(28, to * 2, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true);
  str(36, "data"); buf.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, all[Math.floor(i * step)] || 0));
    buf.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { b64: btoa(bin), seconds: n / to };
}

// ---- the microphone's key -----------------------------------------------------
const TAP_MS = 350;

/** `tap()`: what a tap does ("talk back and forth"), or null: it listens
 *  until tapped again.  `hearing(on)`: it is listening, or has stopped. */
export function wireMic(btn, onText, { tap = () => null, hearing = () => {} } = {}) {
  let live = null, rec = null, at = 0, lost = false, again = false;
  const shows = (on) => { btn.classList.toggle("on", on); hearing(on); };
  const start = async () => {
    lost = false;
    shows(true);
    if (SR && !srBroken) {
      const r = live = new SR();
      r.lang = navigator.language || "en-GB";
      r.interimResults = false;
      r.continuous = true;                                  // (a pause for breath isn't the end)
      r.maxAlternatives = 1;
      let said = "";
      r.onresult = (ev) => { said = [...ev.results].map((x) => x[0].transcript).join(" "); };
      r.onerror = (ev) => { if (ev.error === "network" || ev.error === "service-not-allowed") srBroken = true; };
      r.onend = () => {
        if (live === r) live = null;
        shows(false);
        if (lost) return;
        if (said.trim()) onText(said.trim());
        else if (srBroken) toast("This browser can't write down speech by itself: hold the microphone again, and the AI listens");
      };
      try { r.start(); } catch { live = null; srBroken = true; }
      if (live) return;
    }
    try {
      const r = await recorder();
      if (lost || !btn.classList.contains("on")) { r.stop(); shows(false); return; }
      rec = r;
    } catch (err) { shows(false); toast("The microphone isn't allowed: " + err.message, "bad"); }
  };
  const stop = async () => {
    if (live) { try { live.stop(); } catch { /* ended */ } return; }
    shows(false);
    if (!rec) return;
    const r = rec;
    rec = null;
    const { b64, seconds } = await r.stop();
    if (lost || seconds < 0.4) return;
    btn.classList.add("busy");
    try {
      const res = await post("/api/console/transcribe", { audio: b64, format: "wav" });
      if (res.ok && res.text) onText(res.text);
      else toast(res.error || "Nothing heard", "bad");
    } catch (err) { toast(err.message, "bad"); } finally { btn.classList.remove("busy"); }
  };
  // tapped: a talk when there is one to have, else it goes on listening
  const tapped = () => {
    const talk = tap();
    if (!talk) return;
    lost = true;
    stop();
    talk();
  };
  btn.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    at = performance.now();
    again = !!(live || rec) || (btn.classList.contains("on") && !!tap());
    if (live || rec) stop();                                // (listening since a tap: this one ends it)
    else if (!again) start();
    try { btn.setPointerCapture(e.pointerId); } catch { /* gone already */ }
  });
  const up = () => {
    if (!at) return;
    const held = performance.now() - at;
    at = 0;
    if (again) { if (btn.classList.contains("on") && !live && !rec) tapped(); return; }
    if (held < TAP_MS) tapped(); else stop();
  };
  btn.addEventListener("pointerup", up);
  btn.addEventListener("pointercancel", () => { at = 0; lost = true; stop(); });
  // (from the keyboard: a press is a tap)
  btn.addEventListener("click", (e) => { if (e.detail) return; if (live || rec) { stop(); return; } const talk = tap(); if (talk) talk(); else start(); });
}
