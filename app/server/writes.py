"""What the screens tell the desk (POST): every action, files sent, the AI, sign-ins."""
from __future__ import annotations

import base64
import binascii
import json
import struct
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from app import config
from app.ai import llm, localai
from app.connect import artnet, midi, rdm
from app.engine import core as engine_mod
from app.lights import fixlib, fixtures, gdtf_geom, gdtfshare, manual, mvr
from app.room import roomshape
from app.server.uploads import read_upload, save_audio, save_screen_media, save_shell, save_underlay
from app.shows import autoshow, rekordbox, showkit
from app.system import bugreport


def _ai_noted(result):
    """An AI answer, with "Gemini limit reached - using the offline AI"
    when the switch fell back (Auto)."""
    if isinstance(result, dict) and llm.last_used == "local" and llm.last_note:
        result = {**result, "ai_note": llm.last_note}
    return result


class Writes:
    def _api_post(self, route: str, query: dict) -> None:
        if route == "/api/request":
            # a DJ / host asking from a phone (web/requests/): only with
            # the requests code (or the desk's own token)
            from app.system import djrequests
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
            # fixtures, per-model settings and files (app/shows/showpack.py)
            from app.shows import showpack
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
            if route == "/api/fixtures/import":
                summary = fixtures.import_directory(config.DB_PATH, config.INBOX)
                return self._json(summary)
            if route == "/api/gdtf/login":
                # Credentials stay in memory only; a wrong password is a normal answer.
                client = gdtfshare.gdtf_share()
                client.set_credentials(str(body.get("user", "")),
                                       str(body.get("password", "")))
                try:
                    return self._json({**client.login(), **client.status()})
                except gdtfshare.GdtfShareError as exc:
                    return self._json({"error": exc.message, "code": exc.code,
                                       **client.status()}, 200)
            if route == "/api/fixtures/from_manual":
                # A manual (its chart's words, a PDF, a photo, a link) -> a
                # DRAFT for the operator to check, with what to look at;
                # nothing is stored until they save it.
                got = manual.draft(str(body.get("text") or ""), body.get("file"), str(body.get("url") or ""),
                                   str(body.get("manufacturer") or ""), str(body.get("model") or ""),
                                   offline=bool(body.get("offline")))
                return self._json(got, 200 if got["ok"] else 400)
            if route == "/api/fixtures/from_manual/save":
                done = manual.save(body.get("draft") or {})
                return self._json(done, 200 if done["ok"] else 400)
            if route == "/api/howto":
                # "Not this" on an answer, or clear the list of unanswered questions
                from app.ai import howto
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
                from app.system import updates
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
                # A report with the evidence attached (app/system/bugreport.py):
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
                client = gdtfshare.gdtf_share()
                if not gdtfshare.gdtf_at_hand(src):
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
                client = gdtfshare.gdtf_share()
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
                client = gdtfshare.gdtf_share()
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
                         "/api/console/save", "/api/console/load",
                         "/api/console/scan",
                         "/api/console/midi",
                         "/api/console/underlay", "/api/console/shell", "/api/console/audio",
                         "/api/console/autoshow", "/api/console/rdm", "/api/console/rekordbox",
                         "/api/console/look", "/api/console/room", "/api/console/sound",
                         "/api/console/media_frame", "/api/console/assistant", "/api/console/transcribe",
                         "/api/console/requests", "/api/console/peek", "/api/console/look_pics", "/api/console/whole", "/api/console/show_colours",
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
                from app.ai import ai_operator
                ai_operator.take_over(eng, action)
            res = eng.act_in(str(body.get("stroke") or ""), action, params)
            if res.get("ok"):
                # two people editing at once: a heads-up when another screen
                # just changed the same cue / button / palette / room
                from app.system import editors
                warn = editors.note(action, params, self.headers.get("X-Haze-Client") or "")
                if warn:
                    res = {**res, "warning": warn}
            return self._console_result(eng, res)
        if route == "/api/console/peek":
            # what a cue, a look or a button would look like (nothing is played)
            return self._json(eng.peek(body))
        if route == "/api/console/look_pics":
            return self._json(eng.look_pics(body.get("want") or {}, body.get("have") or {}))
        if route == "/api/console/whole":
            # what a change to the whole show would do (nothing is changed)
            return self._json(eng.whole_change(body))
        if route == "/api/console/show_colours":
            with eng.lock:
                return self._json({"colours": eng.show_colours(body.get("playback"), body.get("cues"))})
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
            from app.system import djrequests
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
            from app.ai import assistant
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
            if body.get("chats"):
                return self._json(_ai_noted(assistant.chats(eng, str(body["chats"]), session, body)))
            if body.get("confirm"):
                # the operator's tap on something the AI prepared
                return self._json(assistant.confirm(eng, str(body.get("confirm")), body.get("yes") is not False))
            if body.get("example") is not None:
                # the operator's verdict on a request (kept / thrown away),
                # and the examples' counts / export for the fine-tuning kit
                from app.ai import aiexamples
                if body.get("export"):
                    return self._json({"ok": True, **aiexamples.export(tools=assistant.TOOLS)})
                if body.get("example"):
                    aiexamples.verdict(str(body["example"]), None if body.get("unkeep") else body.get("good") is not False)
                return self._json({"ok": True, "examples": aiexamples.stats()})
            if body.get("notes") is not None or body.get("learning") is not None:
                # everything the AI has learnt, and the operator's say over it
                # (app/ai/ailearn.py): keep / forget a note, forget a habit or an
                # undo, take back a Keep, pause learning, start again
                from app.ai import aiexamples, ailearn
                op = str(body.get("op") or "")
                said = {}
                if op in ("keep", "drop"):
                    ailearn.decide(str(body.get("id") or ""), op == "keep")
                elif op in ("add", "change", "put_back"):
                    # (only this show: its name is the desk's word, never the page's)
                    if body.get("here") and not eng.show_file:
                        return self._json({"ok": False, "error": "save the show first, so the note knows which one it is for"})
                    where = str(eng.show_file) if body.get("here") else ""
                    if op == "add":
                        said = ailearn.add(str(body.get("text") or ""), True, typed=True, show=where)
                    elif op == "change":
                        said = ailearn.change(str(body.get("id") or ""), body.get("text"), where if "here" in body else None)
                    else:
                        said = ailearn.put_back(body.get("note") or {})
                    if not said.get("ok"):
                        return self._json(said)
                elif op in ("only_new", "both"):
                    ailearn.settle_like(str(body.get("id") or ""), op == "only_new")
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
                    "ok": True, "paused": st["paused"], "show": str(eng.show_file or ""), "said": said,
                    "notes": [n for n in st["notes"] if n["status"] == "kept"],
                    "pending": [n for n in st["notes"] if n["status"] == "pending"],
                    "habits": lr["habits"], "one_off": lr["one_off"][:20],
                    "examples": aiexamples.kept_list(), "undone": aiexamples.recently_undone(k=10)})
            if body.get("operator"):
                # the AI running the lights live: start / stop / status
                from app.ai import ai_operator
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
            if body.get("live_voice") and not llm.available():
                return self._json({"ok": False, "no_key": True, "error": "talking out loud needs an AI: Settings -> AI"})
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
                                                 can_see=bool(body.get("can_see")), screen=body.get("screen"),
                                                 view=bool(body.get("view")), file=body.get("file") if isinstance(body.get("file"), dict) else None)))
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
