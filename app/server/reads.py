"""What the screens ask for (GET): the state, the live stream, lights, models, files."""
from __future__ import annotations

import json
import re
import time as _time
from pathlib import Path

from app import config
from app.ai import llm, localai
from app.connect import dmxin, midi, streamdeck
from app.engine import core as engine_mod
from app.engine.support import channel_role
from app.lights import fixlib, fixture_kind, fixtures, gdtf_geom, gdtfshare, mvr
from app.server.uploads import (
    _AUDIO_TYPES, _SHELL_TYPES, _UNDERLAY_TYPES, SCREEN_TYPES, audio_path, screen_media_path, shell_path,
    underlay_path,
)
from app.system import bugreport


class Reads:
    def _stream(self) -> None:
        """One live connection instead of three polling loops.

        Server-sent events: `snapshot` (the full state) on connect and after
        every edit, `lite` (fast-changing state: faders, output, playback
        position) five times a second, and `look` (the light, for the 3D
        stage) up to 30 times a second when it changes.
        """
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
            # (app/system/remote.py) - only to a screen that is already signed in
            from app.system import remote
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
            from app.system import editors, updates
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
            bodies = gdtfshare.gdtf_share()

            def sourced(x):
                # its own GDTF, else the maker's 3D body fetched for it
                src = eng.model_source(x)
                if not gdtfshare.gdtf_at_hand(src):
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
            # The show's name -> Bring in, send out -> Save everything to a file (app/shows/showpack.py)
            from app.shows import showpack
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
            from app.ai import howto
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
            return self._json(gdtfshare.gdtf_share().status())
        if route == "/api/gdtf/search":
            client = gdtfshare.gdtf_share()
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
