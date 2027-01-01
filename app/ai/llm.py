"""A small OpenAI-compatible chat client (standard library only).

Works with any endpoint that speaks POST {base}/chat/completions: Google's
Gemini OpenAI endpoint (the default), OpenAI, OpenRouter, Groq, a local
Ollama or LM Studio, vLLM...

Two AIs, one switch (backlog A12): **online** (Gemini by default - the key
from Settings -> AI or .env), **local** (an AI running on this computer:
the desk's own, or Ollama / LM Studio - unlimited, no internet), and
**auto** - online first; when it hits its limit, has no internet or doesn't
answer, the desk carries on with the local AI and says so (`last_note`).
The choice and the key are kept in DATA/ai.json (never in a show, never in
a bug report).

`structured()` asks for one JSON object through native tool calling - the
model fills in a function's arguments against a JSON schema - and falls back
to reading JSON out of the text for endpoints without tool support.
"""
from __future__ import annotations

import base64
import json
import re
import threading
import time
import urllib.error
import urllib.request

from app import config


class LLMError(RuntimeError):
    pass


class CantSee(LLMError):
    """The work is reading a picture, and the AI answering can't see."""


_RETRY_STATUS = (429, 500, 502, 503, 504)
# a free plan answers 429 "retry in 46s": wait that long (up to this) and go on
RATE_WAIT_MAX_S = 70.0
_rate_lock = __import__("threading").Lock()
_sent: list[float] = []            # when the last requests went out
_rpm: int | None = None            # requests a minute the service allows (learned from a 429)


def _retry_after(detail: str) -> float | None:
    """Seconds to wait from a 429 body ("retryDelay": "46s" / "retry in 46.8s")."""
    m = re.search(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"', detail) or re.search(r"retry in (\d+(?:\.\d+)?)\s*s", detail)
    return float(m.group(1)) if m else None


def _learn_rpm(detail: str) -> None:
    global _rpm
    m = re.search(r'"quotaValue"\s*:\s*"(\d+)"', detail) or re.search(r"limit:\s*(\d+)", detail)
    if m and "minute" in detail.lower() or (m and "PerMinute" in detail):
        _rpm = max(1, int(m.group(1)))


def _pace() -> None:
    """Keep under the service's requests-a-minute (once it has told us)."""
    with _rate_lock:
        now = time.monotonic()
        del _sent[:len([t for t in _sent if now - t > 60.0])]
        if _rpm and len(_sent) >= _rpm:
            wait = 60.0 - (now - _sent[0]) + 0.3
            if 0 < wait <= RATE_WAIT_MAX_S:
                time.sleep(wait)
                now = time.monotonic()
                del _sent[:len([t for t in _sent if now - t > 60.0])]
        _sent.append(time.monotonic())


# ---------------------------------------------------------------- the switch
MODES = ("online", "local", "auto")
LOCAL_URL = "http://127.0.0.1:11434/v1"      # Ollama's; the desk's own AI sets its own
last_note = ""                              # "Gemini limit reached - using the offline AI"
last_used = ""                              # "online" / "local"
_local_seen: dict = {"t": 0.0, "models": None, "url": ""}


def _settings_file():
    return config.DATA / "ai.json"


def settings() -> dict:
    """{mode, key, model, local_url, local_model} - the desk's own, over .env."""
    try:
        got = json.loads(_settings_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        got = {}
    key = str(got.get("key") or config.LLM_API_KEY or "")
    mode = got.get("mode") if got.get("mode") in MODES else ("auto" if key else "local")
    return {"mode": mode, "key": key, "model": str(got.get("model") or config.LLM_MODEL),
            "local_url": str(got.get("local_url") or LOCAL_URL).rstrip("/"),
            "local_model": str(got.get("local_model") or ""),
            "web": got.get("web") is not False}


def google() -> dict | None:
    """The online AI's key and model when it is Google's Gemini (it can
    search Google itself), else None."""
    st = settings()
    if not st["key"] or "generativelanguage.googleapis.com" not in config.LLM_BASE_URL:
        return None
    return {"key": st["key"], "model": st["model"],
            "base": config.LLM_BASE_URL.split("/v1beta")[0] + "/v1beta"}


def save_settings(mode=None, key=None, model=None, local_url=None, local_model=None, web=None) -> dict:
    """Change what was given; the key is kept, never shown back."""
    try:
        cur = json.loads(_settings_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cur = {}
    if mode is not None:
        if mode not in MODES:
            raise ValueError("mode is online, local or auto")
        cur["mode"] = mode
    for name, val in (("key", key), ("model", model), ("local_model", local_model)):
        if val is not None:
            cur[name] = str(val).strip()
    if web is not None:
        cur["web"] = bool(web)
    if local_url is not None:
        url = str(local_url).strip().rstrip("/")
        if url and not re.match(r"^https?://[\w.\-]+(:\d+)?(/[\w.\-/]*)?$", url):
            raise ValueError("the local AI's address looks like http://127.0.0.1:11434/v1")
        cur["local_url"] = url
    config.DATA.mkdir(parents=True, exist_ok=True)
    _settings_file().write_text(json.dumps(cur, indent=1), encoding="utf-8")
    _local_seen["t"] = 0.0
    return public()


# ------------------------------------------------------------ pictures
# Which AIs can see a picture (a photo of the room or the rig, the 3D view).
# A picture never goes to one that can't: it is taken out of the request and
# the AI is told it was there, so it says it can't see it instead of making
# something up.  An online model that refuses a picture is remembered.
_SEES = re.compile(r"vision|\bvl\b|[-_.]vl\b|vl[-_]|llava|gemma-?3|gemma-?4|minicpm-?v|pixtral|moondream|"
                   r"qwen[\d.]*-?vl|qwen2\.5-?omni|llama-?3\.2-?vision|llama-?4|mistral-small-?3|granite-?vision|"
                   r"gpt-4o|gpt-4\.1|gpt-5|o3|o4|gemini|claude|grok-.*vision|internvl", re.I)
BLIND_NOTE = ("[A picture was attached, but the AI answering now can't see pictures. Say so in one line - "
              "they can switch to an AI that sees (Settings -> AI) or trace a floor plan (Arrange -> Draw -> "
              "A floor plan to trace) - and don't guess what it shows.]")


CANT_SEE = ("the AI in use can't see pictures - switch to one that can (Settings -> AI), "
            "or paste the words instead")
CANT_OPEN = "the AI couldn't open that picture - try it as a JPEG or PNG, smaller or sharper"


class need_eyes:
    """`with llm.need_eyes():` the picture IS the work (a photo of a DMX
    chart), so an AI that can't see it raises CantSee.  Without this the
    picture is taken out and the AI says so in its answer - right in a chat,
    but a chart nobody saw would come back made up."""

    def __enter__(self):
        self.prev = getattr(_think, "eyes", False)
        _think.eyes = True
        return self

    def __exit__(self, *_):
        _think.eyes = self.prev


def picture(data: bytes, mime: str) -> dict:
    """A picture as a part of a message, the way every OpenAI-style service
    (Gemini, OpenAI, OpenRouter, Ollama, LM Studio...) takes one.  A PDF has
    no such common way: its words, or its pages as pictures, are sent."""
    return {"type": "image_url", "image_url": {"url": f"data:{mime};base64," + base64.b64encode(data).decode("ascii")}}


def _blind_models() -> set[str]:
    try:
        got = json.loads(_settings_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        got = {}
    return {str(m) for m in got.get("no_pictures") or []}


def _learn_blind(model: str) -> None:
    """This model refused a picture: never send it one again."""
    try:
        cur = json.loads(_settings_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cur = {}
    seen = set(cur.get("no_pictures") or [])
    if model in seen:
        return
    cur["no_pictures"] = sorted(seen | {model})
    config.DATA.mkdir(parents=True, exist_ok=True)
    _settings_file().write_text(json.dumps(cur, indent=1), encoding="utf-8")


def can_see(ai: dict | None) -> bool:
    """Can this AI ({name, url, model}) take a picture?  The desk's own
    offline AI: when its model came with its picture part (localai's
    projector).  Ollama / LM Studio: by the model's name.  Online: yes,
    unless this model has refused one."""
    if not ai:
        return False
    model = str(ai.get("model") or "")
    if model in _blind_models():
        return False
    if ai.get("name") == "local":
        own = _local_url()
        if own and str(ai.get("url") or "").startswith(own.rsplit("/v1", 1)[0]):
            try:
                from app.ai import localai
                return localai.sees(model)
            except ImportError:
                return False
        return bool(_SEES.search(model))
    return True


def _has_picture(messages: list[dict]) -> bool:
    return any(isinstance(m.get("content"), list) and any(isinstance(p, dict) and p.get("type") == "image_url"
                                                          for p in m["content"]) for m in messages)


def _without_pictures(messages: list[dict]) -> list[dict]:
    """The request with every picture taken out, and the AI told so."""
    out = []
    for m in messages:
        c = m.get("content")
        if isinstance(c, list) and any(isinstance(p, dict) and p.get("type") == "image_url" for p in c):
            text = " ".join(str(p.get("text") or "") for p in c if isinstance(p, dict) and p.get("type") == "text")
            m = {**m, "content": (text + "\n\n" + BLIND_NOTE).strip()}
        out.append(m)
    return out


# this one picture is no good (broken, an odd kind, too big): the AI can see
_BAD_PICTURE = re.compile(r"(unable|failed|could ?n[o']t|cannot) (to )?(process|decode|read|open|load|download|identify)|not (a )?valid|"
                          r"invalid (base64|image)|corrupt|malformed|unsupported (image|mime|media)|too (large|big|small|many)|"
                          r"exceeds|image format", re.I)


def _refused_picture(code: int, detail: str) -> bool:
    return code in (400, 415, 422, 500) and bool(re.search(
        r"image|vision|multimodal|multi-modal|modalit|image_url|mmproj|does not support (this )?input", detail, re.I))


# ------------------------------------------------------------ which models
# The online service says which models it offers (GET {base}/models, as every
# OpenAI-style service has): Settings lists them, a model it no longer offers
# is caught before it fails mid-show, and a newer one of the same family is
# suggested - so the desk keeps up with releases without a new version.
_online_seen: dict = {"t": 0.0, "models": None, "sig": ""}
ONLINE_LIST_S = 900
_NOT_CHAT = re.compile(r"embed|tts|imagen|image-generation|-image\b|audio|live|veo|aqa|learnlm|robotics|"
                       r"computer-use|whisper|dall-e|moderation|transcribe|search", re.I)


def online_models(force: bool = False, wait: bool = True) -> list[str] | None:
    """The models the online service offers (asked at most every 15 min),
    or None when it can't be asked.  wait=False: what was last seen, asked
    again in the background."""
    st = settings()
    if not st["key"]:
        return None
    sig = config.LLM_BASE_URL + "|" + st["key"][-6:]
    same = _online_seen["sig"] == sig
    if same and not force and time.monotonic() - _online_seen["t"] < ONLINE_LIST_S:
        return _online_seen["models"]
    if not wait and not force:
        if not _online_seen.get("asking"):
            _online_seen["asking"] = True

            def ask():
                try:
                    online_models(force=True)
                finally:
                    _online_seen["asking"] = False
            threading.Thread(target=ask, name="online-models-ask", daemon=True).start()
        return _online_seen["models"] if same else None
    models = None
    try:
        req = urllib.request.Request(f"{config.LLM_BASE_URL}/models",
                                     headers={"Authorization": f"Bearer {st['key']}"})
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = sorted({str(m.get("id")).split("models/", 1)[-1] for m in data.get("data") or [] if m.get("id")})
    except (OSError, ValueError, urllib.error.URLError):
        models = _online_seen["models"] if same else None      # (offline now: keep what was seen)
    _online_seen.update(t=time.monotonic(), models=models, sig=sig)
    return models


def _family(model: str) -> tuple:
    drop = {"preview", "exp", "latest", "it", "instruct", "models"}
    return tuple(w for w in re.findall(r"[a-z]+", str(model).lower()) if w not in drop)


def _version(model: str) -> tuple:
    # the model's own version numbers, not a date (a "09-2025" preview tag)
    bare = re.sub(r"-\d{2}-\d{4}\b|-\d{3,8}\b", "", str(model))      # (09-2025, -001, -20250514)
    nums = re.findall(r"\d+(?:\.\d+)?", bare)
    return tuple(float(n) for n in nums)


def closest(model: str, offered: list[str] | None, newer_only: bool = False) -> str | None:
    """The model to use instead of `model`: the newest stable one of the same
    family (gemini ... flash lite), else of the nearest family.  newer_only:
    only one newer than `model` itself."""
    if not offered:
        return None
    fam = _family(model)
    talk = bool(_NOT_CHAT.search(model))
    pool = [m for m in offered if bool(_NOT_CHAT.search(m)) == talk]
    same = [m for m in pool if _family(m) == fam]
    near = same or [m for m in pool if fam and _family(m)[:1] == fam[:1] and set(fam) <= set(_family(m))] \
        or [m for m in pool if fam and _family(m)[:1] == fam[:1]]
    if not near:
        return None
    stable = [m for m in near if not re.search(r"preview|exp", m, re.I)] or near
    best = max(stable, key=lambda m: (_version(m), -len(m)))
    if newer_only and (best == model or _version(best) <= _version(model)):
        return None
    return best if best != model else None


def model_check() -> dict:
    """Is the online model still offered, and is there a newer one?"""
    st = settings()
    offered = online_models(wait=False)
    if not st["key"] or not offered:
        return {"listed": bool(offered), "gone": False, "suggest": None, "newer": None}
    gone = st["model"] not in offered
    return {"listed": True, "gone": gone,
            "suggest": closest(st["model"], offered) if gone else None,
            "newer": None if gone else closest(st["model"], offered, newer_only=True)}


def _gone(detail: str, model: str) -> bool:
    # (only when the error is about the model: a wrong address is a plain 404 too)
    if not re.search(r"model", detail, re.I) and model not in detail:
        return False
    return bool(re.search(r"not found|does not exist|no longer|deprecated|decommissioned|unknown model|"
                          r"invalid model|is not supported for|model_not_found", detail, re.I))


def _gone_message(ai: dict) -> str:
    if ai.get("name") != "online":
        return f"the local AI has no model {ai['model']!r} - pick one in Settings -> AI"
    sug = closest(ai["model"], online_models(force=True))
    return (f"the AI service doesn't offer the model {ai['model']!r} any more - "
            + (f"{sug!r} is the nearest it has; " if sug else "")
            + "pick one in Settings -> AI")


def live_model() -> str:
    """The model for talking: the one set, unless the service no longer has
    it - then its newest talking (native audio) model."""
    offered = online_models(wait=False)
    want = config.LIVE_MODEL.split("models/", 1)[-1]
    if not offered or want in offered:
        return want
    talk = [m for m in offered if re.search(r"native-audio|live", m, re.I)]
    if not talk:
        return want
    return max(talk, key=lambda m: (bool(re.search(r"native-audio", m)), _version(m), m))


def _online() -> dict | None:
    st = settings()
    return {"name": "online", "url": config.LLM_BASE_URL, "key": st["key"], "model": st["model"]} \
        if st["key"] else None


def local_models(force: bool = False, wait: bool = True) -> list[str] | None:
    """The models the local AI offers, or None when none is running (asked
    at most every 10 s: it is on the way of every request).  wait=False:
    what was last seen, asked again in the background - on Windows a knock
    on a port nobody listens on takes 1-2 s, and Settings waited for it."""
    st = settings()
    url = _local_url() or st["local_url"]
    if not force and _local_seen["url"] == url and time.monotonic() - _local_seen["t"] < 10:
        return _local_seen["models"]
    if not wait and not force:
        if not _local_seen.get("asking"):
            _local_seen["asking"] = True

            def ask():
                try:
                    local_models(force=True)
                finally:
                    _local_seen["asking"] = False
            threading.Thread(target=ask, name="local-ai-ask", daemon=True).start()
        return _local_seen["models"] if _local_seen["url"] == url else None
    models = None
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{url}/models"), timeout=1.5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = [str(m.get("id")) for m in data.get("data") or [] if m.get("id")]
    except (OSError, ValueError, urllib.error.URLError):
        models = None
    _local_seen.update(t=time.monotonic(), models=models, url=url)
    return models


def _local_url() -> str:
    """The desk's own local AI, when it is running (app/ai/localai.py)."""
    try:
        from app.ai import localai
        return localai.url() or ""
    except ImportError:
        return ""


def _local() -> dict | None:
    st = settings()
    models = local_models()
    if not models:
        return None
    url = _local_url() or st["local_url"]
    model = st["local_model"] if st["local_model"] in models else models[0]
    return {"name": "local", "url": url, "key": "local", "model": model}


def available() -> bool:
    st = settings()
    if st["mode"] == "online":
        return _online() is not None
    if st["mode"] == "local":
        return _local() is not None or _can_start_local()
    return _online() is not None or _local() is not None or _can_start_local()


def _can_start_local() -> bool:
    try:
        from app.ai import localai
        return localai.ready()
    except ImportError:
        return False


def public(wait: bool = True) -> dict:
    """What the screen may know: never the key itself."""
    st = settings()
    models = local_models(wait=wait)
    return {"mode": st["mode"], "has_key": bool(st["key"]), "model": st["model"],
            "local_url": st["local_url"], "local_model": st["local_model"],
            "local_running": bool(models), "local_models": models or [],
            "available": available(), "last_used": last_used, "last_note": last_note,
            "web": st["web"], "google_search": google() is not None,
            "can_see": _sees_now(), "online_models": [m for m in online_models(wait=False) or [] if not _NOT_CHAT.search(m)],
            "model_check": model_check(), "no_pictures": sorted(_blind_models())}


def sees() -> bool:
    """Can an AI that would answer now see a picture?"""
    return available() and _sees_now()


def _sees_now() -> bool:
    """Can the AI that answers first see a picture?"""
    st = settings()
    online = _online()
    if st["mode"] != "local" and online is not None:
        return can_see(online)
    local = _local()
    if local is not None:
        return can_see(local)
    try:
        from app.ai import localai
        f = localai._model_file()
        return f is not None and localai.sees(f.stem)
    except (ImportError, OSError):
        return False


def transcribe(audio_b64: str, fmt: str = "wav") -> str:
    """What was said in a recording (the copilot's hold-to-talk), by the
    online AI (it takes sound); the local AI can't hear."""
    online = _online()
    if online is None:
        raise LLMError("voice needs the online AI (a key in Settings -> AI), or a browser with speech recognition")
    msg = _chat(online, [{"role": "user", "content": [
        {"type": "text", "text": "Write down exactly what is said in this recording - an operator talking to a "
                                 "lighting desk (cues, playbacks, colours, movers, strobes). Reply with the words only, "
                                 "nothing else; if nothing is said, reply with nothing."},
        {"type": "input_audio", "input_audio": {"data": audio_b64, "format": fmt}}]}],
        None, None, 0.0)
    return str(msg.get("content") or "").strip().strip('"')


# How hard the online AI thinks before it answers: a quick look needs
# little, a whole show more.  Set around a piece of work with
# `with llm.thinking("high"):`; only Gemini's thinking models take it (others
# never see it).  Thinking costs time, so the default is low.
_think = threading.local()
EFFORTS = ("none", "low", "medium", "high")
_no_effort: set[str] = set()          # models that refused it (asked again without)


class thinking:
    def __init__(self, level: str):
        self.level = level if level in EFFORTS else "low"

    def __enter__(self):
        self.prev = getattr(_think, "level", None)
        _think.level = self.level
        return self

    def __exit__(self, *_):
        _think.level = self.prev


def _effort(ai: dict) -> str | None:
    level = getattr(_think, "level", None)
    if not level or ai.get("name") != "online" or ai.get("model") in _no_effort:
        return None
    if "generativelanguage.googleapis.com" not in str(ai.get("url")) or not re.search(r"gemini-(2\.5|[3-9])", str(ai.get("model"))):
        return None
    return level


def hear(prompt: str, audio_b64: str, fmt: str, name: str, description: str, schema: dict) -> dict:
    """The online AI listens to a recording and fills in `schema` (the
    offline AI can't hear)."""
    online = _online()
    if online is None:
        raise LLMError("listening to a song needs the online AI (a Gemini key in Settings -> AI)")
    tool = {"type": "function", "function": {"name": name, "description": description, "parameters": schema}}
    msgs = [{"role": "user", "content": [{"type": "text", "text": prompt},
                                         {"type": "input_audio", "input_audio": {"data": audio_b64, "format": fmt}}]}]
    with thinking("low"):
        msg = _chat(online, msgs, [tool], {"type": "function", "function": {"name": name}}, 0.1)
    for call in msg.get("tool_calls") or []:
        args = (call.get("function") or {}).get("arguments")
        if isinstance(args, dict):
            return args
        if isinstance(args, str) and args.strip():
            return json.loads(args)
    return extract_json(str(msg.get("content") or ""))


def chat(messages: list[dict], tools: list[dict] | None = None,
         tool_choice=None, temperature: float = 0.3) -> dict:
    """One chat completion through the switch; returns the assistant message."""
    global last_note, last_used
    mode = settings()["mode"]
    online = _online() if mode != "local" else None
    if mode != "local" and online is not None:
        try:
            # Auto doesn't sit out a "retry in 46 s": the offline AI takes over
            msg = _chat(online, _fit(online, messages), tools, tool_choice, temperature, patient=mode == "online")
            last_used, last_note = "online", ""
            return msg
        except LLMError as exc:
            if mode == "online":
                raise
            why = str(exc)
            blind = exc if isinstance(exc, CantSee) else None
    elif mode == "online":
        raise LLMError("no API key configured - add one in Settings -> AI")
    else:
        why, blind = "no online AI key", None
    local = _local() or _start_local()
    if local is None:
        if blind is not None:
            raise blind
        raise LLMError((why + "; " if mode == "auto" else "") + "no local AI is running - "
                       "download the offline AI in Settings -> AI, or start Ollama")
    msg = _chat(local, _fit(local, messages), tools, tool_choice, temperature)
    last_used = "local"
    last_note = "" if mode == "local" else (
        ("Gemini limit reached" if "limit" in why else "No online AI" if "key" in why
         else "Gemini didn't answer") + " - using the offline AI")
    return msg


def _fit(ai: dict, messages: list[dict]) -> list[dict]:
    """The request as this AI can take it: no picture for one that can't see."""
    if not _has_picture(messages) or can_see(ai):
        return messages
    if getattr(_think, "eyes", False):
        raise CantSee(CANT_SEE)
    return _without_pictures(messages)


def _start_local() -> dict | None:
    try:
        from app.ai import localai
        if localai.start():
            _local_seen["t"] = 0.0
            return _local()
    except ImportError:
        pass
    return None


def _chat(ai: dict, messages: list[dict], tools, tool_choice, temperature: float,
          patient: bool = True) -> dict:
    body: dict = {"model": ai["model"], "messages": messages,
                  "temperature": temperature}
    if tools:
        body["tools"] = tools
        body["tool_choice"] = tool_choice or "auto"
    effort = _effort(ai)
    if effort:
        body["reasoning_effort"] = effort
    data = json.dumps(body).encode("utf-8")
    last = None
    for attempt in range(4):
        if ai["name"] == "online":
            _pace()
        request = urllib.request.Request(
            f"{ai['url']}/chat/completions", data=data,
            headers={"Content-Type": "application/json",
                     "Authorization": f"Bearer {ai['key']}"},
            method="POST")
        try:
            # a local AI without a graphics card is slow: give it longer
            with urllib.request.urlopen(request, timeout=config.LLM_TIMEOUT * (1 if ai["name"] == "online" else 6)) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as exc:
            full = exc.read().decode("utf-8", "replace")
            detail = full[:400]
            if exc.code == 429:
                _learn_rpm(full)
                wait = _retry_after(full)
                if patient and wait is not None and wait <= RATE_WAIT_MAX_S and attempt < 3:
                    time.sleep(wait + 0.5)             # the free plan's limit: wait it out
                    continue
                last = LLMError("the AI service's limit is reached"
                                + (f" ({_rpm} requests a minute on this plan)" if _rpm else "")
                                + (f" - try again in {int(wait)} s" if wait else "") + ".")
                raise last from exc
            last = LLMError(f"AI service HTTP {exc.code}: {detail}")
            if _has_picture(body["messages"]) and _refused_picture(exc.code, full):
                bad = bool(_BAD_PICTURE.search(full)) and "support image" not in full.lower()
                if not bad:
                    _learn_blind(ai["model"])         # it can't see: tell it so, and ask again
                if getattr(_think, "eyes", False):
                    raise CantSee(CANT_OPEN if bad else CANT_SEE) from exc
                body["messages"] = _without_pictures(body["messages"])
                data = json.dumps(body).encode("utf-8")
                continue
            if exc.code in (400, 404) and _gone(full, ai["model"]):
                last = LLMError(_gone_message(ai))
                raise last from exc
            if exc.code == 400 and "reasoning" in full.lower() and "reasoning_effort" in body:
                _no_effort.add(ai["model"])           # this model doesn't think: ask again plainly
                body.pop("reasoning_effort", None)
                data = json.dumps(body).encode("utf-8")
                continue
            if exc.code in _RETRY_STATUS and attempt == 0:
                time.sleep(1.5)
                continue
            raise last from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise LLMError(f"cannot reach the AI service at {ai['url']}: {exc}") from exc
    else:
        raise last or LLMError("AI service failed")
    try:
        return payload["choices"][0]["message"]
    except (KeyError, IndexError, TypeError) as exc:
        raise LLMError(f"unexpected AI response: {json.dumps(payload)[:300]}") from exc


def extract_json(text: str) -> dict:
    """The first JSON object in a reply (bare, or in a ``` fence)."""
    body = str(text or "").strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", body, re.S)
    if fence:
        body = fence.group(1).strip()
    if not body.startswith("{"):
        start, end = body.find("{"), body.rfind("}")
        if start < 0 or end <= start:
            raise ValueError("the AI reply contains no JSON object")
        body = body[start:end + 1]
    data = json.loads(body)
    if not isinstance(data, dict):
        raise ValueError("the AI reply JSON is not an object")
    return data


def structured(messages: list[dict], name: str, description: str,
               schema: dict, temperature: float = 0.3, think: str = "medium") -> dict:
    """Ask for one object matching `schema`, via a forced tool call.

    Endpoints that ignore tools answer in text; that text is parsed as JSON
    instead, so the caller always gets a dict or an exception.
    """
    if getattr(_think, "level", None) is None:      # (a design: think it through)
        with thinking(think):
            return structured(messages, name, description, schema, temperature, think)
    tool = {"type": "function", "function": {
        "name": name, "description": description, "parameters": schema}}
    try:
        msg = chat(messages, tools=[tool],
                   tool_choice={"type": "function", "function": {"name": name}},
                   temperature=temperature)
    except LLMError as exc:
        # Some endpoints reject a forced tool_choice; ask again plainly.
        if "tool" not in str(exc).lower():
            raise
        msg = chat(messages, temperature=temperature)
    for call in msg.get("tool_calls") or []:
        fn = call.get("function") or {}
        args = fn.get("arguments")
        if isinstance(args, dict):
            return args
        if isinstance(args, str) and args.strip():
            return json.loads(args)
    return extract_json(str(msg.get("content") or ""))


# ---------------------------------------------------------------------------
# talking with the copilot, live (web/app/copilot/voicelive.js)
# ---------------------------------------------------------------------------
LIVE_WS = ("wss://generativelanguage.googleapis.com/ws/"
           "google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained")
LIVE_SAYS = """You are the voice of Haze, a lighting desk, talking with its operator during a
show. Keep every answer to one or two short spoken sentences. Whenever they ask
for something to happen on the lights, the room or the show - or ask what is on -
call do_on_desk with their request in their own words, then say in a few words what
the desk did (from its answer). If they only chat, answer briefly. Never invent what
the desk did; if it couldn't, say why in a few words."""
LIVE_TOOL = {"functionDeclarations": [{
    "name": "do_on_desk",
    "description": "Have the desk's copilot do or answer the operator's request (lights, cues, buttons, room, show).",
    "parameters": {"type": "object", "properties": {"request": {"type": "string",
                   "description": "what the operator asked, in their words"}}, "required": ["request"]}}]}


def live_token(minutes: int = 30) -> dict:
    """A pass for one live talk, good for `minutes`: the browser talks to
    Gemini with it and never sees the key.  {token, ws, model, setup} - or
    raises LLMError (no key, the service refused)."""
    import datetime
    online = _online()
    if online is None or "generativelanguage.googleapis.com" not in config.LLM_BASE_URL:
        raise LLMError("talking with the copilot needs the online AI (a Gemini key in Settings -> AI)")
    now = datetime.datetime.now(datetime.timezone.utc)
    body = {"uses": 1,
            "expireTime": (now + datetime.timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "newSessionExpireTime": (now + datetime.timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ")}
    base = config.LLM_BASE_URL.split("/v1beta")[0]
    req = urllib.request.Request(f"{base}/v1alpha/auth_tokens", data=json.dumps(body).encode("utf-8"),
                                 headers={"Content-Type": "application/json", "x-goog-api-key": online["key"]},
                                 method="POST")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            got = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise LLMError(f"Gemini didn't give a pass for talking (HTTP {exc.code}): {exc.read().decode('utf-8', 'replace')[:200]}") from exc
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise LLMError(f"the AI service can't be reached for talking: {exc}") from exc
    token = str(got.get("name") or "")
    if not token:
        raise LLMError("Gemini answered without a pass for talking")
    model = live_model()
    setup = {"setup": {"model": model if model.startswith("models/") else f"models/{model}",
                       "generationConfig": {"responseModalities": ["AUDIO"]},
                       "systemInstruction": {"parts": [{"text": LIVE_SAYS}]},
                       "tools": [LIVE_TOOL],
                       "inputAudioTranscription": {}, "outputAudioTranscription": {}}}
    return {"token": token, "ws": f"{LIVE_WS}?access_token={token}", "model": model, "setup": setup}
