"""Output: live / blind, the DMX target, the output thread.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import json
import threading
import time

from app import config
from app.connect import netif
from app.connect.artnet import ArtNetSender
from app.engine.base import (
    DMX_TARGET_MODES,
    USB_KINDS,
    _clamp,
    _truthy,
    clean_dmx_target,
    pick_auto_broadcast,
)
from app.engine.support import SLOTS
from app.connect.sacn import SacnSender
from app.connect.virtualnode import VirtualNode


class OutputMixin:
    # --- output / safety ---------------------------------------------------
    def _a_status(self, **_):
        return {"mode": self.mode, "dry_run": self.dry_run,
                "live": self.live, "patched": len(self.patch),
                "selected": len(self.selected), "blackout": self.blackout,
                "master": self.master, "output": self._output_public(),
                # The lock, so the agent and the API can see it without
                # guessing: an agent that tries to record a cue into a
                # locked desk should say so rather than discovering it by
                # the refusal.
                "lock": self.lock_state,
                "lock_has_password": bool(getattr(self, "_lock_hash", "")),
                "following": [pb["n"] for pb in self.playbacks
                              if pb["follow"]["on"]],
                "active_playbacks": [pb["n"] for pb in self.playbacks
                                     if pb["active"]]}

    def _a_set_output(self, state=None, confirm=False, **_):
        if state is None:
            raise ValueError("state is required")
        want = state in (True, 1, "1", "true", "on", "start")
        if want:
            if not self.dry_run and not confirm:
                raise ValueError("real DMX output needs confirm:true")
            if not self.live:
                self._safe_start_go()
                self._night_start()            # the night's recap starts counting
            self.live = True
            self._start_output()
            return {"live": True, "dry_run": self.dry_run,
                    "summary": "output started" +
                               (" (dry run)" if self.dry_run else " - LIVE")}
        recap = self._night_end() if self.live else None
        if recap:
            recap["fix"] = len(self.fix_later_public())
        self.live = False
        self._stop_output()
        return {"live": False, "recap": recap, "summary": "output stopped"}

    def _a_set_dry_run(self, state=None, confirm=False, **_):
        """Turn dry run on and off WHILE THE DESK IS RUNNING.

        Until this existed the only way out of dry run was to edit .env
        and restart - which is exactly the thing that stops someone
        testing on a real rig, and the reason `dry_run` was still true the
        first time somebody plugged a node in.

        The sender is built ONCE with `dry_run` baked in, so this reaches
        into it rather than rebuilding: replacing the sender mid-show
        would drop the first frame and re-open a socket, and the operator
        would see the rig blink for a reason nobody could name.

        Turning dry run OFF while the output is LIVE needs `confirm`,
        because that is the moment the desk starts driving real fixtures.
        Turning it ON is always allowed - that is the safe direction, and
        it is the one you want in a hurry.
        """
        want = _truthy(state) if state is not None else not self.dry_run
        if not want and self.live and not confirm:
            raise ValueError(
                "turning dry run off while the output is LIVE starts "
                "driving real fixtures — pass confirm:true to do it")
        was = self.dry_run
        self.dry_run = bool(want)
        # The sender holds its own copy, and it is the thing that decides
        # whether a socket is touched at all.
        if self._sender is not None:
            self._sender.dry_run = self.dry_run
        self._log("dry_run", True, None,
                  "dry run on" if self.dry_run else "dry run OFF")
        self._autosave()
        return {"dry_run": self.dry_run, "live": self.live,
                "was": was,
                "summary": ("DRY RUN — frames are built and counted, "
                            "nothing leaves this machine"
                            if self.dry_run else
                            "LIVE — frames are going to the network"
                            + ("" if self.live else
                               " (press Go live… to start sending)"))}

    def _a_blackout(self, state=1, **_):
        if isinstance(state, str):
            self.blackout = state.strip().lower() not in (
                "0", "off", "false", "no", "release")
        else:
            self.blackout = bool(int(state or 0))
        if self.blackout:
            # blackout stops every effect and disarms - but a spark machine's
            # heater stays warm (a blackout is part of a show; Kill FX isn't)
            self._a_fx_kill(heaters=False)
        return {"blackout": self.blackout,
                "summary": "blackout on" if self.blackout else
                           "blackout released"}

    # --- safe start -------------------------------------------------------
    # Going live used to put the whole look on the rig in one frame: forty
    # lights slamming on at full in front of a waiting room, or a moving
    # head swinging lit.  Now the grand master rises from black over a few
    # seconds when the output goes live, and when a show is opened while
    # live.  Only on real output: blind has nobody to dazzle.  Kept for
    # this desk (safety.json, beside the strobe limit).
    SAFE_START_DEFAULT = 3.0

    def _safe_start_load(self) -> float:
        try:
            data = json.loads(self._strobe_cap_file().read_text(encoding="utf-8"))
            v = data.get("safe_start_s")
            return self.SAFE_START_DEFAULT if v is None else max(0.0, min(10.0, float(v)))
        except (OSError, ValueError, TypeError, AttributeError):
            return self.SAFE_START_DEFAULT

    def _safe_start_go(self) -> None:
        if float(self.__dict__.get("safe_start_s") or 0) > 0 and not self.dry_run:
            self.__dict__["_ramp_t0"] = time.monotonic()

    def _master_now(self, now: float | None = None) -> float:
        """The grand master as it goes out: during a safe start, rising."""
        t0 = self.__dict__.get("_ramp_t0")
        if t0 is None:
            return self.master
        now = time.monotonic() if now is None else now
        dur = float(self.__dict__.get("safe_start_s") or 0)
        if dur <= 0 or self.dry_run or now - t0 >= dur:
            self.__dict__["_ramp_t0"] = None
            return self.master
        if now < t0:
            return self.master                 # a frame built for another time
        return self.master * (now - t0) / dur

    def _a_safe_start(self, seconds=None, **_):
        """How long the lights take to fade up from black when the output
        goes live or a show opens while live (0-10 s; 0: off)."""
        if seconds is None:
            return {"safe_start_s": self.safe_start_s}
        s = float(seconds)
        if not 0 <= s <= 10:
            raise ValueError("safe start is 0 to 10 seconds (0: off)")
        self.safe_start_s = s
        self._safety_save(safe_start_s=s)
        return {"safe_start_s": s, "summary": f"going live fades up over {s:g} s" if s
                else "safe start off: going live is instant"}

    def _safety_save(self, **kv) -> None:
        try:
            p = self._strobe_cap_file()
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                if not isinstance(data, dict):
                    data = {}
            except (OSError, ValueError):
                data = {}
            data.update(kv)
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(data), encoding="utf-8")
        except OSError:
            pass

    def _a_master(self, level=None, **_):
        if level is None:
            raise ValueError("level is required (0-100)")
        self.master = _clamp(level, 0, 100)
        return {"master": self.master}

    def _start_output(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        thread = threading.Thread(target=self._run, name="haze-dmx",
                                  daemon=True)
        self._thread = thread
        thread.start()
        dog = self.__dict__.get("_watchdog")
        if dog is None or not dog.is_alive():
            dog = threading.Thread(target=self._watch, name="haze-watchdog", daemon=True)
            self.__dict__["_watchdog"] = dog
            dog.start()

    STALL_S = 3.0          # no frame for this long: the lights have frozen

    def _watch(self) -> None:
        """The freeze watchdog.  The lights stop following the desk when
        the output thread can't send a frame - nearly always because
        something holds the engine's lock and doesn't let go (a network
        call, a file copy, a device that doesn't answer).  After STALL_S
        without a frame it writes down what every thread of the desk was
        doing, and which action held the lock, to data/freeze_reports - the
        one thing that says why - and the status bar says so."""
        logged = False
        while not self._stop.wait(1.0):
            # a fresh look, not just a frame: when the desk stays busy the
            # lights hold their last look (the output never stops), but the
            # desk itself isn't following - that's the freeze worth a report
            last = min(self.__dict__.get("_tick_at") or 0, self.__dict__.get("_fresh_at") or 0) or None
            if last is None:
                continue
            stalled = time.monotonic() - last
            if stalled < self.STALL_S:
                if logged:
                    self.output["last_stall"] = dict(self.output.get("stall") or {}, over=True, at=time.time())
                    self.output.pop("stall", None)
                logged = False
                continue
            if logged:
                self.output["stall"]["seconds"] = round(stalled, 1)
                continue
            logged = True
            try:
                name = self._write_freeze_report(stalled)
            except Exception as exc:                # noqa: BLE001 - the report must never add a fault
                name = f"(no report: {exc})"
            self.output["stall"] = {"seconds": round(stalled, 1), "report": name}

    def _write_freeze_report(self, stalled: float) -> str:
        import sys
        import traceback
        from pathlib import Path
        from app import config as _config
        folder = Path(_config.DATA) / "freeze_reports"
        folder.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y%m%d-%H%M%S")
        acting = self.__dict__.get("_acting")
        lines = [f"The desk was held up: no new look for {stalled:.1f} s ({stamp}) - the lights held their last one.",
                 f"Last action into the engine: {acting[0]!r}, {time.monotonic() - acting[1]:.1f} s ago" if acting else "No action recorded yet.",
                 ""]
        names = {t.ident: t.name for t in threading.enumerate()}
        for ident, frame in sys._current_frames().items():
            lines.append(f"--- thread {names.get(ident, ident)} ---")
            lines.extend(x.rstrip("\n") for x in traceback.format_stack(frame))
            lines.append("")
        path = folder / f"freeze-{stamp}.txt"
        path.write_text("\n".join(lines), encoding="utf-8")
        # keep the last 20 only
        for old in sorted(folder.glob("freeze-*.txt"))[:-20]:
            try:
                old.unlink()
            except OSError:
                pass
        return path.name

    def _stop_output(self) -> None:
        was_running = self._thread is not None and self._thread.is_alive()
        self._stop.set()
        thread = self._thread
        if thread is not None and thread.is_alive() and \
                thread is not threading.current_thread():
            thread.join(timeout=2.0)
        self._thread = None
        self.output["running"] = False
        if was_running:
            self._send_effects_off()

    def _send_effects_off(self) -> None:
        """The last frame before the desk stops sending (Hold to stop, or
        the app closing): every effect OFF - spark heaters and sprays,
        confetti, CO2, flame, fog, lasers.  A node holds the last frame it
        got, so without this a heater kept heating, and a spray, fog or
        laser running at that moment kept going with nobody at the desk.
        The lights keep their last look, as before.  Nothing the operator
        set changes: going live again brings the heaters back on."""
        try:
            self.__dict__["_fx_quiet"] = True
            self._tick_vals = None             # (built fresh: not the last frame's cached look)
            frames = self.build_frames()
            for _ in range(3):
                self._dispatch(frames)
        except Exception:                    # noqa: BLE001 - stopping must never fail
            pass
        finally:
            self.__dict__["_fx_quiet"] = False

    # -- the virtual node: the whole output path with no hardware ----------
    def _a_virtual_node(self, state=None, **_):
        """A virtual Art-Net node inside the desk (loopback), with an RDM
        light for each patched light.  On: the output goes to it; off:
        back to where it went before."""
        node = self.__dict__.get("vnode")
        want = (not (node and node.running)) if state is None else \
            str(state).lower() in ("1", "true", "on", "yes", "start")
        if want:
            prev = self.__dict__.get("_vnode_prev")
            self._vnode_prev = prev if prev is not None else dict(self.dmx_target)
            self._a_set_dmx_target(mode="node", host="127.0.0.1", transport="artnet")
            _t, host, port = self._dmx_resolved()
            if node is None or node.port != port:
                if node is not None:
                    node.stop()
                node = self.vnode = VirtualNode(host, port, config.DMX_NET)
            self._vnode_sync(force=True)
            if not node.start():
                self.dmx_target = clean_dmx_target(self._vnode_prev)
                self._vnode_prev = None
                raise ValueError(node.error)
            return {"virtual_node": True, "host": f"{host}:{port}",
                    "summary": f"virtual node on at {host}:{port}: the output goes to it"}
        if node is not None:
            node.stop()
        prev = self.__dict__.get("_vnode_prev")
        if prev is not None:
            self.dmx_target = clean_dmx_target(prev)
            self._vnode_prev = None
        return {"virtual_node": False, "summary": "virtual node off"}

    def _vnode_sync(self, force: bool = False) -> None:
        node = self.__dict__.get("vnode")
        if node is not None and (force or self.__dict__.get("_vnode_rev") != self.patch_rev):
            node.set_lights([h for h in self.patch if self._head_class(h) == "light"] or self.patch)
            self._vnode_rev = self.patch_rev

    def vnode_status(self, universe: int | None = None) -> dict:
        """What the virtual node has been sent (and one universe's bytes)."""
        with self.lock:
            node = self.__dict__.get("vnode")
            if node is None:
                return {"running": False}
            self._vnode_sync()
        return node.status(universe)

    def shutdown(self) -> None:
        """Process exit: stop the threads, optionally send blackout."""
        back = bool(self.__dict__.get("coming_back"))      # (it starts again at once, on the same cue)
        if back:
            self._running_at = 0.0
            self._running_save()
        if self.live:
            self._night_end()                  # the night is kept even if the app just closes
        self.live = False
        if self.__dict__.get("vnode") is not None:
            self.vnode.stop()
        self._prodj_stop()
        self._link_stop()
        self._ap_shutdown()
        ev = self.__dict__.get("_clock_stop")
        if ev:
            ev.set()                        # the schedule's clock stops
        op = self.__dict__.get("ai_operator")
        if op:
            op["on"] = False                # the AI operator's loop ends
        ev = self.__dict__.get("_op_stop_ev")
        if ev:
            ev.set()
        self._osc_stop()
        self._hue_stop()
        self._video_stop_all()
        self._standby_stop_thread()
        try:
            self._autosave(force=True)     # never lose the last edit
        except Exception:
            pass
        self._stop_output()
        if back:
            self._running_on = False           # (kept as it is, for the desk that starts now)
        else:
            self._running_drop()           # closed on purpose: nothing to carry on with
        self._stop_follow_thread()
        self.tl["playing"] = False
        self._tl_stop.set()
        self._stop_writer()               # flush any queued autosave
        if config.DMX_BLACKOUT_ON_EXIT and not self.dry_run and not back:
            try:
                sender = self._get_sender()
                black = {u: bytearray(SLOTS) for u in self._universes()}
                for universe, buf in black.items():
                    for _ in range(3):
                        sender.send(universe, buf)
            except Exception:
                pass
        if self._sender is not None:
            self._sender.close()

    def _get_sender(self) -> ArtNetSender | SacnSender:
        """Lazy sender for the configured transport (Art-Net or sACN).

        Both classes expose the same interface (send/stats/close/dry_run
        and the frame counters), so patch, merge, FX and frame logic
        never change with the wire protocol - only _dispatch's socket
        target does.
        """
        if self._sender is not None and self._sender_fixed:
            return self._sender
        transport, host, port = self._dmx_resolved()
        cur = self._sender
        routes = {int(k): v for k, v in (self.dmx_target.get("routes") or {}).items()} if transport not in USB_KINDS else {}
        pri = self.dmx_target.get("priority", config.SACN_PRIORITY)
        if cur is not None and (getattr(cur, "transport", "artnet"), cur.host,
                                cur.port) == (transport, host, port) and getattr(cur, "priority", pri) == pri:
            cur.routes = routes
            return cur
        # The target changed (Connect -> Output, a loaded show, a cable plugged in
        # under auto): swap senders between two frames, no restart.
        if transport == "usbpro":
            from app.connect.usbdmx import UsbProSender
            new = UsbProSender(host, self.dry_run)
        elif transport == "opendmx":
            from app.connect.usbdmx import OpenDmxSender
            new = OpenDmxSender(host, self.dry_run)
        elif transport == "sacn":
            new = SacnSender(host, port, config.DMX_NET, self.dry_run,
                             priority=self.dmx_target.get("priority", config.SACN_PRIORITY),
                             source_name=config.SACN_SOURCE_NAME,
                             cid=config.SACN_CID or None,
                             sync_universe=config.SACN_SYNC_UNIVERSE)
        else:
            new = ArtNetSender(host, port, config.DMX_NET, self.dry_run)
        new.routes = routes
        self._sender = new
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        return new

    # -- where the DMX goes ----------------------------------------------
    AUTO_HOST_TTL = 10.0

    def _dmx_resolved(self) -> tuple[str, str, int]:
        """(transport, host, port) the output should use right now.

        Cheap enough for the output thread: the only slow part, asking the
        OS for its adapters, runs on a helper thread and is cached.
        """
        t = self.dmx_target
        if t.get("mode") == "usb":
            return t.get("transport") or "usbpro", t["host"], 0
        transport = t.get("transport") or config.DMX_TRANSPORT
        if transport == config.DMX_TRANSPORT:
            port = config.DMX_PORT
        else:
            port = 5568 if transport == "sacn" else 6454
        mode = t.get("mode") or "auto"
        if mode in ("node", "broadcast") and t.get("host"):
            return transport, t["host"], port
        if transport == "sacn":
            if transport == config.DMX_TRANSPORT and not config.DMX_HOST_IS_DEFAULT:
                return transport, config.DMX_HOST, port
            return transport, "multicast", port
        if (mode == "auto" and config.DMX_TRANSPORT == "artnet"
                and not config.DMX_HOST_IS_DEFAULT):
            return transport, config.DMX_HOST, port     # .env wins in auto
        return transport, self._auto_broadcast(), port

    def _auto_broadcast(self) -> str:
        now = time.monotonic()
        if now - self._auto_host_at > self.AUTO_HOST_TTL and not self._auto_host_busy:
            self._auto_host_busy = True
            threading.Thread(target=self._refresh_auto_host, daemon=True,
                             name="haze-netif").start()
        if self._auto_host:
            return self._auto_host
        host = config.DMX_HOST if config.DMX_TRANSPORT == "artnet" else ""
        return host if host and host != "multicast" else "255.255.255.255"

    def _refresh_auto_host(self, ifaces: list[dict] | None = None) -> None:
        try:
            if ifaces is None:
                ifaces = netif.interfaces()
            self._auto_host = pick_auto_broadcast(ifaces)
        except Exception:
            pass
        finally:
            self._auto_host_at = time.monotonic()
            self._auto_host_busy = False

    def _a_set_dmx_target(self, mode=None, host=None, transport=None, routes=None, priority=None, **_):
        """Where the DMX goes at this venue.  mode: auto (the adapters'
        broadcast), node (one node's IP, unicast) or broadcast (a
        broadcast address you give).  Saved with the show."""
        import ipaddress
        cur = dict(self.dmx_target)
        if mode is not None:
            cur["mode"] = str(mode).lower()
        if host is not None:
            cur["host"] = str(host).strip()
        if transport is not None:
            cur["transport"] = str(transport).lower()
        if routes is not None:
            from app.engine.base import clean_routes
            given = routes if isinstance(routes, dict) else {}
            kept = clean_routes(given)
            if len(kept) != len([k for k, v in given.items() if str(v).strip()]):
                raise ValueError("each universe goes to an IP address like 2.0.0.12 (universe 1 to 4096)")
            cur["routes"] = kept
        if priority is not None:
            if priority == "":
                cur.pop("priority", None)
            else:
                try:
                    p = int(priority)
                except (TypeError, ValueError):
                    raise ValueError("sACN priority is 0 to 200") from None
                if not 0 <= p <= 200:
                    raise ValueError("sACN priority is 0 to 200")
                cur["priority"] = p
        if cur["mode"] not in DMX_TARGET_MODES:
            raise ValueError("mode is auto, node, broadcast or usb")
        if cur["mode"] == "usb":
            # a USB DMX interface on a serial port: Enttec DMX USB Pro and
            # compatible (usbpro), or a cheap Open DMX / FTDI box (opendmx)
            from app.connect import usbdmx
            if not usbdmx.valid_port(cur["host"]):
                raise ValueError("give the USB interface's port, e.g. COM3 or /dev/ttyUSB0")
            if cur.get("transport") not in USB_KINDS:
                cur["transport"] = "usbpro"
            self.dmx_target = clean_dmx_target(cur)
            kind = "Open DMX box" if self.dmx_target["transport"] == "opendmx" else "USB interface"
            return {"target": dict(self.dmx_target),
                    "resolved": {"transport": self.dmx_target["transport"], "host": cur["host"], "port": 0},
                    "summary": f"DMX goes to the {kind} on {cur['host']} (universe 1)"}
        if cur["transport"] in USB_KINDS:
            cur["transport"] = ""
        if cur["transport"] not in ("", "artnet", "sacn"):
            raise ValueError("transport is artnet or sacn")
        if cur["mode"] != "auto":
            h = cur["host"]
            if not h:
                raise ValueError("give the node's IP address, e.g. 2.0.0.10")
            if not (h == "multicast" and cur["transport"] == "sacn"):
                try:
                    ip = ipaddress.IPv4Address(h)
                except ValueError:
                    raise ValueError(f"{h!r} is not an IP address like 2.0.0.10")
                if ip.is_loopback and cur["mode"] == "broadcast":
                    raise ValueError("a broadcast address cannot be loopback")
                if ip.is_multicast or ip.is_unspecified:
                    raise ValueError(f"{h} cannot receive DMX")
        self.dmx_target = clean_dmx_target(cur)
        transport, host_, port = self._dmx_resolved()
        what = {"auto": "the lighting network", "node": "one node", "broadcast": "every node on a network"}[
            self.dmx_target["mode"]]
        said = {"artnet": "Art-Net", "sacn": "sACN"}.get(transport, transport)
        return {"target": dict(self.dmx_target),
                "resolved": {"transport": transport, "host": host_, "port": port},
                "summary": f"DMX goes to {what}: {host_} ({said})"}

    def network_info(self) -> dict:
        """The adapters, the output target and whether it can be reached
        (the Connect -> Output page).  Runs the OS query: not for the
        output thread."""
        ifaces = netif.interfaces()
        self._refresh_auto_host(ifaces)
        with self.lock:
            target = dict(self.dmx_target)
            transport, host, port = self._dmx_resolved()
        verdict = None
        from app.connect import usbdmx
        if transport in USB_KINDS:
            ports = usbdmx.list_ports()
            verdict = {"ok": host in ports, "via": None, "suggest": None,
                       "message": "the USB interface is plugged in" if host in ports else
                       f"no {host} on this computer - plug the interface in, or pick its port"}
        elif host and host not in ("multicast", "255.255.255.255"):
            if target["mode"] == "node" or not host.endswith(".255"):
                verdict = netif.check(host, ifaces)
            else:
                verdict = {"ok": any(netif.broadcast_for(i["ip"], i.get("mask")) == host
                                     for i in ifaces), "via": None, "suggest": None}
                verdict["message"] = ("an adapter is on that network" if verdict["ok"] else
                                      f"this computer isn't on the network {host} belongs to")
        return {"interfaces": [dict(i, broadcast=netif.broadcast_for(i["ip"], i.get("mask")))
                               for i in ifaces],
                "target": target,
                "resolved": {"transport": transport, "host": host, "port": port},
                "env_host": None if config.DMX_HOST_IS_DEFAULT else config.DMX_HOST,
                "usb_ports": usbdmx.list_ports(),
                "check": verdict}

    def _run(self) -> None:
        """Output thread: one frame per tick, deadline scheduled."""
        period = 1.0 / float(config.DMX_HZ)
        period_ema_ms = period * 1000.0
        target = time.monotonic()
        previous = None
        self.output["running"] = True
        try:
            while not self._stop.is_set():
                now = time.monotonic()
                if now < target:
                    self._stop.wait(min(0.004, target - now))
                    continue
                try:
                    # the lights never wait for a busy desk: when something
                    # long holds the lock (the AI building a show, a check of
                    # every beam), the last frame goes out again - the rig
                    # holds its look, the nodes keep their signal - and the
                    # new frames follow the moment the desk is free (the
                    # job itself is never shown half-done)
                    got = self.lock.acquire(timeout=max(0.005, period * 0.75))
                    if got:
                        try:
                            frames = self.build_frames()
                        finally:
                            self.lock.release()
                        self.__dict__["_last_frames"] = frames
                        self.__dict__["_fresh_at"] = time.monotonic()
                    else:
                        frames = self.__dict__.get("_last_frames") or {}
                        self.output["held_frames"] = self.output.get("held_frames", 0) + 1
                        self.output["held_at"] = time.monotonic()
                    self._dispatch(frames)
                    # the screens' 3D look, right after the frame is out: the
                    # next tick is a whole period away, so screens never make
                    # the DMX wait for the lock (only while someone watches)
                    if got and time.monotonic() - self._look_wanted < 1.0:
                        rev = self.act_rev
                        self._look_cache = (time.monotonic(),
                                            json.dumps(self.look_rows(), separators=(",", ":")), rev)
                except Exception as exc:            # never die silently
                    self.output["errors"] += 1
                    self.output["last_error"] = str(exc)
                    self.output["last_error_at"] = time.monotonic()
                done = time.monotonic()
                if previous is not None:
                    inst_ms = (done - previous) * 1000
                    self.output["last_tick_age_ms"] = round(inst_ms, 1)
                    self._gaps.append(inst_ms)
                    # smooth the PERIOD, then invert: averaging rates biases
                    # high whenever jitter makes some ticks short
                    period_ema_ms = period_ema_ms * 0.85 + inst_ms * 0.15
                    self.output["hz"] = round(1000.0 / period_ema_ms, 1)
                self.output["drift_ms"] = round(
                    max(0.0, done - target) * 1000, 1)
                previous = done
                self.__dict__["_tick_at"] = done            # (the watchdog reads it)
                target += period
                if target < done - period:
                    target = done           # fell behind: resync, no burst
        finally:
            self.output["running"] = False

    def _dispatch(self, frames: dict) -> None:
        sender = self._get_sender()
        for universe, buf in frames.items():
            if sender.dry_run:
                self.output["simulated_frames"] += 1
                continue
            if sender.send(universe, buf):
                self.output["frames_sent"] += 1
            else:
                self.output["errors"] += 1
                self.output["last_error"] = sender.last_error
                self.output["last_error_at"] = time.monotonic()
        if frames and config.DMX_SYNC and not sender.dry_run:
            sync = getattr(sender, "sync", None)
            if sync is not None:
                sync(len(frames))
