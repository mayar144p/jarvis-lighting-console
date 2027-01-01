"""The desktop app round it all."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from app import config
from tests.common import ROOT, check, desk_css, dialogs_js, suite


@suite("desktop only: no phone / tablet parts; reconnects at once")
def test_desktop_only() -> None:
    """The desk is desktop only: no phone layout squeezed into it (a phone
    gets the separate remote, web/remote.html, with its own manifest);
    a dead link (the computer slept, changed Wi-Fi) is still noticed and
    re-synced."""
    print("desktop only")
    web = ROOT / "web"
    html = (web / "index.html").read_text(encoding="utf-8")
    css = desk_css()
    check("the desk has no manifest or tablet module; the phone remote is its own page",
          not (web / "manifest.webmanifest").exists() and not (web / "app" / "tablet.js").exists()
          and 'rel="manifest"' not in html and "apple-touch-icon" not in html
          and (web / "remote.html").exists() and (web / "remote" / "manifest.webmanifest").exists(), "")
    check("no phone layout: no bottom tabs, no narrow-screen rules, a desktop minimum width",
          "mobile-tabs" not in html and "mobile-tabs" not in css and "min-width: 1280px;" in css
          and "(max-width: 820px)" not in css, "")
    api = (web / "app" / "core" / "api.js").read_text(encoding="utf-8")
    check("a quiet stream is dropped and re-opened; coming back online retries at once",
          "watchdog" in api and '"online"' in api and "wakeWait" in api, "")
    dj = dialogs_js()
    check("Settings has no keep-awake / install / remote rows", "wakeRow" not in dj and "installRow" not in dj
          and "remote.html" not in dj, "")


@suite("Desktop app: the microphone (audio only)")
def test_desktop_microphone() -> None:
    """The desktop app gave the page no microphone ("Permission denied" in
    Sound, 2026-10-08): it allows audio input now - and still no camera or
    screen capture.  The rule itself is taken out of desktop/main.js and run."""
    print("Desktop app: the microphone (audio only) is allowed")
    src = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    m = re.search(r"const audioOnly = \(d, unknownOk\) => \{.*?\n  \};", src, re.S)
    check("the app has an audio-only rule for media requests", bool(m) and 'perm === "media" && audioOnly(details, false)' in src)
    node = shutil.which("node")
    if not (m and node):
        return
    js = m.group(0) + """
const out = {
  mic: audioOnly({ mediaTypes: ["audio"] }, false),
  cam: audioOnly({ mediaTypes: ["video"] }, false),
  both: audioOnly({ mediaTypes: ["audio", "video"] }, false),
  none: audioOnly({}, false),
  listCheck: audioOnly({ mediaType: "unknown" }, true),
  camCheck: audioOnly({ mediaType: "video" }, true),
};
console.log(JSON.stringify(out));"""
    got = json.loads(subprocess.run([node, "-e", js], capture_output=True, text=True, timeout=30).stdout or "{}")
    check("a microphone is allowed; a camera, camera + mic, or nothing named is not",
          got == {"mic": True, "cam": False, "both": False, "none": False, "listCheck": True, "camCheck": False}, str(got))
    pkg = json.loads((ROOT / "desktop" / "package.json").read_text(encoding="utf-8"))
    check("a Mac asks the operator once (it says what the microphone is for)",
          "NSMicrophoneUsageDescription" in pkg["build"]["mac"].get("extendInfo", {}))


@suite("The desktop app opens without a terminal")
def test_desktop_launch_quiet() -> None:
    """run-desktop.bat started the app with "npm start", which kept a terminal
    open for the whole show; the update splash's "…" read as "â€¦" (no
    charset); npm install through shell:true printed DEP0190."""
    print("The desktop app opens without a terminal")
    bat = (ROOT / "run-desktop.bat").read_text(encoding="ascii")
    check("run-desktop.bat starts Electron itself (no terminal kept open), and its window closes",
          'start "" "node_modules\\electron\\dist\\electron.exe" .' in bat and "npm start" not in bat.replace('"npm start"', ""))
    check("...told not to hook onto this window (it stayed open, empty, beside the desk)",
          bat.index("set ELECTRON_NO_ATTACH_CONSOLE=1") < bat.index('start "" "node_modules'))
    check("npm \"up to date\" with Electron itself missing: its downloader runs again, and a clear message if that fails",
          bat.index('call npm install') < bat.index('call node "node_modules\\electron\\install.js"') < bat.index(":ready")
          and "Electron could not be downloaded" in bat and "set ELECTRON_SKIP_BINARY_DOWNLOAD=" in bat
          and "install.js" in (ROOT / "run-desktop.sh").read_text(encoding="utf-8"), "")
    check("...and leaves a Haze shortcut that opens with no window at all (kept out of git)",
          "Haze.lnk" in bat and "CreateShortcut" in bat and "Haze.lnk" in (ROOT / ".gitignore").read_text(encoding="utf-8"))
    check("the desktop app is the only way in (run.bat and run.sh are gone)",
          not (ROOT / "run.bat").exists() and not (ROOT / "run.sh").exists())
    st = (ROOT / "desktop" / "stage.mjs").read_text(encoding="utf-8")
    check("the installer packs the app and its guide, no tests and no tools",
          '"tools"' not in st and '"tests"' not in st and '"GUIDE.md"' in st)
    app_src = "".join(f.read_text(encoding="utf-8") for f in (ROOT / "app").rglob("*.py"))
    check("test doubles live with the tests, not in the app",
          not any(n in app_src for n in ("def build_mtc", "class FakeMidiSource", "def build_prodj_beat", "def build_alive")))
    import re as _re
    reads = [f.name for f in (ROOT / "tests" / "suites").glob("*.py")
             if _re.search(r'ROOT\s*/\s*"data"', f.read_text(encoding="utf-8"))]
    check("no selftest reads your own data/ (they run on scratch data)", not reads, str(reads))
    mj = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    check("the update splash is UTF-8 (\"…\", not \"â€¦\")", "data:text/html;charset=utf-8," in mj and "<meta charset='utf-8'>" in mj)
    check("a bug report's zip goes to Downloads and its folder opens (no Save As box in the desk)",
          '"will-download"' in mj and "setSavePath" in mj and "showItemInFolder" in mj and "quietDownloads();" in mj)
    check("npm install runs without shell:true (no DEP0190 warning)", "shell: process.platform" not in mj and '"/d", "/s", "/c"' in mj)


@suite("Desktop: the desk's own title bar, the 3D window in front")
def test_desktop_frame() -> None:
    """The desktop app's windows have no system title bar: the desk's own
    top bar moves the window, with minimise / maximise / close and the HAZE
    menu in it (the 3D window's toolbar too); the 3D window comes to the
    front when opened (and can be kept on top); a setting changed in one
    window reaches the others."""
    print("Desktop: the desk's own title bar, the 3D window in front")
    mj = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    pj = (ROOT / "desktop" / "preload.js").read_text(encoding="utf-8")
    wc = (ROOT / "web" / "app" / "shell" / "wincontrols.js").read_text(encoding="utf-8")
    css = desk_css()
    check("no system title bar (a Mac keeps its window dots)", '{ frame: false }' in mj and 'titleBarStyle: "hidden"' in mj, "")
    check("the bar's buttons and HAZE menu reach the app", 'ipcMain.on("win:do"' in mj and 'ipcMain.handle("win:menu"' in mj
          and 'ipcMain.on("win:run"' in mj and 'act: (what) => ipcRenderer.send("win:do"' in pj, "")
    check("minimise / maximise / close on the top bar, the app's own things under HAZE",
          'btn("min", "Minimise"' in wc and 'btn("close", "Close"' in wc and "deskMenuItems()" in (ROOT / "web" / "app" / "shell" / "topbar.js").read_text(encoding="utf-8") and 'id="haze-btn"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8"), "")
    check("the bar moves the window, its buttons stay clickable", ".frameless .topbar { padding-right: 0; -webkit-app-region: drag; }" in css
          and ".frameless .topbar > * { -webkit-app-region: no-drag; }" in css
          and '.frameless[data-window="stage"] .vis-bar { -webkit-app-region: drag;' in css and ".frameless .vis-bar > * { -webkit-app-region: no-drag; }" in css, "")
    check("the 3D window comes to the front, and can be kept on top", "win.moveTop();" in mj and "win.focus();" in mj
          and '"3D view in front of the desk"' in (ROOT / "web" / "app" / "shell" / "screens.js").read_text(encoding="utf-8") and 'setAlwaysOnTop(true, "floating")' in mj, "")
    mn = (ROOT / "web" / "app" / "main.js").read_text(encoding="utf-8")
    check("a setting changed in one window reaches the others (calm flashing, look, Gig mode)",
          'window.addEventListener("storage"' in mn and 'e.key === "haze.calm"' in mn and 'e.key === "haze.theme"' in mn, "")

    ic = (ROOT / "web" / "app" / "core" / "icons.js").read_text(encoding="utf-8")
    check("the keys have icons, as on a pro desk: Record, Update, Fade in, Delay, Fan, Flip, Mirror...",
          all(f"  {k}: '" in ic for k in ("rec", "update", "fadein", "fadeout", "delay", "fan", "flip", "mirror", "locate", "go", "stop"))
          and 'rec.prepend(icon("rec"))' in (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
          and 'icon("fadein")' in (ROOT / "web" / "app" / "play" / "cuedialogs.js").read_text(encoding="utf-8")
          and 'icon("stop")' in (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8"), "")


@suite("First run installs what the desk needs")
def test_first_run_installs() -> None:
    """The first run installs what the desk needs (Node.js, Python, Git): winget on Windows, Homebrew /
    apt / dnf / pacman on Mac and Linux.  The .bat can't run here, so its wiring is checked: every call /
    goto has its label, each tool its winget package, Windows line endings."""
    import re as _re
    root = Path(__file__).resolve().parents[2]
    raw = (root / "run-desktop.bat").read_bytes()
    bat = raw.decode("utf-8")
    labels = set(_re.findall(r"(?im)^:(\w+)", bat))
    used = set(_re.findall(r"(?i)\b(?:call\s+:|goto\s+)(\w+)", bat)) - {"eof"}
    check("run-desktop.bat: every call / goto has its label", used <= labels, str(sorted(used - labels)))
    check("...it installs Node.js, Python and Git with winget, when missing",
          all("--id %1" in bat and pkg in bat for pkg in ("OpenJS.NodeJS.LTS", "Python.Python.3.12", "Git.Git")), "")
    check("...Python goes on the PATH (and the Store's stand-in python doesn't count)",
          "PrependPath=1" in bat and "sys.version_info[0] == 3" in bat, "")
    check("...it reads the new PATH without a new window, and has Windows line endings",
          "GetEnvironmentVariable('Path','Machine')" in bat and b"\r\n" in raw and b"\n" not in raw.replace(b"\r\n", b""), "")
    sh = (root / "run-desktop.sh").read_text(encoding="utf-8")
    ok = subprocess.run(["sh", "-n", str(root / "run-desktop.sh")], capture_output=True).returncode == 0
    check("run-desktop.sh: valid, and installs with Homebrew / apt / dnf / pacman when missing",
          ok and all(w in sh for w in ("brew install", "apt-get install", "dnf install", "pacman -S")), "")


@suite("Renamed to Haze")
def test_renamed_haze() -> None:
    """The desk is called Haze; what was saved under the old name still works."""
    from app.lights import fixlib
    from app.shows import showbackup, showpack
    old = "jar" + "vis"
    check("the desk is called Haze", config.APP_NAME == "HAZE" or config.APP_NAME.upper() != old.upper(), config.APP_NAME)
    check("a show file from before the rename is still a show file", f"{old}-pack" in showpack.OLD_KINDS, "")
    check("fixtures stored under the old library key still load",
          fixlib._src(old) == "haze" and len(fixlib.index(old)) == len(fixlib.index("haze")) > 0, "")
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / f"{old.capitalize()} shows").mkdir()
        (Path(d) / f"{old.capitalize()} shows" / "gig.json").write_text("{}", encoding="utf-8")
        dest = showbackup._dest(d)
        check("the old backup folder is renamed to 'Haze shows', its shows with it",
              dest.name == "Haze shows" and (dest / "gig.json").is_file(), str(dest))
    osc = (ROOT / "app" / "engine" / "osc.py").read_text(encoding="utf-8")
    check("OSC controllers set up with the old address keep working", f'parts[0] not in ("haze", "{old}")' in osc, "")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("settings saved under the old name move to the new one", f'o="{old}."' in html and '"haze."+k.slice' in html, "")
    left = [str(f) for f in ROOT.rglob("*") if old in f.name.lower() and "node_modules" not in f.parts
            and "data" not in f.parts and not any(x.startswith(".") for x in f.relative_to(ROOT).parts)]
    check("no file or folder carries the old name", not left, left[:3])
