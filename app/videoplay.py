"""The desk plays videos itself: no browser window needed.

A video on the panels (or laid over the rig) is a clip kept on this computer
(the screens folder, like the stage screens' clips).  While an effect plays
it, the desk runs FFmpeg on the clip: FFmpeg decodes it, loops it, keeps it
at its own speed and shrinks each frame to exactly the size the panels want
(the wall's pixels, filled / fitted / stretched), and hands the frames over
as plain RGB.  The engine takes them like the browser's.

FFmpeg is a free program the desk doesn't ship: it is found as HAZE_FFMPEG
(HAZE_FFMPEG=off: never),
in the desk's own folder (desktop/ffmpeg/), in the data folder (video/), or
on the PATH (run-desktop installs it).  Without it a browser window plays
the clip instead, as before.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import threading
import time
from pathlib import Path

from app import config

CLIP_TYPES = (".mp4", ".webm", ".mov")
FPS = 25
FREE_SIZE = (64, 64)        # laid over the rig (front / from above): the picture stretched, sampled by position
RESTART_S = 5.0             # a clip that stopped (a bad file): try again after this long

_found: tuple[float, str | None] | None = None


def find_ffmpeg() -> str | None:
    """FFmpeg's path on this computer, or None (looked up again each minute,
    so installing it while the desk runs is noticed)."""
    global _found
    now = time.monotonic()
    if _found and now - _found[0] < 60:
        return _found[1]
    exe = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
    if os.environ.get("HAZE_FFMPEG", "").lower() == "off":
        _found = (now, None)                # (the desk doesn't play videos itself: a window does)
        return None
    tries = [os.environ.get("HAZE_FFMPEG", ""),
             str(config.ROOT / "desktop" / "ffmpeg" / exe), str(config.DATA / "video" / exe)]
    if os.name == "nt":
        # winget's links folder: on the PATH only for windows opened after the install
        tries.append(str(Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Links" / exe))
    got = next((t for t in tries if t and Path(t).is_file()), None) or shutil.which("ffmpeg")
    _found = (now, got)
    return got


def forget() -> None:
    """Look for FFmpeg afresh next time (the tests)."""
    global _found
    _found = None


def clip_path(ident) -> Path | None:
    """A kept clip's file, by its id (the screens folder)."""
    ident = "".join(ch for ch in str(ident or "") if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in CLIP_TYPES:
        p = config.DATA / "screens" / (ident + ext)
        if p.is_file():
            return p
    return None


def _filter(w: int, h: int, fit: str) -> str:
    """FFmpeg's picture steps: shrunk to w x h (each pixel the average of what
    it covers), filled (cropped), fitted (black bars) or stretched."""
    scale = f"scale={w}:{h}"
    if fit == "fill":
        chain = f"{scale}:force_original_aspect_ratio=increase:flags=area,crop={w}:{h}"
    elif fit == "fit":
        chain = f"{scale}:force_original_aspect_ratio=decrease:flags=area,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2"
    else:
        chain = f"{scale}:flags=area"
    return f"{chain},setsar=1,fps={FPS}"


class Player:
    """One clip playing, looped, at w x h: each frame to `on_frame(w, h, rgb)`."""

    def __init__(self, exe: str, path: Path, w: int, h: int, fit: str, on_frame):
        self.path, self.w, self.h, self.fit = path, w, h, fit
        self.on_frame = on_frame
        self.error = ""
        self.frames = 0
        self.ended_at = 0.0
        self._stop = threading.Event()
        cmd = [exe, "-hide_banner", "-loglevel", "error", "-nostdin", "-stream_loop", "-1", "-re",
               "-i", str(path), "-an", "-vf", _filter(w, h, fit), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self.proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     creationflags=flags)
        self.thread = threading.Thread(target=self._run, name="haze-video", daemon=True)
        self.thread.start()

    def _run(self) -> None:
        size = self.w * self.h * 3
        out = self.proc.stdout
        try:
            while not self._stop.is_set():
                buf = b""
                while len(buf) < size:
                    chunk = out.read(size - len(buf))
                    if not chunk:
                        break
                    buf += chunk
                if len(buf) < size:
                    break
                self.frames += 1
                try:
                    self.on_frame(self.w, self.h, buf)
                except Exception:           # (the engine said no: the next frame)
                    pass
        finally:
            if not self._stop.is_set():
                err = b""
                try:
                    self.proc.wait(timeout=2)
                    err = self.proc.stderr.read() or b""
                except (OSError, subprocess.TimeoutExpired):
                    pass
                text = err.decode("utf-8", "replace").strip().splitlines()
                self.error = ("the video player stopped: " + text[-1][:160]) if text \
                    else "the video player stopped (the clip can't be read)"
            self.ended_at = time.monotonic()

    @property
    def alive(self) -> bool:
        return self.thread.is_alive()

    def stop(self) -> None:
        self._stop.set()
        try:
            self.proc.kill()
        except OSError:
            pass
        try:
            self.proc.wait(timeout=2)
        except (OSError, subprocess.TimeoutExpired):
            pass
        for f in (self.proc.stdout, self.proc.stderr):
            try:
                f.close()
            except OSError:
                pass


class Players:
    """The clips the desk is playing now: kept in step with what the
    effects want (start, change size, stop)."""

    def __init__(self, on_frame):
        self.on_frame = on_frame            # (media id, w, h, rgb)
        self.live: dict[str, Player] = {}
        self.errors: dict[str, tuple[float, str]] = {}
        self.lock = threading.Lock()

    def sync(self, wanted: dict) -> None:
        """wanted: media id -> (clip path, w, h, fit)."""
        exe = find_ffmpeg()
        with self.lock:
            for mid in list(self.live):
                p = self.live[mid]
                want = wanted.get(mid)
                if want is None or not exe or (p.path, p.w, p.h, p.fit) != want or not p.alive:
                    if not p.alive and p.error:
                        self.errors[mid] = (p.ended_at, p.error)
                    p.stop()
                    del self.live[mid]
            if not exe:
                return
            now = time.monotonic()
            for mid, (path, w, h, fit) in wanted.items():
                if mid in self.live:
                    continue
                failed = self.errors.get(mid)
                if failed and now - failed[0] < RESTART_S:
                    continue
                try:
                    self.live[mid] = Player(exe, path, w, h, fit, lambda ww, hh, rgb, m=mid: self.on_frame(m, ww, hh, rgb))
                    self.errors.pop(mid, None)
                except OSError as exc:
                    self.errors[mid] = (now, f"FFmpeg didn't start ({exc})")
            for mid in list(self.errors):
                if mid not in wanted:
                    del self.errors[mid]

    def playing(self, mid: str) -> bool:
        p = self.live.get(mid)
        return bool(p and p.alive)

    def error(self, mid: str) -> str:
        e = self.errors.get(mid)
        return e[1] if e else ""

    def stop_all(self) -> None:
        with self.lock:
            for p in self.live.values():
                p.stop()
            self.live.clear()
