"""Effects that paint the rig as pixels (app/effects/pixels.py): a gradient of
colours across the room, and a picture or a video laid over the lights.
Pixel bars and panels count cell by cell.

Pictures are kept with the show (small: the browser shrinks them to at
most 96 x 96).  A video's clip is kept on this computer (the screens
folder, so the show and its pack carry it): the desk plays it itself with
FFmpeg (app/connect/videoplay.py), or, without FFmpeg, a browser window plays it
and sends its frames here.  The lights show the latest frame.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import base64
import os
import threading
import time

from app.connect import merge
from app.effects import colournames
from app.effects import pixels as pix_mod
from app.connect import videoplay
from app.engine.base import _fclamp, _truthy

# a video frame older than this is a video nobody plays any more
FRAME_STALE_S = 2.0
MAX_MEDIA = 24
MAX_FRAMES = 64                  # a drawing's (or an animated GIF's) frames
MAX_PIXELS = 64 * 64 * 64        # all its frames together (about 0.8 MB)


class PixelsMixin:
    def _media(self) -> dict:
        m = self.__dict__.get("media")
        if m is None:
            m = self.media = {}
        return m

    def media_public(self) -> list[dict]:
        now = time.monotonic()
        live = self.__dict__.get("_media_live") or {}
        want = self._media_wanted()
        used = {f["params"].get("media") for f in self.fx if f.get("pix") == "media"}
        return [{"id": k, "name": v["name"], "kind": v["kind"], "w": v.get("w"),
                 "h": v.get("h") // v.get("frames", 1) if v.get("h") else None,
                 **({"frames": v["frames"]} if v.get("frames") else {}),
                 **({"source": v["source"]} if v.get("source") else {}),
                 "playing": k in live and now - live[k][3] < FRAME_STALE_S,
                 **({"want": want[k]} if k in want else {}),
                 **({"in_use": True} if k in used else {}),
                 **(self._video_public(k, v) if v["kind"] == "video" else {})}
                for k, v in self._media().items()]

    # -- the desk's own video player (app/connect/videoplay.py) -----------------------
    def _video_public(self, k: str, v: dict) -> dict:
        """A video: its clip, whether this computer plays it by itself (FFmpeg
        here, and the clip kept) and why not, when it can't."""
        if not v.get("clip"):
            return {"desk": False, "desk_why": "the clip isn't kept on this computer: pick the file once"}
        if not videoplay.clip_path(v["clip"]):
            return {"clip": v["clip"], "desk": False, "desk_why": "the clip is missing from this computer: pick the file again"}
        players = self.__dict__.get("_video_players")
        err = players.error(k) if players else ""
        if not videoplay.find_ffmpeg():
            return {"clip": v["clip"], "desk": False,
                    "desk_why": "FFmpeg isn't installed, so a window of the desk has to play it"}
        return {"clip": v["clip"], "desk": True, **({"desk_why": err} if err else {}),
                "desk_playing": bool(players and players.playing(k))}

    def _video_frame(self, mid: str, w: int, h: int, rgb: bytes) -> None:
        with self.lock:
            if mid in self._media():
                self.__dict__.setdefault("_media_live", {})[mid] = (w, h, rgb, time.monotonic())

    def _video_tick(self, now: float) -> None:
        """Keep the desk's players in step with the effects (a few times a
        second, from the frame builder): a video starts when an effect plays
        it, changes size with the panels, stops with the effect."""
        if now - self.__dict__.get("_video_at", -1.0) < 0.3:
            return
        self._video_at = now
        players = self.__dict__.get("_video_players")
        media = self.__dict__.get("media") or {}
        wanted: dict[str, tuple] = {}
        for f in self.fx:
            if f.get("pix") != "media":
                continue
            mid = f["params"].get("media")
            m = media.get(mid)
            if not m or m.get("kind") != "video" or not m.get("clip") or "_target" not in f:
                continue                    # (not yet laid out: next time, at the right size)
            path = videoplay.clip_path(m["clip"])
            if not path:
                continue
            t = f.get("_target")
            w, h, fit = t if t else (videoplay.FREE_SIZE + ("stretch",))
            if mid not in wanted or w * h > wanted[mid][1] * wanted[mid][2]:
                wanted[mid] = (path, w, h, fit)
        if not wanted and not players:
            return
        if players is None:
            players = self._video_players = videoplay.Players(self._video_frame)
        players.sync(wanted)
        if wanted:
            self._video_keeper()

    def _video_keeper(self) -> None:
        """A video plays with no window open and the desk not live (nothing
        else building frames): this keeps the players in step meanwhile, and
        ends itself once no video has played for a while."""
        t = self.__dict__.get("_video_keep")
        if t is not None and t.is_alive():
            return
        stop = self.__dict__.setdefault("_video_keep_stop", threading.Event())

        def keep() -> None:
            idle = 0.0
            while not stop.wait(0.3):
                now = time.monotonic()
                players = self.__dict__.get("_video_players")
                busy = any(f.get("pix") == "media" for f in self.fx) or bool(players and players.live)
                idle = 0.0 if busy else idle + 0.3
                if idle > 5.0:
                    return
                if now - self.__dict__.get("_video_at", -1.0) > 0.6:
                    with self.lock:
                        self._fx_values(now)      # (what the frame builder does: the players follow it)

        t = self._video_keep = threading.Thread(target=keep, name="haze-video-keeper", daemon=True)
        t.start()

    def _video_stop_all(self) -> None:
        ev = self.__dict__.get("_video_keep_stop")
        if ev:
            ev.set()
        players = self.__dict__.get("_video_players")
        if players:
            players.stop_all()

    def _media_wanted(self) -> dict:
        """For each video playing on panels or a wall: the size and fit its
        frames should be sent at, so they land pixel for pixel (the largest
        when it plays in several places)."""
        out = {}
        for f in self.fx:
            if f.get("pix") != "media" or not f.get("_target"):
                continue
            w, h, fit = f["_target"]
            mid = f["params"].get("media")
            if mid not in out or w * h > out[mid]["w"] * out[mid]["h"]:
                out[mid] = {"w": w, "h": h, "fit": fit}
        return out

    # -- actions --------------------------------------------------------------
    def _pix_heads(self, heads, group) -> list[int]:
        rows = self._fx_targets(heads, group)
        nums = [h["head_no"] for h in rows if pix_mod.units([h])]
        if not nums:
            raise ValueError("none of those lights can change colour")
        return nums

    def _pix_start(self, kind: str, params: dict, nums: list[int]) -> int:
        if len(self.fx) >= 16:
            raise ValueError("too many effects running - stop some first")
        # one painting at a time on a light: a new one takes over
        self.fx = [f for f in self.fx if not (f.get("pix") and set(f["heads"]) & set(nums)
                                              and not f.get("cue_pb"))]
        self._fx_seq += 1
        self.fx.append({"id": self._fx_seq, "pix": kind, "params": dict(params), "heads": list(nums),
                        "t0": time.monotonic(), "duration": None})
        if kind == "media":
            self._video_keeper()
        return self._fx_seq

    PIX_KINDS = ("gradient", "media", "matrix")

    def _pix_run(self, kind: str, params: dict, nums: list[int]) -> dict:
        """Run a kept painting again (a button's or an imported one), checked
        the way its own action checks it."""
        p = {k: v for k, v in (params or {}).items() if k not in ("heads", "group") and not str(k).startswith("_")}
        if kind == "gradient":
            return self._a_run_gradient(heads=nums, **p)
        if kind == "media":
            return self._a_run_media(id=p.get("media"), view=p.get("view", "front"), heads=nums)
        if kind == "matrix":
            return self._a_run_matrix(heads=nums, **p)
        raise ValueError(f"unknown painting {kind!r}")

    def _a_run_gradient(self, colours=None, space="left-right", speed=0.0, beats=None,
                        heads=None, group=None, **_):
        """Colours across the room: two or more, in a direction (left-right,
        stage-out, up, centre-out, around ...), still (speed 0) or
        scrolling (rounds a second, or locked to `beats`)."""
        raw = colours if isinstance(colours, (list, tuple)) else str(colours or "").replace(" and ", ",").split(",")
        names = dict(colournames.COLOR_NAMES)
        hexes = []
        for c in raw:
            c = str(c).strip().lower()
            if not c:
                continue
            hx = c if c.startswith("#") and len(c) in (4, 7) else names.get(c)
            if hx is None:
                raise ValueError(f"which colour is {c!r}?")
            hexes.append(hx)
        if not 2 <= len(hexes) <= 6:
            raise ValueError("a gradient is 2 to 6 colours")
        space = str(space or "left-right")
        if space not in pix_mod.SPACES:
            raise ValueError(f"direction is one of {', '.join(pix_mod.SPACES)}")
        nums = self._pix_heads(heads, group)
        p = {"colours": hexes, "space": space, "speed": _fclamp(speed or 0, 0, 4)}
        if beats not in (None, "", 0, "0", False):
            p["beats"] = self._clean_beats(beats)
            p["speed"] = p["speed"] or 1.0
        fid = self._pix_start("gradient", p, nums)
        n = len(pix_mod.units([h for h in self.patch if h["head_no"] in set(nums)]))
        return {"fx": fid, "heads": len(nums),
                "summary": f"gradient on {len(nums)} light(s), {n} pixel(s), {space}"
                           + (" scrolling" if p["speed"] else "")}

    def _a_media_save(self, name="", w=None, h=None, data=None, kind="image", id=None, source="",
                      frames=1, fps=4, delays=None, clip=None, **_):
        """Keep a picture with the show (the browser sends it shrunk: w x h
        RGB, base64).  kind=video keeps only its name: the screen that
        plays it sends the frames.  kind=ndi: live video from the network,
        `source` its NDI name - the desktop app receives it and sends the
        frames, like a video.  A drawing (from Draw on the panels) can have `frames`, one
        under another in the picture, played `fps` a second - or each for
        its own time, `delays` in seconds (an animated GIF's).  A video's
        `clip`: the id of its file, sent to the desk first (kept on this
        computer, so the show plays it after opening it again)."""
        kind = str(kind or "image")
        if kind not in ("image", "video", "ndi"):
            raise ValueError("kind is image, video or ndi")
        source = str(source or "").strip()[:120]
        if kind == "ndi" and not source:
            raise ValueError("which NDI source? (its name, as the other computer shows it)")
        media = self._media()
        ident = str(id or "") or "m" + os.urandom(3).hex()
        if ident not in media and len(media) >= MAX_MEDIA:
            raise ValueError(f"at most {MAX_MEDIA} pictures and videos")
        entry = {"name": str(name or source or kind).strip()[:40] or kind, "kind": kind}
        if kind == "ndi":
            entry["source"] = source
        if kind == "video" and clip:
            if not videoplay.clip_path(clip):
                raise ValueError("that clip isn't on this computer: send the file again")
            entry["clip"] = "".join(ch for ch in str(clip) if ch.isalnum())[:64]
        if kind == "image":
            n = int(frames or 1)
            if not 1 <= n <= MAX_FRAMES:
                raise ValueError(f"a drawing has 1 to {MAX_FRAMES} frames")
            ww, hh, raw = pix_mod.clean_media(w, h, data, n)
            if ww * hh > MAX_PIXELS:
                raise ValueError("too big to keep: fewer frames or a smaller picture")
            entry.update({"w": ww, "h": hh, "data": base64.b64encode(raw).decode("ascii")})
            if n > 1:
                entry.update({"frames": n, "fps": _fclamp(fps if fps not in (None, "") else 4, 0.2, 30)})
                if isinstance(delays, (list, tuple)) and delays:
                    if len(delays) != n:
                        raise ValueError(f"{n} frames need {n} times, not {len(delays)}")
                    entry["delays"] = [round(_fclamp(d, 0.02, 10.0), 3) for d in delays]
        media[ident] = entry
        return {"id": ident, "media": self.media_public(), "summary": f"{entry['name']} kept with the show"
                + (f" ({entry['frames']} frames)" if entry.get("frames") else "")}

    def _a_media_get(self, id=None, **_):
        """A kept picture's pixels (to draw on it again)."""
        m = self._media().get(str(id))
        if not m or m.get("kind") != "image":
            raise ValueError(f"no picture {id!r}")
        return {"id": str(id), "name": m["name"], "w": m["w"], "h": m["h"], "data": m["data"],
                "frames": m.get("frames", 1), "fps": m.get("fps", 4),
                **({"delays": list(m["delays"])} if m.get("delays") else {})}

    def _a_media_delete(self, id=None, **_):
        if str(id) not in self._media():
            raise ValueError(f"no picture {id!r}")
        self._media().pop(str(id))
        self.fx = [f for f in self.fx if not (f.get("pix") == "media" and f["params"].get("media") == str(id))]
        return {"media": self.media_public(), "summary": "picture deleted"}

    def _wall_heads(self, heads) -> list[dict]:
        nums = [int(n) for n in heads] if heads else list(self.selected)
        hs = [self._head(n) for n in nums]
        hs = [h for h in hs if h is not None and pix_mod.cells(h) > 1]
        if not hs:
            raise ValueError("select the LED panels first")
        return hs

    def _a_panel_wall(self, heads=None, across=None, **_):
        """Hang the selected panels side by side as one screen: `across`
        panels in a row, edge to edge, in the order given (the selection's), from
        where the first one hangs (its top-left corner stays put), all facing
        the way it faces.  Then a picture, a drawing or a pattern can run
        across the whole wall."""
        hs = self._wall_heads(heads)
        n = len(hs)
        across = int(across) if across not in (None, "") else max(1, round(n ** 0.5))
        if not 1 <= across <= n:
            raise ValueError(f"across is 1 to {n} (the panels selected)")
        rot = list(hs[0].get("rot") or [0, 0]) if isinstance(hs[0].get("rot"), (list, tuple)) else [0, 0]
        for h, (x, y, z) in zip(hs, pix_mod.wall_layout(hs, across)):
            h["x"], h["y"], h["z"] = x, y, z
            h["rot"] = list(rot)
        self.patch_rev += 1
        down = -(-n // across)
        got = pix_mod.wall_grid(pix_mod.units(hs))
        size = f"one picture {got[1]} x {got[2]} pixels" if got else "panels of different sizes"
        return {"heads": n, "across": across, "down": down,
                **({"cols": got[1], "rows": got[2]} if got else {}),
                "summary": f"{n} panels in a wall, {across} across x {down} down: {size}"}

    def _a_wall_size(self, heads=None, **_):
        """How big a picture the selected panels show as one wall (pixels
        across x down), and whether they make a wall at all."""
        hs = self._wall_heads(heads)
        got = pix_mod.wall_grid(pix_mod.units(hs))
        if got is None:
            return {"wall": False, "panels": len(hs),
                    "summary": "these panels don't make one screen: overlapping or far apart (Make a wall… lines them up)"}
        cells, w, h = got
        full = len(cells) == w * h
        return {"wall": True, "cols": w, "rows": h, "panels": len(hs), "gaps": not full,
                "summary": f"{len(hs)} panel(s) make a screen {w} x {h} pixels" + ("" if full else " (with gaps)")}

    def _a_set_grid(self, heads=None, cols=None, rows=None, order="rows", start="tl",
                    pitch=None, clear=False, **_):
        """How an LED panel's cells are laid out: cols x rows, wired row by
        row or snaking (or by columns), from a corner.  On the selected
        lights (or `heads`); each must have cols x rows cells.  clear: back
        to the guess (square for a panel, a line for a bar)."""
        nums = [int(n) for n in heads] if heads else sorted(self.selected)
        hs = [self._head(n) for n in nums]
        if not hs:
            raise ValueError("select the panels first")
        if _truthy(clear):
            for h in hs:
                h.pop("grid", None)
            self.patch_rev += 1
            return {"heads": len(hs), "summary": f"{len(hs)} light(s): layout back to the guess"}
        cols, rows = int(cols or 0), int(rows or 0)
        if cols < 1 or rows < 1:
            raise ValueError("columns and rows are 1 or more")
        if order not in pix_mod.ORDERS:
            raise ValueError(f"order is one of {', '.join(pix_mod.ORDERS)}")
        if start not in pix_mod.STARTS:
            raise ValueError("start is tl, tr, bl or br (the corner cell 1 is in)")
        wrong = [h["head_no"] for h in hs if pix_mod.cells(h) != cols * rows]
        if wrong:
            have = sorted({pix_mod.cells(self._head(n)) for n in wrong})
            raise ValueError(f"{cols} x {rows} is {cols * rows} cells; light(s) {', '.join(map(str, wrong[:6]))} "
                             f"have {', '.join(map(str, have))}")
        g = {"cols": cols, "rows": rows, "order": order, "start": start}
        if pitch not in (None, ""):
            g["pitch"] = max(0.005, min(1.0, float(pitch)))
        for h in hs:
            h["grid"] = dict(g)
        self.patch_rev += 1
        return {"heads": len(hs), "grid": g,
                "summary": f"{len(hs)} panel(s): {cols} x {rows}, "
                           + {"rows": "row by row", "snake": "snaking rows", "cols": "column by column",
                              "snake_cols": "snaking columns"}[order]
                           + ", pixel 1 at the " + {"tl": "top left", "tr": "top right", "bl": "bottom left",
                                                    "br": "bottom right"}[start]}

    def _a_run_media(self, id=None, view="front", heads=None, group=None, fit="fit", **_):
        """Lay a picture (or a playing video) over the lights, seen from the
        front or from above: each pixel takes the colour under it.  On each
        panel or across the wall, `fit` says what happens when the shapes
        differ: fit (all of it, black bars), fill (the edges cropped) or
        stretch."""
        if str(id) not in self._media():
            raise ValueError(f"no picture {id!r}")
        if view not in pix_mod.VIEWS:
            raise ValueError("view is front, top, panel (each panel the whole picture) or wall (one picture across the panels)")
        fit = str(fit or "fit")
        if fit not in pix_mod.FITS:
            raise ValueError("fit is fit (the whole picture), fill (crop the edges) or stretch")
        nums = self._pix_heads(heads, group)
        params = {"media": str(id), "view": view}
        if view in ("panel", "wall") and fit != "fit":
            params["fit"] = fit
        fid = self._pix_start("media", params, nums)
        return {"fx": fid, "heads": len(nums),
                "summary": f"{self._media()[str(id)]['name']} on {len(nums)} light(s), "
                           + ("each panel the whole picture" if view == "panel"
                              else "one picture across the wall" if view == "wall" else f"from the {view}")}

    def _a_run_matrix(self, effect=None, colours=None, direction="right", size=None, text="",
                      each=False, speed=0.5, beats=None, heads=None, group=None, **_):
        """A pixel pattern over the lights (QLC+'s RGB matrices): stripes,
        wipe, plasma, waves, sparkle, balls, circles, checker, chase or
        scrolling text, in 1-4 colours (the second is the background).
        Over the selected lights seen from the front, or `each` panel on
        its own.  speed: rounds a second (or `beats` a round)."""
        p = pix_mod.clean_matrix(effect, colours, direction, size, text, _truthy(each))
        p["speed"] = _fclamp(speed if speed not in (None, "") else 0.5, 0.01, 8)
        if beats not in (None, "", 0, "0", False):
            p["beats"] = self._clean_beats(beats)
        nums = self._pix_heads(heads, group)
        fid = self._pix_start("matrix", p, nums)
        n = len(pix_mod.units([h for h in self.patch if h["head_no"] in set(nums)]))
        return {"fx": fid, "heads": len(nums),
                "summary": f"{pix_mod.MATRIX[p['effect']].split(' (')[0].lower()} on {len(nums)} light(s), {n} pixel(s)"
                           + (", each panel on its own" if p["each"] else "")}

    # -- the feed: a video's frames (not an action: 25 a second) ---------------
    def media_frame(self, id, w, h, data) -> dict:
        ww, hh, raw = pix_mod.clean_media(w, h, data)
        with self.lock:
            if str(id) not in self._media():
                raise ValueError(f"no video {id!r}")
            live = self.__dict__.setdefault("_media_live", {})
            live[str(id)] = (ww, hh, raw, time.monotonic())
        return {"ok": True}

    def _media_pixels(self, ident: str, now: float | None = None):
        live = (self.__dict__.get("_media_live") or {}).get(ident)
        if live:
            return live[0], live[1], live[2]          # the latest frame (held when it stops)
        m = self._media().get(ident)
        if not m or m.get("kind") != "image":
            return None
        cache = self.__dict__.setdefault("_media_raw", {})
        got = cache.get(ident)
        if got is None or got[0] is not m:
            got = cache[ident] = (m, base64.b64decode(m["data"]))
        n = int(m.get("frames") or 1)
        if n == 1:
            return m["w"], m["h"], got[1]
        fh = m["h"] // n
        t = time.monotonic() if now is None else now
        delays = m.get("delays")
        if delays:
            # each frame its own time (an animated GIF): where in the loop are we
            cache = self.__dict__.setdefault("_media_cum", {})
            got_cum = cache.get(ident)
            if got_cum is None or got_cum[0] is not delays:
                cum, s = [], 0.0
                for d in delays:
                    s += float(d)
                    cum.append(s)
                got_cum = cache[ident] = (delays, cum)
            cum = got_cum[1]
            at = t % cum[-1]
            k = next((i for i, c in enumerate(cum) if at < c), n - 1)
        else:
            k = int(t * float(m.get("fps") or 4)) % n
        size = m["w"] * fh * 3
        return m["w"], fh, got[1][k * size:(k + 1) * size]

    # -- one frame -------------------------------------------------------------
    def _pix_units(self, row: dict) -> list[dict]:
        key = (self.patch_rev, tuple(row["heads"]))
        cached = row.get("_units")
        if cached and cached[0] == key:
            return cached[1]
        by_no = {h["head_no"]: h for h in self.patch}
        us = pix_mod.units([by_no[n] for n in row["heads"] if n in by_no])
        row["_units"] = (key, us)
        return us

    def _pix_values(self, row: dict, rounds: float, out: dict) -> None:
        us = self._pix_units(row)
        if not us:
            return
        p = row["params"]
        by_no = {h["head_no"]: h for h in self.patch}
        if row["pix"] == "gradient":
            ckey = ("g", p["space"], self.patch_rev, tuple(row["heads"]))
            if row.get("_along", (None,))[0] != ckey:
                row["_along"] = (ckey, pix_mod.along(us, p["space"]))
            pos = row["_along"][1]
            cols = [pix_mod.gradient_at(p["colours"], pix_mod.scroll(f, rounds) if p.get("speed") else f) for f in pos]
        elif row["pix"] == "matrix":
            each = bool(p.get("each"))
            ckey = ("x", each, self.patch_rev, tuple(row["heads"]))
            if row.get("_plane", (None,))[0] != ckey:
                pts = pix_mod.panel_points(us) if each else pix_mod.plane(us, "front")
                wall = None if each or not all("col" in x for x in us) else pix_mod.wall_grid(us)
                if each:
                    g = next((x for x in us if x.get("rows", 1) > 1), None)
                    size = (g["cols"], g["rows"]) if g else pix_mod.grid_size(pts)
                elif wall:
                    # panels side by side: one pattern across the wall, pixel for pixel
                    cells, ww, hh = wall
                    pts, size = [((c + 0.5) / ww, (r + 0.5) / hh) for c, r in cells], (ww, hh)
                else:
                    size = pix_mod.grid_size(pts)
                row["_plane"] = (ckey, pts, size)
            cols = pix_mod.matrix_frame(p, row["_plane"][1], rounds, row["_plane"][2])
        else:
            ckey = ("m", p["view"], self.patch_rev, tuple(row["heads"]))
            if row.get("_plane", (None,))[0] != ckey:
                pts = pix_mod.panel_points(us) if p["view"] == "panel" else pix_mod.wall_points(us) \
                    if p["view"] == "wall" else pix_mod.plane(us, p["view"])
                # the screen each pixel belongs to (cols x rows): the wall's, or its own panel's
                if p["view"] == "wall":
                    got_w = pix_mod.wall_grid(us)
                    size = (got_w[1], got_w[2]) if got_w else pix_mod.grid_size(pts)
                    screens = [size] * len(pts)
                elif p["view"] == "panel":
                    screens = [(x.get("cols", 1), x.get("rows", 1)) for x in us]
                    size = max(screens, key=lambda s: s[0] * s[1]) if screens else (1, 1)
                else:
                    screens, size = None, None
                row["_plane"] = (ckey, pts, screens)
                # a video playing here sends its frames shaped for this screen
                row["_target"] = (pix_mod.shaped_size(*size) + (p.get("fit", "fit"),)) if size else None
            pts, screens = row["_plane"][1], row["_plane"][2]
            got = self._media_pixels(p["media"])      # (a video before its first frame: nothing yet)
            if got is None:
                return
            w, h, raw = got
            if screens:
                # each pixel's centre onto the picture, the picture fitted (or
                # filling, or stretched) to its screen: a 5 x 5 drawing lands
                # pixel for pixel on a 5 x 5 panel, a 10 x 10 on a wall of four
                def ctr(u, n):
                    return (u * n - 0.5) / (n - 1) if n > 1 else 0.5
                fit = p.get("fit", "fit")
                cols = []
                for (u, v), (tw, th) in zip(pts, screens):
                    at = pix_mod.fit_uv(u, v, w, h, tw, th, fit)
                    cols.append((0, 0, 0) if at is None else pix_mod.sample(w, h, raw, ctr(at[0], w), ctr(at[1], h)))
            else:
                cols = [pix_mod.sample(w, h, raw, u, v) for u, v in pts]
        for unit, (r, g, b) in zip(us, cols):
            head = by_no.get(unit["n"])
            if head is None:
                continue
            vals = self._colour_values(head, "#%02x%02x%02x" % (r, g, b))
            dst = out.setdefault(unit["n"], {})
            k = unit["k"]
            if k is None:
                dst.update(vals)
                continue
            reps = merge._repeated(head["map"])
            for role, v in vals.items():
                if role in reps:
                    if k <= reps[role]:
                        dst[f"{role}@{k}"] = v
                elif k == 1:
                    dst[role] = v               # a single channel of the light, once
