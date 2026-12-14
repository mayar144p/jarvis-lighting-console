// Read an animated GIF's frames, here in the page: no library, any browser
// (and the desktop app).  Each frame comes out whole, the way a GIF viewer
// shows it (a frame that only changes a corner is drawn over the last one,
// and "clear" / "go back" between frames are honoured), with its own time.
//
//   const gif = readGif(bytes);   // Uint8Array of the file
//   gif.width, gif.height, gif.frames = [{ rgba: Uint8ClampedArray, delay: seconds }]

const MAX_FRAMES_READ = 400;          // a longer GIF: its first 400 frames

export function isGif(bytes) {
  return bytes.length > 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;   // "GIF"
}

export function readGif(bytes) {
  if (!isGif(bytes)) throw new Error("not a GIF");
  let p = 6;
  const u16 = () => { const v = bytes[p] | (bytes[p + 1] << 8); p += 2; return v; };
  const need = (n) => { if (p + n > bytes.length) throw new Error("the GIF is cut short"); };
  need(7);
  const width = u16(), height = u16();
  if (!width || !height || width * height > 4096 * 4096) throw new Error("the GIF's size makes no sense");
  const flags = bytes[p++];
  const bgIndex = bytes[p++];
  p++;                                                      // pixel aspect
  const table = (fl) => {
    const n = 2 << (fl & 7);
    need(n * 3);
    const t = bytes.subarray(p, p + n * 3);
    p += n * 3;
    return t;
  };
  const global = flags & 0x80 ? table(flags) : null;
  void bgIndex;                                            // browsers clear to see-through, not the background colour

  const canvas = new Uint8ClampedArray(width * height * 4);   // what is on screen
  const frames = [];
  let gce = { disposal: 0, transparent: -1, delay: 0 };

  let ended = false;
  while (p < bytes.length && frames.length < MAX_FRAMES_READ) {
    const block = bytes[p++];
    if (block === 0x3b) { ended = true; break; }            // the end
    if (block === 0x21) {                                   // an extension
      const label = bytes[p++];
      if (label === 0xf9 && bytes[p] >= 4) {                // graphic control: timing, see-through, disposal
        const f = bytes[p + 1];
        gce = { disposal: (f >> 2) & 7, transparent: f & 1 ? bytes[p + 4] : -1,
          delay: (bytes[p + 2] | (bytes[p + 3] << 8)) / 100 };
      }
      skipBlocks();
      continue;
    }
    if (block !== 0x2c) throw new Error("the GIF is damaged");
    need(9);
    const fx = u16(), fy = u16(), fw = u16(), fh = u16();
    const iflags = bytes[p++];
    const colours = iflags & 0x80 ? table(iflags) : global;
    const interlaced = !!(iflags & 0x40);
    const minCode = bytes[p++];
    const data = collectBlocks();
    if (!colours) throw new Error("the GIF has no colours");
    const idx = lzw(data, minCode, fw * fh);

    const before = gce.disposal === 3 ? canvas.slice() : null;
    const rows = interlaced ? interlaceRows(fh) : null;
    for (let i = 0; i < fw * fh; i++) {
      const c = idx[i];
      if (c === gce.transparent || c === undefined) continue;
      const row = rows ? rows[Math.floor(i / fw)] : Math.floor(i / fw);
      const x = fx + (i % fw), y = fy + row;
      if (x >= width || y >= height || c * 3 + 2 >= colours.length) continue;
      const o = (y * width + x) * 4;
      canvas[o] = colours[c * 3]; canvas[o + 1] = colours[c * 3 + 1]; canvas[o + 2] = colours[c * 3 + 2]; canvas[o + 3] = 255;
    }
    // browsers play a 0 or 1 hundredths delay at a tenth of a second
    frames.push({ rgba: canvas.slice(), delay: gce.delay <= 0.01 ? 0.1 : gce.delay });
    if (gce.disposal === 2) {                               // clear its rectangle
      for (let y = fy; y < Math.min(height, fy + fh); y++)
        for (let x = fx; x < Math.min(width, fx + fw); x++) canvas.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 4);
    } else if (before) {
      canvas.set(before);                                   // back to how it was
    }
    gce = { disposal: 0, transparent: -1, delay: 0 };
  }
  if (!frames.length) throw new Error(ended ? "the GIF has no pictures in it" : "the GIF is cut short");
  return { width, height, frames };

  function skipBlocks() {
    while (p < bytes.length) { const n = bytes[p++]; if (!n) return; p += n; }
  }
  function collectBlocks() {
    const parts = [];
    let total = 0;
    while (p < bytes.length) {
      const n = bytes[p++];
      if (!n) break;
      need(n);
      parts.push(bytes.subarray(p, p + n));
      total += n;
      p += n;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const part of parts) { out.set(part, o); o += part.length; }
    return out;
  }
}

/** The GIF's LZW: codes -> colour indexes. */
function lzw(data, minCode, count) {
  const out = new Uint8Array(count);
  const clear = 1 << minCode, end = clear + 1;
  const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), first = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) { prefix[i] = -1; suffix[i] = i; first[i] = i; }
  let size = minCode + 1, next = end + 1, old = -1;
  let bits = 0, acc = 0, pos = 0, n = 0;
  while (n < count) {
    while (bits < size) {
      if (pos >= data.length) return out;                  // cut short: the rest stays see-through-ish (0)
      acc |= data[pos++] << bits;
      bits += 8;
    }
    let code = acc & ((1 << size) - 1);
    acc >>>= size;
    bits -= size;
    if (code === clear) { size = minCode + 1; next = end + 1; old = -1; continue; }
    if (code === end) break;
    if (old === -1) {
      out[n++] = suffix[code];
      old = code;
      continue;
    }
    let top = 0;
    const known = code < next;
    let c = known ? code : old;
    if (!known) stack[top++] = first[old];
    while (c >= clear) { stack[top++] = suffix[c]; c = prefix[c]; }
    stack[top++] = c;
    if (next < 4096) {
      prefix[next] = old;
      suffix[next] = c;
      first[next] = first[old];
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    while (top && n < count) out[n++] = stack[--top];
    old = code;
  }
  return out;
}

/** Interlaced GIFs send rows 0, 8, 16... then 4, 12... then 2, 6... then 1, 3... */
function interlaceRows(h) {
  const rows = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = start; y < h; y += step) rows.push(y);
  return rows;
}

/** Fewer frames, at most `max`: drop frames evenly and give their time to the kept ones. */
export function thinFrames(frames, max) {
  if (frames.length <= max) return frames;
  const out = [];
  for (let k = 0; k < max; k++) {
    const a = Math.floor(k * frames.length / max), b = Math.floor((k + 1) * frames.length / max);
    let delay = 0;
    for (let i = a; i < b; i++) delay += frames[i].delay;
    out.push({ ...frames[a], delay });
  }
  return out;
}
