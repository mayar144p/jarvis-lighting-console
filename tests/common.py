"""Shared by every suite: @suite, check(), the counts, the sample GDTF files
and the helpers more than one file uses."""
from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import NamedTuple

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import config  # noqa: E402
from app.lights import fixtures  # noqa: E402


class Suite(NamedTuple):
    file: str
    title: str
    run: Callable
    alone: bool


SUITES: list[Suite] = []


def suite(title: str, alone: bool = False):
    """A suite of the self-test.  One that takes an argument gets an empty
    folder; `alone`: it measures time, so nothing runs beside it."""
    def add(fn):
        SUITES.append(Suite(fn.__module__.rsplit(".", 1)[-1], title, fn, alone))
        return fn
    return add


SYNTHETIC_GDTF = """<?xml version="1.0" encoding="UTF-8"?>
<GDTF dataVersion="1.2">
  <Manufacturer>TestBrand</Manufacturer>
  <Name>Beam400</Name>
  <Description>synthetic fixture for self-test</Description>
  <DMXModes>
    <DMXMode Name="Basic 8ch" Geometry="Body">
      <DMXChannels>
        <DMXChannel Offset="1"><LogicalChannel Attribute="Dimmer"><ChannelFunction Attribute="Dimmer"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="2"><LogicalChannel Attribute="Shutter"><ChannelFunction Attribute="Shutter"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="3"><LogicalChannel Attribute="ColorAdd_R"><ChannelFunction Attribute="ColorAdd_R"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="4"><LogicalChannel Attribute="ColorAdd_G"><ChannelFunction Attribute="ColorAdd_G"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="5"><LogicalChannel Attribute="ColorAdd_B"><ChannelFunction Attribute="ColorAdd_B"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="6,7"><LogicalChannel Attribute="Pan"><ChannelFunction Attribute="Pan"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="8"><LogicalChannel Attribute="Tilt"><ChannelFunction Attribute="Tilt"/></LogicalChannel></DMXChannel>
      </DMXChannels>
    </DMXMode>
    <DMXMode Name="Mini 4ch" Geometry="Body">
      <DMXChannels>
        <DMXChannel Offset="1"><LogicalChannel Attribute="Dimmer"><ChannelFunction Attribute="Dimmer"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="2"><LogicalChannel Attribute="ColorAdd_R"><ChannelFunction Attribute="ColorAdd_R"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="3"><LogicalChannel Attribute="ColorAdd_G"><ChannelFunction Attribute="ColorAdd_G"/></LogicalChannel></DMXChannel>
        <DMXChannel Offset="4"><LogicalChannel Attribute="ColorAdd_B"><ChannelFunction Attribute="ColorAdd_B"/></LogicalChannel></DMXChannel>
      </DMXChannels>
    </DMXMode>
  </DMXModes>
</GDTF>
"""


# A GDTF 1.0 archive exactly as gdtf-share.com serves one, which is
# DIFFERENT from the legacy shape above in three ways that each broke the
# importer in production and none of which a synthetic fixture can catch:
#
#   1. the document is `description.xml` at the archive root, not an entry
#      named "*.gdtf" - so the file was never found;
#   2. Manufacturer/Name are ATTRIBUTES of <FixtureType>, not child
#      elements of <GDTF> - so the model came out as the filename;
#   3. <DMXModes> is a child of <FixtureType> - so no mode was read and
#      the fixture landed in the library as a 0-channel stub.
#
# The first live download failed on all three, and every one of them is a
# silent wrong answer rather than an error.
SPEC_GDTF = """<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<GDTF DataVersion="1.0">
  <FixtureType Description="A real mover" Name="Beam900"
              Manufacturer="Acme Lighting" LongName="Beam 900"
              ShortName="B900" FixtureTypeID="4810925D-18D5-4771-9137-B2274F82DE7C">
    <DMXModes>
      <DMXMode Name="6 Channel">
        <DMXChannels>
          <DMXChannel Offset="1,2"><LogicalChannel Attribute="Pan"><ChannelFunction Name="Pan" OriginalAttribute="Pan"/></LogicalChannel></DMXChannel>
          <DMXChannel Offset="3,4"><LogicalChannel Attribute="Tilt"><ChannelFunction Name="Tilt" OriginalAttribute="Tilt"/></LogicalChannel></DMXChannel>
          <DMXChannel Offset="5"><LogicalChannel Attribute="ColorAdd_R"><ChannelFunction Name="Red" OriginalAttribute="Red"/></LogicalChannel></DMXChannel>
          <DMXChannel Offset="6"><LogicalChannel Attribute="Gobo"><ChannelFunction Name="Gobo" OriginalAttribute="Gobo"/></LogicalChannel></DMXChannel>
        </DMXChannels>
      </DMXMode>
      <DMXMode Name="8 Channel">
        <DMXChannels>
          <DMXChannel Offset="1"><LogicalChannel Attribute="Dimmer"><ChannelFunction Name="Dim" OriginalAttribute="Dimmer"/></LogicalChannel></DMXChannel>
          <DMXChannel Offset="2"><LogicalChannel Attribute="ColorAdd_R"><ChannelFunction Name="Red" OriginalAttribute="Red"/></LogicalChannel></DMXChannel>
        </DMXChannels>
      </DMXMode>
    </DMXModes>
  </FixtureType>
</GDTF>
"""


PASS, FAIL = 0, 0


def engine_source() -> str:
    """The engine's source: app/engine/core.py and its parts (engine/*.py)."""
    return "\n".join(p.read_text(encoding="utf-8") for p in sorted((ROOT / "app" / "engine").glob("*.py")))


def server_source() -> str:
    """The server's source: app/main.py and app/server/*.py."""
    return "\n".join(p.read_text(encoding="utf-8") for p in [ROOT / "app" / "main.py", *sorted((ROOT / "app" / "server").glob("*.py"))])


def check(label: str, condition: bool, detail: str = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ok   {label}")
    else:
        FAIL += 1
        FAILED.append(f"{label}  {detail}"[:600])
        print(f"  FAIL {label}  {detail}")


FAILED: list[str] = []          # repeated at the end of the run, so a log's tail names them


def _valueerror(fn) -> bool:
    try:
        fn()
    except ValueError:
        return True
    return False


def _free_udp_port() -> int:
    """A UDP port for a test, from 20000-29999: below the range the system
    hands out at random (32768+ on Linux, 49152+ on Windows), so nothing
    else running - a desk, a browser, the screen check - grabs it between
    this check and the test's own bind.  Both it and the next port are
    free (the CDJ listener takes port + 1 for the players' status)."""
    import random as _random
    import socket as _socket
    for _ in range(200):
        port = _random.randint(20000, 29998)
        socks = []
        try:
            for p in (port, port + 1):
                s = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
                socks.append(s)
                s.bind(("", p))
            return port
        except OSError:
            continue
        finally:
            for s in socks:
                s.close()
    s = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
    try:
        s.bind(("", 0))
        return int(s.getsockname()[1])
    finally:
        s.close()


def _wait_until(fn, timeout: float = 3.0) -> bool:
    import time as _time
    deadline = _time.monotonic() + timeout
    while _time.monotonic() < deadline:
        if fn():
            return True
        _time.sleep(0.02)
    return bool(fn())


def _share_transport(gdtf_bytes, catalogue):
    """A stand-in network that answers all three endpoints.

    Downloads are keyed by rid, so two revisions of the Share can hand
    back two DIFFERENT fixtures - which is what makes "a newer revision
    replaces the old copy" a real test rather than a tautology.
    """
    files = {11: gdtf_bytes, 12: _share_gdtf_bytes("Spot400"),
             13: _share_gdtf_bytes("Par200", maker="Bright Co")}

    def transport(method, url, *, body=None, headers=None, timeout=20.0):
        transport.calls.append((method, url, dict(headers or {}), body))
        if "login.php" in url:
            return _share_login_ok()
        if "getList.php" in url:
            return (200, {"content-type": "application/json"}, catalogue)
        if "downloadFile.php" in url:
            rid = int(url.rsplit("=", 1)[-1])
            payload = files.get(rid)
            if payload is None:
                return (404, {"content-type": "application/json"},
                        b'{"result":false,"error":"File does not exist."}')
            return (200, {"content-type": "application/octet-stream"}, payload)
        return (404, {"content-type": "application/json"},
                b'{"result":false,"error":"unknown endpoint"}')
    transport.calls = []
    return transport


def _share_login_ok():
    return (200, {"content-type": "application/json",
                  "set-cookie": "PHPSESSID=abc123; path=/; HttpOnly"},
            b'{"result":true,"notice":"Welcome"}')


def _share_gdtf_bytes(model: str = "Widget900", maker: str = "Acme") -> bytes:
    """A real (tiny) GDTF archive, so the download path is genuinely parsed."""
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<GDTF><Manufacturer>' + maker + '</Manufacturer><Name>' + model + '</Name>'
        '<DMXModes><DMXMode Name="18ch"><DMXChannels>'
        '<DMXChannel Offset="1"><LogicalChannel Attribute="Pan">'
        '<ChannelFunction Name="Pan" OriginalAttribute="Pan"/>'
        '</LogicalChannel></DMXChannel>'
        '<DMXChannel Offset="3"><LogicalChannel Attribute="Dimmer">'
        '<ChannelFunction Name="Dim" OriginalAttribute="Dimmer"/>'
        '</LogicalChannel></DMXChannel>'
        '</DMXChannels></DMXMode></DMXModes></GDTF>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("GDTF", xml)
    return buf.getvalue()


def _raises(fn) -> bool:
    try:
        fn()
    except ValueError:
        return True
    return False


def _which(prog: str) -> str | None:
    from shutil import which
    return which(prog)


def app_js(name: str) -> Path:
    """One of the page's scripts by its file name, whichever folder of
    web/app it stands in (no two share a name)."""
    got = list((ROOT / "web" / "app").rglob(name))
    assert len(got) == 1, f"{name}: {len(got)} files of that name in web/app"
    return got[0]


# the parts of a page that is in several files: app_src("programmer.js") is all of it
SCREEN_PARTS = {
    "dialogs.js": ("addlights.js", "cuedialogs.js", "settings.js", "lightdialogs.js"),
    "quickbuttons.js": ("qbkinds.js", "qbface.js", "qbcontrols.js", "qbform.js", "qbpages.js", "qbedit.js"),
    "programmer.js": ("progcolour.js", "progbeam.js", "progcells.js", "progin.js", "progsave.js"),
    "venuepanel.js": ("roomfiles.js", "addtab.js", "drawtab.js", "itemcard.js", "roomtab.js"),
}


def app_src(name: str) -> str:
    """One of the page's scripts as text, with the files that hold the rest of it."""
    return "\n".join(app_js(f).read_text(encoding="utf-8") for f in (name, *SCREEN_PARTS.get(name, ())))


def desk_css() -> str:
    """The desk's stylesheet as the page loads it: every file of web/app/css
    in the order web/index.html links them."""
    web = ROOT / "web"
    html = (web / "index.html").read_text(encoding="utf-8")
    import re as _re
    files = _re.findall(r'<link rel="stylesheet" href="/(app/css/[\w.-]+\.css)">', html)
    return "\n".join((web / f).read_text(encoding="utf-8") for f in files)


STAGE_PARTS = {
    "stage.js": ("camera.js", "plan.js", "pointer.js", "lightwork.js", "frames.js",
                 "gpu.js", "look.js", "lightmath.js", "preview.js"),
    "models.js": ("modelparts.js", "modelmovers.js", "modelstatics.js", "modeleffects.js"),
}


def stage_js(name: str = "stage.js") -> str:
    """The 3D view's source (or its drawn lights', "models.js"), with the files that hold the rest of it."""
    return "\n".join((ROOT / "web" / "js" / "stage" / f).read_text(encoding="utf-8") for f in (name, *STAGE_PARTS[name]))


def _free_port() -> int:
    from tests.common import _free_udp_port
    return _free_udp_port()


def _raises_ok(fn) -> bool:
    try:
        fn()
        return True
    except ValueError:
        return False


def aitools_more() -> tuple:
    from app.ai import aitools
    return aitools.MORE


def _node_three(js: str) -> dict:
    """Run a module script under node with `three` (and its addons) mapped
    to the vendored copy; the last line it prints, as JSON ({} when node is
    missing or it failed - the caller's check reports it)."""
    import subprocess as _sp
    from tests.common import _which
    node = _which("node")
    if not node:
        return {"_skip": "no node"}
    vend = (ROOT / "web" / "vendor" / "three").as_uri() + "/"
    hook = ("export async function resolve(s,c,n){"
            f"if(s==='three')return{{url:'{vend}three.module.js',shortCircuit:true}};"
            f"if(s.startsWith('three/addons/'))return{{url:'{vend}addons/'+s.slice(13),shortCircuit:true}};"
            "return n(s,c)}")
    head = ("import{register}from'node:module';"
            f"register('data:text/javascript,'+encodeURIComponent({json.dumps(hook)}));")
    proc = _sp.run([node, "--input-type=module", "-e", head + js], capture_output=True, text=True, timeout=60)
    try:
        return json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return {"_error": (proc.stderr or proc.stdout)[-400:]}


def _node_stage(js: str) -> dict:
    """Run a script that imports the 3D's own modules (three.js mapped to
    the vendored WebGPU build, as the page's import map does)."""
    import subprocess as _sp
    from tests.common import _which
    node = _which("node")
    if not node:
        return {"_skip": "no node"}
    vend = (ROOT / "web" / "vendor" / "three").as_uri() + "/"
    hook = ("export async function resolve(s,c,n){"
            f"if(s==='three'||s==='three/webgpu')return{{url:'{vend}three.webgpu.js',shortCircuit:true}};"
            f"if(s==='three/tsl')return{{url:'{vend}three.tsl.js',shortCircuit:true}};"
            f"if(s.startsWith('three/addons/'))return{{url:'{vend}addons/'+s.slice(13),shortCircuit:true}};"
            "return n(s,c)}")
    head = ("import{register}from'node:module';"
            f"register('data:text/javascript,'+encodeURIComponent({json.dumps(hook)}));")
    proc = _sp.run([node, "--input-type=module", "-e", head + js], capture_output=True, text=True, timeout=90)
    try:
        return json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return {"_error": (proc.stderr or proc.stdout)[-600:]}


def _rig(tmp: Path):
    from app.engine import core as eng
    db = tmp / "f.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
    e.act("add_heads", query="LED PAR 4ch", qty=4, universe=1, address=1)
    e.act("add_heads", query="Moving Head Spot", qty=2, universe=1, address=101)
    return e


@contextlib.contextmanager
def _desk(lights: int = 4):
    from app.ai import aichats, llm
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        saved, config.DATA = config.DATA, tmp
        available, llm.available = llm.available, lambda: False
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            if lights:
                e.act("add_heads", query="LED PAR 4ch", qty=lights)
            yield e
        finally:
            e.shutdown()
            config.DATA, llm.available = saved, available
            aichats._open.clear()
            aichats._binned.clear()


def _show(e) -> None:
    """Four PARs: three cues (blue, red, blue), a look, a button and a group."""
    for n, (colour, name) in enumerate((("#0000ff", "Doors"), ("#ff0000", "Song"), ("#0000ff", "Blue")), 1):
        e.act("select_heads", heads=[1, 2])
        e.act("set_intensity", level=80)
        e.act("set_colour", hex=colour)
        r = e.act("record_cue", playback=1, cue=n, name=name, fade=n, follow=0, keep=True)
        assert r["ok"], r
        if n == 1:
            e.act("record_preset", name="All blue")
            e.act("group_create", name="Front", heads=[1, 2])
            e.act("quick_from_programmer", label="Blue hit")        # (it is on now: it holds the lights)
            e.act("quick_release_all")
    e.act("clear_programmer")


def look_pics(e, want: dict, have: dict | None = None) -> dict:
    """The small pictures, asked for as the screen does: again while there are more
    (a busy desk hands them over in portions)."""
    got = e.look_pics(want, have)
    while got["more"]:
        rest = e.look_pics({k: v for k, v in want.items() if k not in got["pics"]}, have)
        got = {**rest, "pics": {**got["pics"], **rest["pics"]}, "spans": got["spans"] or rest["spans"]}
    return got


def _stack(e, n: int = 1) -> list[dict]:
    return next(p for p in e.playbacks if p["n"] == n)["stack"]
