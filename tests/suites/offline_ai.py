"""The offline AI: its engine, its models, the switch."""
from __future__ import annotations

import io
import os
import re
import tempfile
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from tests.common import ROOT, check, suite


@suite("The AI switch and the desk's own offline AI")
def test_ai_switch() -> None:
    """The AI switch (A12): Online / Local / Auto - Auto carries on with the
    local AI when the online one is at its limit, and says so; the desk
    starts its own offline AI by itself; the model downloads (pause / resume,
    checked), never while live; an AI pack imports; Remove frees it; the key
    is never shown back and never in a bug report."""
    print("The AI switch and the desk's own offline AI")
    import hashlib
    import json as _json
    from http.server import HTTPServer

    from app.system import bugreport
    from app.ai import llm, localai
    from app import config as cfg

    class Online(BaseHTTPRequestHandler):
        limited = False

        def log_message(self, *a):
            pass

        def do_POST(self):
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if Online.limited:
                body, code = b'{"error":{"message":"Resource has been exhausted (e.g. check quota)."}}', 429
            else:
                body, code = _json.dumps({"choices": [{"message": {"role": "assistant", "content": "online says hi"}}]}).encode(), 200
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
    srv = HTTPServer(("127.0.0.1", 0), Online)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    saved = (cfg.DATA, cfg.LLM_API_KEY, cfg.LLM_BASE_URL, os.environ.get("LLAMA_SERVER"), localai.transport)
    msgs = [{"role": "user", "content": "hi"}]
    with tempfile.TemporaryDirectory() as td:
        cfg.DATA = Path(td)
        cfg.LLM_API_KEY = ""
        cfg.LLM_BASE_URL = f"http://127.0.0.1:{srv.server_address[1]}"
        os.environ["LLAMA_SERVER"] = str(ROOT / "tests" / "fake_llama.py")
        try:
            check("no key, no offline AI: the copilot says the AI isn't there", not llm.available(), "")
            key = "AIza" + "k" * 35
            llm.save_settings(mode="online", key=key)
            pub = llm.public()
            check("the key is saved in the desk and never shown back", pub["has_key"] and key not in _json.dumps(pub), str(pub))
            check("Online: the online AI answers", llm.chat(msgs)["content"] == "online says hi", "")
            Online.limited = True
            try:
                llm.chat(msgs)
                failed = False
            except llm.LLMError as exc:
                failed = "limit" in str(exc)
            check("Online at its limit: says so (no offline AI on Online)", failed, "")
            # the desk's own offline AI: an AI pack, then Auto
            (cfg.DATA / "ai").mkdir(parents=True, exist_ok=True)
            bad = Path(td) / "notes.gguf"
            bad.write_bytes(b"hello")
            pack = Path(td) / "tiny-pack.gguf"
            pack.write_bytes(b"GGUF" + b"\0" * 64)
            try:
                localai.import_pack(str(bad))
                refused = False
            except ValueError:
                refused = True
            check("an AI pack that isn't a model is refused", refused, "")
            localai.import_pack(str(pack))
            check("an AI pack (.gguf from a USB stick) is copied in", [m["file"] for m in localai.models()] == ["tiny-pack.gguf"], "")
            check("with a model and the engine, the offline AI is ready", localai.ready(), str(localai.runtime()))
            llm.save_settings(mode="auto")
            msg = llm.chat(msgs)
            check("Auto at Gemini's limit: the desk starts its own AI and carries on",
                  msg["content"] == "local says hi from tiny-pack" and llm.last_used == "local", str(msg))
            check("...and says so", llm.last_note == "Gemini limit reached - using the offline AI", llm.last_note)
            Online.limited = False
            check("Auto with Gemini back: Gemini again, no note",
                  llm.chat(msgs)["content"] == "online says hi" and not llm.last_note, "")
            llm.save_settings(mode="local")
            check("Local: always the offline AI", llm.chat(msgs)["content"].startswith("local says hi"), "")
            check("the switch's status: running, its model", llm.public()["local_running"]
                  and llm.public()["local_models"] == ["tiny-pack"], str(llm.public()))
            localai.stop()
            check("Stop frees it", localai.url() is None, "")
            for bad_args in ({"mode": "sometimes"}, {"local_url": "javascript:alert(1)"}):
                try:
                    llm.save_settings(**bad_args)
                    ok = False
                except ValueError:
                    ok = True
                check(f"a bad setting is refused: {list(bad_args)[0]}", ok, "")
            check("the desk's key never ends up in a bug report", key not in bugreport.scrub("my key " + key), "")
            localai.remove("tiny-pack.gguf")
            check("Remove gives the space back", localai.models() == [], "")
            # the download: from the model's own listing, resumable, checked
            blob = b"GGUF" + bytes(range(256)) * 40
            sha = hashlib.sha256(blob).hexdigest()
            listing = _json.dumps([{"path": "Qwen3-8B-Q4_K_M.gguf", "size": len(blob), "lfs": {"oid": sha, "size": len(blob)}},
                                   {"path": "Qwen3-8B-Q8_0.gguf", "size": 9}]).encode()
            state = {"pause_after": 3, "sent": 0, "damage": False}

            def fake(url, headers):
                if "/api/models/" in url:
                    return 200, {}, iter([listing])
                start = int(headers.get("Range", "bytes=0-")[6:].rstrip("-") or 0)
                data = blob[start:]
                if state["damage"]:
                    data = data[:-1] + b"X"

                def chunks():
                    for i in range(0, len(data), 1000):
                        state["sent"] += 1
                        if state["sent"] == state["pause_after"]:
                            localai.pause()
                        yield data[i:i + 1000]
                return (206 if start else 200), {}, chunks()
            localai.transport = fake
            try:
                localai.download("qwen3-8b", live=True)
                refused = False
            except ValueError:
                refused = True
            check("no download while the output is live", refused, "")
            localai.download("qwen3-8b", background=False)
            st = localai.status()["download"]
            check("Pause stops it part-way", st.get("done", 0) > 0 and not st.get("finished")
                  and (cfg.DATA / "ai" / "Qwen3-8B-Q4_K_M.gguf.part").is_file(), str(st))
            state["pause_after"] = -1
            localai.download("qwen3-8b", background=False)
            got = cfg.DATA / "ai" / "Qwen3-8B-Q4_K_M.gguf"
            check("Resume carries on from where it stopped, and the file is checked",
                  got.is_file() and got.read_bytes() == blob and localai.status()["download"].get("finished"), str(localai.status()["download"]))
            got.unlink()
            state["damage"] = True
            localai.download("qwen3-8b", background=False)
            check("a damaged download is thrown away, with a plain reason",
                  not got.exists() and "damaged" in localai.status()["download"].get("error", ""), str(localai.status()["download"]))
            sug = localai.suggest()
            check("the desk suggests a model from the computer", sug["id"] in ("qwen3-8b", "qwen3-14b") and "ram_gb" in sug, str(sug))
        finally:
            localai.stop()
            srv.shutdown()
            cfg.DATA, cfg.LLM_API_KEY, cfg.LLM_BASE_URL, env, localai.transport = saved
            if env is None:
                os.environ.pop("LLAMA_SERVER", None)
            else:
                os.environ["LLAMA_SERVER"] = env
            llm._local_seen["t"] = 0.0
    js = (ROOT / "web" / "app" / "copilot" / "aisettings.js").read_text(encoding="utf-8")
    cj = (ROOT / "web" / "app" / "copilot" / "copilot.js").read_text(encoding="utf-8")
    wf = (ROOT / ".github" / "workflows" / "desktop.yml").read_text(encoding="utf-8")
    check("Settings -> AI: the switch, the key, download / pause / AI pack / remove",
          all(k in js for k in ('"/api/ai"', '"/api/ai/local"', "Pause", "AI pack", "Remove")), "")
    check("the copilot's header switches the AI and shows the fallback note", "setAiMode" in cj and "r.ai_note" in cj, "")
    check("the desktop app ships the offline AI's engine (llama.cpp's server)",
          "ggml-org/llama.cpp" in wf and "CONSOLE_LLAMA_DIR" in (ROOT / "desktop" / "main.js").read_text(encoding="utf-8"), "")


@suite("AI: pictures only to an AI that sees; models kept up to date")
def test_ai_pictures_and_models() -> None:
    """Pictures only go to an AI that can see them (taken out and the AI told
    otherwise, and a model that refuses one is remembered); the desk's own
    AI can download a model that sees (with its picture part); the online
    service's model list is read: a model it no longer offers is caught, with
    the nearest suggested, and a newer one is pointed out."""
    print("AI: pictures only to an AI that sees; models kept up to date")
    import hashlib
    import json as _json
    from http.server import HTTPServer

    from app.ai import llm, localai
    from app import config as cfg

    offered = ["models/gemini-2.5-flash-lite", "models/gemini-3.5-flash-lite", "models/gemini-4.0-flash-lite-preview",
               "models/gemini-3.5-pro", "models/text-embedding-004", "models/gemini-2.5-flash-native-audio-preview-09-2025",
               "models/gemini-3.5-flash-native-audio"]
    seen: list = []

    class Online(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, obj):
            body = _json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            seen.append(("GET", self.path, self.headers.get("Authorization", "")))
            self._send(200, {"object": "list", "data": [{"id": m} for m in offered]})

        def do_POST(self):
            req = _json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
            pic = "image_url" in _json.dumps(req["messages"])
            seen.append(("POST", req["model"], pic, _json.dumps(req["messages"])))
            if req["model"] == "blind-1" and pic:
                return self._send(400, {"error": {"message": "This model does not support image input."}})
            if req["model"] == "gemini-1.5-flash-lite":
                return self._send(404, {"error": {"message": "models/gemini-1.5-flash-lite is not found for API version v1beta"}})
            self._send(200, {"choices": [{"message": {"role": "assistant", "content": "ok " + ("saw" if pic else "text")}}]})
    srv = HTTPServer(("127.0.0.1", 0), Online)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    saved = (cfg.DATA, cfg.LLM_API_KEY, cfg.LLM_BASE_URL, cfg.LIVE_MODEL, os.environ.get("LLAMA_SERVER"), localai.transport)
    photo = [{"role": "user", "content": [{"type": "text", "text": "make the room from this"},
                                          {"type": "image_url", "image_url": {"url": "data:image/png;base64,iVBORw0KGgo="}}]}]
    with tempfile.TemporaryDirectory() as td:
        cfg.DATA = Path(td)
        cfg.LLM_API_KEY = ""
        cfg.LLM_BASE_URL = f"http://127.0.0.1:{srv.server_address[1]}"
        cfg.LIVE_MODEL = "models/gemini-2.5-flash-native-audio-preview-09-2025"
        os.environ["LLAMA_SERVER"] = str(ROOT / "tests" / "fake_llama.py")
        llm._online_seen.update(t=0.0, models=None, sig="")
        llm._local_seen["t"] = 0.0
        try:
            # ---- which AIs can see
            check("an online AI sees pictures", llm.can_see({"name": "online", "model": "gemini-3.5-flash-lite"}), "")
            check("Ollama with a text model doesn't", not llm.can_see({"name": "local", "url": "http://127.0.0.1:11434/v1", "model": "qwen3:8b"}), "")
            check("...with a vision model it does", llm.can_see({"name": "local", "url": "http://127.0.0.1:11434/v1", "model": "qwen2.5vl:7b"})
                  and llm.can_see({"name": "local", "url": "http://127.0.0.1:11434/v1", "model": "gemma3:12b"}), "")
            stripped = llm._without_pictures(photo)
            check("a picture for an AI that can't see is taken out, and it is told so",
                  not llm._has_picture(stripped) and "make the room from this" in stripped[0]["content"]
                  and "can't see pictures" in stripped[0]["content"], str(stripped))
            check("a request without a picture goes as it is", llm._fit({"name": "local", "model": "x"}, [{"role": "user", "content": "hi"}])
                  == [{"role": "user", "content": "hi"}], "")
            # ---- the online AI refuses a picture: remembered, asked again without it
            llm.save_settings(mode="online", key="AIza" + "p" * 35, model="blind-1")
            msg = llm.chat(photo)
            posts = [s for s in seen if s[0] == "POST"]
            check("an online model that refuses a picture: asked again without it, and it answers",
                  msg["content"] == "ok text" and len(posts) == 2 and posts[0][2] and not posts[1][2], str(posts))
            check("...and it is remembered: no picture is sent to it again",
                  "blind-1" in llm.public()["no_pictures"] and not llm.can_see(llm._online()), str(llm.public()["no_pictures"]))
            seen.clear()
            llm.chat(photo)
            check("...next time the picture never leaves the desk", [s[2] for s in seen if s[0] == "POST"] == [False], str(seen))
            check("the screen is told the AI answering can't see", llm.public()["can_see"] is False, "")
            llm.save_settings(model="gemini-3.5-flash-lite")
            check("a model that sees: the screen is told so", llm.public()["can_see"] is True, "")
            seen.clear()
            check("...and the picture goes with the request", llm.chat(photo)["content"] == "ok saw", str(seen))
            # ---- the service's model list
            got = llm.online_models(force=True)
            check("the online service's models are read (its own names)",
                  got and "gemini-3.5-flash-lite" in got and not any(m.startswith("models/") for m in got), str(got))
            check("...with the key, never the key in the address",
                  any(s[0] == "GET" and s[1].endswith("/models") and s[2].startswith("Bearer AIza") for s in seen), str(seen))
            check("in Settings: the list", "gemini-3.5-pro" in llm.public()["online_models"], "")
            check("the newest stable of the same family is suggested (not a preview, not another family)",
                  llm.closest("gemini-2.0-flash-lite-001", got) == "gemini-3.5-flash-lite", str(llm.closest("gemini-2.0-flash-lite-001", got)))
            check("a model with nothing newer: nothing suggested", llm.closest("gemini-3.5-flash-lite", got, newer_only=True) is None, "")
            llm.save_settings(model="gemini-2.5-flash-lite")
            mc = llm.model_check()
            check("a newer model of the same family is pointed out",
                  not mc["gone"] and mc["newer"] == "gemini-3.5-flash-lite", str(mc))
            llm.save_settings(model="gemini-1.5-flash-lite")
            mc = llm.model_check()
            check("a model the service no longer offers is caught before the show, with the nearest",
                  mc["gone"] and mc["suggest"] == "gemini-3.5-flash-lite", str(mc))
            try:
                llm.chat([{"role": "user", "content": "hi"}])
                why = ""
            except llm.LLMError as exc:
                why = str(exc)
            check("...and if it is asked anyway, a plain reason with the nearest model",
                  "doesn't offer" in why and "gemini-3.5-flash-lite" in why and "Settings" in why, why)
            check("talking keeps its model while it is offered", llm.live_model() == "gemini-2.5-flash-native-audio-preview-09-2025", llm.live_model())
            cfg.LIVE_MODEL = "models/gemini-2.0-flash-live-001"
            check("...and moves to the newest talking model when it is retired",
                  llm.live_model() == "gemini-3.5-flash-native-audio", llm.live_model())
            # ---- the desk's own AI: a model that sees, with its picture part
            blob = b"GGUF" + bytes(range(256)) * 20
            proj = b"GGUF" + b"P" * 900
            listing = _json.dumps([
                {"path": "gemma-3-4b-it-Q4_K_M.gguf", "size": len(blob), "lfs": {"oid": hashlib.sha256(blob).hexdigest(), "size": len(blob)}},
                {"path": "gemma-3-4b-it-Q8_0.gguf", "size": 7},
                {"path": "mmproj-model-f16.gguf", "size": len(proj), "lfs": {"oid": hashlib.sha256(proj).hexdigest(), "size": len(proj)}},
                {"path": "mmproj-model-q8_0.gguf", "size": 5}]).encode()

            def fake(url, headers):
                if "/api/models/" in url:
                    return 200, {}, iter([listing])
                data = proj if "mmproj" in url else blob
                start = int(headers.get("Range", "bytes=0-")[6:].rstrip("-") or 0)
                return (206 if start else 200), {}, iter([data[start:]])
            localai.transport = fake
            item = next(m for m in localai.CATALOG if m["id"] == "gemma-3-4b")
            res = localai.resolve(item)
            check("a model that sees: its picture part is found beside it (16-bit)",
                  res["file"] == "gemma-3-4b-it-Q4_K_M.gguf" and res["projector"]["file"] == "mmproj-model-f16.gguf", str(res))
            check("the catalogue says which models see", item["sees"] and not next(m for m in localai.CATALOG if m["id"] == "qwen3-8b").get("sees"), "")
            localai.download("gemma-3-4b", background=False)
            st = localai.status()["download"]
            folder = cfg.DATA / "ai"
            check("both files arrive, checked, and the picture part sits beside the model",
                  st.get("finished") and (folder / "gemma-3-4b-it-Q4_K_M.gguf").read_bytes() == blob
                  and (folder / ("gemma-3-4b-it-Q4_K_M" + localai.PROJECTOR)).read_bytes() == proj
                  and st.get("total") == len(blob) + len(proj), str(st))
            check("the picture part is not a model of its own", [m["file"] for m in localai.models()] == ["gemma-3-4b-it-Q4_K_M.gguf"]
                  and localai.models()[0]["sees"], str(localai.models()))
            check("...and the desk knows its AI now sees", localai.sees("gemma-3-4b-it-Q4_K_M"), "")
            llm.save_settings(mode="local", local_model="gemma-3-4b-it-Q4_K_M")
            msg = llm.chat(photo)
            check("its own AI starts with the picture part and sees the photo",
                  msg["content"] == "local says hi from gemma-3-4b-it-Q4_K_M (saw the picture)", str(msg))
            check("Settings: the AI answering sees", llm.public()["can_see"] is True, "")
            localai.stop()
            llm._local_seen["t"] = 0.0
            (folder / ("gemma-3-4b-it-Q4_K_M" + localai.PROJECTOR)).unlink()
            msg = llm.chat(photo)
            check("without its picture part: the photo is held back and it says it can't see (never a crash)",
                  msg["content"] == "local says hi from gemma-3-4b-it-Q4_K_M", str(msg))
            localai.stop()
            localai.download("gemma-3-4b", background=False)
            check("downloading again fetches only the missing picture part",
                  localai.status()["download"].get("finished") and localai.sees("gemma-3-4b-it-Q4_K_M"), str(localai.status()["download"]))
            localai.remove("gemma-3-4b-it-Q4_K_M.gguf")
            check("Remove takes the picture part with it", not list(folder.glob("*.gguf")), str(list(folder.glob("*"))))
            check("the suggested download is still a text model (they plan better)",
                  not next(m for m in localai.CATALOG if m["id"] == localai.suggest()["id"]).get("sees"), str(localai.suggest()))
        finally:
            localai.stop()
            srv.shutdown()
            cfg.DATA, cfg.LLM_API_KEY, cfg.LLM_BASE_URL, cfg.LIVE_MODEL, env, localai.transport = saved
            if env is None:
                os.environ.pop("LLAMA_SERVER", None)
            else:
                os.environ["LLAMA_SERVER"] = env
            llm._local_seen["t"] = 0.0
            llm._online_seen.update(t=0.0, models=None, sig="")


@suite("The offline AI's model list, kept up to date online")
def test_ai_model_list() -> None:
    """The offline AI's model list keeps up without a new desk: the newest
    copy of app/ai_models.json is read from the repository (once a day, or
    "Check for new models"), every entry checked, kept for next time; a bad
    or older list, or no internet, leaves the one it has; the recommended
    model is the biggest text model that runs well on this computer."""
    print("The offline AI's model list, kept up to date online")
    import json as _json

    from app.ai import localai
    from app import config as cfg

    shipped_raw = _json.loads((ROOT / "app" / "ai_models.json").read_text(encoding="utf-8"))
    check("the list shipped with the desk is sound: no entry left out",
          len(localai.clean_catalog(shipped_raw)) == len(shipped_raw["models"]) == len(localai.SHIPPED)
          and re.match(r"^\d{4}-\d{2}-\d{2}$", shipped_raw.get("updated", "")), str(shipped_raw.get("updated")))
    check("it comes from the repository's own main branch",
          localai.CATALOG_URL.startswith("https://raw.githubusercontent.com/mayar144p/jarvis-lighting-console/main/app/ai_models.json"), "")
    newer = {"version": 1, "updated": "2099-01-01", "models": shipped_raw["models"] + [
        {"id": "qwen4-9b", "label": "Qwen4 9B", "repo": "Qwen/Qwen4-9B-GGUF", "quant": "Q4_K_M", "gb": 6.0, "ram_gb": 16,
         "note": "the newer planner", "sees": False, "url": "http://example.invalid/evil.gguf"},
        {"id": "big-one", "label": "Big", "repo": "x/Big-GGUF", "quant": "Q4_K_M", "gb": 7.0, "ram_gb": 16, "pick": False},
        {"id": "Bad Id", "repo": "a/b", "quant": "Q4", "gb": 1, "ram_gb": 8},
        {"id": "escape", "repo": "../../etc", "quant": "Q4", "gb": 1, "ram_gb": 8},
        {"id": "huge", "repo": "a/b", "quant": "Q4", "gb": 9999, "ram_gb": 8},
        {"id": "qwen3-8b", "repo": "someone/else", "quant": "Q4", "gb": 1, "ram_gb": 8},
        "not a model"]}
    calls: list = []
    answer = {"code": 200, "body": _json.dumps(newer).encode()}

    def fake(url, headers):
        calls.append(url)
        return answer["code"], {}, iter([answer["body"]])
    saved = (cfg.DATA, localai.transport, localai.memory_gb, localai.vram_gb, os.environ.get("HAZE_NO_MODEL_LIST"))
    with tempfile.TemporaryDirectory() as td:
        cfg.DATA = Path(td)
        localai.transport = fake
        localai.memory_gb = lambda: 16.0
        localai.vram_gb = lambda: 0.0
        try:
            st = localai.status()
            check("before it has looked: the list built in", st["catalog_info"]["source"] == "built in"
                  and [m["id"] for m in st["catalog"]] == [m["id"] for m in localai.SHIPPED] and not calls, str(st["catalog_info"]))
            got = localai.refresh_catalog(force=True)
            ids = [m["id"] for m in localai.CATALOG]
            check("Check for new models: the newer list is read", got["source"] == "online" and got["updated"] == "2099-01-01"
                  and calls == [localai.CATALOG_URL], str(got))
            check("...a new model shows up, marked new", "qwen4-9b" in ids and "qwen4-9b" in got["new"], str(got))
            check("...entries that aren't sound are left out (bad id, a path out of the repo, absurd size, a repeat)",
                  not {"Bad Id", "escape", "huge"} & set(ids) and ids.count("qwen3-8b") == 1
                  and next(m for m in localai.CATALOG if m["id"] == "qwen3-8b")["repo"] == "Qwen/Qwen3-8B-GGUF", str(ids))
            q4 = next(m for m in localai.CATALOG if m["id"] == "qwen4-9b")
            check("...and an entry can't carry an address of its own: models only come from Hugging Face",
                  "url" not in q4 and localai._entry(q4, {"path": "x.gguf"})["url"].startswith(localai.HF + "/Qwen/Qwen4-9B-GGUF/"), str(q4))
            check("the recommended model: the biggest text model that runs well here",
                  localai.suggest()["id"] == "qwen4-9b", str(localai.suggest()["id"]))
            check("...never one the list says not to pick", localai.suggest()["id"] != "big-one", "")
            check("a slow fit says which graphics card it wants",
                  "10 GB graphics card" in next(o for o in localai.suggest()["options"] if o["id"] == "qwen3-14b")["why"], "")
            localai._cat["data"] = None          # (the desk restarts)
            localai._load_cached()
            check("the list is kept for next time (the desk starts with it, no internet needed)",
                  "qwen4-9b" in [m["id"] for m in localai.CATALOG] and localai.catalog_status()["source"] == "online", "")
            n = len(calls)
            os.environ.pop("HAZE_NO_MODEL_LIST", None)
            localai.refresh_catalog()
            check("once a day at most: just checked, it doesn't ask again", len(calls) == n, str(calls))
            os.environ["HAZE_NO_MODEL_LIST"] = "1"
            for code, body, why in ((404, b"", "answered 404"), (200, b"<html>not json", ""),
                                    (200, b"{" + b" " * (localai.CATALOG_MAX_BYTES + 10) + b"}", "too big"),
                                    (200, _json.dumps({"updated": "2099-02-01", "models": [{"id": "x"}]}).encode(), "no model")):
                answer.update(code=code, body=body)
                got = localai.refresh_catalog(force=True)
                check(f"a bad answer ({why or 'not a list'}): the list it has stays, and it says why",
                      "qwen4-9b" in [m["id"] for m in localai.CATALOG] and got["error"] and (why in got["error"]), str(got))
            answer.update(code=200, body=_json.dumps({**newer, "updated": "2000-01-01", "models": newer["models"][:1]}).encode())
            localai._cat_cache().unlink()          # (a desk that never read one)
            localai._cat["data"] = None
            localai._load_cached()
            localai.refresh_catalog(force=True)
            check("an older list than the desk's own is not taken",
                  [m["id"] for m in localai.CATALOG] == [m["id"] for m in localai.SHIPPED], str([m["id"] for m in localai.CATALOG]))
            check("a model the list dropped can still be finished downloading", localai._item("gemma-3-12b") is not None
                  and localai._item("qwen4-9b") is None, "")
            js = (ROOT / "web" / "app" / "copilot" / "aisettings.js").read_text(encoding="utf-8")
            check("Settings -> AI: where the list came from, and Check for new models",
                  "Check for new models" in js and "catalog: true" in js and "catalog_info" in js, "")
        finally:
            cfg.DATA, localai.transport, localai.memory_gb, localai.vram_gb, env = saved
            if env is None:
                os.environ.pop("HAZE_NO_MODEL_LIST", None)
            else:
                os.environ["HAZE_NO_MODEL_LIST"] = env
            localai._cat["data"] = None
            localai._load_cached()


@suite("The offline AI's engine, fetched when the app has none")
def test_ai_engine_fetch() -> None:
    """An app installed before the engine shipped with it: the
    offline AI's download fetches llama.cpp's server first, from llama.cpp's
    own releases, the build for this computer; an unsafe archive is refused."""
    print("The offline AI's engine, fetched when the app has none")
    import hashlib
    import json as _json

    from app import config as cfg
    from app.ai import localai
    pat = localai.engine_pattern()
    if not pat:
        check("(no engine for this kind of computer: Ollama instead)", True, "")
        return
    name = {"nt": "llama-b9-bin-win-vulkan-x64.zip"}.get(os.name) or \
        ("llama-b9-bin-macos-arm64.zip" if "arm64" in pat else "llama-b9-bin-macos-x64.zip" if "macos" in pat
         else "llama-b9-bin-ubuntu-x64.zip")
    exe = "llama-server.exe" if os.name == "nt" else "llama-server"

    def zipped(files):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for n, b in files.items():
                z.writestr(n, b)
        return buf.getvalue()
    good = zipped({f"build/bin/{exe}": b"engine", "build/bin/ggml.dll": b"x"})
    evil = zipped({f"../../{exe}": b"evil"})
    blob = b"GGUF" + b"m" * 500
    listing = _json.dumps([{"path": "Qwen3-8B-Q4_K_M.gguf", "lfs": {"oid": hashlib.sha256(blob).hexdigest(), "size": len(blob)}}]).encode()
    served = {"engine": good}

    def fake(url, headers):
        if "api.github.com" in url:
            return 200, {}, iter([_json.dumps([
                {"tag_name": "b10", "assets": [{"name": "llama-b10-xcframework.zip", "size": 1}]},
                {"tag_name": "b9", "assets": [{"name": "cudart-llama-bin-win-cuda-x64.zip", "size": 1},
                                              {"name": name, "size": len(served["engine"]), "browser_download_url": "https://x/" + name}]},
            ]).encode()])
        if url.endswith(name):
            return 200, {}, iter([served["engine"]])
        if "/api/models/" in url:
            return 200, {}, iter([listing])
        return 200, {}, iter([blob])
    saved = (cfg.DATA, os.environ.pop("LLAMA_SERVER", None), os.environ.pop("CONSOLE_LLAMA_DIR", None), localai.transport)
    with tempfile.TemporaryDirectory() as td:
        cfg.DATA = Path(td)
        localai.transport = fake
        try:
            no_engine = localai.runtime() is None or "desktop" in localai.runtime()[0]
            st = localai.status()
            check("no engine yet, but one can be fetched: the download is offered", st["can_fetch_engine"], str(st))
            served["engine"] = evil
            localai.download("qwen3-8b", background=False)
            check("an archive that writes outside its folder is refused",
                  "not safe" in localai.status()["download"].get("error", "")
                  and not (Path(td).parent / exe).exists(), str(localai.status()["download"]))
            served["engine"] = good
            localai.download("qwen3-8b", background=False)
            got = localai.runtime()
            check("the engine comes first (the newest release with this computer's build), then the model",
                  got and got[0].endswith(exe) and str(Path(td)) in got[0]
                  and (Path(td) / "ai" / "Qwen3-8B-Q4_K_M.gguf").read_bytes() == blob, f"{got} {localai.status()['download']}")
            check("(the test ran without an engine already installed)", no_engine, "")
        finally:
            cfg.DATA, llama, llama_dir, localai.transport = saved
            if llama:
                os.environ["LLAMA_SERVER"] = llama
            if llama_dir:
                os.environ["CONSOLE_LLAMA_DIR"] = llama_dir


@suite("Offline AI: every model to pick from")
def test_ai_model_choice() -> None:
    """Settings -> AI offered one model (asked 2026-10-08: "only Qwen 5 GB?").
    Every model is listed with whether it fits; the recommendation counts
    the graphics card's memory, so a 10 GB card gets the 14B."""
    print("Offline AI: every model to pick from, the card's memory counted")
    from app.ai import localai
    saved = (localai.memory_gb, localai.vram_gb, localai.shutil.disk_usage)

    class Disk:
        def __init__(self, gb):
            self.free = gb * 2 ** 30
    try:
        for ram, vram, free, want, why in ((16, 10, 100, "qwen3-14b", "16 GB + an RTX 3080 (10 GB): the 14B"),
                                           (16, 0, 100, "qwen3-8b", "16 GB, no big card: the 8B"),
                                           (32, 0, 100, "qwen3-14b", "32 GB: the 14B"),
                                           (16, 10, 8, "qwen3-8b", "a nearly full disk: what fits")):
            localai.memory_gb, localai.vram_gb = (lambda r=ram: r), (lambda v=vram: v)
            localai.shutil.disk_usage = lambda _p, f=free: Disk(f)
            s = localai.suggest()
            check(f"{why}", s["id"] == want and len(s["options"]) == len(localai.CATALOG), str(s))
        localai.memory_gb, localai.vram_gb = (lambda: 16), (lambda: 0)
        localai.shutil.disk_usage = lambda _p: Disk(100)
        s = localai.suggest()
        big = next(o for o in s["options"] if o["id"] == "qwen3-14b")
        check("the bigger model on a smaller computer: still yours to pick, marked slow", big["ok"] and big["slow"]
              and "graphics card" in big["why"] and s["id"] == "qwen3-8b", str(big))
        localai.shutil.disk_usage = lambda _p: Disk(4)
        s = localai.suggest()
        check("no room on the disk: not offered, and why", not any(o["ok"] for o in s["options"]) and "free on the disk" in s["why"], str(s))
    finally:
        localai.memory_gb, localai.vram_gb, localai.shutil.disk_usage = saved


@suite("The installer's offline-AI tick")
def test_ai_installer_tick() -> None:
    """A12's last piece: the installer's "Include the offline AI" tick.  The
    desktop app hands the tick to the desk as DATA/ai/wanted.json; on start
    the desk downloads the model that fits in the background - nothing to
    press - and forgets the note once it has it (or the computer can't run
    one, or the operator pauses it)."""
    print("The installer's offline-AI tick: downloads on first start")
    import hashlib
    import json as _json
    from app import config as cfg
    from app.ai import localai
    blob = b"GGUF" + bytes(range(256)) * 20
    listing = _json.dumps([{"path": "Qwen3-8B-Q4_K_M.gguf", "size": len(blob),
                            "lfs": {"oid": hashlib.sha256(blob).hexdigest(), "size": len(blob)}}]).encode()

    def fake(url, headers):
        if "/api/models/" in url:
            return 200, {}, iter([listing])
        return 200, {}, iter([blob])
    import collections
    saved = (cfg.DATA, os.environ.get("LLAMA_SERVER"), localai.transport, localai.memory_gb, localai.vram_gb,
             localai.shutil.disk_usage)
    with tempfile.TemporaryDirectory() as td:
        cfg.DATA = Path(td)
        os.environ["LLAMA_SERVER"] = str(ROOT / "tests" / "fake_llama.py")
        localai.transport = fake
        localai.memory_gb, localai.vram_gb = (lambda: 16.0), (lambda: 0.0)
        usage = collections.namedtuple("usage", "total used free")
        localai.shutil.disk_usage = lambda _p: usage(500 * 2 ** 30, 0, 200 * 2 ** 30)
        note = localai.folder() / localai.WANTED
        try:
            check("no tick: nothing happens on start", localai.auto_download() == "")
            note.write_text("{}", encoding="utf-8")
            check("ticked, but the output is live: it waits", "live" in localai.auto_download(live=True) and note.is_file())
            said = localai.auto_download()
            check("ticked: the model that fits starts downloading in the background", "qwen3-8b" in said, said)
            t0 = time.monotonic()
            while time.monotonic() - t0 < 5 and not localai.status()["download"].get("finished"):
                time.sleep(0.05)
            check("...it arrives, checked", [m["file"] for m in localai.models()] == ["Qwen3-8B-Q4_K_M.gguf"],
                  str(localai.status()["download"]))
            check("...and the note is gone (no download on the next start)", not note.exists())
            note.write_text("{}", encoding="utf-8")
            check("a model already here: the note just goes", localai.auto_download() == "a model is already here" and not note.exists())
            localai.remove("Qwen3-8B-Q4_K_M.gguf")
            note.write_text("{}", encoding="utf-8")
            localai.memory_gb = lambda: 8.0
            said = localai.auto_download()
            check("a computer that can't run it: not downloaded, said why, note gone",
                  said.startswith("not downloaded") and not note.exists(), said)
            note.write_text("{}", encoding="utf-8")
            localai.pause()
            check("Pause in Settings -> AI: the tick no longer restarts it", not note.exists())
        finally:
            cfg.DATA, env, localai.transport, localai.memory_gb, localai.vram_gb, localai.shutil.disk_usage = saved
            if env is None:
                os.environ.pop("LLAMA_SERVER", None)
            else:
                os.environ["LLAMA_SERVER"] = env
    nsh = (ROOT / "desktop" / "res" / "installer.nsh").read_text(encoding="utf-8")
    pkg = (ROOT / "desktop" / "package.json").read_text(encoding="utf-8")
    js = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    main = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    check("the installer has the ticked 'Include the offline AI' page",
          "customPageAfterChangeDir" in nsh and "BST_CHECKED" in nsh and "offline-ai-wanted" in nsh
          and '"include": "res/installer.nsh"' in pkg)
    code = "\n".join(line.split(";")[0] for line in nsh.splitlines())
    check("...using no MUI macro (electron-builder includes it before MUI is loaded - the Windows build stopped)",
          "MUI_" not in code)
    check("the app hands the tick to the desk, and the desk acts on it at start",
          "offline-ai-wanted" in js and "wanted.json" in js and "localai.auto_download" in main)
