"""One request: which page or which part of the desk answers it."""
from __future__ import annotations

import json
from urllib.parse import parse_qs, urlparse

from app import config
from app.engine import core as engine_mod
from app.server.reads import Reads
from app.server.replies import Replies
from app.server.writes import Writes


# The pages beside the desk: each in a folder of its own, at the address it
# always had (saved links, home-screen icons and printed QR codes keep working)
PAGES = {"/remote.html": "remote/remote.html", "/plot.html": "plot/plot.html", "/requests.html": "requests/requests.html"}


class Handler(Replies, Reads, Writes):
    # -- routing ---------------------------------------------------------
    def do_GET(self) -> None:
        url = urlparse(self.path)
        route = next((at for at, file in PAGES.items() if url.path == "/" + file), url.path)

        if route in ("/", "/index.html"):
            return self._file(config.WEB / "index.html", fill={"{{APP_NAME}}": config.APP_NAME})
        if route in ("/remote.html", "/remote/manifest.webmanifest"):
            # the home-screen icon's name: the venue's (the phone's "Add to
            # Home Screen" box shows it, to keep or type over)
            from app.system import remote
            label = remote.home_name(engine_mod.ENGINE)
            if route == "/remote.html":
                return self._file(config.WEB / PAGES[route], fill={"{{REMOTE_NAME}}": label})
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
            from app.system import remote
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

        if route in PAGES:
            return self._file(config.WEB / PAGES[route])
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
        return self._api_post(route, query)
