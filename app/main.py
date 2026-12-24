"""Haze desktop server - stdlib only.

Run:  python app/main.py   (or run-desktop.bat / run-desktop.sh for the app)
Then: http://localhost:8787
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import html
import json
import mimetypes
import os
import re
import struct
import sys
import threading
import time as _time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import hmac
from urllib.parse import parse_qs, urlparse

# Works both as `python app/main.py` and `python -m app.main`.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import (artnet, autoshow, showkit, rekordbox, bugreport, config, console_ai, dmxin, fixlib, localai, manual,  # noqa: E402
                 fixture_kind, fixtures, gdtf_geom, gdtfshare, llm, midi, mvr, profiles, rdm, roomshape, streamdeck)
from app import engine as engine_mod  # noqa: E402
from app.engine_support import channel_role  # noqa: E402
from tools import import_gdtf  # noqa: E402

# GDTF archives arrive as base64 in a JSON body; a big profile is a few MB.
MAX_BODY = 30 * 1024 * 1024

_MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
    ".jpg": "image/jpeg", ".woff2": "font/woff2", ".glb": "model/gltf-binary",
    ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json", ".mp4": "video/mp4",
}

# One GDTF Share client for the process.  It owns the session cookie, so
# it has to be a singleton: a per-request client would drop the 2-hour
# login every call and the operator would be asked to sign in again on
# every search.  Created lazily so importing main does not touch disk.
_SHARE: gdtfshare.GdtfShare | None = None


def _ai_noted(result):
    """An AI answer, with "Gemini limit reached - using the offline AI"
    when the switch fell back (Auto)."""
    if isinstance(result, dict) and llm.last_used == "local" and llm.last_note:
        result = {**result, "ai_note": llm.last_note}
    return result


def gdtf_share() -> gdtfshare.GdtfShare:
    global _SHARE
    if _SHARE is None:
        _SHARE = gdtfshare.GdtfShare(
            config.DB_PATH, config.GDTF_SHARE_CACHE,
            user=config.GDTF_SHARE_USER,
            password=config.GDTF_SHARE_PASSWORD,
            timeout=config.GDTF_SHARE_TIMEOUT)
    return _SHARE


def gdtf_at_hand(name: str) -> bool:
    """The 3D reads every .gdtf from one folder (GDTF_SHARE_CACHE).  A file
    imported from fixtures_inbox/ stays in the inbox, so its own 3D body was
    never found and the light showed the drawn stand-in: copy it over the
    first time it's wanted (lights imported long ago included)."""
    name = Path(str(name or "")).name
    if not name.lower().endswith(".gdtf"):
        return False
    dest = config.GDTF_SHARE_CACHE / name
    if dest.is_file():
        return True
    try:
        found = next((p for p in config.INBOX.rglob("*") if p.name == name and p.is_file()), None)
    except OSError:
        found = None
    if not found:
        return False
    try:
        config.GDTF_SHARE_CACHE.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(found.read_bytes())
    except OSError:
        return False
    gdtf_geom.clear_manifest_cache()            # a stand-in built before is stale now
    return True


# Floor plans (an image, or a PDF page the browser rendered to PNG) are
# stored content-addressed beside the show data; the venue keeps only the id.
_UNDERLAY_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp"}
_UNDERLAY_MAX = 15 * 1024 * 1024


def _underlay_dir() -> Path:
    return config.DATA / "underlays"


def save_underlay(body: dict) -> dict:
    raw = str(body.get("data") or "")
    if raw.startswith("data:"):
        raw = raw.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError(f"floor plan is not valid base64: {exc}") from exc
    if not data or len(data) > _UNDERLAY_MAX:
        raise ValueError("floor plan must be an image under 15 MB")
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        ext = ".png"
    elif data[:3] == b"\xff\xd8\xff":
        ext = ".jpg"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        ext = ".webp"
    else:
        raise ValueError("floor plan must be PNG, JPEG or WebP "
                         "(a PDF is rendered to an image in the browser)")
    ident = hashlib.sha256(data).hexdigest()[:32]
    folder = _underlay_dir()
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (ident + ext)).write_bytes(data)
    return {"id": ident, "bytes": len(data), "type": ext[1:]}


# A 3D model of the room (Arrange -> Draw -> 3D model of the room), kept by
# its hash like a floor plan.  glTF must have its data inside (a .glb, or a
# .gltf with embedded buffers): a separate .bin could not come with it.
_SHELL_TYPES = {".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".obj": "text/plain",
                ".stl": "model/stl", ".dae": "model/vnd.collada+xml"}
_SHELL_MAX = 20 * 1024 * 1024


def _shell_dir() -> Path:
    return config.DATA / "room_models"


def save_shell(body: dict) -> dict:
    raw = str(body.get("data") or "")
    if raw.startswith("data:"):
        raw = raw.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError(f"the model is not valid base64: {exc}") from exc
    if not data or len(data) > _SHELL_MAX:
        raise ValueError("a room model must be under 20 MB (export it with fewer details, or as a .glb)")
    head = data[:2048].lstrip(b"\xef\xbb\xbf \t\r\n")
    if data[:4] == b"glTF":
        ext = ".glb"
    elif head[:1] == b"{" and b'"asset"' in data[:200000]:
        if b'"uri"' in data and b'"uri":"data:' not in data.replace(b" ", b"") and b".bin" in data:
            raise ValueError("this .gltf keeps its data in a separate .bin file: export a .glb (one file) instead")
        ext = ".gltf"
    elif b"<COLLADA" in head or (head[:5] == b"<?xml" and b"COLLADA" in data[:4096]):
        ext = ".dae"
    elif head[:5].lower() == b"solid" or (len(data) > 84 and len(data) == 84 + 50 * int.from_bytes(data[80:84], "little")):
        ext = ".stl"
    elif any(line.startswith((b"v ", b"f ", b"o ", b"g ", b"mtllib")) for line in head.splitlines()):
        ext = ".obj"
    else:
        raise ValueError("a room model is a .glb / .gltf, .obj, .stl or .dae (SketchUp: File -> Export -> 3D Model -> COLLADA)")
    ident = hashlib.sha256(data).hexdigest()[:32]
    folder = _shell_dir()
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (ident + ext)).write_bytes(data)
    return {"id": ident, "bytes": len(data), "type": ext[1:]}


def shell_path(ident: str) -> Path | None:
    ident = "".join(ch for ch in ident if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in _SHELL_TYPES:
        p = _shell_dir() / (ident + ext)
        if p.is_file():
            return p
    return None


# Show audio for the timeline, stored the same way.
_AUDIO_TYPES = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
                ".m4a": "audio/mp4", ".flac": "audio/flac"}


def save_audio(body: dict) -> dict:
    raw = str(body.get("data") or "")
    if raw.startswith("data:"):
        raw = raw.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError(f"audio is not valid base64: {exc}") from exc
    if not data or len(data) > MAX_BODY:
        raise ValueError("audio must be under 22 MB")
    if data[:3] == b"ID3" or data[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        ext = ".mp3"
    elif data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        ext = ".wav"
    elif data[:4] == b"OggS":
        ext = ".ogg"
    elif data[:4] == b"fLaC":
        ext = ".flac"
    elif data[4:8] == b"ftyp":
        ext = ".m4a"
    else:
        raise ValueError("audio must be MP3, WAV, OGG, FLAC or M4A")
    ident = hashlib.sha256(data).hexdigest()[:32]
    folder = config.DATA / "audio"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (ident + ext)).write_bytes(data)
    return {"id": ident, "bytes": len(data), "type": ext[1:]}


def audio_path(ident: str) -> Path | None:
    ident = "".join(ch for ch in ident if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in _AUDIO_TYPES:
        p = config.DATA / "audio" / (ident + ext)
        if p.is_file():
            return p
    return None


# Clips and pictures for the LED screens of the 3D room: sent raw (not as
# JSON - a clip is often hundreds of MB), streamed to disk, kept by content.
SCREEN_TYPES = {".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
                ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp"}
SCREEN_MAX = 500 * 1024 * 1024
UPLOAD_TYPE = "application/x-haze-upload"
RAW_UPLOAD_ROUTES = frozenset({"/api/console/screen_media", "/api/mvr/import", "/api/console/unpack"})


def read_upload(stream, length: int, limit: int) -> bytes:
    """A raw upload's bytes, at most `limit`."""
    if length <= 0:
        raise ValueError("no file sent")
    if length > limit:
        raise ValueError(f"at most {limit // (1024 * 1024)} MB")
    buf, left = bytearray(), length
    while left > 0:
        chunk = stream.read(min(1 << 20, left))
        if not chunk:
            raise ValueError("the upload stopped half-way")
        buf += chunk
        left -= len(chunk)
    return bytes(buf)


def _screen_dir() -> Path:
    return config.DATA / "screens"


def screen_kind(head: bytes) -> str | None:
    """The file type from its first bytes (never trust a name or a header)."""
    if head[4:8] == b"ftyp":
        return ".mov" if head[8:10] == b"qt" else ".mp4"
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return ".webm"
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if head[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp"
    return None


def save_screen_media(stream, length: int) -> dict:
    """Write `length` bytes from `stream` to the screens folder."""
    if length <= 0:
        raise ValueError("no file sent")
    if length > SCREEN_MAX:
        raise ValueError(f"a screen clip or picture is at most {SCREEN_MAX // (1024 * 1024)} MB")
    folder = _screen_dir()
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / f".upload-{os.urandom(6).hex()}"
    digest = hashlib.sha256()
    head = b""
    left = length
    try:
        with tmp.open("wb") as fh:
            while left > 0:
                chunk = stream.read(min(1 << 20, left))
                if not chunk:
                    raise ValueError("the upload stopped half-way")
                if len(head) < 16:
                    head += chunk[:16 - len(head)]
                digest.update(chunk)
                fh.write(chunk)
                left -= len(chunk)
        ext = screen_kind(head)
        if ext is None:
            raise ValueError("a screen shows MP4, WebM or MOV clips and PNG, JPEG or WebP pictures")
        ident = digest.hexdigest()[:32]
        dest = folder / (ident + ext)
        if not dest.exists():
            # (named by its content: one already there is this very clip - kept
            # as it is, never written over, which Windows refuses while the 3D
            # plays it or a virus scanner reads it)
            for attempt in range(6):
                try:
                    tmp.replace(dest)
                    break
                except PermissionError:
                    if dest.exists():
                        break                       # (the same clip, sent twice at once: it's there)
                    if attempt == 5:
                        raise
                    _time.sleep(0.1 * (attempt + 1))  # (Windows: a scanner holding the new file a moment)
    finally:
        if tmp.exists():
            tmp.unlink()
    kind = "clip" if ext in (".mp4", ".webm", ".mov") else "image"
    return {"id": ident, "kind": kind, "type": ext[1:], "bytes": length}


def screen_media_path(ident: str) -> Path | None:
    ident = "".join(ch for ch in ident if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in SCREEN_TYPES:
        p = _screen_dir() / (ident + ext)
        if p.is_file():
            return p
    return None


def underlay_path(ident: str) -> Path | None:
    ident = "".join(ch for ch in ident if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in _UNDERLAY_TYPES:
        p = _underlay_dir() / (ident + ext)
        if p.is_file():
            return p
    return None


class Handler(BaseHTTPRequestHandler):
    server_version = "Haze/0.1"
    protocol_version = "HTTP/1.1"

    def handle(self) -> None:
        """Swallow connection resets (browser tabs closing / server stop)."""
        try:
            super().handle()
        except (ConnectionResetError, BrokenPipeError):
            pass

    # -- helpers ---------------------------------------------------------
    def log_message(self, fmt: str, *args) -> None:  # quieter than default
        line = str(args[0]) if args else ""
        # the live feeds (sound readings, lite polls) would drown the log
        if "/api/" in line and "/api/console/sound" not in line and "/api/console/media_frame" not in line \
                and "lite=1" not in line:
            print(f"[http] {self.address_string()} {fmt % args}")

    def _json(self, obj, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._security_headers()
        self.end_headers()
        self.wfile.write(body)

    def _ranged(self, path: Path, mime: str) -> None:
        """A large file, streamed, with byte ranges (video seeks and loops)."""
        size = path.stat().st_size
        start, end = 0, size - 1
        m = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range") or "")
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self._security_headers()
                self.end_headers()
                return
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Cache-Control", "private, max-age=604800")
        self._security_headers()
        self.end_headers()
        with path.open("rb") as fh:
            fh.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = fh.read(min(1 << 20, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def _read_body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise ValueError("payload too large (max 30 MB)")
        raw = self.rfile.read(length) if length else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def _json_bytes(self, data: bytes, ext: str = "") -> None:
        """A GDTF model file, typed by its extension."""
        mime = {
            ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
            ".3ds": "application/octet-stream", ".obj": "text/plain",
            ".stl": "model/stl",
        }.get((ext or "").lower(), "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        # Content-addressed URLs: the bytes never change.
        self.send_header("Cache-Control", "public, max-age=604800")
        self._security_headers()
        self.end_headers()
        self.wfile.write(data)

    def _file(self, path: Path, status: int = 200, fill: dict | None = None) -> None:
        """Serve a static file; `no-cache` + ETag so clients revalidate.
        `fill`: placeholders replaced in the text (the desk's name)."""
        if not path.is_file():
            self._lost(404, "not found")
            return
        data = path.read_bytes()
        if fill:
            text = data.decode("utf-8")
            for key, value in fill.items():
                text = text.replace(key, html.escape(str(value)))
            data = text.encode("utf-8")
        # Explicit web types: Windows registry often maps .js to text/plain.
        mime = _MIME.get(path.suffix.lower()) or \
            mimetypes.guess_type(str(path))[0]
        etag = '"%s-%d"' % (hashlib.sha256(data).hexdigest()[:16], len(data))
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
            self._security_headers()
            self.end_headers()
            return
        self.send_response(status)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", "no-cache")
        self._security_headers()
        self.end_headers()
        self.wfile.write(data)

    _LOST = {404: ("This page isn't here", "The address is old, or has a typing mistake in it."),
             401: ("This desk asks for its code", "Open the remote and type the code the desk shows."),
             403: ("This page isn't here", "The desk doesn't show this address.")}

    def _lost(self, status: int, error: str) -> None:
        """No such page, or not without the code: a page for a person at a browser, JSON for a program."""
        page = config.WEB / "lost.html"
        if self.command != "GET" or "text/html" not in (self.headers.get("Accept") or "") or not page.is_file():
            self._json({"error": error}, status)
            return
        title, says = self._LOST[status]
        self._file(page, status=status, fill={"{{TITLE}}": title, "{{SAYS}}": says})

    def _security_headers(self) -> None:
        """Headers on every response (200 and 304 alike)."""
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")

    # -- auth ------------------------------------------------------------
    def _authorised(self) -> bool:
        """Token check (constant time, header only - never the query string).

        Loopback binds need no token; a network bind requires one.
        """
        token = config.CONSOLE_TOKEN
        if not token:
            return not config.requires_token()
        return hmac.compare_digest(self.headers.get("X-Haze-Token") or "", token)

    # Everything under /api/ needs the token unless it is listed here: a new
    # endpoint is private until deliberately made public.  These two are
    # read-only and let the shell render before a token is entered.
    PUBLIC_API_GET = frozenset({"/api/status", "/api/fixtures"})

    def _needs_auth(self, route: str, method: str) -> bool:
        if not route.startswith("/api/"):
            return False        # a static file; reads nothing sensitive
        if route == "/api/request":
            return False        # (the requests page: its own code, checked there - it can only ask)
        if method == "GET" and route in self.PUBLIC_API_GET:
            return False
        return True

    LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "[::1]"})

    def _host_name(self, value: str) -> str:
        value = (value or "").strip().lower()
        if value.startswith("["):                      # [::1]:8787
            return value[:value.find("]") + 1]
        return value.rsplit(":", 1)[0] if value.count(":") == 1 else value

    def _same_origin(self, method: str) -> str | None:
        """Refuse requests a web page on another site could have made.

        Two attacks reach a desk on 127.0.0.1 with no token at all:

        * cross-site requests - any page the operator visits can POST a
          `text/plain` body at localhost, which the browser sends without
          asking.  So a write must be `application/json` (which forces a
          CORS preflight this server never approves) and, when the browser
          names an Origin, that origin must be this server.
        * DNS rebinding - a hostile name that resolves to 127.0.0.1 makes
          the browser treat the desk as that site.  On a loopback bind the
          Host header must therefore be a loopback name.

        Returns the reason to refuse, or None.
        """
        host = self._host_name(self.headers.get("Host", ""))
        if not config.requires_token() and host and \
                host not in self.LOOPBACK_HOSTS:
            return "unexpected Host header"
        origin = self.headers.get("Origin")
        if origin and origin != "null":
            o_host = self._host_name(urlparse(origin).netloc)
            if o_host != host or urlparse(origin).port != \
                    urlparse("//" + (self.headers.get("Host") or "")).port:
                return "cross-origin request refused"
        elif origin == "null":
            return "cross-origin request refused"
        if method == "POST":
            ctype = (self.headers.get("Content-Type") or "").split(";")[0]
            # a raw upload uses a type of its own: not one a plain HTML form
            # can send either, so it still needs the CORS preflight
            want = UPLOAD_TYPE if urlparse(self.path).path in RAW_UPLOAD_ROUTES else "application/json"
            if ctype.strip().lower() != want:
                return f"requests must be {want}"
        return None

    def _deny(self) -> None:
        self._lost(401, "unauthorised - set CONSOLE_TOKEN in .env, or bind to 127.0.0.1")

    # -- routing ---------------------------------------------------------
    def do_GET(self) -> None:
        url = urlparse(self.path)
        route = url.path

        if route in ("/", "/index.html", "/console.html"):
            return self._file(config.WEB / "index.html", fill={"{{APP_NAME}}": config.APP_NAME})
        if route == "/" + config.APP_LOGO:
            logo = config.logo_path()
            return self._file(logo) if logo else self._json({"error": "not found"}, 404)
        if route in ("/remote.html", "/remote/manifest.webmanifest"):
            # the home-screen icon's name: the venue's (the phone's "Add to
            # Home Screen" box shows it, to keep or type over)
            from app import remote
            label = remote.home_name(engine_mod.ENGINE)
            if route == "/remote.html":
                return self._file(config.WEB / "remote.html", fill={"{{REMOTE_NAME}}": label})
            data = json.loads((config.WEB / "remote" / "manifest.webmanifest").read_text(encoding="utf-8"))
            data.update(name=f"{label} - Haze remote" if label != "Haze" else "Haze remote", short_name=label[:12])
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/manifest+json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self._security_headers()
            self.end_headers()
            self.wfile.write(body)
            return None
        if route == "/hello.json" and config.requires_token():
            # "is this Haze, and which desk?" - asked by the phone remote from the
            # desk's address before it moves to the desk's name (haze.local), so
            # any page may ask; the id is a one-way mark of the pairing code
            from app import remote
            body = json.dumps({"haze": True, "id": remote.desk_id()}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self._security_headers()
            self.end_headers()
            self.wfile.write(body)
            return None
        if route.startswith("/api/"):
            query = {k: v[0] for k, v in parse_qs(url.query).items()}
            refused = self._same_origin("GET")
            if refused:
                return self._json({"error": refused}, 403)
            if self._needs_auth(route, "GET") and not self._authorised():
                return self._deny()
            try:
                return self._api_get(route, query)
            except (ValueError, TypeError, KeyError) as exc:
                return self._json({"error": f"bad request: {exc}"}, 400)
            except Exception as exc:  # noqa: BLE001 - surface to the UI
                return self._json({"error": str(exc)}, 500)

        candidate = (config.WEB / route.lstrip("/")).resolve()
        if config.WEB.resolve() in candidate.parents or candidate == config.WEB.resolve():
            return self._file(candidate)
        self._lost(403, "forbidden")

    def do_POST(self) -> None:
        url = urlparse(self.path)
        route = url.path
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        refused = self._same_origin("POST")
        if refused:
            return self._json({"error": refused}, 403)
        if self._needs_auth(route, "POST") and not self._authorised():
            return self._deny()
        if route == "/api/request":
            # a DJ / host asking from a phone (web/requests.html): only with
            # the requests code (or the desk's own token)
            from app import djrequests
            eng = engine_mod.ENGINE
            try:
                body = self._read_body()
            except (ValueError, json.JSONDecodeError):
                body = {}
            if eng is None or not (djrequests.allowed(eng, self.headers.get("X-Haze-Request") or "") or self._authorised()):
                return self._json({"ok": False, "error": "the request code isn't right - ask the operator for the link"}, 403)
            client = str(body.get("client") or "")[:40]
            if body.get("text"):
                try:
                    djrequests.add(eng, body["text"], body.get("who") or "", client)
                except ValueError as exc:
                    return self._json({"ok": False, "error": str(exc)})
            return self._json({"ok": True, "mine": djrequests.mine(eng, client)})
        if route == "/api/console/screen_media":
            try:
                length = int(self.headers.get("Content-Length") or 0)
                return self._json(save_screen_media(self.rfile, length))
            except ValueError as exc:
                self.close_connection = True            # the rest of the body is unread
                return self._json({"error": str(exc)}, 400)
            except OSError as exc:
                # (the disk said no: say so, rather than hang up on the screen)
                self.close_connection = True
                return self._json({"error": f"couldn't keep the clip on this computer: {exc}"}, 500)
        if route == "/api/ai/pack":
            # an AI pack picked in Settings -> AI, streamed straight to DATA/ai
            try:
                out = localai.receive_pack(self.rfile, int(self.headers.get("Content-Length") or 0),
                                           query.get("name", ""))
            except ValueError as exc:
                self.close_connection = True
                return self._json({"error": str(exc)}, 400)
            return self._json({**out, "ai": llm.public()})
        if route == "/api/console/unpack":
            # The show's name -> Bring in, send out -> Open everything from a file: a show with its
            # fixtures, per-model settings and files (app/showpack.py)
            from app import showpack
            try:
                data = read_upload(self.rfile, int(self.headers.get("Content-Length") or 0), showpack.MAX_BYTES)
            except ValueError as exc:
                self.close_connection = True
                return self._json({"error": str(exc)}, 400)
            try:
                return self._json({"ok": True, **showpack.restore(engine_mod.ENGINE, data)})
            except ValueError as exc:
                return self._json({"ok": False, "error": str(exc)})
        if route == "/api/mvr/import":
            # a plot from Vectorworks / Capture / grandMA3...: patched and placed
            try:
                data = read_upload(self.rfile, int(self.headers.get("Content-Length") or 0), mvr.MAX_BYTES)
            except ValueError as exc:
                self.close_connection = True
                return self._json({"error": str(exc)}, 400)
            try:
                res = mvr.import_into(engine_mod.ENGINE, data, config.GDTF_SHARE_CACHE,
                                      replace=query.get("replace") in ("1", "true"))
            except ValueError as exc:
                return self._json({"error": str(exc)}, 400)
            return self._json(res, 200 if res.get("ok") else 400)
        try:
            body = self._read_body()
        except (ValueError, json.JSONDecodeError) as exc:
            return self._json({"error": f"bad request: {exc}"}, 400)

        try:
            if route == "/api/fixtures/channel":
                # A library change: re-map patched heads so it applies now.
                try:
                    done = fixtures.set_channel_label(
                        config.DB_PATH, int(body["mode_id"]),
                        int(body["channel"]) - 1, str(body.get("label", "")))
                except (KeyError, TypeError, ValueError) as exc:
                    return self._json({"error": str(exc)}, 400)
                fixtures.invalidate_cache()
                remapped = self._engine().remap_heads()
                return self._json({**done, "remapped": remapped})
            if route == "/api/fixtures/range":
                try:
                    done = fixtures.set_channel_range(
                        config.DB_PATH, int(body["mode_id"]),
                        int(body["channel"]) - 1,
                        body.get("min"), body.get("max"))
                except (KeyError, TypeError, ValueError) as exc:
                    return self._json({"error": str(exc)}, 400)
                fixtures.invalidate_cache()
                remapped = self._engine().remap_heads()
                return self._json({**done, "remapped": remapped})
            if route == "/api/fixtures/delete":
                try:
                    gone = fixtures.delete(config.DB_PATH, int(body.get("id")))
                except (TypeError, ValueError):
                    return self._json({"error": "id is required"}, 400)
                if gone is None:
                    return self._json({"error": "no such fixture"}, 404)
                fixtures.invalidate_cache()
                patched = [h["head_no"] for h in self._engine().patch
                           if (h.get("manufacturer"), h.get("model")) == (gone["manufacturer"], gone["model"])]
                return self._json({**gone, "patched": patched})
            if route == "/api/fixtures/create":
                try:
                    made = fixtures.create_profile(
                        config.DB_PATH, str(body.get("manufacturer", "")),
                        str(body.get("model", "")),
                        str(body.get("mode", "Default")),
                        [str(c) for c in (body.get("channels") or [])],
                        body.get("ranges") or None)
                except ValueError as exc:
                    return self._json({"error": str(exc)}, 400)
                fixtures.invalidate_cache()
                return self._json(made)
            if route == "/api/fixtures/import":
                summary = import_gdtf.run(config.DB_PATH, config.INBOX)
                return self._json(summary)
            if route == "/api/gdtf/login":
                # Credentials stay in memory only; a wrong password is a normal answer.
                client = gdtf_share()
                client.set_credentials(str(body.get("user", "")),
                                       str(body.get("password", "")))
                try:
                    return self._json({**client.login(), **client.status()})
                except gdtfshare.GdtfShareError as exc:
                    return self._json({"error": exc.message, "code": exc.code,
                                       **client.status()}, 200)
            if route == "/api/gdtf/logout":
                return self._json(gdtf_share().logout())
            if route == "/api/fixtures/from_manual":
                # A manual's DMX chart -> a DRAFT for the operator to check;
                # nothing is stored until they save it.
                try:
                    draft = manual.read(str(body.get("text", "")),
                                        str(body.get("manufacturer", "")),
                                        str(body.get("model", "")),
                                        offline=bool(body.get("offline")))
                except ValueError as exc:
                    return self._json({"error": str(exc)}, 400)
                return self._json({"draft": draft})
            if route == "/api/fixtures/from_manual/save":
                try:
                    parsed = manual.to_parsed(body.get("draft") or {})
                except ValueError as exc:
                    return self._json({"error": str(exc)}, 400)
                item = parsed[0]
                slug = re.sub(r"[^a-z0-9]+", "-", f"{item['manufacturer']} {item['model']}".lower()).strip("-")
                done = fixtures.store_parsed(config.DB_PATH, parsed, f"manual:{slug}")
                fixtures.invalidate_cache()
                engine_mod._FIXTURE_CACHE.clear()
                first = (done.get("imported") or [{}])[0]
                fixture = fixtures.get(config.DB_PATH, int(first["fixture_id"])) \
                    if first.get("fixture_id") else None
                return self._json({"fixture": fixture,
                                   "summary": f"saved {item['manufacturer']} {item['model']} to your library"})
            if route == "/api/howto":
                # "Not this" on an answer, or clear the list of unanswered questions
                from app import howto
                if body.get("clear"):
                    howto.clear_unanswered()
                elif body.get("not_this"):
                    howto.note_unanswered(str(body["not_this"]), "not what was asked")
                return self._json({"ok": True, "unanswered": howto.unanswered()})
            if route == "/api/fixtures/library/install":
                # A bundled OFL / QLC+ fixture into the installed library.
                src, key = str(body.get("src", "")), str(body.get("key", ""))
                try:
                    done = fixtures.store_parsed(config.DB_PATH, fixlib.load(src, key),
                                                 f"{src}:{key}")
                except ValueError as exc:
                    return self._json({"error": str(exc)}, 400)
                fixtures.invalidate_cache()
                engine_mod._FIXTURE_CACHE.clear()
                first = (done.get("imported") or [{}])[0]
                item = fixtures.get(config.DB_PATH, int(first["fixture_id"])) \
                    if first.get("fixture_id") else None
                return self._json({"fixture": item, "summary":
                                   f"installed {first.get('manufacturer', '')} "
                                   f"{first.get('model', '')} from the "
                                   f"{fixlib.SOURCES[src]['name']}"})
            if route == "/api/update":
                # a newer Haze: "not now" for this version, or the check on / off
                from app import updates
                if body.get("dismiss"):
                    return self._json(updates.dismiss())
                if "off" in body:
                    return self._json(updates.set_off(bool(body.get("off"))))
                return self._json(updates.status())
            if route == "/api/ai":
                # the AI switch and the online key; the key is never sent back
                try:
                    return self._json(llm.save_settings(**{k: body[k] for k in (
                        "mode", "key", "model", "local_url", "local_model", "web") if k in body}))
                except ValueError as exc:
                    return self._json({"error": str(exc)}, 400)
            if route == "/api/ai/local":
                # the desk's own offline AI: download (pause / resume), an AI
                # pack from a USB stick, remove; never downloads while live
                eng = engine_mod.ENGINE
                try:
                    if body.get("download"):
                        out = localai.download(str(body["download"]), live=bool(eng and eng.live))
                    elif body.get("pause"):
                        out = localai.pause()
                    elif body.get("import"):
                        out = localai.import_pack(str(body["import"]))
                    elif body.get("remove"):
                        out = localai.remove(str(body["remove"]))
                    elif body.get("stop"):
                        localai.stop()
                        out = localai.status()
                    elif body.get("catalog"):
                        localai.refresh_catalog(force=True)      # "Check for new models"
                        out = localai.status()
                    else:
                        out = localai.status()
                except ValueError as exc:
                    return self._json({"error": str(exc), **localai.status()}, 200)
                return self._json({**out, "ai": llm.public()})
            if route == "/api/console/bug_report":
                # A report with the evidence attached (app/bugreport.py):
                # preview lists the files; otherwise it is saved and the
                # pre-filled GitHub issue's link comes back.
                pic = str(body.get("picture") or "")
                try:
                    picture = base64.b64decode(pic.split(",", 1)[1], validate=True) \
                        if pic.startswith("data:image/png;base64,") else b""
                except (binascii.Error, ValueError):
                    picture = b""
                head = body.get("head")
                errs = body.get("page_errors") if isinstance(body.get("page_errors"), list) else []
                return self._json(bugreport.report(
                    self._engine(), int(head) if str(head or "").isdigit() else None,
                    str(body.get("what") or ""), body.get("areas") if isinstance(body.get("areas"), list) else [],
                    body.get("include_show", True) is not False, picture,
                    [str(e)[:300] for e in errs], preview=bool(body.get("preview")), send=bool(body.get("send"))))
            if route == "/api/fixtures/real_model":
                # The Add dialog's preview: the light's REAL 3D when its own
                # GDTF has one, or the maker's body from GDTF Share (kept, or
                # fetched now when logged in) - else {ok: false} and the
                # drawn stand-in shows.
                man, model = str(body.get("manufacturer") or ""), str(body.get("model") or "")
                src = str(body.get("source") or "")
                client = gdtf_share()
                if not gdtf_at_hand(src):
                    src = client.body_file(man, model) or ""
                if not src and model and body.get("fetch"):
                    try:
                        got = client.fetch_body(man, model)
                        src = got.get("file") or "" if got.get("ok") else ""
                    except gdtfshare.GdtfShareError:
                        src = ""
                if not src:
                    return self._json({"ok": False})
                moving = bool(body.get("moving"))
                built = gdtf_geom.manifest_for(
                    {"source": Path(src).name, "manufacturer": man, "model": model, "mode": "",
                     "map": ["pan", "tilt"] if moving else []},
                    config.GDTF_SHARE_CACHE, config.DATA / "gdtf_models", manifest_of=Path(src).name)
                pub = gdtf_geom.public_manifest(built)
                return self._json({"ok": bool(built.get("ok")), "definition": pub})
            if route == "/api/gdtf/bodies":
                # The makers' 3D models for the lights in the patch whose
                # profile has none: kept for the 3D only, the profile stays.
                client = gdtf_share()
                eng = self._engine()
                done, seen = [], set()
                for h in eng.patch:
                    key = (str(h.get("manufacturer") or ""), str(h.get("model") or ""))
                    if key in seen or not key[1] or eng.model_source(h).lower().endswith(".gdtf"):
                        continue
                    seen.add(key)
                    if client.body_file(*key) or gdtfshare.GdtfShare.cached_body(client.cache_dir, *key):
                        done.append({"model": " ".join(key).strip(), "ok": True, "had": True})
                        continue
                    try:
                        got = client.fetch_body(*key)
                    except gdtfshare.GdtfShareError as exc:
                        if exc.code in ("no_session", "unauthorized", "network"):
                            return self._json({"error": exc.message, "code": exc.code,
                                               "done": done, **client.status()}, 200)
                        got = {"ok": False, "reason": exc.message}
                    done.append({"model": " ".join(key).strip(), **got})
                gdtf_geom.clear_manifest_cache()
                return self._json({"done": done, **client.status()})
            if route == "/api/gdtf/download":
                client = gdtf_share()
                try:
                    done = client.download(body.get("rid"))
                except gdtfshare.GdtfShareError as exc:
                    return self._json({"error": exc.message, "code": exc.code,
                                       **client.status()}, 200)
                # Drop every cached view of the library and its geometry.
                fixtures.invalidate_cache()
                engine_mod._FIXTURE_CACHE.clear()
                gdtf_geom.clear_manifest_cache()
                return self._json({**done, **client.status()})
            if route in ("/api/console", "/api/console/patch",
                         "/api/console/import_show",
                         "/api/console/save", "/api/console/load",
                         "/api/console/scan", "/api/console/ai",
                         "/api/console/generate", "/api/console/midi",
                         "/api/console/underlay", "/api/console/shell", "/api/console/audio",
                         "/api/console/autoshow", "/api/console/rdm", "/api/console/rekordbox",
                         "/api/console/look", "/api/console/room", "/api/console/sound",
                         "/api/console/media_frame", "/api/console/assistant", "/api/console/transcribe",
                         "/api/console/requests", "/api/console/peek", "/api/console/look_pics",
                         "/api/console/song_colours"):
                return self._console_post(route, body, query)
        except ValueError as exc:
            # "can't do that" said back (a show needs the AI, nothing patched):
            # the screen shows it where it was asked - not a desk problem
            return self._json({"error": str(exc)}, 400)
        except Exception as exc:  # noqa: BLE001 - surface to the UI
            bugreport.note_error(route, exc)
            return self._json({"error": str(exc)}, 500)

        self._json({"error": "unknown endpoint"}, 404)

    # -- console --------------------------------------------------------
    @staticmethod
    def _engine():
        if engine_mod.ENGINE is None:
            raise RuntimeError("engine not initialised")
        return engine_mod.ENGINE

    def _console_result(self, eng, result: dict) -> None:
        self._json({"result": result, "mode": eng.mode,
                    "dry_run": eng.dry_run, "live": eng.live,
                    "actions": sorted(engine_mod.ACTIONS)})

    def _console_post(self, route: str, body: dict,
                      query: dict | None = None) -> None:
        eng = self._engine()
        query = query or {}
        if route == "/api/console":
            params = body.get("params") or {}
            if not isinstance(params, dict):
                raise ValueError("params must be an object")
            action = str(body.get("action", ""))
            # touching the desk while the AI runs the lights hands them back
            if eng.__dict__.get("ai_operator"):
                from app import ai_operator
                ai_operator.take_over(eng, action)
            res = eng.act(action, **params)
            if res.get("ok"):
                # two people editing at once: a heads-up when another screen
                # just changed the same cue / button / palette / room
                from app import editors
                warn = editors.note(action, params, self.headers.get("X-Haze-Client") or "")
                if warn:
                    res = {**res, "warning": warn}
            return self._console_result(eng, res)
        if route == "/api/console/peek":
            # what a cue, a look or a button would look like (nothing is played)
            return self._json(eng.peek(body))
        if route == "/api/console/look_pics":
            return self._json(eng.look_pics(body.get("want") or {}, body.get("have") or {}))
        if route == "/api/console/song_colours":
            return self._json(eng.song_colours(str(body.get("v") or ""), int(body.get("have") or 0)))
        if route == "/api/console/underlay":
            return self._json(save_underlay(body))
        if route == "/api/console/shell":
            return self._json(save_shell(body))
        if route == "/api/console/audio":
            return self._json(save_audio(body))
        if route == "/api/console/look":
            # /api/console/look is a GET (it is a feed, polled at 20 Hz);
            # accept POST too so a caller that posts every console route
            # does not get a 404.  The handler is the GET one, above.
            url = urlparse(self.path)
            return self._api_get(route, {k: v[0] for k, v
                                         in parse_qs(url.query).items()})
        if route == "/api/console/patch":
            # `from_layout` went with the rig studio.  It could only ever
            # have succeeded after a layout had been generated, and the
            # studio was the only thing that generated one - so the action
            # became a door to nothing and the route would have answered
            # "no layout generated yet" forever.  A dead branch that looks
            # like a feature is worse than a missing one.
            action = str(body.get("action", "from_csv"))
            if action == "from_csv":
                result = eng.act("patch_from_csv",
                                 csv=str(body.get("csv", "")))
            elif action == "clear":
                result = eng.act("patch_clear")
            else:
                raise ValueError(f"unknown patch action {action!r}")
            return self._console_result(eng, result)
        if route == "/api/console/import_show":
            result = eng.act("import_show",
                             concept=body.get("concept"),
                             playback=body.get("playback"),
                             name=str(body.get("name", "")))
            return self._console_result(eng, result)
        if route == "/api/console/save":
            result = eng.act("save_show", name=str(body.get("name", "")))
            return self._console_result(eng, result)
        if route == "/api/console/load":
            result = eng.act("load_show", name=str(body.get("name", "")))
            return self._console_result(eng, result)
        if route == "/api/console/rekordbox":
            # Songs from a rekordbox USB stick: the browser sends each track's
            # beat grid, phrases and path (not the whole stick); read here,
            # added as songs with their parts and no music (one undo step).
            items = body.get("tracks") if isinstance(body.get("tracks"), list) else []
            tracks, failed = [], []
            for it in items[:200]:
                try:
                    tracks.append(rekordbox.from_upload(it))
                except (ValueError, KeyError, IndexError, TypeError, struct.error, binascii.Error) as exc:
                    failed.append({"name": str((it or {}).get("name") or "?")[:60] if isinstance(it, dict) else "?",
                                   "error": str(exc)[:120]})
            if body.get("preview"):
                return self._console_result(eng, {"ok": True, "tracks": tracks, "failed": failed})
            if not tracks:
                return self._console_result(eng, {"ok": False, "failed": failed,
                                                  "error": "no track had rekordbox's phrase analysis"})
            result = eng.act("songs_import", tracks=tracks)
            result["failed"] = failed
            return self._console_result(eng, result)
        if route == "/api/console/rdm":
            # RDM: ask the lights what they are.  Network I/O off the lock,
            # then the engine lines the answers up with the patch.
            net = eng.network_info()
            host = net["target"]["host"] if net["target"]["mode"] != "auto" and net["target"]["host"] \
                else "255.255.255.255"
            port = int((net.get("resolved") or {}).get("port") or config.DMX_PORT)
            eng.vnode_status()                   # the virtual node's lights follow the patch
            if isinstance(body.get("set_address"), dict):
                sa = body["set_address"]
                try:
                    res = rdm.set_address(str(sa.get("uid") or ""), int(sa.get("universe") or 1),
                                          int(sa.get("address") or 0), host=host, port=port,
                                          net=config.DMX_NET)
                except ValueError as exc:
                    res = {"ok": False, "error": str(exc)}
                return self._console_result(eng, res)
            universes = body.get("universes") or sorted({h["universe"] for h in eng.patch}) or [1]
            found = rdm.discover([int(u) for u in universes], host=host, port=port,
                                 net=config.DMX_NET, timeout=float(body.get("timeout") or 2.0))
            result = eng.act("rdm_compare", devices=found["devices"], universes=found.get("universes"))
            result["rdm_error"] = found.get("error")
            result["tried"] = found.get("tried")
            return self._console_result(eng, result)
        if route == "/api/console/scan":
            # Network I/O runs OUTSIDE the engine lock: act() holds the
            # engine RLock for its whole call, so sniff the wire first,
            # then hand the observed universes to import_scan.
            #
            # sweep (on by default) is what makes a negative result mean
            # something: when the broadcast pass finds nothing, every
            # address on the local /24 is polled by unicast, because Wi-Fi
            # APs and client isolation drop broadcast silently and nothing
            # on the network reports it.
            def _scan_num(key, default):
                try:
                    return float(body.get(key) or default)
                except (TypeError, ValueError):
                    return float(default)
            try:
                scan_port = int(body["port"]) if body.get("port") else config.DMX_PORT
            except (TypeError, ValueError):
                scan_port = config.DMX_PORT
            # Poll every adapter's own broadcast too (255.255.255.255
            # leaves by the default route only), and the node in use.
            net = eng.network_info()
            targets = [i["broadcast"] for i in net["interfaces"]]
            if net["target"]["mode"] != "auto" and net["target"]["host"]:
                targets.append(net["target"]["host"])
            found = artnet.scan(
                timeout=_scan_num("timeout", 1.5),
                port=scan_port,
                net=config.DMX_NET,
                sweep_subnets=body.get("sweep", True) is not False,
                sweep_timeout=_scan_num("sweep_timeout", 1.5),
                targets=targets)
            limit = int(getattr(engine_mod, "MAX_UNIVERSES", 4096))
            observed = [{"universe": row["universe"],
                         "channels": row["channels"]}
                        for row in found["universes"]
                        if 1 <= row["universe"] <= limit]
            result = {
                "universes": found["universes"],   # full truth for the UI
                "nodes": found["nodes"],
                "scan_error": found["error"],
                "polls_sent": found["polls_sent"],
                "replies": found["replies"],
                "frames": found["frames"],
                "tried": found.get("tried", []),
                "swept": found.get("swept", 0),
                "subnets": found.get("subnets", []),
                "import": None,
            }
            if body.get("import") is False:
                result["message"] = found.get("message", "")
                return self._console_result(eng, result)   # sniff only
            if not observed:
                result["message"] = (found.get("message")
                                     or found["error"]
                                     or "no Art-Net traffic observed")
                return self._console_result(eng, result)
            # Auto-patch what was seen; universes already patched are
            # skipped by the engine, so a rescan never disturbs a rig.
            result["import"] = eng.act(
                "import_scan", observed=observed,
                query=str(body.get("query", "") or ""))
            return self._console_result(eng, result)
        if route == "/api/console/midi":
            # Device selection + live mapping reload.  Never raises: with
            # no device present the result carries the graceful error.
            mgr = midi.MANAGER
            if mgr is None:
                result = {"ok": False, "midi": midi.status(),
                          "error": "MIDI is disabled (MIDI_ENABLED=false)"}
                return self._console_result(eng, result)
            result = {"ok": True}
            if body.get("device") is not None:
                mgr.stop()                       # close the old device first
                mgr.device = body.get("device")
                mgr.status["device"] = None
                if not mgr.start():
                    result["ok"] = False
                    result["error"] = mgr.status.get("error")
            if body.get("reload"):
                result["map"] = mgr.reload_map(body.get("map_path"))
                if not result["map"].get("ok"):
                    result["ok"] = False
            result["midi"] = midi.status()
            return self._console_result(eng, result)
        if route == "/api/console/ai":
            # Compile only unless the operator explicitly applies: the
            # plan-first shape keeps "ask before changing anything".
            if isinstance(body.get("steps"), list):
                # Apply the previewed steps exactly (re-validated, no second model call).
                result = {**console_ai._validate(
                    {"reply": body.get("reply") or "OK.",
                     "steps": body["steps"]}), "source": "preview"}
            else:
                result = console_ai.plan(str(body.get("message", "")),
                                         offline=bool(body.get("offline")),
                                         eng=eng, history=body.get("history"))
            if body.get("apply"):
                try:
                    calls = console_ai.resolve(result["steps"], eng)
                    result["run"] = console_ai.run(calls, eng)
                except ValueError as exc:      # bad target in a step
                    result["run"] = {"ok": False, "executed": 0,
                                     "steps_run": [], "error": str(exc)}
                if result["run"].get("ok"):
                    result["reply"] = (
                        f"{result['reply']} [ran "
                        f"{result['run']['executed']} step(s)]")
                else:
                    result["reply"] = (
                        f"{result['reply']} [failed: "
                        f"{result['run'].get('error')}]")
            return self._console_result(eng, result)
        if route == "/api/console/autoshow":
            # Preview a whole-show design for this rig, or build a design
            # the operator has already seen (never a second model call).
            playback = int(body.get("playback") or 1)
            if body.get("refine"):
                # change the show on the timeline as asked; built with apply, like a new one
                return self._console_result(eng, autoshow.refine(
                    eng, str(body["refine"]), offline=bool(body.get("offline"))))
            if body.get("apply") and isinstance(body.get("design"), dict):
                # the buttons to play it live first (a profile of its own), so
                # the cues' hit buttons land in it - not in the show before
                kit, note = None, ""
                design = dict(body["design"])
                if body.get("buttons", True):
                    try:
                        kit = showkit.build(eng, design, playback)
                        # (named "Halloween 2": its palettes too, or the first
                        # Halloween's cues would follow the new palettes)
                        design["name"] = kit["profile"]
                    except ValueError as exc:
                        note = f" (the buttons couldn't be made: {exc})"
                built = autoshow.build(eng, design, playback)
                if kit:
                    built["summary"] += "; " + kit["summary"]
                    built["kit"] = kit
                built["summary"] += note
                return self._console_result(eng, built)
            # (designing a whole show is the AI's: never the desk's rules alone)
            return self._console_result(eng, autoshow.design(eng, str(body.get("prompt", "")),
                                                             variants=int(body.get("variants") or 1)))
        if route == "/api/console/sound":
            # The browser's listening, ~25 a second: not an action (no undo,
            # no reload of every screen), the engine keeps the latest.
            return self._json(eng.sound_feed(body, str(body.get("device") or self.client_address[0])))
        if route == "/api/console/requests":
            # the operator's side of the DJ requests: the code, an answer
            from app import djrequests
            if body.get("new_code"):
                djrequests.new_code(eng)
            if body.get("answer") is not None:
                try:
                    djrequests.answer(eng, int(body["answer"]), body.get("yes") is not False, str(body.get("note") or ""))
                except (ValueError, TypeError) as exc:
                    return self._json({"ok": False, "error": str(exc)})
            return self._json({"ok": True, "code": djrequests.code(eng), "pending": djrequests.pending(eng)})
        if route == "/api/console/transcribe":
            # the copilot's hold-to-talk, when the browser can't do it itself
            audio = str(body.get("audio") or "")
            if not audio or len(audio) > 4_000_000:
                return self._json({"ok": False, "error": "a recording of up to about a minute"})
            try:
                return self._json({"ok": True, "text": llm.transcribe(audio, str(body.get("format") or "wav"))})
            except llm.LLMError as exc:
                return self._json({"ok": False, "error": str(exc)})
        if route == "/api/console/assistant":
            # The AI assistant: a loop of tool calls (look, act, check, ask)
            # off the engine lock; everything it does is one undo step and,
            # with preview, 3D only until the operator keeps it.
            from app import assistant
            session = str(body.get("session") or "")[:64]
            if body.get("reset"):
                assistant.forget_session(session)
                return self._json({"ok": True})
            if body.get("progress"):
                # what the running request is doing now, step by step
                return self._json(assistant.progress(session))
            if body.get("stop"):
                # the operator's Stop: it ends at its next step
                return self._json(assistant.stop(session))
            if body.get("confirm"):
                # the operator's tap on something the AI prepared (A13)
                from app import aitools
                return self._json(aitools.confirm(eng, str(body.get("confirm")), body.get("yes") is not False))
            if body.get("example") is not None:
                # the operator's verdict on a request (kept / thrown away),
                # and the examples' counts / export for the fine-tuning kit
                from app import aiexamples
                if body.get("export"):
                    return self._json({"ok": True, **aiexamples.export(tools=assistant.TOOLS)})
                if body.get("example"):
                    aiexamples.verdict(str(body["example"]), None if body.get("unkeep") else body.get("good") is not False)
                return self._json({"ok": True, "examples": aiexamples.stats()})
            if body.get("notes") is not None or body.get("learning") is not None:
                # everything the AI has learnt, and the operator's say over it
                # (app/ailearn.py): keep / forget a note, forget a habit or an
                # undo, take back a Keep, pause learning, start again
                from app import aiexamples, ailearn
                op = str(body.get("op") or "")
                if op in ("keep", "drop"):
                    ailearn.decide(str(body.get("id") or ""), op == "keep")
                elif op == "add":
                    r = ailearn.add(str(body.get("text") or ""), True, typed=True)
                    if not r.get("ok"):
                        return self._json(r)
                elif op == "forget_habit":
                    ailearn.dismiss_habit(str(body.get("id") or ""))
                elif op == "forget_undo":
                    ailearn.dismiss_undo(str(body.get("id") or ""))
                elif op == "unkeep":
                    aiexamples.verdict(str(body.get("id") or ""), None)
                elif op == "pause":
                    ailearn.set_paused(bool(body.get("on")))
                elif op == "forget_all":
                    ailearn.forget_all()
                st = ailearn.state()
                lr = showkit.learning(eng)
                return self._json({
                    "ok": True, "paused": st["paused"],
                    "notes": [n for n in st["notes"] if n["status"] == "kept"],
                    "pending": [n for n in st["notes"] if n["status"] == "pending"],
                    "habits": lr["habits"], "one_off": lr["one_off"][:20],
                    "examples": aiexamples.kept_list(), "undone": aiexamples.recently_undone(k=10)})
            if body.get("operator"):
                # the AI running the lights live: start / stop / status
                from app import ai_operator
                what = str(body.get("operator"))
                if what == "start":
                    # (the autopilot, with the AI picking: one of its settings)
                    r = eng.act("autopilot", state=True, by="ai", brief=body.get("brief") or "",
                                bars=int(body.get("bars") or 16), on_drop=body.get("drops") is not False)
                    if not r.get("ok"):
                        return self._json({"ok": False, "no_key": not llm.available(), "error": r.get("error")})
                    return self._json({"ok": True, "operator": ai_operator.status(eng)})
                if what == "stop":
                    return self._json({"ok": True, "operator": ai_operator.stop(eng, "you took over")})
                return self._json({"ok": True, "operator": ai_operator.status(eng)})
            if not llm.available():
                return self._json({"ok": False, "no_key": True,
                                   "error": "no AI yet - add a key or the offline AI in Settings -> AI (the offline copilot still works)"})
            if body.get("live_voice"):
                # a pass for one live talk with the copilot (the key stays here)
                try:
                    return self._json({"ok": True, **llm.live_token()})
                except llm.LLMError as exc:
                    return self._json({"ok": False, "error": str(exc)})
            if body.get("dj_request") is not None:
                # Do it on a DJ / host request: live, within the room's rules
                try:
                    return self._json(_ai_noted(assistant.do_request(eng, int(body["dj_request"]))))
                except (TypeError, ValueError):
                    return self._json({"ok": False, "error": "which request?"})
            if body.get("resume"):
                # the screen's picture of the 3D view the AI asked to see, or
                # the light readings it asked for (measure_light)
                return self._json(_ai_noted(assistant.resume_turn(eng, str(body.get("resume")), body.get("image"),
                                                                  light=body.get("light"))))
            return self._json(_ai_noted(assistant.run_turn(eng, str(body.get("message") or ""), session,
                                                 image=body.get("image"), preview=body.get("preview") is not False,
                                                 can_see=bool(body.get("can_see")), screen=body.get("screen"))))
        if route == "/api/console/media_frame":
            # A video playing in a browser, ~25 frames a second, shrunk to
            # at most 96 x 96: not an action, the engine keeps the latest.
            try:
                return self._json(eng.media_frame(body.get("id"), body.get("w"), body.get("h"), body.get("data")))
            except ValueError as exc:
                return self._json({"error": str(exc)}, 400)
        if route == "/api/console/room":
            # A room from words.  The AI (when there is a key) fills the
            # same spec the offline reader does - off the engine lock -
            # and the engine builds it; apply=false only answers.
            text = str(body.get("text") or "").strip()
            if not text:
                return self._json({"error": "describe the room"}, 400)
            offline = roomshape.parse(text)
            spec, by, note, unsure = offline["spec"], "offline", None, offline["unsure"]
            if llm.available() and not body.get("offline"):
                try:
                    got = llm.structured([{"role": "system", "content": roomshape.PROMPT},
                                          {"role": "user", "content": text}],
                                         "room_spec", "The room, its size and shape, and what is in it.",
                                         roomshape.SPEC_SCHEMA)
                    spec, by, unsure = roomshape.clean_spec(got), "ai", []
                except llm.LLMError as exc:
                    note = f"the AI didn't answer ({exc}); read it offline instead"
            info = {"spec": spec, "understood": roomshape.explain(spec) if by == "ai" else offline["understood"],
                    "unsure": unsure, "by": by, "note": note}
            if body.get("apply") is False:
                return self._json({"result": {"ok": True, **info}})
            result = eng.act("venue_build", spec=spec, keep_mounts=bool(body.get("keep_mounts")))
            result.update(info)
            return self._console_result(eng, result)
        if route == "/api/console/generate":
            # Brief -> 2-3 concepts; the engine is only touched when the
            # operator confirms via /api/console/import_show.  Designing is
            # the AI's (the desk's templates alone gave the same few looks)
            if not llm.available():
                return self._json({"error": "Designing concepts needs the AI: choose it in the list at the top "
                                            "of the Copilot (Settings -> AI)"}, 400)
            result = console_ai.generate(
                str(body.get("prompt", "")),
                variant=int(body.get("variant", 0) or 0),
                offline=False, eng=eng)
            return self._console_result(eng, result)

    def _stream(self) -> None:
        """One live connection instead of three polling loops.

        Server-sent events: `snapshot` (the full state) on connect and after
        every edit, `lite` (fast-changing state: faders, output, playback
        position) five times a second, and `look` (the light, for the 3D
        stage) up to 30 times a second when it changes.
        """
        import time as _time
        eng = self._engine()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self._security_headers()
        self.end_headers()
        self.close_connection = True

        def send(event: str, data) -> None:
            body = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            self.wfile.write(f"event: {event}\ndata: {body}\n\n".encode("utf-8"))
            self.wfile.flush()

        rev = None
        sent_parts: dict[str, str] | None = None    # what this screen has
        last_look = None
        next_lite = 0.0
        lite_rev = None
        next_beat = 0.0
        next_snap = 0.0
        try:
            while True:
                now = _time.monotonic()
                # At most four snapshots a second: a fader drag is sixty
                # edits, and the lite event already carries its value.
                if eng.act_rev != rev and now >= next_snap:
                    next_snap = now + 0.25
                    rev = eng.act_rev
                    snap = eng.snapshot()
                    snap["actions"] = sorted(engine_mod.ACTIONS)
                    parts = {k: json.dumps(v, ensure_ascii=False, separators=(",", ":"))
                             for k, v in snap.items()}
                    if sent_parts is None:
                        body = "{" + ",".join(json.dumps(k) + ":" + t for k, t in parts.items()) + "}"
                        self.wfile.write(f"event: snapshot\ndata: {body}\n\n".encode("utf-8"))
                        self.wfile.flush()
                    else:
                        # only the parts that changed: an edit to one cue
                        # is not 200 KB to every screen
                        changed = [k for k, t in parts.items() if sent_parts.get(k) != t]
                        gone = [k for k in sent_parts if k not in parts]
                        if changed or gone:
                            body = ('{"set":{' + ",".join(json.dumps(k) + ":" + parts[k] for k in changed)
                                    + '},"del":' + json.dumps(gone) + "}")
                            self.wfile.write(f"event: snapdiff\ndata: {body}\n\n".encode("utf-8"))
                            self.wfile.flush()
                    sent_parts = parts
                # ...and at once after an edit (a button pressed, BLACKOUT):
                # the screens show it without waiting up to a tick
                if now >= next_lite or eng.act_rev != lite_rev:
                    next_lite = now + 0.1
                    lite_rev = eng.act_rev
                    lite = eng.lite(eng.patch_rev)
                    lite.pop("heads", None)
                    send("lite", lite)
                text = eng.look_text()          # shared by every screen
                if text != last_look:
                    last_look = text
                    self.wfile.write(("event: look\ndata: " + text + "\n\n").encode("utf-8"))
                    self.wfile.flush()
                if now >= next_beat:
                    next_beat = now + 10
                    self.wfile.write(b": beat\n\n")
                    self.wfile.flush()
                # wait for the next frame of light, or less: an edit wakes it
                wake = getattr(eng, "wake", None)
                if wake is None or eng.act_rev != lite_rev:
                    _time.sleep(1 / 30)
                else:
                    with wake:
                        wake.wait(1 / 30)
        except (BrokenPipeError, ConnectionResetError, OSError):
            return

    def _api_get(self, route: str, query: dict) -> None:
        if route == "/api/remote":
            # the phone remote's address and code, for the desk's QR code
            # (app/remote.py) - only to a screen that is already signed in
            from app import remote
            return self._json(remote.info())
        if route == "/api/status":
            status = config.status()
            # the AI switch (Settings -> AI): online, local or auto
            ai = llm.public(wait=False)        # (never waits on the local AI)
            status.update(llm_configured=ai["available"], ai=ai,
                          model=ai["model"] if ai["mode"] != "local" or not ai["local_running"]
                          else (ai["local_model"] or (ai["local_models"] or ["local AI"])[0]))
            status["fixtures"] = fixtures.count(config.DB_PATH)
            status["actions"] = sorted(engine_mod.ACTIONS)
            if engine_mod.ENGINE is not None:
                # runtime truth - config only holds the env defaults
                status["console"]["dry_run"] = engine_mod.ENGINE.dry_run
                status["console"]["live"] = engine_mod.ENGINE.live
                status["console"]["patched"] = len(engine_mod.ENGINE.patch)
                status["console"]["selected"] = len(engine_mod.ENGINE.selected)
            from app import editors, updates
            status["screens"] = editors.screens()     # people working the desk now
            status["update"] = updates.status()       # a newer Haze out? (installed app only)
            status["dmx_input"] = dmxin.snapshot()   # observable input state
            status["midi"] = midi.status()           # devices / open / errors
            return self._json(status)
        if route == "/api/console/vnode":
            # the virtual node: what it has been sent (one universe's bytes
            # with ?universe=N), for the node monitor
            eng = engine_mod.ENGINE
            if eng is None:
                return self._json({"running": False})
            u = query.get("universe")
            return self._json(eng.vnode_status(int(u) if u else None))
        if route == "/api/console/input":
            # DMX input observability: frames, per-universe age + staleness.
            return self._json(dmxin.snapshot())
        if route == "/api/console/profiles":
            # Rich fixture definitions (functions, ranges, defaults, bits).
            return self._json({"profiles": [profiles.export(p)
                                            for p in profiles.PROFILES]})
        if route == "/api/console/channels":
            # The DMX truth for the selection (on demand, not on the live feed).
            heads = None
            if query.get("heads"):
                try:
                    heads = [int(x) for x in query["heads"].split(",") if x.strip()]
                except ValueError:
                    return self._json({"error": "heads must be a list of numbers"},
                                      400)
            return self._json(self._engine().channel_report(heads))
        if route == "/api/fixtures/profile":
            # The fixture editor record: modes, footprints, labels and resolved roles.
            fid = query.get("id")
            if not fid:
                return self._json({"error": "id is required"}, 400)
            try:
                row = fixtures.get(config.DB_PATH, int(fid))
            except (TypeError, ValueError):
                return self._json({"error": "id must be a number"}, 400)
            if row is None:
                return self._json({"error": "no such fixture"}, 404)
            modes = fixtures.list_modes(config.DB_PATH, int(fid))
            for m in modes:
                detail = m.get("detail") or []
                m["roles"] = []
                for i, c in enumerate(m["channels"]):
                    d = detail[i] if i < len(detail) else {}
                    role = channel_role(c)
                    m["roles"].append({
                        "role": role,
                        "controllable": role not in ("raw", "unused"),
                        "min": (d or {}).get("phys_from"),
                        "max": (d or {}).get("phys_to"),
                    })
                m["uncontrollable"] = sum(1 for r in m["roles"]
                                          if not r["controllable"])
            return self._json({
                "id": row["id"], "manufacturer": row["manufacturer"],
                "model": row["model"], "source": row.get("source"),
                "modes": modes,
                "assignable": list(fixtures.ASSIGNABLE_ROLES),
                "role_label": fixtures.ROLE_LABEL,
            })
        if route == "/api/console/attributes":
            # What the selection can do, paged, with every value visible.
            heads = None
            if query.get("heads"):
                try:
                    heads = [int(x) for x in query["heads"].split(",") if x.strip()]
                except ValueError:
                    return self._json({"error": "heads must be a list of numbers"},
                                      400)
            return self._json(self._engine().attribute_state(heads))
        if route == "/api/console/capabilities":
            # What the selection can do, and which attributes it cannot.
            heads = None
            if query.get("heads"):
                try:
                    heads = [int(x) for x in query["heads"].split(",") if x.strip()]
                except ValueError:
                    return self._json({"error": "heads must be a list of numbers"},
                                      400)
            return self._json(self._engine().capabilities(heads))
        if route == "/api/console/stream":
            return self._stream()
        if route == "/api/console/look":
            # Per-tick light feed; `since` is a hint, unknown seq returns a full snapshot.
            try:
                since = int(query.get("since", ""))
            except ValueError:
                since = None
            return self._json(self._engine().look_feed(since))
        if route == "/api/console/models":
            # One manifest entry per definition in the patch, shared by its heads.
            eng = self._engine()
            out = config.DATA / "gdtf_models"
            seen, defs = set(), []
            bodies = gdtf_share()

            def sourced(x):
                # its own GDTF, else the maker's 3D body fetched for it
                src = eng.model_source(x)
                if not gdtf_at_hand(src):
                    src = bodies.body_file(x.get("manufacturer") or "", x.get("model") or "") or src
                return dict(x, source=src)
            for h in eng.patch:
                row = sourced(h)
                did = gdtf_geom.definition_id(row)
                if did in seen:
                    continue
                seen.add(did)
                src = row["source"]
                built = gdtf_geom.manifest_for(
                    row, config.GDTF_SHARE_CACHE, out,
                    manifest_of=(src if src and src.lower().endswith(".gdtf")
                                 else None))
                pub = gdtf_geom.public_manifest(built)
                pub["heads"] = [x["head_no"] for x in eng.patch
                                if gdtf_geom.definition_id(sourced(x)) == did]
                pub["summary"] = gdtf_geom.summarise(built)
                defs.append(pub)
            return self._json({"definitions": defs, "count": len(defs)})

        if route == "/api/console/bug_report":
            name = str(query.get("name", ""))
            data = bugreport.read_saved(name)
            if data is None:
                return self._json({"error": "no such report"}, 404)
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", f'attachment; filename="{name}"')
            self.send_header("Content-Length", str(len(data)))
            self._security_headers()
            self.end_headers()
            self.wfile.write(data)
            return None
        if route == "/api/console/standby_feed":
            # a backup desk following this one (it holds the pairing code)
            have = re.sub(r"[^0-9a-f]", "", str(query.get("have", "")))[:16]
            return self._json(self._engine().standby_feed(have))
        if route == "/api/console/streamdeck_plugin":
            data = streamdeck.plugin_zip()
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", f'attachment; filename="{streamdeck.FILE_NAME}"')
            self.send_header("Content-Length", str(len(data)))
            self._security_headers()
            self.end_headers()
            self.wfile.write(data)
            return None
        if route == "/api/console/audio":
            path = audio_path(str(query.get("id", "")))
            if not path:
                return self._json({"error": "no such audio"}, 404)
            data = path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", _AUDIO_TYPES[path.suffix])
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "public, max-age=604800")
            self._security_headers()
            self.end_headers()
            self.wfile.write(data)
            return None
        if route == "/api/console/network":
            # the adapters, the output target and whether it is reachable
            return self._json(self._engine().network_info())
        if route == "/api/console/gobo":
            got = fixlib.gobo_picture(str(query.get("ref", "")))
            if not got:
                return self._json({"error": "no such gobo picture"}, 404)
            data, mime = got
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "private, max-age=604800")
            # a picture, never a page: an SVG opened on its own runs nothing
            self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
            self._security_headers()
            self.end_headers()
            self.wfile.write(data)
            return None
        if route == "/api/mvr/export":
            eng = engine_mod.ENGINE
            if not eng.patch:
                return self._json({"error": "nothing patched to export"}, 400)
            data = mvr.export_from(eng, [config.GDTF_SHARE_CACHE, config.INBOX])
            name = re.sub(r"[^A-Za-z0-9_-]", "_", eng.show_file or "show")[:60] or "show"
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", f'attachment; filename="{name}.mvr"')
            self.send_header("Content-Length", str(len(data)))
            self._security_headers()
            self.end_headers()
            self.wfile.write(data)
            return None
        if route == "/api/console/pack":
            # The show's name -> Bring in, send out -> Save everything to a file (app/showpack.py)
            from app import showpack
            try:
                fname, data = showpack.build(engine_mod.ENGINE, str(query.get("show", "")))
            except ValueError as exc:
                return self._json({"error": str(exc)}, 400)
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
            self.send_header("Content-Length", str(len(data)))
            self._security_headers()
            self.end_headers()
            self.wfile.write(data)
            return None
        if route == "/api/console/screen_media":
            path = screen_media_path(str(query.get("id", "")))
            if not path:
                return self._json({"error": "no such clip or picture"}, 404)
            return self._ranged(path, SCREEN_TYPES[path.suffix])
        if route == "/api/console/underlay":
            path = underlay_path(str(query.get("id", "")))
            if not path:
                return self._json({"error": "no such floor plan"}, 404)
            data = path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", _UNDERLAY_TYPES[path.suffix])
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "public, max-age=604800")
            self._security_headers()
            self.end_headers()
            self.wfile.write(data)
            return None
        if route == "/api/console/shell":
            path = shell_path(str(query.get("id", "")))
            if not path:
                return self._json({"error": "no such room model"}, 404)
            data = path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", _SHELL_TYPES[path.suffix])
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "public, max-age=604800")
            self._security_headers()
            self.end_headers()
            self.wfile.write(data)
            return None
        if route == "/api/console/model":
            # One model file, fetched once per definition and cached by the browser.
            did = str(query.get("id", "")).strip()
            name = str(query.get("name", "")).strip()
            if not did or not name:
                return self._json({"error": "id and name are required"}, 400)
            built = gdtf_geom.manifest_for(
                {"source": did + ".gdtf", "manufacturer": "", "model": did,
                 "mode": "", "map": ["pan", "tilt"]},
                config.GDTF_SHARE_CACHE, config.DATA / "gdtf_models")
            # Match the archive-relative name exactly (<Model File> differs from its
            # Name), which is also the path-safety check: only extracted files match.
            entry = None
            for cand in (built.get("files") or {}).values():
                if cand.get("name") == name:
                    entry = cand
                    break
            if not entry:
                return self._json({"error": "no such model in this definition"},
                                  404)
            try:
                data = Path(entry["path"]).read_bytes()
            except OSError as exc:
                return self._json({"error": "model unreadable: %s" % exc}, 500)
            return self._json_bytes(data, entry["ext"])
        if route == "/api/console":
            eng = self._engine()
            if query.get("lite"):
                try:
                    rev = int(query.get("rev", ""))
                except ValueError:
                    rev = None
                return self._json(eng.lite(rev))
            return self._json(eng.snapshot())
        if route == "/api/fixtures":
            rows = fixtures.search(config.DB_PATH, query.get("q", ""), limit=20, fuzzy=True)
            for r in rows:
                # What the light physically is, so the picker can show the
                # 3D model before anything is patched.
                mode = engine_mod.default_mode(r.get("modes") or []) or {}
                r["default_mode"] = mode.get("name")
                r["body"] = fixture_kind.describe({
                    "manufacturer": r.get("manufacturer"), "model": r.get("model"),
                    "mode": mode.get("name", ""),
                    "map": [channel_role(c) for c in mode.get("channels") or []]})
            return self._json({"results": rows})
        if route == "/api/fixtures/request":
            # "Request a fixture": the issue form's link, filled in.
            maker, model = query.get("maker", "").strip(), query.get("model", "").strip()
            if not (maker or model):
                return self._json({"error": "say which light: its brand and model"}, 400)
            return self._json({"url": bugreport.request_url(maker, model, query.get("mode", ""),
                                                             query.get("link", ""), query.get("note", ""))})
        if route == "/api/howto":
            # how do I...? the guide's answer, a word's meaning, the topics,
            # or the questions the guide couldn't answer (kept here only)
            from app import howto
            if query.get("topics"):
                return self._json({"topics": howto.topics(), "glossary": howto.GLOSSARY})
            if query.get("unanswered"):
                return self._json({"unanswered": howto.unanswered()})
            return self._json(howto.lookup(str(query.get("q", ""))[:300]))
        if route == "/api/fixtures/library":
            # The bundled open libraries, searched offline.
            try:
                limit = max(1, min(200, int(query.get("limit", 60))))
            except ValueError:
                return self._json({"error": "limit must be a number"}, 400)
            rows = fixlib.search(query.get("q", ""), limit)
            for r in rows:
                r["body"] = fixture_kind.describe({
                    "manufacturer": r["manufacturer"], "model": r["model"],
                    "mode": (r["modes"] or [["", 0]])[0][0], "map": []})
            return self._json({"results": rows, "libraries": fixlib.libraries()})
        if route == "/api/ai":
            return self._json({**llm.public(), "offline_ai": localai.status()})
        if route == "/api/gdtf/status":
            # Never raises; the status distinguishes signed-out, unreachable and empty.
            return self._json(gdtf_share().status())
        if route == "/api/gdtf/search":
            client = gdtf_share()
            try:
                found = client.search(
                    q=query.get("q", ""),
                    man=query.get("man", ""),
                    footprint=int(query["footprint"]) if query.get("footprint") else None,
                    limit=int(query.get("limit", 60)),
                    force=query.get("refresh", "") in ("1", "true", "yes"))
                for r in found.get("results") or []:
                    r["body"] = fixture_kind.describe({
                        "manufacturer": r.get("manufacturer"),
                        "model": r.get("fixture"), "map": []})
                return self._json(found)
            except gdtfshare.GdtfShareError as exc:
                return self._json({"error": exc.message, "code": exc.code,
                                   **client.status()}, 200)
        self._json({"error": "unknown endpoint"}, 404)


def main() -> None:
    # Seeding generic profiles is opt-in (FIXTURE_SEED_BUILTINS): a guessed
    # channel map can mis-address a real light.
    if config.FIXTURE_SEED_BUILTINS:
        fixtures.seed_generics(config.DB_PATH)
        profiles.install(config.DB_PATH)    # data-driven fixture definitions
    # After an update: re-read installed GDTF files if the importer learned
    # something new, so nobody has to download their fixtures again.
    try:
        done = fixtures.refresh_imports(config.DB_PATH,
                                        [config.GDTF_SHARE_CACHE, config.INBOX])
        if done["refreshed"]:
            print(f"* fixtures: re-read {done['refreshed']} profile(s) with the new importer")
        for err in done["errors"]:
            print(f"* fixtures: {err}")
    except Exception as exc:                # noqa: BLE001 - never block boot
        print(f"* fixtures: refresh skipped ({exc})")
    engine_mod.ENGINE = engine_mod.Engine(
        db_path=config.DB_PATH, dry_run=config.CONSOLE_DRY_RUN,
        autosave_path=(config.DATA / "autosave.json")
        if config.CONSOLE_AUTOSAVE else None,
        restore=config.CONSOLE_AUTORESTORE)
    # the restored rig picks up anything the channel naming learned since
    # (a role that was wrong before an update is right after it)
    try:
        engine_mod.ENGINE.remap_heads()
    except Exception as exc:                # noqa: BLE001 - never block boot
        print(f"* fixtures: re-map skipped ({exc})")
    # M6 peripherals: both degrade to a status entry when unavailable,
    # so a missing MIDI device or a busy UDP port never blocks boot.
    if config.DMX_INPUT:
        dmxin.start_from_config(config)
    midi.start_from_config(engine_mod.ENGINE, config)
    engine_mod.ENGINE.ensure_venue("club")      # a fresh desk opens in a club
    # the installer's "Include the offline AI" tick: the model downloads now,
    # in the background (Settings -> AI shows its progress)
    try:
        said = localai.auto_download(live=bool(engine_mod.ENGINE.live))
        if said:
            print(f"* offline AI: {said}")
    except Exception as exc:                # noqa: BLE001 - never block boot
        print(f"* offline AI: skipped ({exc})")

    try:
        # (three windows and a few phones all load at once when the desk starts
        # again: Python's own queue of 5 waiting connections drops some)
        ThreadingHTTPServer.request_queue_size = 128
        server = ThreadingHTTPServer((config.HOST, config.PORT), Handler)
    except OSError as exc:
        print(f"* Cannot open port {config.PORT}: {exc}")
        print(f"  Is another {config.APP_NAME} already running? Close it (or change PORT in .env) and retry.")
        sys.exit(1)
    server.daemon_threads = True
    if config.requires_token():
        if not config.CONSOLE_TOKEN:
            print(f"* WARNING: bound to {config.HOST} (all interfaces) with no "
                  f"CONSOLE_TOKEN -")
            print("  /api/console can put real DMX on the wire, so anyone on "
                  "this network")
            print("  can drive the rig.  Set CONSOLE_TOKEN in .env, or bind "
                  "to 127.0.0.1.")
        else:
            print(f"* control API token required (CONSOLE_TOKEN set, "
                  f"{config.HOST} is not loopback)")
            # the desk's own name on the network (haze.local): one home-screen
            # icon on a phone finds it at any venue (app/mdns.py)
            from app import mdns
            if mdns.enabled():
                got = mdns.start()
                print(f"* on the network as {got}" if got else f"* no network name: {mdns.error()}")
    dmx_mode = "ARMED" if not config.CONSOLE_DRY_RUN else "DRY RUN"
    brain = f"LLM {config.LLM_MODEL}" if config.LLM_API_KEY else "OFFLINE (no LLM key)"
    print(f"* {config.APP_NAME} -> http://{config.HOST}:{config.PORT}")
    print(f"* fixtures: {fixtures.count(config.DB_PATH)} | brain: {brain}")
    print(f"* console: {config.DMX_TRANSPORT} {config.DMX_HOST}:{config.DMX_PORT} "
          f"@ {config.DMX_HZ} Hz [{dmx_mode}]")
    if config.DMX_INPUT:
        dmx_status = dmxin.snapshot()
        dmx_err = dmx_status.get("errors") or {}
        print("* dmx input: art-net udp/"
              f"{config.DMX_INPUT_ARTNET_PORT} + sacn udp/"
              f"{config.DMX_INPUT_SACN_PORT} -> "
              + ("; ".join(f"{k}: {v}" for k, v in dmx_err.items())
                 or "listening"))
    midi_info = midi.status()
    if midi_info.get("enabled"):
        print("* midi: " + (f"open ({midi_info.get('device')})"
                            if midi_info.get("open")
                            else (midi_info.get("error") or "idle")))
    if os.environ.get("HAZE_DESKTOP") == "1":
        # started by the desktop app: when it closes (or crashes) its end of
        # our stdin closes, and the desk shuts down cleanly - the show saved,
        # the outputs stopped - instead of being killed mid-write
        def _parent_gone() -> None:
            try:
                while sys.stdin.buffer.read(1):
                    pass
            except (OSError, ValueError):
                pass
            server.shutdown()
        threading.Thread(target=_parent_gone, name="desktop-parent", daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n* bye")
    finally:
        midi.stop()                    # join the reader thread first
        dmxin.stop()                   # then the input listener threads
        if engine_mod.ENGINE is not None:
            engine_mod.ENGINE.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
