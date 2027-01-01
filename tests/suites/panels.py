"""LED panels and video: pixel patterns, pictures, a wall of panels."""
from __future__ import annotations

import base64
import io
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, _which, check, suite


# Two GIFs made with Pillow: 3 frames 6 x 4 (red, green, then blue with a
# white corner drawn over it, 0.1 / 0.25 / 0.5 s), and one interlaced with a
# see-through background, a "clear" between frames and a local colour table.
_GIF_SMALL = ("R0lGODlhBgAEAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAABgAEAAAICwABCBxIsKDBgQEBACH5BAEZ"
              "AAEALAAAAAAGAAQAgQD/AAAAAAAAAAAAAAgLAAEIHEiwoMGBAQEAIfkEATIAAgAsAAAAAAYABACB////AAD/AAAAAAAACAwAAQgMQLCgwYMIAwIAOw==")


_GIF_SIM = r"""
import { readGif, thinFrames, isGif } from "MODULE";
const b64 = (s) => Uint8Array.from(Buffer.from(s, "base64"));
const out = {};
const g = readGif(b64("SMALL"));
out.small = { w: g.width, h: g.height, delays: g.frames.map((f) => f.delay),
  px: g.frames.map((f) => [Array.from(f.rgba.slice(0, 4)), Array.from(f.rgba.slice(5 * 4, 6 * 4))]) };
const t = readGif(b64("TRICKY"));
out.tricky = { n: t.frames.length, px: t.frames.map((f) => Array.from(f.rgba)) , w: t.width, h: t.height };
out.thin = thinFrames([0, 1, 2, 3, 4, 5].map((n) => ({ n, delay: 0.1 })), 2).map((f) => [f.n, Math.round(f.delay * 100)]);
out.notgif = isGif(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
try { readGif(b64("SMALL").slice(0, 40)); out.cut = "read"; } catch (e) { out.cut = String(e.message); }
console.log(JSON.stringify(out));
"""


def _b64_tricky() -> bytes:
    return base64.b64decode(_GIF_SMALL)


def _tricky_gif():
    """(bytes, [[(r, g, b) or None per pixel] per frame]) - None if Pillow is missing."""
    try:
        from PIL import Image, ImageDraw, ImageSequence
    except ImportError:
        return _b64_tricky(), None
    frames = []
    for k in range(4):
        im = Image.new("RGBA", (24, 18), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.ellipse((k * 4, 2, k * 4 + 10, 12), fill=(255, 40 * k, 0, 255))
        d.rectangle((0, 14, 23, 17), fill=(0, 0, 255 - 40 * k, 255))
        frames.append(im)
    buf = io.BytesIO()
    frames[0].save(buf, "GIF", save_all=True, append_images=frames[1:], duration=80, loop=0, disposal=2,
                   interlace=True, transparency=0, optimize=False)
    data = buf.getvalue()
    want = []
    for f in ImageSequence.Iterator(Image.open(io.BytesIO(data))):
        rgba = f.convert("RGBA")
        want.append([px[:3] if px[3] else None for px in rgba.getdata()])
    return data, want


def _gif_decoder_check() -> None:
    """The GIF reader (web/app/program/gif.js) under node, against what Pillow wrote."""
    import subprocess as _sp
    node = _which("node")
    if node is None:
        print("  skip  node not found")
        return
    tricky = _tricky_gif()
    js = (_GIF_SIM.replace("MODULE", (ROOT / "web" / "app" / "program" / "gif.js").as_uri()).replace("SMALL", _GIF_SMALL)
          .replace("TRICKY", base64.b64encode(tricky[0]).decode()))
    proc = _sp.run([node, "--input-type=module", "-e", js], capture_output=True, text=True, timeout=60)
    try:
        g = json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        check("the GIF reader runs", False, proc.stderr[-400:])
        return
    s = g["small"]
    check("a GIF's frames, sizes and times are read", s["w"] == 6 and s["h"] == 4 and s["delays"] == [0.1, 0.25, 0.5], str(s)[:200])
    check("frame by frame: red, green, then blue with the white corner drawn on it",
          s["px"] == [[[255, 0, 0, 255], [255, 0, 0, 255]], [[0, 255, 0, 255], [0, 255, 0, 255]],
                      [[255, 255, 255, 255], [0, 0, 255, 255]]], str(s["px"]))
    if tricky[1] is not None:
        want = tricky[1]
        got = g["tricky"]
        same = got["n"] == len(want) and all(
            [tuple(f[i * 4:i * 4 + 3]) if f[i * 4 + 3] else None for i in range(got["w"] * got["h"])] == w
            for f, w in zip(got["px"], want))
        check("an interlaced GIF with see-through parts and a clear between frames: every pixel as Pillow sees it", same,
              f"{got['n']} frames")
    check("a long GIF is thinned, keeping its speed", g["thin"] == [[0, 30], [3, 30]], str(g["thin"]))
    check("a PNG isn't taken for a GIF; a cut-short GIF is refused in words",
          g["notgif"] is False and "cut short" in g["cut"], f"{g['notgif']} {g['cut']}")


@suite("LED panels: grids, pixel patterns, drawing on them")
def test_led_panels() -> None:
    """LED panels are grids, not lines: a 5 x 5 panel's pixels sit in rows
    (wired row by row, snaking, from a corner - Panel layout), pixel
    patterns run over them (QLC+'s RGB matrices: stripes, plasma, text...),
    and a drawing of a few frames plays on each panel.  A button keeps a
    pattern or a drawing like any effect."""
    print("LED panels: grids, pixel patterns, drawing on them")
    from app.ai import aitools
    from app.engine import core as eng
    from app.effects import pixels as pix
    from app.engine.base import ACTIONS, UNDO_EXCLUDED, _READ_ONLY

    for a in ("run_matrix", "set_grid", "media_get"):
        check(f"{a} is a desk action", a in ACTIONS, "")
    check("set_grid asks first on the AI; a pattern is a plain effect; reading a picture changes nothing",
          "set_grid" in aitools.CONFIRM and "run_matrix" in aitools.MORE
          and "media_get" in _READ_ONLY and "media_get" in UNDO_EXCLUDED, "")
    g = {"cols": 3, "rows": 2, "order": "snake", "start": "tl"}
    check("snaking rows: pixel 4 is under pixel 3", [pix.cell_xy(k, g) for k in range(1, 7)]
          == [(0, 0), (1, 0), (2, 0), (2, 1), (1, 1), (0, 1)], "")
    check("from the bottom right, column by column",
          pix.cell_xy(1, {"cols": 3, "rows": 2, "order": "cols", "start": "br"}) == (2, 1), "")
    check("the letters scroll: 'HI' is 5 + 1 + 5 + 1 columns", len(pix.text_columns("HI")) >= 10, "")
    for bad in ({"effect": "lasers"}, {"effect": "stripes", "colours": ["red"]},
                {"effect": "text", "text": "  "}, {"effect": "waves", "direction": "sideways"}):
        try:
            pix.clean_matrix(**bad)
            ok = False
        except ValueError:
            ok = True
        check(f"a wrong pattern is refused in words: {bad}", ok, "")

    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        config.DATA = tmp
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.__dict__["_clock_manual"] = True
        try:
            r = e.act("add_heads", query="LED Matrix 5x5", qty=2)
            e.act("add_heads", query="Pixel Bar 16", qty=1)
            p1, p2, bar = e.patch
            check("a 5 x 5 panel is a 5 x 5 grid, a pixel bar a line",
                  pix.grid_of(p1)["cols"] == 5 and pix.grid_of(p1)["rows"] == 5
                  and pix.grid_of(bar)["cols"] == 16 and pix.grid_of(bar)["rows"] == 1, str(pix.grid_of(p1)))
            us = [u for u in pix.units([p1]) if u["n"] == p1["head_no"]]
            check("its pixels are in rows: the first five across the top, the sixth below the first",
                  len(us) == 25 and us[5]["col"] == 0 and us[5]["row"] == 1 and abs(us[5]["x"] - us[0]["x"]) < 1e-6
                  and us[5]["y"] < us[0]["y"], str(us[:6])[:300])
            snap = e.snapshot()
            check("the screen is told each light's pixel grid",
                  snap["patch"][0]["pixgrid"]["cols"] == 5 and snap["patch"][2]["pixgrid"]["rows"] == 1, "")
            # Panel layout
            e.act("select_heads", heads=[p1["head_no"]])
            bad = e.act("set_grid", cols=4, rows=4)
            check("a layout that isn't its pixel count is refused in words", not bad["ok"] and "25" in bad["error"], str(bad))
            r = e.act("set_grid", cols=5, rows=5, order="snake", start="bl")
            check("wired snaking from the bottom left: pixel 1 bottom left, pixel 6 right above pixel 5",
                  r.get("ok") and pix.grid_of(e.patch[0])["order"] == "snake"
                  and pix.cell_xy(1, pix.grid_of(e.patch[0])) == (0, 4) and pix.cell_xy(6, pix.grid_of(e.patch[0])) == (4, 3)
                  and "bottom left" in r["summary"], str(r))
            e.act("undo")
            check("Undo takes the layout back", "grid" not in e.patch[0], str(e.patch[0].get("grid")))
            # patterns
            e.act("select_heads", heads=[p1["head_no"], p2["head_no"]])
            seen = {}
            for eff in pix.MATRIX:
                e.act("stop_fx")
                r = e.act("run_matrix", effect=eff, colours=["#ff0000", "#000000", "#0000ff"],
                          text="HI" if eff == "text" else "", speed=0.5)
                t0 = time.monotonic()
                frames = [e.build_frames(now=t0 + t) for t in (0.3, 1.1)]
                lit = {tuple(sorted((k, bytes(v)) for k, v in f.items())) for f in frames}
                seen[eff] = r.get("ok") and len(lit) == 2
            check("every pattern runs and moves: " + ", ".join(pix.MATRIX), all(seen.values()), str(seen))
            e.act("stop_fx")
            r = e.act("run_matrix", effect="text", text="A", colours=["#ff0000", "#000000"], each=True, speed=0)
            check("scrolling text, each panel on its own", r.get("ok") and "each panel" in r["summary"], str(r))
            row = next(f for f in e.fx if f.get("pix") == "matrix")
            check("it's one effect on the lights, like a gradient", row["params"]["effect"] == "text"
                  and row["heads"] == [p1["head_no"], p2["head_no"]], str(row)[:200])
            bad = e.act("run_matrix", effect="text", text="")
            check("text with nothing to say is refused", not bad["ok"] and "text" in bad["error"], str(bad))
            # a button keeps it
            e.act("stop_fx")
            e.act("run_matrix", effect="plasma", colours=["#00ff00", "#000000"])
            b = e.act("quick_from_programmer", label="Plasma", on=False)
            btn = next((x for x in e.quick if x["label"] == "Plasma"), None)
            check("a button made from it keeps the pattern",
                  b.get("ok") and btn and any(i["name"] == "pix:matrix" for i in btn.get("fx_list") or []), str(btn)[:300])
            e.act("stop_fx")
            e.act("quick_press", id=btn["id"])
            check("pressing the button runs the pattern again",
                  any(f.get("pix") == "matrix" and f["params"]["effect"] == "plasma" for f in e.fx), str(e.fx)[:200])
            check("the button says what it does", "pixel pattern" in " ".join(e._button_holds_text(btn)), str(e._button_holds_text(btn)))
            e.act("quick_press", id=btn["id"])
            # drawing: two frames, 5 x 5, played on each panel
            red, blue = bytes([255, 0, 0]), bytes([0, 0, 255])
            f1 = red + bytes(3 * 24)
            f2 = bytes(3 * 24) + blue
            r = e.act("media_save", name="Dot", w=5, h=10, data=base64.b64encode(f1 + f2).decode(), frames=2, fps=2)
            mid = r.get("id")
            check("a drawing of two frames is kept with the show", r.get("ok") and "2 frames" in r["summary"]
                  and next(m for m in e.media_public() if m["id"] == mid)["h"] == 5, str(r)[:200])
            got = e.act("media_get", id=mid)
            check("it can be opened again to draw on", got.get("ok") and got["frames"] == 2 and got["w"] == 5, str(got)[:200])
            check("its frames play in turn", e._media_pixels(mid, now=100.1)[2] == f1 and e._media_pixels(mid, now=100.6)[2] == f2, "")
            bad = e.act("media_save", name="Big", w=5, h=11, data=base64.b64encode(bytes(165)).decode(), frames=2)
            check("frames that don't divide the picture are refused", not bad["ok"], str(bad))
            # an animated GIF: many frames, each for its own time
            n = 12
            gif = b"".join(bytes([k * 20, 0, 0]) * 25 for k in range(n))
            delays = [0.1] * 6 + [0.5] * 6
            r = e.act("media_save", name="Spin", w=5, h=5 * n, data=base64.b64encode(gif).decode(), frames=n, delays=delays)
            gid = r.get("id")
            check("an animated GIF of 12 frames is kept (more than a drawing used to hold)", r.get("ok"), str(r)[:200])
            at = lambda t: e._media_pixels(gid, now=t)[2][0] // 20
            check("each frame plays for its own time: 0.1 s, then the slow ones 0.5 s, round again after 3.6 s",
                  [at(t) for t in (0.05, 0.15, 0.55, 0.65, 0.85, 3.55, 3.65)] == [0, 1, 5, 6, 6, 11, 0],
                  str([at(t) for t in (0.05, 0.15, 0.55, 0.65, 0.85, 3.55, 3.65)]))
            check("opened again, it keeps its times", e.act("media_get", id=gid).get("delays") == delays, "")
            bad = e.act("media_save", name="X", w=5, h=10, data=base64.b64encode(bytes(150)).decode(), frames=2, delays=[0.1])
            check("times that don't match the frames are refused", not bad["ok"] and "times" in bad["error"], str(bad))
            bad = e.act("media_save", name="X", w=5, h=5 * 65, data=base64.b64encode(bytes(75 * 65)).decode(), frames=65)
            check("at most 64 frames", not bad["ok"] and "64" in bad["error"], str(bad))
            # saved and opened again: drawings and GIFs keep moving
            e.act("save_show", name="panels")
            e.act("load_show", name="panels")
            e.act("select_heads", heads=[e.patch[0]["head_no"], e.patch[1]["head_no"]])
            mm = e._media()
            check("after saving and opening the show: the drawing keeps its 2 frames, the GIF its 12 and their times",
                  mm.get(mid, {}).get("frames") == 2 and mm.get(gid, {}).get("frames") == 12
                  and mm[gid].get("delays") == delays and e._media_pixels(gid, now=0.65)[2][0] == 120, str({k: {kk: vv for kk, vv in v.items() if kk != "data"} for k, v in mm.items()}))
            r = e.act("run_media", id=mid, view="panel")
            check("played on each panel", r.get("ok") and "each panel" in r["summary"], str(r))
            out = e.build_frames(now=time.monotonic())
            a = e.patch[0]["address"] - 1
            on = bytes(out[1][a:a + 75])
            check("the lights get the drawing pixel for pixel: pixel 1 red, or pixel 25 full blue",
                  on in (bytes([255, 0, 0]) + bytes(72), bytes(72) + bytes([0, 0, 255])), str(list(on)))
        finally:
            e.shutdown()
            config.DATA = old
    web = ROOT / "web" / "app"
    check("the screen: patterns, Draw on the panels and Panel layout in Effects -> Step & paint",
          all(s in (web / "program" / "pixdraw.js").read_text(encoding="utf-8") for s in ("run_matrix", "set_grid", "media_get", "Draw on the panels"))
          and "matrixBlock" in (web / "program" / "pixpanel.js").read_text(encoding="utf-8"), "")
    check("a PNG onto the panels: shrunk to their pixels (fit, fill or stretch), see-through is off, then touched up",
          all(s in (web / "program" / "pixdraw.js").read_text(encoding="utf-8") for s in ("pictureToPixels", '"fill"', '"stretch"', "image/png", "Choose a picture…"))
          and "PNG onto the panels…" in (web / "program" / "pixpanel.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "### LED panels: patterns and drawing" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8")
          and "animated GIF" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")
    check("a GIF from + Picture or video… keeps moving; in the drawing it brings every frame",
          "readPictureFile" in (web / "program" / "pixpanel.js").read_text(encoding="utf-8")
          and "delays" in (web / "program" / "pixdraw.js").read_text(encoding="utf-8"), "")
    _gif_decoder_check()


@suite("A wall of LED panels: one picture across them")
def test_panel_wall() -> None:
    """Panels side by side as one bigger screen: the desk knows where each
    pixel hangs, so a picture, a drawing or a pattern is spread across the
    wall pixel for pixel.  Make a wall… lines the panels up edge to edge;
    a wall turned to face a corner works too; panels that overlap or hang
    far apart aren't taken for one screen."""
    print("A wall of LED panels: one picture across them")
    from app.ai import aitools
    from app.engine import core as eng
    from app.effects import pixels as pix
    from app.engine.base import ACTIONS, UNDO_EXCLUDED, _READ_ONLY

    check("the actions: Make a wall asks first on the AI; the wall's size is a question",
          "panel_wall" in ACTIONS and "panel_wall" in aitools.CONFIRM and "wall_size" in _READ_ONLY
          and "wall_size" in UNDO_EXCLUDED and "wall" in pix.VIEWS, "")
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        config.DATA = tmp
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.__dict__["_clock_manual"] = True
        try:
            e.act("add_heads", query="LED Matrix 5x5", qty=4)
            e.act("select_heads", heads=[1, 2, 3, 4])
            r = e.act("wall_size")
            check("added anywhere, they aren't a screen yet (gaps between them)", r.get("ok") and (not r["wall"] or r["gaps"]), str(r))
            first = dict(e.patch[0])
            before = [(h["x"], h["y"], h["z"]) for h in e.patch]
            e.act("panel_wall", across=2)
            e.act("undo")
            check("Undo puts the panels back where they were", [(h["x"], h["y"], h["z"]) for h in e.patch] == before,
                  str([(h["x"], h["y"]) for h in e.patch]))
            r = e.act("panel_wall", across=2)
            xs = [(h["x"], h["y"]) for h in e.patch]
            check("Make a wall, 2 across: edge to edge (a 5 x 5 panel is 0.5 m), the first's top-left corner stays put",
                  r.get("ok") and xs == [(first["x"], first["y"]), (first["x"] + 0.5, first["y"]),
                                         (first["x"], first["y"] - 0.5), (first["x"] + 0.5, first["y"] - 0.5)]
                  and "10 x 10" in r["summary"], f"{xs} {r.get('summary')}")
            r = e.act("wall_size")
            check("now one screen of 10 x 10 pixels, no gaps", r["wall"] and (r["cols"], r["rows"]) == (10, 10) and not r["gaps"], str(r))
            # a 10 x 10 picture: each quarter its own colour
            q = {(0, 0): (255, 0, 0), (1, 0): (0, 255, 0), (0, 1): (0, 0, 255), (1, 1): (255, 255, 0)}
            raw = b"".join(bytes(q[(x // 5, y // 5)]) for y in range(10) for x in range(10))
            m = e.act("media_save", name="Quarters", w=10, h=10, data=base64.b64encode(raw).decode())
            r = e.act("run_media", id=m["id"], view="wall")
            v = e._fx_values(time.monotonic())
            got = [(v[n]["red@1"], v[n]["green@1"], v[n]["blue@1"]) for n in (1, 2, 3, 4)]
            check("a picture across the wall: each panel shows its own quarter, pixel for pixel",
                  r.get("ok") and "across the wall" in r["summary"] and got == [q[(0, 0)], q[(1, 0)], q[(0, 1)], q[(1, 1)]]
                  and v[1]["red@25"] == 255 and v[4]["blue@25"] == 0, str(got))
            e.act("stop_fx")
            e.act("run_matrix", effect="stripes", colours=["#ff0000", "#000000"])
            e._fx_values(time.monotonic())
            row = next(f for f in e.fx if f.get("pix") == "matrix")
            check("a pattern runs across the wall as one 10 x 10 screen", row["_plane"][2] == (10, 10), str(row["_plane"][2]))
            e.act("stop_fx")
            e.act("run_media", id=m["id"], view="panel")
            v = e._fx_values(time.monotonic())
            check("'On each panel' still shows the whole picture on every panel",
                  all((v[n]["red@1"], v[n]["green@1"]) == (255, 0) and v[n]["red@25"] == 255 and v[n]["green@25"] == 255
                      for n in (1, 2, 3, 4)), str({n: v[n]["red@25"] for n in (1, 2, 3, 4)}))
            e.act("stop_fx")
            # a wall turned to face a corner of the room
            for h in e.patch:
                h["rot"] = [45, 0]
            e.act("panel_wall", across=4)
            r = e.act("wall_size")
            check("a wall turned 45 degrees: still one screen, 20 x 5", r["wall"] and (r["cols"], r["rows"]) == (20, 5) and not r["gaps"], str(r))
            # overlapping panels are not a wall
            for h in e.patch:
                h["x"], h["y"], h["z"] = 0.0, 4.0, 0.0
            e.patch_rev += 1
            r = e.act("wall_size")
            check("panels on top of each other aren't one screen, and it says how to fix it",
                  r["wall"] is False and "Make a wall" in r["summary"], str(r))
            bad = e.act("panel_wall", across=9)
            check("more across than there are panels is refused", not bad["ok"], str(bad))
            e.act("select_heads", heads=[])
            e.act("add_heads", query="LED PAR 4ch", qty=1)
            e.act("select_heads", heads=[e.patch[-1]["head_no"]])
            bad = e.act("panel_wall", across=1)
            check("a par isn't a panel", not bad["ok"] and "panels" in bad["error"], str(bad))
        finally:
            e.shutdown()
            config.DATA = old
    web = ROOT / "web" / "app"
    check("the screen: Make a wall…, Across the wall, and the drawing for the whole wall",
          "Make a wall…" in (web / "program" / "pixpanel.js").read_text(encoding="utf-8")
          and "Across the wall" in (web / "program" / "pixpanel.js").read_text(encoding="utf-8")
          and "The whole wall" in (web / "program" / "pixdraw.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "Make a wall…" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")


@suite("Video across the LED panel wall")
def test_video_wall() -> None:
    """A video across a wall of panels: the desk tells the browser the wall's
    size, the browser shrinks each frame to exactly that, and every pixel of
    every panel takes its own part of the picture.  Fill crops the edges,
    Whole picture leaves black bars, Stretch squashes it."""
    print("Video across the LED panel wall")
    from app.engine import core as eng
    from app.effects import pixels as pix

    check("the sizes: a 20 x 5 wall is sent 20 x 5; a huge wall is capped, same shape",
          pix.shaped_size(20, 5) == (20, 5) and pix.shaped_size(200, 100) == (96, 48), str(pix.shaped_size(200, 100)))
    check("fit leaves bars, fill crops, stretch is as it was",
          pix.fit_uv(0.1, 0.5, 20, 10, 20, 5, "fit") is None
          and pix.fit_uv(0.1, 0.1, 20, 10, 20, 5, "fill") == (0.1, 0.3)
          and pix.fit_uv(0.3, 0.7, 20, 10, 20, 5, "stretch") == (0.3, 0.7), "")
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        config.DATA = tmp
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.__dict__["_clock_manual"] = True
        try:
            e.act("add_heads", query="LED Matrix 5x5", qty=4)
            e.act("select_heads", heads=[1, 2, 3, 4])
            e.act("panel_wall", across=4)
            m = e.act("media_save", name="Clip", kind="video")
            check("a video is kept by name (the file stays on this computer)", m.get("ok") and m.get("id"), str(m))
            mid = m["id"]
            bad = e.act("run_media", id=mid, view="wall", fit="zoom")
            check("a fit it doesn't know is refused in words", not bad["ok"] and "crop" in bad["error"], str(bad))
            r = e.act("run_media", id=mid, view="wall", fit="fill")
            e._fx_values(time.monotonic())
            want = next(x for x in e.media_public() if x["id"] == mid).get("want")
            check("before the first frame it already asks for frames 20 x 5, filling the wall",
                  r.get("ok") and want == {"w": 20, "h": 5, "fit": "fill"}, str(want))

            def frame(w, h, left, right):
                raw = b"".join(bytes(left if x < w // 2 else right) for y in range(h) for x in range(w))
                e.media_frame(mid, w, h, base64.b64encode(raw).decode())
                return e._fx_values(time.monotonic())

            def first_px(v):
                return [(v[n]["red@1"], v[n]["blue@1"]) for n in (1, 2, 3, 4)]

            v = frame(20, 5, (255, 0, 0), (0, 0, 255))
            check("a 20 x 5 frame, red then blue: the left two panels red, the right two blue",
                  first_px(v) == [(255, 0), (255, 0), (0, 255), (0, 255)], str(first_px(v)))
            v = frame(40, 20, (255, 0, 0), (0, 0, 255))
            check("a frame of another shape fills the wall too (top and bottom cropped)",
                  first_px(v) == [(255, 0), (255, 0), (0, 255), (0, 255)], str(first_px(v)))
            e.act("stop_fx")
            e.act("run_media", id=mid, view="wall")
            v = frame(10, 10, (255, 0, 0), (0, 0, 255))
            check("Whole picture: a square frame on a long wall, black bars at the ends",
                  (v[1]["red@1"], v[1]["blue@1"]) == (0, 0) and (v[4]["red@25"], v[4]["blue@25"]) == (0, 0)
                  and v[2]["red@5"] == 255 and v[3]["blue@1"] == 255, str(first_px(v)))
            e.act("stop_fx")
            e.act("run_media", id=mid, view="wall", fit="stretch")
            v = frame(20, 20, (255, 0, 0), (0, 0, 255))
            check("Stretch: squashed across the whole wall, no bars",
                  first_px(v) == [(255, 0), (255, 0), (0, 255), (0, 255)], str(first_px(v)))
            e.act("stop_fx")
            e.act("run_media", id=mid, view="panel", fit="fill")
            e._fx_values(time.monotonic())
            want = next(x for x in e.media_public() if x["id"] == mid).get("want")
            check("on each panel: frames the size of one panel", want == {"w": 5, "h": 5, "fit": "fill"}, str(want))
            e.act("stop_fx")
            e.act("run_media", id=mid, view="front")
            e._fx_values(time.monotonic())
            check("seen from the front: no size asked, the frame is laid over the rig as before",
                  "want" not in next(x for x in e.media_public() if x["id"] == mid), "")
        finally:
            e.shutdown()
            config.DATA = old
    web = ROOT / "web" / "app"
    pp = (web / "program" / "pixpanel.js").read_text(encoding="utf-8")
    check("the screen: Video onto the panels…, the fit choice, frames shrunk to the size asked",
          "Video onto the panels…" in pp and "Fill (crop the edges)" in pp and "frameFor" in pp
          and "export function shrinkTo" in (web / "program" / "pixdraw.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "Video onto the panels…" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")


@suite("Videos saved with the show, played by the desk itself")
def test_desk_video() -> None:
    """Videos save with the show, and the desk plays them by itself: the clip
    is kept on this computer (with the stage screens' clips, so a show pack
    carries it), and FFmpeg plays it at the wall's size - no window needs to
    stay open.  Without FFmpeg a window plays the desk's copy, nothing to
    pick again."""
    print("Videos saved with the show, played by the desk itself")
    from app.engine import core as eng
    from app.shows import showpack
    from app.connect import videoplay

    check("FFmpeg's picture steps: fill crops, whole picture pads, stretch squashes, 25 a second",
          "crop=20:5" in videoplay._filter(20, 5, "fill") and "pad=20:5" in videoplay._filter(20, 5, "fit")
          and "force_original" not in videoplay._filter(20, 5, "stretch") and "fps=25" in videoplay._filter(20, 5, "fill"), "")
    old, old_env = config.DATA, os.environ.get("HAZE_FFMPEG")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        config.DATA = tmp
        (tmp / "screens").mkdir()
        exe = shutil.which("ffmpeg")
        clip = "c0ffee" * 5 + "ab"
        if exe:
            # a little clip: red on the left half, blue on the right
            subprocess.run([exe, "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=32x18:d=2", "-f", "lavfi",
                            "-i", "color=c=blue:s=32x18:d=2", "-filter_complex", "hstack", "-c:v", "mpeg4", "-q:v", "2",
                            str(tmp / "screens" / f"{clip}.mp4")], check=True, timeout=60)
        else:
            (tmp / "screens" / f"{clip}.mp4").write_bytes(b"\0\0\0\x18ftypmp42" + bytes(64))
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        os.environ["HAZE_FFMPEG"] = "off"
        videoplay.forget()
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.__dict__["_clock_manual"] = True
        try:
            e.act("add_heads", query="LED Matrix 5x5", qty=4)
            e.act("select_heads", heads=[1, 2, 3, 4])
            e.act("panel_wall", across=4)
            bad = e.act("media_save", name="Gone", kind="video", clip="feedbeef")
            check("a clip that isn't on this computer is refused in words", not bad["ok"] and "send the file" in bad["error"], str(bad))
            r = e.act("media_save", name="Halves", kind="video", clip=clip)
            mid = r["id"]
            m = next(x for x in r["media"] if x["id"] == mid)
            check("without FFmpeg: kept, and the screen says a window plays it (from the desk's copy)",
                  r.get("ok") and m["clip"] == clip and m["desk"] is False and "FFmpeg" in m["desk_why"], str(m))
            e.act("save_show", name="Vid")
            saved = json.loads((tmp / "s" / "Vid.json").read_text(encoding="utf-8"))
            check("the saved show keeps the clip", saved["media"][mid].get("clip") == clip, str(saved["media"]))
            check("a show pack (Save everything to a file) carries the clip",
                  any(p.name.startswith(clip) for _f, p in showpack._files(json.dumps(saved))), "")
            e.act("media_delete", id=mid)
            e.act("load_show", name="Vid")
            m = next((x for x in e.media_public() if x["id"] == mid), {})
            check("opened again: the video and its clip are back", m.get("clip") == clip and m.get("kind") == "video", str(m))
            if exe:
                os.environ.pop("HAZE_FFMPEG", None)
                videoplay.forget()
                m = next(x for x in e.media_public() if x["id"] == mid)
                check("with FFmpeg: the desk plays it by itself", m["desk"] is True and not m.get("desk_why"), str(m))
                e.act("select_heads", heads=[1, 2, 3, 4])
                e.act("run_media", id=mid, view="wall", fit="fill")
                # nothing calls the frame builder here (no window, not live): the desk's own keeper does
                live, t_end = None, time.monotonic() + 8
                while time.monotonic() < t_end:
                    live = (e.__dict__.get("_media_live") or {}).get(mid)
                    if live:
                        break
                    time.sleep(0.1)
                check("frames come from the desk's player, shaped for the wall: 20 x 5",
                      live is not None and live[:2] == (20, 5), str(live and live[:2]))
                with e.lock:
                    v = e._fx_values(time.monotonic())
                px = [(v[n]["red@1"] > 200, v[n]["blue@1"] > 200) for n in (1, 2, 3, 4)]
                check("the left two panels red, the right two blue", px == [(True, False), (True, False), (False, True), (False, True)], str(px))
                m = next(x for x in e.media_public() if x["id"] == mid)
                check("the screen says the desk plays it", m.get("desk_playing") and m.get("in_use"), str(m))
                e.act("stop_fx")
                t_end = time.monotonic() + 5
                while time.monotonic() < t_end and e._video_players.live:
                    time.sleep(0.1)
                check("the effect stopped: the player stops too", not e._video_players.live, "")
            else:
                check("FFmpeg isn't on this computer: the playing part is skipped", True, "")
        finally:
            e.shutdown()
            config.DATA = old
            if old_env is None:
                os.environ.pop("HAZE_FFMPEG", None)
            else:
                os.environ["HAZE_FFMPEG"] = old_env
            videoplay.forget()
    pp = (ROOT / "web" / "app" / "program" / "pixpanel.js").read_text(encoding="utf-8")
    check("the screen: the file goes to the desk once; the desk plays it, or this window from the desk's copy",
          "uploadClip" in pp and "keepVideo" in pp and "clipUrl" in pp and "the desk plays it" in pp and "Pick the file…" in pp, "")
    check("the desktop app's start-up installs FFmpeg (Windows, Mac, Linux), and goes on without it",
          "Gyan.FFmpeg" in (ROOT / "run-desktop.bat").read_text(encoding="utf-8")
          and "ffmpeg" in (ROOT / "run-desktop.sh").read_text(encoding="utf-8"), "")
    check("the guide tells it", "FFmpeg" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")


@suite("LED screens: clips and pictures from this computer")
def test_screen_media() -> None:
    """LED screens: a clip or picture from this computer, sent raw to the
    desk, kept by its content, served back in ranges (a video seeks)."""
    print("screen clips and pictures")
    import urllib.error
    import urllib.request
    from app import main as main_mod
    old = main_mod.config.DATA
    with tempfile.TemporaryDirectory() as td:
        main_mod.config.DATA = Path(td)
        srv = main_mod.ThreadingHTTPServer(("127.0.0.1", 0), main_mod.Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_address[1]}/api/console/screen_media"

        def send(data: bytes):
            req = urllib.request.Request(base, data=data, method="POST",
                                         headers={"Content-Type": "application/x-haze-upload"})
            try:
                with urllib.request.urlopen(req, timeout=15) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read() or b"{}")
        try:
            mp4 = b"\x00\x00\x00\x18ftypisom" + bytes(range(256)) * 40
            code, d = send(mp4)
            check("an MP4 clip is kept, typed by its bytes", code == 200 and d.get("kind") == "clip"
                  and d.get("type") == "mp4" and (Path(td) / "screens" / (d["id"] + ".mp4")).is_file(), str(d))
            again = send(mp4)[1]
            check("...the same clip twice is one file", again.get("id") == d.get("id")
                  and len(list((Path(td) / "screens").iterdir())) == 1, "")
            png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
            code, p = send(png)
            check("a PNG picture is a picture", code == 200 and p.get("kind") == "image", str(p))
            code, bad = send(b"MZ\x90\x00 not a clip at all")
            check("anything else is refused, and nothing is left behind", code == 400 and "MP4" in bad.get("error", "")
                  and not [f for f in (Path(td) / "screens").iterdir() if f.name.startswith(".")], str(bad))
            req = urllib.request.Request(base, data=mp4, method="POST", headers={"Content-Type": "application/octet-stream"})
            try:
                urllib.request.urlopen(req, timeout=15)
                code = 200
            except urllib.error.HTTPError as e:
                code = e.code
            check("...only with its own type (a plain form on another site can't send one)", code == 403, str(code))
            req = urllib.request.Request(base + "?id=" + d["id"], headers={"Range": "bytes=10-19"})
            with urllib.request.urlopen(req, timeout=15) as r:
                part, status, cr = r.read(), r.status, r.headers.get("Content-Range")
            check("served back in ranges (a video seeks and loops)", status == 206 and part == mp4[10:20]
                  and cr == f"bytes 10-19/{len(mp4)}", f"{status} {cr}")
            with urllib.request.urlopen(base + "?id=" + d["id"], timeout=15) as r:
                check("...or whole", r.read() == mp4 and r.headers.get("Content-Type") == "video/mp4", "")
            try:
                urllib.request.urlopen(base + "?id=../../etc/passwd", timeout=15)
                code = 200
            except urllib.error.HTTPError as e:
                code = e.code
            check("a made-up id is not found (no paths)", code == 404, str(code))
            # Windows: a file can't be written over while it's open (the 3D
            # playing it, a virus scanner reading it); the upload then hung up
            # with no answer - and the nightly test crashed on it
            from unittest import mock
            real = Path.replace
            with mock.patch.object(Path, "replace", side_effect=PermissionError(13, "in use")):
                code, d2 = send(mp4)
            check("Windows: the same clip again while it's in use - kept as it is, no writing over it", code == 200 and d2.get("id") == d.get("id")
                  and not [f for f in (Path(td) / "screens").iterdir() if f.name.startswith(".")], str(d2))
            calls = {"n": 0}

            def flaky(self, target):
                calls["n"] += 1
                if calls["n"] <= 2:
                    raise PermissionError(13, "a scanner has it")
                return real(self, target)
            with mock.patch.object(Path, "replace", flaky):
                code, d3 = send(b"\x00\x00\x00\x18ftypisom" + b"new clip" * 99)
            check("...a new clip held a moment by a scanner: tried again, kept", code == 200 and d3.get("kind") == "clip" and calls["n"] == 3, f"{code} {d3} {calls}")
            with mock.patch.object(Path, "replace", side_effect=PermissionError(13, "locked")):
                code, d4 = send(b"\x00\x00\x00\x18ftypisom" + b"third clip" * 99)
            check("...a disk that keeps saying no: an answer saying so (not a hang-up), nothing left behind",
                  code == 500 and "couldn't keep the clip" in d4.get("error", "")
                  and not [f for f in (Path(td) / "screens").iterdir() if f.name.startswith(".")], f"{code} {d4}")
        finally:
            srv.shutdown()
            srv.server_close()
            main_mod.config.DATA = old
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    vj = (ROOT / "web" / "js" / "stage" / "venue.js").read_text(encoding="utf-8")
    check("the screen inspector offers a file from this computer",
          "A clip or picture from this computer" in vp and "/api/console/screen_media" in vp, "")
    check("the 3D fetches an uploaded clip once (with the token) and keeps it", "setScreenMediaLoader" in vj
          and "mediaUrls" in vj, "")
