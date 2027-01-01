"""The screens: workspaces, sizes, windows, stylesheets."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, app_src, check, desk_css, stage_js, suite


@suite("Workspaces: the screen arranged for the job")
def test_workspaces() -> None:
    """The three modes, in one frame: the lights on the left, the work in
    the middle, the master rail on the right.  Set up has no dock, Program
    the programmer over it, Live the dock on the whole work area; what a
    computer saved can't break the screen; F1 / F2 / F3 and the title bar's
    switch change mode."""
    print("Modes: one frame, the screen arranged for the job")
    web = ROOT / "web"
    html = (web / "index.html").read_text(encoding="utf-8")
    src = (web / "app" / "shell" / "workspaces.js").read_text(encoding="utf-8")
    main = (web / "app" / "main.js").read_text(encoding="utf-8")
    check("the pages are down the left and start with the desk",
          'id="nav"' in html and all(f'data-page="{k}"' in html for k in ("check", "lights", "room", "connect", "program", "cues", "buttons", "timeline", "play", "auto")) and "initWorkspaces()" in main and 'id="ws-btn"' not in html)
    check("no layouts menu, floating panels or 'Workspace:' toast any more",
          "Workspace:" not in src and "floatAt" not in src and "Digit([1-9])" not in src)
    check("the frame: side panel, work area, master rail", 'id="work"' in html and 'id="rail"' in html
          and html.index('id="fixtures-panel"') < html.index('id="work"') < html.index('id="rail"'))
    check("a second window keeps its own layout", "dataset.window" in src)
    node = shutil.which("node")
    if not node:
        check("(node not installed: the modes not checked)", True, "")
        return
    js = """
const W = await import(process.argv[1]);
const f = (s, m) => W.frameFor(s, m);
console.log(JSON.stringify({ bottoms: W.BOTTOMS,
  bad: W.clean({ mode: "<b>", sideW: 5000, workW: 10, tab: "<img>", by: { program: { bottom: "x", max: "yes" }, live: { bottom: "groups" } } }),
  none: W.clean(null),
  setup: f({}, "setup"), program: f({}, "program"), live: f({}, "live"),
  max: W.frameFor({}, "program", "buttons"), cues: W.frameFor({}, "program", "cues"),
  liveGroups: f({ by: { live: { bottom: "groups" } } }, "live"),
  progGroups: f({ by: { program: { bottom: "groups" } } }, "program") }));
"""
    url = (web / "app" / "shell" / "wslayouts.js").as_uri()
    r = subprocess.run([node, "--input-type=module", "-e", js, url], capture_output=True, text=True, timeout=30)
    got = json.loads(r.stdout or "{}") if r.returncode == 0 else {}
    check("the modes load in node", r.returncode == 0, r.stderr[-300:])
    if not got:
        return
    check("the dock's four tabs: Buttons, Cues, Timeline, Group faders",
          got["bottoms"] == ["buttons", "faders", "timeline", "groups"]
          and re.findall(r'data-mode="(\w+)"[^>]*>(?:<[^>]*>)*([A-Z][a-z ]+)', html[html.index('id="pb-mode"'):html.index('id="pb-mode"') + 1500])[:4]
          == [("buttons", "Buttons"), ("faders", "Cues"), ("timeline", "Timeline"), ("groups", "Group faders")], str(got["bottoms"]))
    bad = got["bad"]
    check("a damaged save: widths kept in range, a known mode and tab, no stray markup",
          bad["mode"] == "program" and bad["sideW"] == 620 and bad["workW"] == 220 and bad["tab"] == ""
          and bad["by"]["program"] == {"page": "program", "bottom": "buttons", "tray": False} and bad["by"]["live"]["bottom"] == "groups", str(bad))
    check("nothing saved: Program, the dock on Buttons", got["none"]["mode"] == "program"
          and got["none"]["by"]["program"]["bottom"] == "buttons", str(got["none"]))
    st, pr, lv = got["setup"], got["program"], got["live"]
    check("Set up: its own pages, no lights beside them and nothing to play",
          not st["side"] and st["hub"] and not st["dock"] and not st["programmer"], str(st))
    check("Program: the lights, the programmer over the dock", pr["side"] and pr["programmer"] and pr["dock"] and not pr["max"], str(pr))
    check("Play: no side panel, the dock on the whole work area, the group faders as a strip, what plays now",
          not lv["side"] and lv["dock"] and lv["max"] and lv["strip"] and lv["now"] and not lv["programmer"], str(lv))
    check("the output column (Go live, the master, BLACKOUT) on every page", st["rail"] and pr["rail"] and lv["rail"])
    check("Buttons and Cues: pages of their own, the whole work area (no programmer)",
          got["max"]["max"] and got["max"]["edit"] and not got["max"]["programmer"] and got["cues"]["bottom"] == "faders", str(got["max"]))
    check("Live has the group faders under every tab, so no Group faders tab there",
          got["liveGroups"]["bottom"] == "buttons" and got["progGroups"]["bottom"] == "groups", str(got["liveGroups"]))


@suite("The screen fits the operator")
def test_look_and_reach() -> None:
    """The screen fits the operator (density, size, accent of their own,
    reduced motion), and every desk action can be reached from the screens
    - not only by the AI or a command line."""
    print("The screen fits the operator; every action has a way in")
    from app.engine import base as engine_base
    th = (ROOT / "web" / "app" / "core" / "theme.js").read_text(encoding="utf-8")
    css = desk_css()
    st = (ROOT / "web" / "app" / "shell" / "settings.js").read_text(encoding="utf-8")
    check("Look: density, reduced motion and your own accent colour, kept per computer",
          all(k in th for k in ("DENSITIES", "motion", "resetTheme", "HEX.test"))
          and ':root[data-density="compact"]' in css and ':root[data-motion="reduced"]' in css
          and "Put the look back" in st, "")
    check("no % size or zoom: big screens get their own layout",
          "SIZES" not in th and "zoom" not in th and "ui-zoom" not in css and 'h("span", "Size")' not in st, "")
    # (Density scales every control at once: the keys and chips take their
    # heights from the named sizes, which follow --ctl-user)
    check("buttons and chips follow the density", "height: var(--h)" in css and "min-height: var(--h-s)" in css
          and ':root[data-density="compact"] { --ctl-user:' in css and ':root[data-density="roomy"] { --ctl-user:' in css, "")
    web = "".join(p.read_text(encoding="utf-8") for p in (ROOT / "web").rglob("*.js")
                  if "vendor" not in p.parts and "streamdeck" not in p.parts)
    named = set(re.findall(r'["\'`]([a-z][a-z0-9_]+)["\'`]', web))
    # reached another way: their own routes (save / load / scan / CSV / RDM / rekordbox),
    # queries other screens answer, the assistant's building blocks, or Ready?'s Fix (fix_floating)
    elsewhere = {"cue_info", "fix_floating", "fx_status", "get_limits", "import_scan", "load_show", "patch_clear",
                 "patch_from_csv", "patch_list", "rdm_compare", "remap_heads", "save_show", "set_venue",
                 "songs_import", "venue_build", "venue_info",
                 # (a room in words: the Room dialog asks /api/console/room, which has the AI read it too)
                 "venue_describe",
                 # (the Copilot's own building blocks: "chase red and white", "next cue", "put it on the timeline")
                 "chase_colours", "cue_forward", "timeline_build",
                 # (a plain shape by its sizes: the AI's short way; the Room window draws the walls)
                 "venue_shape"}
    missing = sorted(a for a in engine_base.ACTIONS if a not in named and a not in elsewhere)
    check("every desk action has a button, menu or setting (a new one needs a way in on screen)", not missing, missing)


@suite("B6 layouts: no 3D, small screens, cue list, ready check, tours")
def test_b6_layouts() -> None:
    """A15 B6: layouts without the 3D, the full-screen buttons with their
    own bar, small screens (the dock follows the window, group faders fold,
    5 fixture rows, panel minimums, Live's first row), Theatre's cue list,
    Record cue says why, Ready? fixes as buttons, a Mobile DJ template,
    a tour per mode."""
    print("B6 layouts: no 3D, small screens, cue list, ready check, tours")
    from app.engine import core as eng
    from app.shows import showtemplates
    web = ROOT / "web" / "app"
    css = desk_css()
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    ws = (web / "shell" / "workspaces.js").read_text(encoding="utf-8")
    st = stage_js()
    qbj = app_src("quickbuttons.js")
    check("no 3D in the desk's window: no 3D column (the 3D opts in), and the 3D stops drawing", "ws-nostage" in ws
          and ".workspace > .stage-wrap { grid-area: stage; display: none; }" in css
          and ":root.has3d .workspace > .stage-wrap { display: block; }" in css and 'classList.contains("ws-nostage")' in st, "")
    check("Play: the buttons on the whole work area - no separate full-screen page; its key fills the monitor",
          'id="qb-faders"' not in html and "qb-fullscreen" not in css and 'id="qb-full"' in html
          and "requestFullscreen" in (web / "buttons" / "surface.js").read_text(encoding="utf-8") and "initSurface();" in qbj, "")
    check("small screens: the dock follows the window, group faders fold, 5 fixture rows, the side panel's minimum",
          "--dock-def: clamp(" in css and 'id="grp-fold-btn"' in html and ".grp-dock.folded" in css
          and ".fx-table-wrap { position: relative; flex: 1; min-height: 150px;" in css and "--side-w: clamp(calc(264px * var(--ctl))" in css, "")
    check("one BLACKOUT on screen, in the output column on every page", html.count('id="bo-btn"') == 1 and 'id="qb-bo"' not in html
          and ".live-bo" not in css and html.index('id="rail"') < html.index('id="bo-btn"')
          and "> .rail { display: none" not in css
          and "if (s.blackout) item(out, \"bad\"" in (web / "shell" / "topbar.js").read_text(encoding="utf-8"), "")
    pb = (web / "play" / "playbacks.js").read_text(encoding="utf-8")
    check("Theatre: the cue list beside the faders, a tap is GO to that cue", 'id="pb-cues"' in html and "function renderCues" in pb
          and '"cue_go"' in pb, "")
    pj = app_src("programmer.js")
    check("Record cue says why it is off", 'id="prog-why"' in html and "Nothing to record yet" in pj, "")
    wj = (web / "shell" / "welcome.js").read_text(encoding="utf-8")
    check("a tour per mode (Set up, Program, Live), offered the first time in each",
          "SETUP_STEPS" in wj and "LIVE_STEPS" in wj and "offerModeTour" in wj and "offerModeTour" in ws, "")
    check("a Mobile DJ template with the operator's kind of rig",
          "mobile_dj" in showtemplates.TEMPLATES and any("wave-360" in x[2].lower() for x in showtemplates.TEMPLATES["mobile_dj"]["lights"]), "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "w.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("ready_check")
            dos = {i.get("do") for i in r["items"]}
            check("Ready? each fix is a button: no lights -> Add", "add" in dos, str(r["items"]))
            e.act("add_heads", query="Moving Head Spot 16ch", qty=1)
            r = e.act("ready_check")
            dos = {i.get("do") for i in r["items"]}
            check("...record a cue, save, go live, stay on the floor", {"record", "save", "go_live"} <= dos, str(dos))
        finally:
            e.shutdown()
    sc = (web / "shell" / "showcheck.js").read_text(encoding="utf-8")
    from app.shows import doctor as _doc
    dos = set(re.findall(r'do="(\w+)"', Path(_doc.__file__).read_text(encoding="utf-8")
                         + (Path(_doc.__file__).parent / "showreview.py").read_text(encoding="utf-8")))
    check("...the Checklist turns each into a key", dos and all(re.search(rf"^  {d}: \[", sc, re.M) for d in dos), str(dos))
    check("...in one place: the page in the navigation, the box at the top and the Checklist all lead there",
          all("openShowCheck" in app_src(f) for f in ("cmdbar.js", "showcheck.js"))
          and "doctor" not in (web / "copilot" / "copilot.js").read_text(encoding="utf-8"), "")


@suite("Screen sizes: big screens laid out for, not zoomed")
def test_screen_sizes() -> None:
    """Big screens are laid out for, not zoomed: a laptop (a 1080p one, or a
    4K one with Windows scaling) is the standard layout; a 1440p-class and a
    4K-class monitor at 100 % get wider panels, a taller dock and a bigger
    3D, with the text and controls stepped up so they read from the same
    distance.  Every text size and control height follows the step."""
    print("Screen sizes: big screens laid out for, not zoomed")
    css = desk_css()
    check("1440p-class and 4K-class breakpoints", "@media (min-width: 2200px) and (min-height: 1250px)" in css
          and "@media (min-width: 3000px) and (min-height: 1700px)" in css and "--ts-base: 1.15" in css and "--ts-base: 1.45" in css, "")
    check("...each with wider panels and a taller dock (they grow with the step)",
          "--side-w: clamp(calc(264px * var(--ctl))" in css and css.count("--dock-def: clamp(calc(") >= 3 and "--rail-w: calc(112px * var(--ctl))" in css, "")
    left = re.findall(r"font-size: \d+(?:\.\d+)?px|font: [^;{}]*?(?<![\w.(])\d+(?:\.\d+)?px(?! \* var)", css)
    check("every text size follows the screen (no fixed px text left)", not left, str(left[:5]))
    check("control heights follow it too", "--h: calc(28px * var(--ctl))" in css and "--row: calc(28px * var(--ctl))" in css
          and "--bar: calc(44px * var(--ctl))" in css, "")
    uc = (ROOT / "tests" / "checks" / "uicheck.mjs").read_text(encoding="utf-8")
    check("the screen check takes whole screens (2560x1440)", '.split("x").map(Number)' in uc, "")
    # the checks see the desk as it opens (the 3D has a window of its own,
    # opened from the navigation's 3D view key), not the old 3D inside the desk
    check("the screen checks open the desk as it opens and the 3D in its own window (the navigation's 3D view key)",
          "await p.goto(BASE);" in uc and 'p.waitForEvent("popup"' in uc and 'p.click("#view3d-btn"' in uc
          and "IN_3D.has(name)" in uc and 'w3.goto(BASE + "?window=stage")' in (ROOT / "tests" / "checks" / "vischeck.mjs").read_text(encoding="utf-8")
          and not any("3d=1" in (ROOT / "tests" / "checks" / f).read_text(encoding="utf-8")
                      for f in ("uicheck.mjs", "vischeck.mjs", "pixcheck.mjs", "oddcheck_ui.mjs")), "")


@suite("Pop-ups in the desk's own look")
def test_desk_popups() -> None:
    """Every box the desk shows is in its own look: the pairing-code box, the
    drop-down lists, and the desktop app's own questions (Close Haze?,
    Phones and other computers…), which used to be the system's grey boxes."""
    print("Pop-ups in the desk's own look")
    import re as _re
    web = [f for f in (ROOT / "web").rglob("*.js") if "vendor" not in f.parts]
    grey = [f.name for f in web
            if _re.search(r"(?<![\w.])(window\.)?(prompt|alert|confirm)\(\s*[\"'`]", f.read_text(encoding="utf-8"))]
    check("no page code opens the browser's grey prompt/alert/confirm box", not grey, str(grey))
    api = (ROOT / "web" / "app" / "core" / "api.js").read_text(encoding="utf-8")
    check("the pairing code is asked in the desk's own box, once for every waiting request",
          "promptBox(" in api and "await askToken()" in api and "if (asking) return asking" in api)
    css = desk_css()
    check("drop-down lists open as a dark card with the purple pick (base-select)",
          "@supports (appearance: base-select)" in css and "::picker(select)" in css and "option:checked" in css)
    mj = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    pre = (ROOT / "desktop" / "preload.js").read_text(encoding="utf-8")
    pkg = (ROOT / "desktop" / "package.json").read_text(encoding="utf-8")
    check("the desktop app asks through the page (preload bridge, shipped in the build)",
          'preload: path.join(__dirname, "preload.js")' in mj and "exposeInMainWorld(\"hazeDesk\"" in pre and '"preload.js"' in pkg)
    check("...the window stays isolated and sandboxed", "contextIsolation: true, sandbox: true" in mj)
    rp = (ROOT / "web" / "app" / "connect" / "remotepanel.js").read_text(encoding="utf-8")
    check("...Phones and other computers is a window of the page: let in, stop, new code, firewall",
          'send("desk:do", what)' in mj and 'showInDesk(win, "others")' in mj and "others:do" in pre and all(f'"{w}"' in rp and f'"{w}"' in mj for w in ("on", "off", "code", "firewall")))
    check("Close Haze? uses the desk's box; the system box is only the fallback",
          "showMessageBoxSync" not in mj and mj.count("dialog.showMessageBox(") == 1)
    check("...a question waits for a reloaded page instead of going to the old one",
          "pageUp.delete(w.webContents)" in mj and '"did-start-loading"' in mj)
    ui = (ROOT / "web" / "app" / "core" / "ui.js").read_text(encoding="utf-8")
    br = (ROOT / "web" / "app" / "core" / "deskbridge.js").read_text(encoding="utf-8")
    check("the page answers with the pressed button (closing it = the safe choice)",
          "export function choiceBox" in ui and "resolve(cancel)" in ui and "desk.answer(q.id, i)" in br)


@suite("Visual polish: type scale, icons, one selected look, Live band")
def test_visual_polish() -> None:
    """One type scale; the old symbols drawn as icons; one look for
    selected / on; the Live band; menu descriptions under the item; Next GO
    names its playback; touchcheck holds Gig mode's sizes."""
    print("Visual polish: type scale, icons for symbols, one selected look, the Live band")
    import re as _re
    web = ROOT / "web" / "app"
    css = desk_css()
    sizes = set(_re.findall(r"calc\(([0-9.]+)px \* var\(--ts\)\)", css)) - {"0.11"}
    # (five steps, 12 to 22 px; 18 / 24 and the three big readouts are the
    # screens not rebuilt yet - css/legacy.css - and go with it)
    check("one type scale: five steps on :root, every text size is one of them (bar the old screens' readouts)",
          "--t-xs: calc(12px * var(--ts));" in css and "--t-xl: calc(22px * var(--ts));" in css
          and sizes <= {"12", "13", "14", "16", "22", "18", "24", "30", "36", "44"}, str(sorted(sizes)))
    ic = (web / "core" / "icons.js").read_text(encoding="utf-8")
    check("the old text symbols (carets, notes, full screen, pages, camera, arrows) are drawn as the desk's icons, wherever they appear",
          "export function upgradeGlyphs" in ic and all(f'{k}:' in ic for k in ("caret", "music", "full", "pages", "camera"))
          and "upgradeGlyphs();" in (web / "main.js").read_text(encoding="utf-8"), "")
    check("one look for selected / on: a switch's choice filled, a chip, toggle or tile lit at the edge",
          "--select:" in css and css.count("background: var(--select); border-color: var(--lit); color: var(--text);")
          + css.count("background: var(--select); box-shadow: inset 0 0 0 1px var(--lit); color: var(--text);") >= 10
          and ".seg button.on, .seg button[aria-pressed=true], .seg button[aria-selected=true] { background: var(--pressed); color: var(--text); font-weight: 600; }" in css
          and ".btn.primary, .btn.on { background: var(--lit); color: var(--lit-ink);" in css, "")
    mh = (web / "shell" / "modehub.js").read_text(encoding="utf-8")
    check("Play: what plays now in one slim strip above the buttons, only while something plays",
          'h("div.hub-body.live.now"' in mh and 'box.classList.toggle("quiet", !busy)' in mh
          and "body[data-page=\"play\"] .work > .modehub.quiet { display: none; }" in css and ".lb-cells {" not in css, "")
    ui = (web / "core" / "ui.js").read_text(encoding="utf-8")
    check("a menu item's description sits under it; a key or a count stays at the right",
          'h("small.mi-desc", it.hint)' in ui and "String(it.hint).length > 14" in ui, "")
    mp = (web / "core" / "menuparts.js").read_text(encoding="utf-8")
    check("menus: what they are about on top with its name typed over, switches, choices and numbers in place, never a Rename… line",
          all(f"export function {k}(" in mp for k in ("top", "keys", "sw", "choice", "num", "cards", "typed"))
          and not re.search(r'label: "(Rename…|Rename)"', "".join(p.read_text(encoding="utf-8") for p in web.rglob("*.js"))), "")
    check("Next GO names the playback it shows", "`Next GO (cue list ${pbN})`" in (web / "view3d" / "stagepanel.js").read_text(encoding="utf-8"), "")
    tc = (ROOT / "tests" / "checks" / "touchcheck.mjs").read_text(encoding="utf-8")
    check("touchcheck: in Gig mode every control played at a show is 40 px or more", "const MIN = 40;" in tc and "#pb-relall" in tc, "")


@suite("The dock and the desk view fit")
def test_dock_and_desk_fit() -> None:
    """The dock and the desk view fit what is in them: a fader's cap never
    leaves its track; the group faders keep a finger's width each and
    scroll; empty playback slots are slim; a card never runs past the dock;
    the head chips sit in the programmer's title row (nothing moves); desk
    view keys say their whole name and a window can't be sized past
    usable; the usual-palettes tile shows only when the rig can do it, and
    can be put away."""
    print("The dock and the desk view fit: faders, group strip, slots, head chips, keys")
    web = ROOT / "web" / "app"
    ui = (web / "core" / "ui.js").read_text(encoding="utf-8")
    css = desk_css()
    pb = (web / "play" / "playbacks.js").read_text(encoding="utf-8")
    gf = (web / "play" / "groupfaders.js").read_text(encoding="utf-8")
    pj = app_src("programmer.js")
    dv = (web / "program" / "palettes.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("a fader's cap travels inside its track", "cap.style.bottom = `calc((100% - var(--cap-h)) * ${pct})`" in ui and "--cap-h:" in css, "")
    check("group faders: a name, a colour and a level over the same fader as on the buttons, no picture; in rows, none hidden at the side",
          "slide(el, {" in gf and 'h("span.qfader-top", dot, name, num)' in gf and "m-pic" not in gf and ".grp .m-pic" not in css and "liveLights" not in gf
          and "repeat(auto-fit, minmax(min(100%, var(--col)), 1fr))" in css and '"#grp-masters", "#pb-strip"' not in pb
          and "function scrollHints()" in pb, "")
    check("Group faders…: on Play, every page or hidden; bottom or side; horizontal or vertical; from the strip, Play's and full screen's menus",
          all(f'["{k}", ' in gf for k in ("play", "all", "off", "bottom", "side", "lying", "upright")) and 'id="grp-set"' in html
          and all("groupFadersMenu(anchor)" in (web / "buttons" / f).read_text(encoding="utf-8") for f in ("qbpages.js", "surface.js"))
          and "groupfaderscheck.mjs" in (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"), "")
    check("only the playbacks in use show, and one + after them; a card never taller than the dock",
          "const shown = new Set(page.filter((pb) => (pb.stack || []).length || pb.n === plus)" in pb
          and "grid-template-rows: minmax(0, 1fr)" in css, "")
    check("a playback's options are buttons on its card (+ Cue, Cues, Loops, By itself)",
          'const opts = h("div.pb-opts"' in pb and '"Loops", "Loops:' in pb and '"By itself", "Plays by itself:' in pb and ".pb-opt.on {" in css, "")
    check("the head chips sit in the programmer's title row", 'id="prog-heads"' in html and '$("#prog-heads")' in pj, "")
    check("the usual-palettes tile only when the rig can do it, and it can be put away",
          "canMake(kind) && !noOffer().includes(kind)" in dv and '"haze.dvNoOffer"' in dv, "")
    check("Settings keeps one size whichever page is open; a long page scrolls inside",
          ".modal:has(.modal-body > .settings) { width: min(calc(980px * var(--ctl)), 94vw); height: min(calc(690px * var(--ctl)), 88vh);" in css
          and ".settings > .set-pane { overflow-y: auto;" in css, "")
    check("the pools: looks, colours, positions, beams, a row each with its name in front - over its tiles where it is narrow",
          ".pool { display: grid; grid-template-columns: calc(104px * var(--ctl)) minmax(0, 1fr);" in css and "@container (max-width: 560px)" in css and ".pool-tile.on { box-shadow: inset 0 0 0 2px var(--lit); }" in css, "")
    check("the desk opens on Palettes", 'let tab = "desk";' in pj and 'showTab("desk");' in pj
          and 'data-tab="desk" aria-selected="true"' in html, "")
    check("a dialog that is one scrolling list scrolls once (no two-pixel scroll)",
          ".modal-body:has(> :is(.dmx-map, .qe):only-child)" in css
          and '"tiny-scroll"' in (ROOT / "tests" / "checks" / "uicheck.mjs").read_text(encoding="utf-8"), "")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("what the programmer holds: a part for each kind in its foot row, saying how many lights", 'class="prog-head"' in html and '<div class="prog-in" id="prog-in" hidden></div>' in html
          and "const lights = (n) => `${n} light${n === 1 ? \"\" : \"s\"}`" in app_src("programmer.js"), "")


@suite("Stylesheets: every file linked in order, colours by name, !important only in the base")
def test_stylesheet_rules() -> None:
    """The desk's stylesheets keep their own rules: every file linked, in
    its place (the colours first, the base next, the 3D last); a colour is
    named once, in tokens.css, and used by name everywhere else;
    !important only in base.css (hidden, reduced motion, the pointer modes);
    and a generic one-word class can't hide a part of another screen (the
    side panel's "empty" once hid the Cues tab's "+")."""
    print("Stylesheets: every file linked in order, colours by name, !important only in the base")
    import re as _re
    web = ROOT / "web"
    css_dir = web / "app" / "css"
    html = (web / "index.html").read_text(encoding="utf-8")
    linked = _re.findall(r'<link rel="stylesheet" href="/app/css/([\w.-]+\.css)">', html)
    files = sorted(f.name for f in css_dir.glob("*.css"))
    check("every stylesheet is linked once, the colours first, the base next and the 3D last",
          sorted(linked) == files and len(set(linked)) == len(linked)
          and linked[:2] == ["tokens.css", "base.css"] and linked[-1] == "stage.css", str(linked))
    raw = _re.compile(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(")
    colours, important = [], []
    for f in files:
        text = _re.sub(r"/\*.*?\*/", "", (css_dir / f).read_text(encoding="utf-8"), flags=_re.S)
        for m in _re.finditer(r"\{([^{}]*)\}", text):
            body = m.group(1)
            if f != "tokens.css" and raw.search(body):
                colours.append(f"{f}: {body.strip()[:70]}")
            if f != "base.css" and "!important" in body:
                important.append(f"{f}: {body.strip()[:70]}")
    check("no colour is written out but in tokens.css: everything else uses the named colours", not colours, "; ".join(colours[:5]))
    check("!important only in base.css", not important, "; ".join(important[:5]))
    css = desk_css()
    check("the generic 'empty' class hides nothing on its own (the side panel's 'no lights yet' box is scoped)",
          not _re.search(r"(^|\})\s*\.empty\s*\{[^}]*display:\s*none", css)
          and ".fx-table-wrap .empty { display: none;" in css, "")
