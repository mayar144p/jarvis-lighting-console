"""The desk's own offline AI (backlog A12): llama.cpp's server, shipped
inside the desktop app, running one model file kept in DATA/ai/.

- Nothing to install: the runtime is in the app (desktop/llama/, or
  LLAMA_SERVER, or llama-server on the PATH); the model is one .gguf file.
- Started in the background the first time the copilot needs it, stopped
  after IDLE_S without a request (the graphics card goes back to the 3D
  view) and when the desk closes.
- The model: downloaded in the desk (pause / resume, checked against the
  file's SHA-256 when done; never while the output is live), or an "AI
  pack" - a .gguf copied from a USB stick - imported; Remove frees the
  space.  It lives in the data folder, so app updates never touch it.
- `suggest()` picks the model from the computer: memory and free disk.

The network and the runtime are injectable, so the selftests run all of
it with a fake Hugging Face and a fake llama-server.
"""
from __future__ import annotations

import atexit
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from app import config

HF = "https://huggingface.co"
# What the desk offers: app/ai_models.json.  The file itself is found in the
# repo's listing when downloading (its name, size and SHA-256 come from there).
# `sees`: it comes with its picture part (a projector, "mmproj" in the repo):
# it can look at a photo of the room or the rig, a sketch, the 3D view.  The
# text-only ones are the better planners for their size, so the one picked for
# a computer is a text-only one; one that sees is there to choose.
#
# The list keeps up with new models without a new version of the desk: once a
# day (in the background, when Settings -> AI or a download needs it) the desk
# reads the newest copy of the same file from the repository, checks every
# entry and keeps it in DATA/.  Without internet, or with a bad file, the list
# it has stays.  Models only ever come from Hugging Face: an entry names a
# repo there, never an address of its own.
# (it stays in app/ itself: desks already out there fetch it from that address)
CATALOG_FILE = config.ROOT / "app" / "ai_models.json"
CATALOG_URL = "https://raw.githubusercontent.com/mayar144p/jarvis-lighting-console/main/app/ai_models.json"
CATALOG_EVERY_S = 24 * 3600
CATALOG_MAX_BYTES = 256 * 1024
_RE_ID = re.compile(r"^[a-z0-9][a-z0-9._-]{0,47}$")
_RE_REPO = re.compile(r"^[A-Za-z0-9][\w.-]{0,95}/[A-Za-z0-9][\w.-]{0,95}$")
_RE_QUANT = re.compile(r"^[A-Za-z0-9][\w.-]{0,23}$")


def _text(v, n: int) -> str:
    return re.sub(r"[\x00-\x1f\x7f]+", " ", str(v or "")).strip()[:n]


def clean_catalog(doc) -> list[dict]:
    """The entries of a model list that are sound (the rest are left out)."""
    rows = doc.get("models") if isinstance(doc, dict) else None
    out, seen = [], set()
    for m in rows if isinstance(rows, list) else []:
        if not isinstance(m, dict):
            continue
        mid, repo, quant = str(m.get("id") or ""), str(m.get("repo") or ""), str(m.get("quant") or "")
        if not (_RE_ID.match(mid) and _RE_REPO.match(repo) and _RE_QUANT.match(quant)) or ".." in repo or mid in seen:
            continue
        try:
            gb, ram = float(m.get("gb")), float(m.get("ram_gb"))
            vram = float(m.get("vram_gb") or 0)
        except (TypeError, ValueError):
            continue
        if not (0.1 <= gb <= 200 and 1 <= ram <= 1024 and 0 <= vram <= 512):
            continue
        item = {"id": mid, "label": _text(m.get("label"), 60) or mid, "repo": repo, "quant": quant,
                "gb": round(gb, 1), "ram_gb": round(ram), "note": _text(m.get("note"), 160),
                "sees": m.get("sees") is True}
        if vram:
            item["vram_gb"] = round(vram)
        if m.get("pick") is False:
            item["pick"] = False
        out.append(item)
        seen.add(mid)
        if len(out) >= 40:
            break
    return out


def _read_list(path: Path) -> tuple[list[dict], str]:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return [], ""
    return clean_catalog(doc), str(doc.get("updated") or "") if isinstance(doc, dict) else ""


SHIPPED, SHIPPED_DATE = _read_list(CATALOG_FILE)
SHIPPED = SHIPPED or [{"id": "qwen3-8b", "label": "Qwen3 8B", "repo": "Qwen/Qwen3-8B-GGUF", "quant": "Q4_K_M",
                       "gb": 5.0, "ram_gb": 16, "note": "for 16 GB computers", "sees": False}]
CATALOG: list[dict] = list(SHIPPED)          # (kept in place: what the desk offers now)
_cat: dict = {"source": "built in", "updated": SHIPPED_DATE, "checked": 0.0, "asking": False, "error": ""}


def _cat_cache() -> Path:
    return config.DATA / "ai_models.json"


def _use_list(models: list[dict], updated: str, source: str) -> None:
    CATALOG[:] = models
    _cat.update(source=source, updated=updated)


def _load_cached() -> None:
    """The list fetched last time, when it is newer than the one shipped
    (once per data folder)."""
    if _cat.get("data") == str(config.DATA):
        return
    _cat.update(data=str(config.DATA), checked=0.0, error="")
    _use_list(list(SHIPPED), SHIPPED_DATE, "built in")
    models, updated = _read_list(_cat_cache())
    if models and updated >= SHIPPED_DATE:
        _use_list(models, updated, "online")
    try:
        _cat["checked"] = float(json.loads(_cat_cache().read_text(encoding="utf-8")).get("_checked") or 0)
    except (OSError, ValueError, AttributeError):
        pass


def _checks_off() -> bool:
    if os.environ.get("HAZE_NO_MODEL_LIST") == "1":      # (the selftests: no going online by itself)
        return True
    try:
        from app.system import updates
        return bool(updates._load().get("off"))      # (Settings -> Screen & 3D: no checks online)
    except ImportError:
        return False


def refresh_catalog(force: bool = False, wait: bool = True) -> dict:
    """Read the newest model list (at most once a day; force: now)."""
    _load_cached()
    if not force and (_checks_off() or time.time() - _cat["checked"] < CATALOG_EVERY_S):
        return catalog_status()
    if not wait:
        if not _cat["asking"]:
            _cat["asking"] = True

            def ask():
                try:
                    refresh_catalog(force=True)
                finally:
                    _cat["asking"] = False
            threading.Thread(target=ask, name="ai-model-list", daemon=True).start()
        return catalog_status()
    _cat["checked"] = time.time()
    try:
        status_code, _h, body = _get(CATALOG_URL)
        if status_code != 200:
            raise ValueError(f"the list's address answered {status_code}")
        raw = b""
        for chunk in body:
            raw += chunk
            if len(raw) > CATALOG_MAX_BYTES:
                raise ValueError("the list is too big")
        doc = json.loads(raw.decode("utf-8"))
        models = clean_catalog(doc)
        if not models:
            raise ValueError("the list has no model the desk can use")
        updated = str(doc.get("updated") or "")
        _cat["error"] = ""
        if updated >= SHIPPED_DATE:
            _use_list(models, updated, "online")
        else:
            models, updated = list(CATALOG), _cat["updated"]     # (older than the desk's own: not taken)
        config.DATA.mkdir(parents=True, exist_ok=True)
        _cat_cache().write_text(json.dumps({"updated": updated, "models": models, "_checked": _cat["checked"]},
                                           indent=1), encoding="utf-8")
    except urllib.error.HTTPError as exc:
        _cat["error"] = f"the list's address answered {exc.code}"
    except (OSError, ValueError, urllib.error.URLError) as exc:
        _cat["error"] = str(exc)[:200] or "no answer"          # (the list it has stays)
    return catalog_status()


def catalog_status() -> dict:
    shipped = {m["id"] for m in SHIPPED}
    return {"source": _cat["source"], "updated": _cat["updated"], "error": _cat["error"],
            "checked": _cat["checked"], "off": _checks_off(),
            "new": [m["id"] for m in CATALOG if m["id"] not in shipped]}


def _item(model_id: str) -> dict | None:
    # (one the list dropped since a download started can still be finished)
    _load_cached()
    return next((m for m in CATALOG if m["id"] == model_id), None) \
        or next((m for m in SHIPPED if m["id"] == model_id), None)


PROJECTOR = ".mmproj.gguf"            # a model's picture part, kept beside it: <model>.mmproj.gguf
IDLE_S = 600
CHUNK = 1 << 20

_lock = threading.RLock()
_proc: subprocess.Popen | None = None
_port = 0
_last_use = 0.0
_dl: dict = {}                       # the download in progress (or the last one)
transport = None                     # tests: fn(url, headers) -> (status, headers, iterable of bytes)


def folder() -> Path:
    # CONSOLE_AI_DIR: the model folder of another data folder (tests/checks/aicheck.py
    # runs on scratch data but uses the offline AI already downloaded)
    p = Path(os.environ["CONSOLE_AI_DIR"]) if os.environ.get("CONSOLE_AI_DIR") else config.DATA / "ai"
    p.mkdir(parents=True, exist_ok=True)
    return p


def models() -> list[dict]:
    """The model files here (a model's picture part is not a model of its own)."""
    return [{"file": p.name, "bytes": p.stat().st_size, "sees": _projector(p).is_file()}
            for p in sorted(folder().glob("*.gguf")) if not p.name.endswith(PROJECTOR)]


def _projector(model: Path) -> Path:
    return model.with_name(model.stem + PROJECTOR)


def sees(model: str) -> bool:
    """Can the desk's own AI with this model (its file or name) see pictures?"""
    name = Path(str(model or "")).name
    stem = name[:-5] if name.endswith(".gguf") else name
    return (folder() / (stem + PROJECTOR)).is_file()


def runtime() -> list[str] | None:
    """The command that runs llama.cpp's server, or None."""
    env = os.environ.get("LLAMA_SERVER", "")
    if env:
        return [sys.executable, env] if env.endswith(".py") else [env]
    exe = "llama-server.exe" if os.name == "nt" else "llama-server"
    for base in (os.environ.get("CONSOLE_LLAMA_DIR", ""), str(folder() / "engine"),
                 str(config.ROOT / "desktop" / "llama")):
        if base:
            hit = next(iter(sorted(Path(base).rglob(exe))), None) if Path(base).is_dir() else None
            if hit:
                return [str(hit)]
    found = shutil.which("llama-server")
    return [found] if found else None


def ready() -> bool:
    """Can the desk start its own AI (a runtime and a model)?"""
    return runtime() is not None and bool(models())


def url() -> str | None:
    with _lock:
        if _proc is not None and _proc.poll() is None and _port:
            touch()
            return f"http://127.0.0.1:{_port}/v1"
    return None


def touch() -> None:
    global _last_use
    _last_use = time.monotonic()


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _model_file() -> Path | None:
    from app.ai import llm
    want = llm.settings().get("local_model") or ""
    files = [folder() / m["file"] for m in models()]
    pick = next((f for f in files if f.name == want or f.stem == want), None)
    return pick or (max(files, key=lambda f: f.stat().st_size) if files else None)


# how much it holds at once, in tokens: the first that the graphics card has
# the memory for (the Copilot's instructions and a job's steps want the big one)
SIZES = (16384, 8192)
_size = SIZES[0]


def room() -> int:
    """How much the running AI holds at once, in tokens."""
    return _size


def start(wait_s: float = 180.0) -> bool:
    """Start the desk's AI if it can be (a runtime and a model); True once it
    answers.  The first start loads the model: it can take a minute.  One that
    gives up while it loads (no memory for it) is started again smaller."""
    global _size
    for _size in SIZES:
        ok = _start(_size, wait_s)
        if ok is not None:
            return ok
    return False


def _start(size: int, wait_s: float) -> bool | None:
    """True: it answers.  False: it can't be started.  None: it gave up by itself."""
    global _proc, _port
    with _lock:
        if url():
            return True
        cmd, model = runtime(), _model_file()
        if not cmd or not model:
            return False
        _port = _free_port()
        args = cmd + ["-m", str(model), "--host", "127.0.0.1", "--port", str(_port),
                      "-c", str(size), "-ngl", "99", "--jinja", "--alias", model.stem]
        if _projector(model).is_file():
            args += ["--mmproj", str(_projector(model))]       # (it sees pictures)
        flags = 0x08000000 if os.name == "nt" else 0          # CREATE_NO_WINDOW
        _proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                 creationflags=flags)
        touch()
    t_end = time.monotonic() + wait_s
    while time.monotonic() < t_end:
        proc = _proc
        if proc is None:
            return False                                       # (stopped meanwhile)
        if proc.poll() is not None:
            return None
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{_port}/v1/models", timeout=2) as r:
                if r.status == 200:
                    _watch()
                    return True
        except (OSError, urllib.error.URLError):
            time.sleep(0.5)
    stop()
    return False


def stop() -> None:
    global _proc
    with _lock:
        if _proc is not None and _proc.poll() is None:
            _proc.terminate()
            try:
                _proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                _proc.kill()
        _proc = None


atexit.register(stop)
_watching = False


def _watch() -> None:
    """Stop the AI after IDLE_S without a request (frees the graphics card)."""
    global _watching
    if _watching:
        return
    _watching = True

    def loop():
        global _watching
        while True:
            time.sleep(15)
            with _lock:
                if _proc is None or _proc.poll() is not None:
                    _watching = False
                    return
                if time.monotonic() - _last_use > IDLE_S:
                    stop()
                    _watching = False
                    return
    threading.Thread(target=loop, daemon=True, name="localai-idle").start()


# ------------------------------------------------------------------ the computer
def memory_gb() -> float:
    try:
        if os.name == "nt":
            import ctypes

            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong)] + \
                    [(n, ctypes.c_ulonglong) for n in ("total", "avail", "tpf", "apf", "tv", "av", "aev")]
            m = MS()
            m.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            return m.total / 2 ** 30
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2 ** 30
    except (AttributeError, OSError, ValueError):
        return 0.0


_VRAM: list = []


def vram_gb() -> float:
    """The graphics card's own memory (NVIDIA, through nvidia-smi), or 0.
    The model runs on the card when it fits there - much faster - so a
    10 GB card runs the 14B well on a computer with 16 GB of memory."""
    if _VRAM:
        return _VRAM[0]
    gb = 0.0
    exe = shutil.which("nvidia-smi")
    if exe:
        from app.system import procs
        out = procs.run([exe, "--query-gpu=memory.total", "--format=csv,noheader,nounits"], 5).stdout
        try:
            gb = max((float(x) for x in out.split() if x.strip().replace(".", "", 1).isdigit()), default=0.0) / 1024
        except ValueError:
            gb = 0.0
    _VRAM.append(gb)
    return gb


def _fits(item: dict, ram: float, vram: float, free: float) -> tuple[bool, str]:
    if free < item["gb"] + 1:
        return False, f"needs {item['gb'] + 1:.0f} GB free on the disk (has {free:.0f} GB)"
    if ram < 12:
        return False, "this computer has under 12 GB of memory"
    if item.get("vram_gb") and ram < item["ram_gb"] and vram < item["vram_gb"]:
        return True, "slow"                 # (it runs, but only well on a graphics card)
    return True, ""


def suggest() -> dict:
    """The model for this computer (the biggest that fits), and every
    model with whether it fits - the operator picks."""
    _load_cached()
    ram, vram = memory_gb(), vram_gb()
    free = shutil.disk_usage(folder()).free / 2 ** 30
    options = []
    for item in CATALOG:
        ok, why = _fits(item, ram, vram, free)
        slow = why == "slow"
        options.append({"id": item["id"], "ok": ok, "slow": slow,
                        "why": (f"it would be slow here: it wants {item['ram_gb']} GB of memory or a {item['vram_gb']} GB graphics card"
                                if slow else why)})
    # the pick: the biggest text model that runs well here (the better planner)
    size = {m["id"]: m["gb"] for m in CATALOG}
    plain = {m["id"] for m in CATALOG if not m.get("sees") and m.get("pick") is not False}
    fitting = [o for o in options if o["ok"] and not o["slow"] and o["id"] in plain] \
        or [o for o in options if o["ok"] and o["id"] in plain] or [o for o in options if o["ok"]]
    pick = max(fitting, key=lambda o: size[o["id"]]) if fitting else options[0]
    return {"id": pick["id"], "ok": pick["ok"], "why": pick["why"], "options": options,
            "ram_gb": round(ram, 1), "vram_gb": round(vram, 1), "free_gb": round(free, 1)}


# ------------------------------------------------------------------ download
def _get(url: str, headers: dict | None = None):
    if transport:
        return transport(url, headers or {})
    req = urllib.request.Request(url, headers={"User-Agent": "haze-console/1.0", **(headers or {})})
    resp = urllib.request.urlopen(req, timeout=30)
    return resp.status, dict(resp.headers), iter(lambda: resp.read(CHUNK), b"")


def resolve(item: dict) -> dict:
    """{file, bytes, sha256, url} of the catalog item's .gguf, from the repo's listing."""
    status, _h, body = _get(f"{HF}/api/models/{item['repo']}/tree/main")
    if status != 200:
        raise ValueError(f"Hugging Face answered {status}")
    files = json.loads(b"".join(body).decode("utf-8"))
    ggufs = [f for f in files if str(f.get("path", "")).endswith(".gguf")]
    hit = next((f for f in ggufs if item["quant"].lower() in f["path"].lower() and "mmproj" not in f["path"].lower()), None)
    if not hit:
        raise ValueError(f"no {item['quant']} file in {item['repo']}")
    out = _entry(item, hit)
    if item.get("sees"):
        # its picture part: the repo's mmproj file (16-bit if there's a choice)
        proj = sorted((f for f in ggufs if "mmproj" in f["path"].lower()),
                      key=lambda f: (0 if "f16" in f["path"].lower() else 1 if "q8" in f["path"].lower() else 2, f["path"]))
        if not proj:
            raise ValueError(f"{item['repo']} has no picture part (mmproj) file")
        out["projector"] = _entry(item, proj[0])
    return out


def _entry(item: dict, hit: dict) -> dict:
    lfs = hit.get("lfs") or {}
    return {"file": Path(hit["path"]).name, "bytes": int(lfs.get("size") or hit.get("size") or 0),
            "sha256": str(lfs.get("oid") or lfs.get("sha256") or ""),
            "url": f"{HF}/{item['repo']}/resolve/main/{hit['path']}"}


def download(model_id: str, live: bool = False, background: bool = True) -> dict:
    """Start (or resume) downloading a catalog model into DATA/ai/."""
    if live:
        raise ValueError("not while the output is live - downloads wait for the show to end")
    item = _item(model_id)
    if item is None:
        raise ValueError(f"no model {model_id!r}")
    with _lock:
        if _dl.get("running"):
            return status()
        _dl.clear()
        _dl.update(id=model_id, running=True, paused=False, done=0, total=0, error="", file="")
    if background:
        threading.Thread(target=_fetch, args=(item,), daemon=True, name="localai-download").start()
    else:
        _fetch(item)
    return status()


def pause() -> dict:
    _dl["paused"] = True
    # the operator took over: the installer's tick no longer restarts it
    (folder() / WANTED).unlink(missing_ok=True)
    return status()


WANTED = "wanted.json"


def auto_download(live: bool = False) -> str:
    """The installer's "Include the offline AI" tick (a wanted.json the
    desktop app leaves in DATA/ai/): on start, download the model that fits
    this computer in the background - nothing to press.  The note goes once
    a model is there (or this computer can't run one); a download cut short
    picks up where it was on the next start.  '' when there's no note."""
    note = folder() / WANTED
    if not note.is_file():
        return ""
    if models():
        note.unlink(missing_ok=True)
        return "a model is already here"
    if live:
        return "waiting: the output is live"
    pick = suggest()
    if not pick["ok"]:
        note.unlink(missing_ok=True)
        return f"not downloaded: {pick['why']}"
    try:
        download(pick["id"], live=False, background=True)
    except ValueError as exc:
        return f"not started: {exc}"
    return f"downloading {pick['id']} in the background"


# ------------------------------------------------------------------ the engine
# An app installed before the engine shipped with it (or the browser
# version, run-desktop.bat): the desk fetches llama.cpp's server itself, ~30 MB,
# from llama.cpp's own releases, into DATA/ai/engine/.
RELEASES = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15"


def engine_pattern() -> str | None:
    """Which llama.cpp build fits this computer (None: none does)."""
    import platform
    arm = platform.machine().lower() in ("arm64", "aarch64")
    if os.name == "nt":
        return None if arm else r"win.*vulkan.*x64.*\.zip$"     # Vulkan: any graphics card, else the processor
    if sys.platform == "darwin":
        return r"macos.*arm64.*\.(zip|tar\.gz)$" if arm else r"macos.*x64.*\.(zip|tar\.gz)$"
    return None if arm else r"ubuntu.*x64.*\.(zip|tar\.gz)$"


def fetch_engine() -> None:
    """Download and unpack llama.cpp's server into DATA/ai/engine/."""
    import re
    import tarfile
    import zipfile
    want = engine_pattern()
    if not want:
        raise ValueError("there is no offline AI engine for this kind of computer - use Ollama")
    status_, _h, body = _get(RELEASES, {"Accept": "application/vnd.github+json"})
    if status_ != 200:
        raise ValueError(f"couldn't reach llama.cpp's releases ({status_})")
    asset = next((a for r in json.loads(b"".join(body).decode("utf-8"))
                  for a in r.get("assets") or [] if re.search(want, str(a.get("name") or ""))), None)
    if not asset:
        raise ValueError("no offline AI engine for this computer in llama.cpp's recent releases")
    _dl.update(file=f"the AI engine ({asset['name']})", total=int(asset.get("size") or 0), done=0)
    archive = folder() / asset["name"]
    status_, _h, body = _get(asset["browser_download_url"])
    if status_ != 200:
        raise ValueError(f"the AI engine's download answered {status_}")
    with archive.open("wb") as out:
        for chunk in body:
            out.write(chunk)
            _dl["done"] += len(chunk)
    dest = folder() / "engine"
    shutil.rmtree(dest, ignore_errors=True)
    dest.mkdir(parents=True)
    root = dest.resolve()
    try:
        if archive.name.endswith(".zip"):
            with zipfile.ZipFile(archive) as zf:
                for m in zf.namelist():                    # never outside engine/
                    if not (dest / m).resolve().is_relative_to(root):
                        raise ValueError("the AI engine's archive is not safe")
                zf.extractall(dest)
        else:
            with tarfile.open(archive) as tf:
                for m in tf.getmembers():
                    if not (dest / m.name).resolve().is_relative_to(root) or m.issym() or m.islnk():
                        raise ValueError("the AI engine's archive is not safe")
                tf.extractall(dest)
    finally:
        archive.unlink(missing_ok=True)
    exe = next(iter(dest.rglob("llama-server.exe" if os.name == "nt" else "llama-server")), None)
    if exe is None:
        raise ValueError("the AI engine's download has no llama-server in it")
    exe.chmod(exe.stat().st_mode | 0o755)


def _fetch(item: dict) -> None:
    try:
        if runtime() is None:
            fetch_engine()                    # first the engine, then the model
        info = resolve(item)
        _dl["base"] = 0
        proj = info.get("projector")
        _dl.update(file=info["file"], total=info["bytes"] + (proj["bytes"] if proj else 0))
        target = folder() / info["file"]
        if proj and _projector(target).is_file():
            _dl.update(done=proj["bytes"], base=proj["bytes"])     # (fetched before a pause)
        elif proj:
            # the picture part first (small): the model only counts once both are here
            _fetch_file(proj, _projector(target), count=False)
            if _dl.get("paused"):
                _dl.update(running=False)
                return
        _fetch_file(info, target)
        if _dl.get("paused"):
            _dl.update(running=False)
            return
        _dl.update(running=False, finished=True)
        (folder() / WANTED).unlink(missing_ok=True)       # the installer's tick: done
    except (OSError, ValueError, urllib.error.URLError) as exc:
        _dl.update(running=False, error=str(exc))


def _fetch_file(info: dict, target: Path, count: bool = True) -> None:
    """One file, resumed where a cut-short download left it, its fingerprint
    checked.  The progress (_dl["done"]) runs on over both of a model's files;
    a pause returns with the part kept."""
    base = _dl.get("done", 0) if not count else _dl.get("base", 0)
    part = target.with_name(target.name + ".part")
    have = part.stat().st_size if part.exists() else 0
    sha = hashlib.sha256()
    if have:
        with part.open("rb") as f:                      # resume: hash what's there
            for chunk in iter(lambda: f.read(CHUNK), b""):
                sha.update(chunk)
    status_, _h, body = _get(info["url"], {"Range": f"bytes={have}-"} if have else {})
    if status_ == 200 and have:                         # no resume on the server: start over
        have, sha = 0, hashlib.sha256()
        part.unlink()
    elif status_ not in (200, 206):
        raise ValueError(f"the download answered {status_}")
    _dl["done"] = base + have
    with part.open("ab") as out:
        for chunk in body:
            if _dl.get("paused"):
                return
            out.write(chunk)
            sha.update(chunk)
            _dl["done"] += len(chunk)
    if info["sha256"] and sha.hexdigest() != info["sha256"]:
        part.unlink()
        raise ValueError("the file arrived damaged (its fingerprint doesn't match) - download it again")
    part.replace(target)
    if not count:
        _dl["base"] = _dl["done"]                       # (the model's own bytes count on from here)


def import_pack(path: str) -> dict:
    """An "AI pack": a .gguf model file (from a USB stick), copied in."""
    src = Path(str(path or "").strip().strip('"'))
    if src.suffix.lower() != ".gguf" or not src.is_file():
        raise ValueError("pick the AI pack: a .gguf model file")
    with src.open("rb") as f:
        if f.read(4) != b"GGUF":
            raise ValueError("that file is not an AI model (.gguf)")
    shutil.copyfile(src, folder() / src.name)
    if runtime() is None and engine_pattern() and not _dl.get("running"):
        _dl.clear()                            # a pack, but no engine yet: fetch it
        _dl.update(id="", running=True, done=0, total=0, error="", file="the AI engine")

        def engine():
            try:
                fetch_engine()
                _dl.update(running=False, finished=True)
            except (OSError, ValueError, urllib.error.URLError) as exc:
                _dl.update(running=False, error=str(exc))
        threading.Thread(target=engine, daemon=True, name="localai-engine").start()
    return status()


PACK_MAX = 40 * 2 ** 30


def receive_pack(stream, length: int, name: str) -> dict:
    """An AI pack picked in the page (Settings -> AI -> Choose the file...),
    streamed in: never held in memory, checked as a model before it counts,
    and kept only when it all arrived."""
    base = Path(str(name or "").replace("\\", "/")).name.strip()
    if not base.lower().endswith(".gguf") or base.startswith(".") or len(base) > 120:
        raise ValueError("pick the AI pack: a .gguf model file")
    if length <= 4 or length > PACK_MAX:
        raise ValueError("that file is not an AI model (.gguf)")
    if shutil.disk_usage(folder()).free < length + 2 ** 30:
        raise ValueError(f"not enough free disk: the pack is {length / 2 ** 30:.1f} GB")
    target = folder() / base
    part = target.with_name(target.name + ".part")
    left = length
    try:
        with part.open("wb") as out:
            first = True
            while left > 0:
                chunk = stream.read(min(CHUNK, left))
                if not chunk:
                    raise ValueError("the file stopped arriving - try again")
                if first:
                    if chunk[:4] != b"GGUF":
                        raise ValueError("that file is not an AI model (.gguf)")
                    first = False
                out.write(chunk)
                left -= len(chunk)
        part.replace(target)
    except BaseException:
        part.unlink(missing_ok=True)
        raise
    return status()


def remove(file: str) -> dict:
    p = folder() / Path(str(file)).name
    if p.suffix != ".gguf" or not p.is_file():
        raise ValueError("no such model")
    stop()
    p.unlink()
    _projector(p).unlink(missing_ok=True)          # (its picture part goes with it)
    return status()


def status() -> dict:
    with _lock:
        running = _proc is not None and _proc.poll() is None
    dl = {k: _dl.get(k) for k in ("id", "file", "running", "paused", "done", "total", "error", "finished") if k in _dl}
    return {"runtime": runtime() is not None, "can_fetch_engine": engine_pattern() is not None,
            "models": models(), "running": running,
            "download": dl, "suggest": suggest(), "catalog": CATALOG,
            "catalog_info": refresh_catalog(wait=False)}
