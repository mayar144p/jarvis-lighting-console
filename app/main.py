"""Starts Haze: the desk, what is plugged in, and the server the screens talk to.
(The requests themselves: app/server/.)  Python's standard library only.

Run:  python app/main.py   (or run-desktop.bat / run-desktop.sh for the app)
Then: http://localhost:8787
"""
from __future__ import annotations

import os
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

# Works both as `python app/main.py` and `python -m app.main`.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.connect import dmxin, midi  # noqa: E402
from app import config  # noqa: E402
from app.ai import localai  # noqa: E402
from app.lights import fixtures, profiles  # noqa: E402
from app.engine import core as engine_mod  # noqa: E402
from app.server.handler import Handler  # noqa: E402


def main() -> None:
    # Seeding generic profiles is opt-in (FIXTURE_SEED_BUILTINS): a guessed
    # channel map can mis-address a real light.
    if config.FIXTURE_SEED_BUILTINS:
        fixtures.seed_generics(config.DB_PATH)
        profiles.install(config.DB_PATH)    # data-driven fixture definitions
    # After an update: re-read installed GDTF files if the importer learned
    # something new, so nobody has to download their fixtures again.
    try:
        done = fixtures.refresh_imports(config.DB_PATH,
                                        [config.GDTF_SHARE_CACHE, config.INBOX])
        if done["refreshed"]:
            print(f"* fixtures: re-read {done['refreshed']} profile(s) with the new importer")
        for err in done["errors"]:
            print(f"* fixtures: {err}")
    except Exception as exc:                # noqa: BLE001 - never block boot
        print(f"* fixtures: refresh skipped ({exc})")
    engine_mod.ENGINE = engine_mod.Engine(
        db_path=config.DB_PATH, dry_run=config.CONSOLE_DRY_RUN,
        autosave_path=(config.DATA / "autosave.json")
        if config.CONSOLE_AUTOSAVE else None,
        restore=config.CONSOLE_AUTORESTORE)
    # the restored rig picks up anything the channel naming learned since
    # (a role that was wrong before an update is right after it)
    try:
        engine_mod.ENGINE.remap_heads()
    except Exception as exc:                # noqa: BLE001 - never block boot
        print(f"* fixtures: re-map skipped ({exc})")
    # M6 peripherals: both degrade to a status entry when unavailable,
    # so a missing MIDI device or a busy UDP port never blocks boot.
    if config.DMX_INPUT:
        dmxin.start_from_config(config)
    midi.start_from_config(engine_mod.ENGINE, config)
    engine_mod.ENGINE.ensure_venue("club")      # a fresh desk opens in a club
    # the desktop app starts Haze again after it stopped by itself: what
    # played, plays on (app/engine/standby.py)
    try:
        if engine_mod.ENGINE.running_start(os.environ.get("HAZE_AGAIN", "")):
            print("* carried on where Haze stopped")
    except Exception as exc:                # noqa: BLE001 - never block boot
        print(f"* couldn't carry on: {exc}")
    # the installer's "Include the offline AI" tick: the model downloads now,
    # in the background (Settings -> AI shows its progress)
    try:
        said = localai.auto_download(live=bool(engine_mod.ENGINE.live))
        if said:
            print(f"* offline AI: {said}")
    except Exception as exc:                # noqa: BLE001 - never block boot
        print(f"* offline AI: skipped ({exc})")

    try:
        # (three windows and a few phones all load at once when the desk starts
        # again: Python's own queue of 5 waiting connections drops some)
        ThreadingHTTPServer.request_queue_size = 128
        server = ThreadingHTTPServer((config.HOST, config.PORT), Handler)
    except OSError as exc:
        print(f"* Cannot open port {config.PORT}: {exc}")
        print(f"  Is another {config.APP_NAME} already running? Close it (or change PORT in .env) and retry.")
        sys.exit(1)
    server.daemon_threads = True
    if config.requires_token():
        if not config.CONSOLE_TOKEN:
            print(f"* WARNING: bound to {config.HOST} (all interfaces) with no "
                  f"CONSOLE_TOKEN -")
            print("  /api/console can put real DMX on the wire, so anyone on "
                  "this network")
            print("  can drive the rig.  Set CONSOLE_TOKEN in .env, or bind "
                  "to 127.0.0.1.")
        else:
            print(f"* control API token required (CONSOLE_TOKEN set, "
                  f"{config.HOST} is not loopback)")
            # the desk's own name on the network (haze.local): one home-screen
            # icon on a phone finds it at any venue (app/connect/mdns.py)
            from app.connect import mdns
            if mdns.enabled():
                got = mdns.start()
                print(f"* on the network as {got}" if got else f"* no network name: {mdns.error()}")
    dmx_mode = "ARMED" if not config.CONSOLE_DRY_RUN else "DRY RUN"
    brain = f"LLM {config.LLM_MODEL}" if config.LLM_API_KEY else "OFFLINE (no LLM key)"
    print(f"* {config.APP_NAME} -> http://{config.HOST}:{config.PORT}")
    print(f"* fixtures: {fixtures.count(config.DB_PATH)} | brain: {brain}")
    print(f"* console: {config.DMX_TRANSPORT} {config.DMX_HOST}:{config.DMX_PORT} "
          f"@ {config.DMX_HZ} Hz [{dmx_mode}]")
    if config.DMX_INPUT:
        dmx_status = dmxin.snapshot()
        dmx_err = dmx_status.get("errors") or {}
        print("* dmx input: art-net udp/"
              f"{config.DMX_INPUT_ARTNET_PORT} + sacn udp/"
              f"{config.DMX_INPUT_SACN_PORT} -> "
              + ("; ".join(f"{k}: {v}" for k, v in dmx_err.items())
                 or "listening"))
    midi_info = midi.status()
    if midi_info.get("enabled"):
        print("* midi: " + (f"open ({midi_info.get('device')})"
                            if midi_info.get("open")
                            else (midi_info.get("error") or "idle")))
    if os.environ.get("HAZE_DESKTOP") == "1":
        # started by the desktop app: when it closes (or crashes) its end of
        # our stdin closes, and the desk shuts down cleanly - the show saved,
        # the outputs stopped - instead of being killed mid-write
        def _parent_gone() -> None:
            try:
                while said := sys.stdin.buffer.read(1):
                    # "r": it starts again at once (letting others in, a new
                    # code): what plays is kept, and the lights hold it
                    if said == b"r":
                        engine_mod.ENGINE.coming_back = True
            except (OSError, ValueError):
                pass
            server.shutdown()
        threading.Thread(target=_parent_gone, name="desktop-parent", daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n* bye")
    finally:
        midi.stop()                    # join the reader thread first
        dmxin.stop()                   # then the input listener threads
        if engine_mod.ENGINE is not None:
            engine_mod.ENGINE.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
