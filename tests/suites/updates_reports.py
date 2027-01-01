"""Updates and bug reports."""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, app_src, check, suite


@suite("update on launch")
def test_auto_update() -> None:
    """The desktop app fast-forwards to the latest version, and never
    anything riskier; old fixture imports are re-read after an update."""
    print("update on launch (fast-forward only, fixture refresh)")
    import os as _os
    import subprocess as sp
    from tools import update as upd

    if shutil.which("git") is None:
        check("git is available for the update test", True, "skipped: no git")
        return
    env = dict(_os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t",
               GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")

    def git(cwd, *args):
        return sp.run(["git", *args], cwd=cwd, env=env, capture_output=True,
                      text=True, check=True).stdout.strip()

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        origin, dev, user = tmp / "origin.git", tmp / "dev", tmp / "user"
        git(tmp, "init", "-q", "--bare", "-b", "main", str(origin))
        git(tmp, "clone", "-q", str(origin), str(dev))
        (dev / "app.txt").write_text("v1\n")
        git(dev, "add", "."); git(dev, "commit", "-qm", "v1"); git(dev, "push", "-q", "origin", "HEAD:main")
        git(tmp, "clone", "-q", str(origin), str(user))
        check("an up-to-date desk says so", upd.update(user) == "up to date", upd.update(user))
        (dev / "app.txt").write_text("v2\n")
        git(dev, "commit", "-qam", "v2 shutter fix"); git(dev, "push", "-q", "origin", "HEAD:main")
        (user / "data").mkdir()
        (user / "data" / "show.json").write_text("mine")          # untracked data
        msg = upd.update(user)
        check("a new version is pulled on launch",
              msg.startswith("updated") and (user / "app.txt").read_text() == "v2\n", msg)
        check("it lists what changed", "v2 shutter fix" in msg, msg)
        check("the operator's own data is untouched",
              (user / "data" / "show.json").read_text() == "mine", "")
        (dev / "app.txt").write_text("v3\n")
        git(dev, "commit", "-qam", "v3"); git(dev, "push", "-q", "origin", "HEAD:main")
        (user / "app.txt").write_text("my edit\n")
        msg = upd.update(user)
        check("local edits to Haze's files are never overwritten",
              "local edits" in msg and (user / "app.txt").read_text() == "my edit\n", msg)
        check("...and it says which file", "app.txt" in msg, msg)
        git(user, "checkout", "-q", "--", "app.txt")
        # the desktop app's npm install rewrote its lockfile: not an edit
        (dev / "desktop").mkdir()
        (dev / "desktop" / "package-lock.json").write_text('{"lockfileVersion": 3}\n')
        git(dev, "add", "."); git(dev, "commit", "-qm", "desktop lock"); git(dev, "push", "-q", "origin", "HEAD:main")
        upd.update(user)
        (user / "desktop" / "package-lock.json").write_text('{"lockfileVersion": 3, "rewritten": "by npm"}\n')
        (dev / "app.txt").write_text("v4\n")
        git(dev, "commit", "-qam", "v4 after npm"); git(dev, "push", "-q", "origin", "HEAD:main")
        msg = upd.update(user)
        check("npm rewriting the desktop app's lockfile doesn't stop updates",
              msg.startswith("updated") and (user / "app.txt").read_text() == "v4\n", msg)
        (dev / "app.txt").write_text("v5\n")
        git(dev, "commit", "-qam", "v5"); git(dev, "push", "-q", "origin", "HEAD:main")
        (user / "mine.txt").write_text("x")
        git(user, "add", "mine.txt"); git(user, "commit", "-qm", "my own change")
        msg = upd.update(user)
        check("a desk with its own commits is not merged into",
              "of your own" in msg, msg)
        git(user, "reset", "-q", "--hard", "HEAD~1")
        (user / ".env").write_text("AUTO_UPDATE=false\n")
        check("AUTO_UPDATE=false turns it off", "off" in upd.update(user), upd.update(user))
        (user / ".env").unlink()
        git(user, "remote", "set-url", "origin", str(tmp / "nowhere.git"))
        msg = upd.update(user)
        check("offline at a venue: it starts the version it has",
              "no connection" in msg and (user / "app.txt").read_text() == "v4\n", msg)
        check("a folder that is not a git checkout is skipped",
              "not a git checkout" in upd.update(tmp), upd.update(tmp))
        real = upd.update

        def boom(*_a):
            raise RuntimeError("disk on fire")
        upd.update = boom
        try:
            check("even a crashing update never stops the desk starting", upd.main() == 0, "")
        finally:
            upd.update = real

        # -- an update re-reads old fixture imports ---------------------------
        db = tmp / "f.db"
        cache = tmp / "cache"
        cache.mkdir()
        gd = cache / "rev1.gdtf"
        with zipfile.ZipFile(gd, "w") as zf:
            zf.writestr("description.xml", (
                '<GDTF DataVersion="1.1"><FixtureType Name="OldSpot" Manufacturer="T">'
                '<DMXModes><DMXMode Name="2ch"><DMXChannels>'
                '<DMXChannel Offset="1" Highlight="4/1"><LogicalChannel Attribute="Shutter1">'
                '<ChannelFunction Name="Shutter" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="2"><LogicalChannel Attribute="Dimmer">'
                '<ChannelFunction Name="Dimmer" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'))
        fixtures.import_file(db, gd)
        with fixtures.db(db) as conn:          # as an older importer left it
            conn.execute("UPDATE modes SET detail = '[]'")
        first = fixtures.refresh_imports(db, [cache])
        check("fixtures from an older importer are re-read on start",
              first["refreshed"] == 1
              and fixtures.role_ranges(db, "T", "OldSpot", "2ch").get("shutter", {}).get("open_from") == 4,
              str(first))
        again = fixtures.refresh_imports(db, [cache])
        check("and only once", again["refreshed"] == 0, str(again))


@suite("A newer Haze is out")
def test_update_check() -> None:
    """A newer Haze: the installed app hears of it (once a day, in the background, never installed by
    itself); 'Not now' hides that version; it can be switched off; a desk run from the code doesn't ask."""
    from app.system import updates
    check("versions compare as numbers", updates.newer("v0.10.0", "0.9.3") and not updates.newer("v0.2.0", "0.2.0")
          and not updates.newer("0.1.9", "0.2"), "")
    rel = {"tag_name": "v0.3.0", "html_url": "https://github.com/x/releases/v0.3.0", "body": "Better strobes",
           "assets": [{"name": "Haze Setup 0.3.0.exe", "browser_download_url": "https://x/Haze.exe"},
                      {"name": "Haze-0.3.0.dmg", "browser_download_url": "https://x/Haze.dmg"}]}
    check("the installer for this computer", updates.pick_asset(rel["assets"], "win32").endswith(".exe")
          and updates.pick_asset(rel["assets"], "darwin").endswith(".dmg"), "")
    p = updates.parse(rel, "0.2.0")
    check("a newer release is offered, with what's new", p["available"] and p["latest"] == "0.3.0" and p["notes"], str(p))
    check("...a test version (pre-release) isn't", not updates.parse({**rel, "prerelease": True}, "0.2.0")["available"], "")
    old = config.DATA
    env = {k: os.environ.get(k) for k in ("HAZE_VERSION", "HAZE_PACKED")}
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        try:
            os.environ.pop("HAZE_PACKED", None)
            check("a desk run from the code doesn't ask (it updates from git)", not updates.status()["installed"], "")
            os.environ["HAZE_VERSION"], os.environ["HAZE_PACKED"] = "0.2.0", "1"
            import time as _t
            updates._save({**p, "checked": _t.time()})
            s = updates.status()
            check("the installed app shows it", s["installed"] and s["available"] and s["latest"] == "0.3.0" and not s["dismissed"], str(s))
            check("'Not now' hides this version", updates.dismiss()["dismissed"], "")
            check("...switched off, nothing is offered", not updates.set_off(True)["available"] and updates.status()["off"], "")
            updates.set_off(False)
        finally:
            config.DATA = old
            for k, v in env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
    wf = (ROOT / ".github" / "workflows" / "desktop.yml").read_text(encoding="utf-8")
    check("a version tag publishes the installers as a release", 'tags: ["v*"]' in wf and "gh release create" in wf, "")


@suite("Report a problem: the bug bundle and the GitHub link")
def test_bug_report() -> None:
    """Report a problem from the desk: the bug bundle carries the
    light's file, its DMX, what the 3D is told, a picture, the version and
    recent errors, and (ticked) the show; no secret survives in it; the
    GitHub link opens the right form, filled in."""
    print("Report a problem: the bug bundle and the GitHub link")
    import urllib.parse

    from app.system import bugreport
    from app.lights import fixlib
    from app import config as cfg
    from app.engine import core as eng
    key = "sk-selftest-" + "x" * 30
    saved = (cfg.DATA, cfg.LLM_API_KEY)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        cfg.DATA, cfg.LLM_API_KEY = tmp / "data", key
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        done = fixtures.store_parsed(db, fixlib.load("qlc", "Clay_Paky/Clay-Paky-Sharpy-Plus.qxf"),
                                     "qlc:Clay_Paky/Clay-Paky-Sharpy-Plus.qxf")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            h = e.act("add_heads", fixture_id=done["imported"][0]["fixture_id"], qty=1)["heads"][0]
            e.act("rename_head", head=h, name="Sharpy " + key)        # a key typed somewhere it shouldn't be
            e.act("select_heads", heads=[h])
            e.act("set_intensity", level=100)
            bugreport.note_error("/api/console", "boom " + key)
            pre = bugreport.report(e, h, "stays dark", ["dmx", "3d"], True, b"", ["page went wrong"], preview=True)
            names = [f["name"] for f in pre["files"]]
            check("the report carries the light's own file, how the desk read it, its DMX and what the 3D is told",
                  all(n in names for n in ("light/Clay-Paky-Sharpy-Plus.qxf", "light/fixture-as-the-desk-read-it.json",
                                           "light/dmx-channels.json", "light/what-the-3d-is-told.json",
                                           "report.json", "recent-errors.txt", "show.json")), str(names))
            check("a preview saves nothing", not (tmp / "data" / "bug_reports").exists(), "")
            check("never a .env", not any(".env" in n for n in names), "")
            r = bugreport.report(e, h, "Full and it stays dark\nsteps...", ["dmx", "3d"], True, b"\x89PNG fake", ["page went wrong"])
            z = tmp / "data" / "bug_reports" / r["zip"]
            check("saved as one zip in the desk's data folder", z.is_file() and r["zip"].endswith(".zip"), r.get("zip", ""))
            with zipfile.ZipFile(z) as zf:
                blobs = {n: zf.read(n) for n in zf.namelist()}
            check("no secret survives in any file (the AI key was in a light's name and an error)",
                  not any(key.encode() in b for b in blobs.values()) and b"[removed]" in blobs["show.json"], "")
            check("the 3D picture and both kinds of error are in it",
                  blobs.get("3d-view.png") == b"\x89PNG fake" and b"page went wrong" in blobs["recent-errors.txt"]
                  and b"/api/console" in blobs["recent-errors.txt"], "")
            q = urllib.parse.parse_qs(urllib.parse.urlparse(r["url"]).query)
            check("the GitHub link opens 'Problem with a light', filled in",
                  q.get("template") == ["light-bug.yml"] and "brand:Clay Paky" in q["labels"][0]
                  and q["light"][0].startswith("Clay Paky Sharpy Plus") and "The 3D view" in q["area"][0]
                  and q["what"][0].startswith("Full and it stays dark") and r["zip"] in q["files"][0], str(q))
            check("the link stays short enough for a browser", len(r["url"]) < 8000, str(len(r["url"])))
            r2 = bugreport.report(e, None, "the playbacks froze", [], False, b"", [])
            q2 = urllib.parse.parse_qs(urllib.parse.urlparse(r2["url"]).query)
            check("anything else: 'Something else is wrong', and no show when unticked",
                  q2.get("template") == ["bug.yml"] and not any(f["name"] == "show.json" for f in r2["files"]), str(q2))
            check("a saved report comes back by its name, nothing else does",
                  bugreport.read_saved(r["zip"]) == z.read_bytes() and bugreport.read_saved("../../.env") is None
                  and bugreport.read_saved("haze-report-x/../../a.zip") is None, "")
        finally:
            e.shutdown()
            cfg.DATA, cfg.LLM_API_KEY = saved
    fj = (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8")
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    dj = app_src("dialogs.js")
    bj = (ROOT / "web" / "app" / "shell" / "bugreport.js").read_text(encoding="utf-8")
    check("right-click a light (list or 3D) -> Report a problem with this light; Help -> Report a bug",
          "Report a problem with this light" in fj and '"contextmenu"' in fj and "onMenu:" in sp
          and "Report a bug" in dj, "")
    check("the reporter sees the list of files before anything is saved", "preview: true" in bj and "report-files" in bj, "")


@suite("Bug report: never waits on git")
def test_bug_report_never_waits_on_git() -> None:
    """A report that sat at "Saving the report..." for ever (both the list
    and the save waited): the desk's version came from running git, and on
    Windows a slow git under a timeout can keep the request waiting for
    good.  The version is read from .git's own files now, and the dialog
    gives up after 25 s with what to do."""
    print("Bug report: never waits on git")
    import inspect
    from app.system import bugreport
    check("no git program is run", "subprocess" not in inspect.getsource(bugreport))
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        g = root / ".git"
        (g / "refs" / "heads").mkdir(parents=True)
        (g / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
        (g / "refs" / "heads" / "main").write_text("0123456789abcdef\n", encoding="utf-8")
        check("a branch: its commit and name", bugreport._read_version(root) == "0123456 main")
        (g / "refs" / "heads" / "main").unlink()
        (g / "packed-refs").write_text("# pack-refs\nfedcba9876543210 refs/heads/main\n", encoding="utf-8")
        check("a packed branch too", bugreport._read_version(root) == "fedcba9 main")
        (g / "HEAD").write_text("abcdef0123456789\n", encoding="utf-8")
        check("a detached checkout: the commit", bugreport._read_version(root) == "abcdef0")
        check("no .git at all: unknown", bugreport._read_version(root / "nothing") == "unknown")
    js = (ROOT / "web" / "app" / "shell" / "bugreport.js").read_text(encoding="utf-8")
    check("the dialog gives up in time and says what to do", "AbortController" in js and "WAIT_MS" in js)
    check("Save (and Send) can't be pressed twice while it works",
          "saveBtn.disabled = true" in js or "saveBtn.disabled = sendBtn.disabled = true" in js)


@suite("Report relay: reports without a GitHub account")
def test_report_relay() -> None:
    """Bug reports without a GitHub account: with REPORT_RELAY set, the desk
    sends the saved report to the relay (tools/report-relay/), which files
    the issue with its own token and keeps the zip.  The desk: https only, a
    size cap, plain reasons, no secrets.  The relay: the form's fields, safe
    labels, no @mentions, the zip behind the maintainers' key, a rate limit."""
    print("Report relay: send a report with no GitHub account")
    import json as _json
    from http.server import HTTPServer

    from app.system import bugreport
    from app import config as cfg
    from app.engine import core as eng
    seen: dict = {}

    class Relay(BaseHTTPRequestHandler):
        answer = (200, {"issue_url": f"https://github.com/{bugreport.REPO}/issues/77", "number": 77})

        def log_message(self, *a):
            pass

        def do_POST(self):
            seen["body"] = _json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            seen["key"] = self.headers.get("X-Relay-Key")
            code, obj = Relay.answer
            data = _json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
    srv = HTTPServer(("127.0.0.1", 0), Relay)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    saved = (cfg.REPORT_RELAY, cfg.REPORT_RELAY_KEY, cfg.LLM_API_KEY, cfg.DATA)
    key = "AIza" + "q" * 35
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        cfg.DATA = tmp
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            cfg.REPORT_RELAY, cfg.LLM_API_KEY = "", key
            check("no relay set: no Send button (the report is saved and GitHub opens, as before)",
                  bugreport.report(e, None, "x", [], False, b"", [], preview=True).get("relay") is False)
            cfg.REPORT_RELAY = "http://example.com/relay"
            out = bugreport.report(e, None, "the faders stick", [], False, b"", [], send=True)
            check("an http:// relay (not this computer) is refused - the report is still saved",
                  "https" in out.get("send_error", "") and out.get("zip"), str(out))
            cfg.REPORT_RELAY, cfg.REPORT_RELAY_KEY = f"http://127.0.0.1:{srv.server_address[1]}/", "desk-key"
            check("relay set: the window offers Send report", bugreport.report(e, None, "x", [], False, b"", [], preview=True)["relay"])
            out = bugreport.report(e, None, f"the faders stick, my key is {key}", [], True, b"", [], send=True)
            body = seen.get("body") or {}
            check("sent: the relay's issue comes back", out.get("sent", {}).get("number") == 77, str(out))
            check("...on the bug form, its fields filled in, the zip with it",
                  body.get("template") == "bug.yml" and body["fields"].get("what", "").startswith("the faders stick")
                  and body.get("zip_name") == out["zip"] and len(body.get("zip", "")) > 100, str(body)[:200])
            check("...the desk's relay key sent; no secret anywhere in it",
                  seen.get("key") == "desk-key" and key not in _json.dumps(body), "")
            Relay.answer = (429, {"error": "too many reports from here - try again in an hour"})
            out = bugreport.report(e, None, "again", [], False, b"", [], send=True)
            check("the relay says no: its reason, and the report is saved for GitHub",
                  "too many reports" in out.get("send_error", "") and out.get("url", "").startswith("https://github.com/"), str(out))
            Relay.answer = (200, {"issue_url": "https://evil.example/x"})
            out = bugreport.report(e, None, "again", [], False, b"", [], send=True)
            check("an answer that isn't this repo's issue is not shown as sent", "send_error" in out and "sent" not in out, str(out))
            big = tmp / "bug_reports" / "haze-report-big.zip"
            big.write_bytes(b"PK" + b"\0" * (bugreport.RELAY_MAX + 10))
            try:
                bugreport.relay_send(big, None, "x", [])
                capped = False
            except ValueError as exc:
                capped = "The whole show" in str(exc)
            check("a report over the relay's size: says to untick the show", capped)
        finally:
            e.shutdown()
            srv.shutdown()
            cfg.REPORT_RELAY, cfg.REPORT_RELAY_KEY, cfg.LLM_API_KEY, cfg.DATA = saved
    js = (ROOT / "web" / "app" / "shell" / "bugreport.js").read_text(encoding="utf-8")
    check("the report window: Send report when the desk has a relay", "Send report" in js and "send: viaRelay" in js)
    # the relay itself, with a fake GitHub and a fake bucket
    node = shutil.which("node")
    if not node:
        return
    script = r"""
const W = (await import(process.argv[1])).default;
const calls = [];
globalThis.fetch = async (u, o) => { calls.push({ u, o }); return new Response(JSON.stringify({ html_url: "https://github.com/o/r/issues/5", number: 5 }), { status: 201 }); };
const store = new Map();
const env = { REPO: "o/r", GITHUB_TOKEN: "t", DOWNLOAD_KEY: "dk", RELAY_KEY: "rk",
  REPORTS: { put: async (k, v, m) => store.set(k, { v, m }), get: async (k) => store.has(k) ? { body: store.get(k).v, customMetadata: store.get(k).m.customMetadata } : null } };
const zip = Buffer.from("PK\x03\x04hello").toString("base64");
const rep = (extra = {}, head = {}) => new Request("https://relay.example/", { method: "POST",
  headers: { "X-Relay-Key": "rk", "CF-Connecting-IP": "1.2.3.4", ...head },
  body: JSON.stringify({ template: "light-bug.yml", title: "[Light] Acme Beam: dark", labels: ["light-bug", "brand:Acme", "admin", "x\ny"],
    fields: { light: "Acme Beam", what: "dark, cc @everyone" }, zip_name: "haze-report-1-acme.zip", zip, ...extra }) });
const out = {};
let r = await W.fetch(rep(), env);
out.ok = [r.status, await r.json()];
const gh = JSON.parse(calls[0].o.body);
out.gh = { url: calls[0].u, labels: gh.labels, mention: gh.body.includes("@everyone"), link: /\/r\/[0-9a-f-]{36}\)/.test(gh.body), title: gh.title };
const id = [...store.keys()][0].replace(".zip", "");
out.dlNoKey = (await W.fetch(new Request(`https://relay.example/r/${id}`), env)).status;
const dl = await W.fetch(new Request(`https://relay.example/r/${id}?key=dk`), env);
out.dl = [dl.status, dl.headers.get("Content-Disposition")];
out.wrongKey = (await W.fetch(rep({}, { "X-Relay-Key": "nope" }), env)).status;
out.badForm = (await W.fetch(rep({ template: "../evil" }), env)).status;
out.notZip = (await W.fetch(rep({ zip: Buffer.from("hello").toString("base64") }, { "CF-Connecting-IP": "9.9.9.9" }), env)).status;
const codes = [];
for (let i = 0; i < 6; i++) codes.push((await W.fetch(rep({}, { "CF-Connecting-IP": "5.5.5.5" }), env)).status);
out.rate = codes;
console.log(JSON.stringify(out));
"""
    url = (ROOT / "tools" / "report-relay" / "worker.mjs").as_uri()
    r = subprocess.run([node, "--input-type=module", "-e", script, url], capture_output=True, text=True, timeout=30)
    got = _json.loads(r.stdout or "{}") if r.returncode == 0 else {}
    check("the relay runs", r.returncode == 0, r.stderr[-300:])
    if not got:
        return
    check("the relay files the issue and answers with it", got["ok"] == [200, {"issue_url": "https://github.com/o/r/issues/5", "number": 5}], str(got["ok"]))
    check("...on this repo, with the form's labels only (no made-up ones), and no @mention",
          got["gh"]["url"] == "https://api.github.com/repos/o/r/issues" and got["gh"]["labels"] == ["light-bug", "brand:Acme"]
          and not got["gh"]["mention"], str(got["gh"]))
    check("...the zip kept, linked from the issue, downloadable only with the maintainers' key",
          got["gh"]["link"] and got["dlNoKey"] == 403 and got["dl"][0] == 200 and "haze-report-1-acme.zip" in (got["dl"][1] or ""), str(got))
    check("the wrong relay key, an unknown form, a file that isn't a zip: refused",
          got["wrongKey"] == 403 and got["badForm"] == 400 and got["notZip"] == 400, str(got))
    check("at most 6 reports an hour from one address", got["rate"] == [200] * 6, str(got["rate"]))


@suite("Report relay built into installers")
def test_relay_built_in() -> None:
    """Send report on every installed desk: the installer carries the relay's address (the repo's
    REPORT_RELAY variable, built in by the desktop workflow), and a desk's own .env still wins."""
    import sys as _sys
    root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory() as td:
        envf = Path(td) / ".env"

        def relay(extra: dict, dotenv: str = "") -> str:
            envf.write_text(dotenv)
            env = {k: v for k, v in os.environ.items() if not k.startswith(("REPORT_RELAY", "HAZE_REPORT"))}
            env.update(extra, CONSOLE_ENV_FILE=str(envf), CONSOLE_DATA_DIR=td)
            return subprocess.run([_sys.executable, "-c", "from app import config; print(config.REPORT_RELAY)"],
                                  cwd=root, env=env, capture_output=True, text=True).stdout.strip()
        built = {"HAZE_REPORT_RELAY": "https://relay.example.workers.dev"}
        check("an installer built with the relay sends reports through it", relay(built) == built["HAZE_REPORT_RELAY"], "")
        check("...a desk's own .env still wins", relay(built, "REPORT_RELAY=https://mine.example\n") == "https://mine.example", "")
        check("...and without either, no relay (Save report, as before)", relay({}) == "", "")
    wf = (root / ".github" / "workflows" / "desktop.yml").read_text()
    check("both installers take the repo's REPORT_RELAY variable", wf.count("vars.REPORT_RELAY }}") == 2, "")
