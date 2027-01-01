"""What every answer shares: JSON, files and parts of files, the page for a wrong
address - and who may ask: the code, and only this desk's own pages."""
from __future__ import annotations

import hashlib
import hmac
import html
import json
import mimetypes
import re
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse

from app import config
from app.engine import core as engine_mod
from app.server.uploads import MAX_BODY, RAW_UPLOAD_ROUTES, UPLOAD_TYPE


_MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
    ".jpg": "image/jpeg", ".woff2": "font/woff2", ".glb": "model/gltf-binary",
    ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json", ".mp4": "video/mp4",
}


class Replies(BaseHTTPRequestHandler):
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
        page = config.WEB / "lost" / "lost.html"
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

    # -- console --------------------------------------------------------
    @staticmethod
    def _engine():
        if engine_mod.ENGINE is None:
            raise RuntimeError("engine not initialised")
        return engine_mod.ENGINE
