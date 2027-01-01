"""The fixture database: every light the desk knows, its modes and channels, and
what the operator has taught it about one (names, ranges, speed, brightness).

Lights come from GDTF files (app/lights/gdtf.py), the built-in libraries
(fixlib.py), a manual, or by hand.  Everything is kept in one SQLite file.
"""
from __future__ import annotations

import json
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from app.lights.gdtf import parse_gdtf
from app.engine.support import ROLES, channel_role  # noqa: F401  (re-exported)


SCHEMA = """
CREATE TABLE IF NOT EXISTS fixtures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    manufacturer TEXT NOT NULL,
    model TEXT NOT NULL,
    source TEXT DEFAULT '',
    imported_at TEXT DEFAULT '',
    UNIQUE(manufacturer, model, source)
);
CREATE TABLE IF NOT EXISTS modes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fixture_id INTEGER NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    channel_count INTEGER NOT NULL DEFAULT 0,
    channels TEXT NOT NULL DEFAULT '[]',
    -- Per-channel RANGES, one row per channel slot: the DMX end and the
    -- physical end.  Added after the fact: the GDTF importer used to
    -- compile every profile down to a bare list of channel NAMES, so a
    -- light's real travel was thrown away and pan could only be set as an
    -- abstract 0-255.  A Chauvet Intimidator's 14-channel mode says tilt
    -- is -117..+117 degrees, which is 234 of travel and NOT the 270 the
    -- visualiser assumed - so this is not a nicety, it is a correction.
    detail TEXT NOT NULL DEFAULT '[]'
);
"""

# Bump when parse_gdtf learns something new from a file (3: shutter open
# values and colour/gobo wheel slots; 4: strobe ranges and the direction
# of the pan/tilt speed channel, for the visualiser; 5: special effects and
# lasers get their own safe roles; 6: a beam bar's diodes get a beam each,
# and channels no longer collapse onto one role; 7: a light's unnamed
# channels get their own controls - aux1..aux24; 8: also for fixtures whose
# file is gone, upgraded in the database; 9: an SFX machine's GO / trigger
# channel is its fire output, and "Preset" is not a reset channel; 10: a
# "Shutter, strobe, reset" channel is the shutter, not maintenance; 13: a
# QLC+ strobe range is known by its tag too - a Sharpy's "Stobe (slow to
# fast)" and "Pulsation" strobed on the desk but looked steady in 3D; 14: a
# "Lime" / "Mint" emitter is a colour, not an aux channel - an ETC Source
# Four LED's Locate was magenta).  On start, fixtures imported by an
# older parser are re-read from their .gdtf files (refresh_imports), so an
# update reaches the lights you already have without downloading again.
PARSER_VERSION = 15

# Columns added after the first release.  `connect` adds them to an
# existing database, so an old fixtures.db is upgraded in place rather than
# needing a rebuild - the operator's library is real work, not a cache.
MIGRATIONS = (("modes", "detail", "TEXT NOT NULL DEFAULT '[]'"),)


# --------------------------------------------------------------------------
# database
# --------------------------------------------------------------------------

def fixlib_old() -> str:
    """The built-in library's key before the desk was called Haze."""
    from app.lights import fixlib
    return fixlib.OLD_SRC


def connect(db_path: Path) -> sqlite3.Connection:
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    # SQLite disables foreign keys PER CONNECTION and the default is
    # off, so the schema's `ON DELETE CASCADE` was declared and never
    # enforced: deleting a profile left its modes orphaned in the
    # table forever, invisible to every query that joins from fixtures.
    # Measured, not assumed - `PRAGMA foreign_keys` returned 0, and a
    # deleted fixture's mode was still there after a commit.
    #
    # It has to be set on EVERY connection, which is why it lives in
    # this one factory rather than at import time.  A pragma set once
    # would silently stop applying the moment a second connection
    # opened - and this module opens one per operation by design, so it
    # would stop applying immediately.
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    _migrate(conn)
    return conn


def _migrate(conn: sqlite3.Connection) -> None:
    """Add columns that post-date the first schema, in place.

    `CREATE TABLE IF NOT EXISTS` is a no-op on an existing table, so a
    new column has to be added separately or every existing fixtures.db
    would keep the old shape and the new code would fail on a column
    that does not exist.  The operator's library is real work, so it is
    upgraded rather than rebuilt.
    """
    for table, column, decl in MIGRATIONS:
        have = {r["name"] for r in conn.execute(
            f"PRAGMA table_info({table})").fetchall()}
        if column not in have:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")
            conn.commit()


@contextmanager
def db(db_path: Path):
    """Open + commit + close (closing matters on Windows file locks).

    Every commit invalidates the read caches, so a caller that caches
    search()/get() results (the engine's _FIXTURE_CACHE) can never serve
    a definition that has just been replaced by an import.
    """
    conn = connect(db_path)
    changed = False
    try:
        yield conn
        conn.commit()
    finally:
        # only a write invalidates: a pure read (the 40 Hz tick reads
        # ranges and overrides) must not drop every cache it just filled
        changed = conn.total_changes > 0
        conn.close()
        if changed:
            invalidate_cache()


# --------------------------------------------------------------------------
# read cache invalidation
# --------------------------------------------------------------------------
# Callbacks registered by modules that memoise lookups.  Kept as callbacks
# rather than a direct import so fixtures.py stays free of app imports
# (and so an engine -> fixtures -> engine cycle is impossible).
_CACHE_LISTENERS: list = []


def on_cache_clear(callback) -> None:
    """Register a callback to run whenever the fixture DB is written."""
    if callback not in _CACHE_LISTENERS:
        _CACHE_LISTENERS.append(callback)


def invalidate_cache() -> None:
    """Drop every cached lookup. Called after each write transaction."""
    for callback in list(_CACHE_LISTENERS):
        try:
            callback()
        except Exception:                 # noqa: BLE001 - a bad listener
            pass                          # must never break a write


def seed_generics(db_path: Path) -> int:
    """A few built-in generic profiles so the demo works before any import."""
    generics = [
        ("Generic", "LED PAR 4ch", [("4ch RGBW", ["Dimmer", "Red", "Green", "Blue"])]),
        ("Generic", "LED PAR 8ch", [("8ch RGBWA+UV", ["Dimmer", "Red", "Green", "Blue",
                                                      "White", "Amber", "UV", "Speed"])]),
        ("Generic", "Moving Head Spot 16ch",
         [("16ch Advanced", ["Dimmer", "Shutter", "Red", "Green", "Blue", "White",
                             "Pan", "Tilt", "Pan/Tilt Speed", "Gobo 1", "Gobo 1 Rotate",
                             "Prism", "Frost", "Focus", "Dimmer Speed", "Reset"])]),
        ("Generic", "RGBW Bar 12ch",
         [("12ch Zone", ["Zone 1 Dimmer", "Zone 1 Red", "Zone 1 Green", "Zone 1 Blue",
                         "Zone 2 Dimmer", "Zone 2 Red", "Zone 2 Green", "Zone 2 Blue",
                         "Zone 3 Dimmer", "Zone 3 Red", "Zone 3 Green", "Zone 3 Blue"])]),
        # LED panels and pixel bars: a colour cell per pixel, to draw on and
        # run patterns over (a panel's cells are a grid: pixels.grid_of)
        ("Generic", "LED Matrix 5x5 RGB",
         [("75ch Pixel", [f"Zone {i} {c}" for i in range(1, 26) for c in ("Red", "Green", "Blue")])]),
        ("Generic", "LED Matrix 6x6 RGB",
         [("108ch Pixel", [f"Zone {i} {c}" for i in range(1, 37) for c in ("Red", "Green", "Blue")])]),
        ("Generic", "Pixel Bar 16 RGB",
         [("48ch Pixel", [f"Zone {i} {c}" for i in range(1, 17) for c in ("Red", "Green", "Blue")])]),
    ]
    added = 0
    with db(db_path) as conn:
        for manufacturer, model, modes in generics:
            cur = conn.execute(
                "INSERT OR IGNORE INTO fixtures (manufacturer, model, source, imported_at)"
                " VALUES (?,?,?,?)",
                (manufacturer, model, "built-in", datetime.now(timezone.utc).isoformat()))
            if cur.rowcount == 0:
                continue
            fid = cur.lastrowid
            for name, channels in modes:
                conn.execute(
                    "INSERT INTO modes (fixture_id, name, channel_count, channels) VALUES (?,?,?,?)",
                    (fid, name, len(channels), json.dumps(channels)))
            added += 1
    return added


def search(db_path: Path, query: str, limit: int = 8, fuzzy: bool = False) -> list[dict]:
    """Installed fixtures matching `query`.  `fuzzy` (the Add dialog) also
    forgives typos, short brand names and extra words; the engine's own
    lookups stay strict so a loose match never patches the wrong light."""
    query = (query or "").strip().lower()
    with db(db_path) as conn:
        if query:
            like = f"%{query}%"
            rows = conn.execute(
                "SELECT * FROM fixtures WHERE lower(manufacturer || ' ' || model) LIKE ?"
                " ORDER BY manufacturer, model LIMIT ?", (like, limit)).fetchall()
            if not rows:  # fall back to word-by-word matching
                words = [w for w in query.split() if w]
                rows = conn.execute(
                    "SELECT * FROM fixtures ORDER BY manufacturer, model").fetchall()
                if fuzzy:
                    from app.lights import searchmatch
                    scored = [(searchmatch.score(query, r["manufacturer"], r["model"]), i, r)
                              for i, r in enumerate(rows)]
                    rows = [r for s, _, r in sorted((t for t in scored if t[0] is not None),
                                                    key=lambda t: (t[0], t[1]))][:limit]
                else:
                    rows = [r for r in rows
                            if all(w in (r["manufacturer"] + " " + r["model"]).lower() for w in words)][:limit]
        else:
            rows = conn.execute(
                "SELECT * FROM fixtures ORDER BY manufacturer, model LIMIT ?", (limit,)).fetchall()
        return [_with_modes(conn, r) for r in rows]


def get(db_path: Path, fixture_id: int) -> dict | None:
    with db(db_path) as conn:
        row = conn.execute("SELECT * FROM fixtures WHERE id = ?", (fixture_id,)).fetchone()
        return _with_modes(conn, row) if row else None


def delete(db_path: Path, fixture_id: int) -> dict | None:
    """Remove one installed fixture (and its modes) - e.g. a bad read of a
    manual.  Heads already patched keep their channel map until re-added."""
    with db(db_path) as conn:
        row = conn.execute("SELECT * FROM fixtures WHERE id = ?", (int(fixture_id),)).fetchone()
        if row is None:
            return None
        conn.execute("DELETE FROM modes WHERE fixture_id = ?", (int(fixture_id),))
        conn.execute("DELETE FROM fixtures WHERE id = ?", (int(fixture_id),))
        return {"id": int(fixture_id), "manufacturer": row["manufacturer"], "model": row["model"]}


def count(db_path: Path) -> int:
    try:
        with db(db_path) as conn:
            return conn.execute("SELECT COUNT(*) FROM fixtures").fetchone()[0]
    except sqlite3.Error:
        return 0


def _with_modes(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    modes = conn.execute(
        "SELECT name, channel_count, channels FROM modes WHERE fixture_id = ?"
        " ORDER BY channel_count, name", (row["id"],)).fetchall()
    return {
        "id": row["id"],
        "manufacturer": row["manufacturer"],
        "model": row["model"],
        "source": row["source"],
        "modes": [
            {"name": m["name"], "channel_count": m["channel_count"],
             "channels": json.loads(m["channels"])}
            for m in modes
        ],
    }


# --------------------------------------------------------------------------
# GDTF parsing
# --------------------------------------------------------------------------


def role_ranges(db_path: Path, manufacturer: str, model: str,
                mode: str) -> dict:
    """{role: {min, max, unit, bits}} for one fixture mode.

    This is what turns "pan = 128" into "pan = 0 degrees" - the value an
    operator is actually thinking in.  The range comes from the fixture's
    own file, so a light whose tilt travels 234 degrees says 234, not the
    270 the visualiser assumed.

    A role's range is taken from its COARSE channel: a 16-bit pair is one
    function over two slots, and the fine half inherits it (the two are the
    same logical value split in two), so asking for a range from the fine
    slot would report half of the travel.
    """
    row = match_model(db_path, model, manufacturer)
    if row is None:
        return {}
    modes = list_modes(db_path, int(row["id"]))
    chosen = None
    if mode:
        for m in modes:
            if (m["name"] or "").strip().lower() == str(mode).strip().lower():
                chosen = m
                break
    if chosen is None and modes:
        chosen = modes[0]
    if chosen is None:
        return {}
    out: dict[str, dict] = {}
    for i, d in enumerate(chosen.get("detail") or []):
        if not isinstance(d, dict):
            continue
        role = d.get("role") or channel_role(
            chosen["channels"][i] if i < len(chosen["channels"]) else "")
        if role in ("raw", "unused", ""):
            continue
        if d.get("coarse") is False and role in out:
            continue                      # the coarse half already spoke
        lo, hi = d.get("phys_from"), d.get("phys_to")
        unit = "raw"
        if lo is not None and hi is not None:
            span = abs(hi - lo)
            if role in ("pan", "tilt") or (
                    abs(span - 360.0) < 0.5 and role in ("pan", "tilt",
                                                          "gobo_rot")):
                # A light's own travel, in the unit the operator thinks in.
                unit = "degree"
            elif span < 2.0:
                # A colour or a gobo wheel is a 0..1 POSITION, not a
                # measurement.  Calling that "0 to 1 degrees" would be
                # worse than saying nothing at all.  A span of exactly
                # zero is not even that - the file declares no range - so
                # it goes back to "raw" rather than pretending.
                unit = "position" if span else "raw"
        # a role on two channels (a laser's "Colour" and "Colour speed"):
        # the last one's details win, but every channel's ranges are kept
        each = (out.get(role) or {}).get("caps_each") or []
        out[role] = {
            "caps_each": each + [d.get("caps") or []],
            "min": lo, "max": hi, "unit": unit,
            "bits": d.get("bits") or 8,
            "wheel": d.get("wheel") or "",
            "open_from": d.get("open_from"),
            "strobe_ranges": d.get("strobe_ranges") or None,
            "strobe_hz": d.get("strobe_hz") or None,
            "fast_first": d.get("fast_first"),
            # special effects: what "fire / armed / on" and "off" are, and
            # how long the device may run in one go
            "on_value": d.get("on_value"), "off_value": d.get("off_value"),
            "fx_kind": d.get("fx_kind"), "max_s": d.get("max_s"),
            "caps": d.get("caps") or None,
            "slots": d.get("slots") or None,
            "name": d.get("name") or None,
            "dmx_from": d.get("dmx_from"), "dmx_to": d.get("dmx_to"),
            "inverted": bool(lo is not None and hi is not None and hi < lo),
        }
    for role, keys in get_overrides(db_path, manufacturer, model, mode).items():
        row = out.setdefault(role, {"min": None, "max": None, "unit": "raw", "bits": 8})
        row.update(keys)
        if "open_from" in keys:
            row["open_user"] = True
    return out


def import_file(db_path: Path, path: Path) -> dict:
    """Parse one fixture file and upsert it into the database: a .gdtf,
    a QLC+ .qxf or an Open Fixture Library .json."""
    path = Path(path)
    if path.suffix.lower() in (".qxf", ".json"):
        from app.lights import fixlib
        return store_parsed(db_path, fixlib.parse_file(path), path.name)
    return store_parsed(db_path, parse_gdtf(path), path.name)


def store_parsed(db_path: Path, parsed: list[dict], source: str) -> dict:
    """Upsert parsed fixtures (the parse_gdtf shape) under `source`.

    Every fixture passes through fixlib.apply_fx on the way in, whatever
    its format: a fog machine's output or a laser's power is never stored
    as a light's dimmer."""
    from app.lights import fixlib
    parsed = [fixlib.apply_aux(fixlib.apply_fx(item)) for item in parsed]
    results = []
    with db(db_path) as conn:
        for item in parsed:
            cur = conn.execute(
                "INSERT OR IGNORE INTO fixtures (manufacturer, model, source, imported_at)"
                " VALUES (?,?,?,?)",
                (item["manufacturer"], item["model"], source,
                 datetime.now(timezone.utc).isoformat()))
            if cur.rowcount == 0:
                row = conn.execute(
                    "SELECT id FROM fixtures WHERE manufacturer = ? AND model = ? AND source = ?",
                    (item["manufacturer"], item["model"], source)).fetchone()
                fid = row["id"] if row else None
                # INSERT OR IGNORE leaves the ORIGINAL timestamp behind, so
                # a profile that was just replaced still claimed the date
                # of the version it superseded.  An import time that lies
                # is worse than none: it is how you decide which of two
                # files to keep.
                if fid is not None:
                    conn.execute(
                        "UPDATE fixtures SET imported_at = ? WHERE id = ?",
                        (datetime.now(timezone.utc).isoformat(), fid))
            else:
                fid = cur.lastrowid
            if fid is None:
                continue
            # `modes` has no unique key, so `INSERT OR REPLACE` on it is a
            # plain INSERT: re-importing a file that is already installed
            # ADDED a second copy of every mode, and the mode dropdown
            # grew a duplicate each time you downloaded a profile you
            # already had.  Worse, the stale copy sorted first, so the
            # fixture kept being served the OLD channel list - the re-import
            # appeared to succeed and change nothing.  Match on the name
            # and replace deliberately.
            for mode in item["modes"]:
                conn.execute(
                    "DELETE FROM modes WHERE fixture_id = ? AND name = ?",
                    (fid, mode["name"]))
                conn.execute(
                    "INSERT INTO modes (fixture_id, name, channel_count, "
                    "channels, detail) VALUES (?,?,?,?,?)",
                    (fid, mode["name"], mode["channel_count"],
                     json.dumps(mode["channels"]),
                     json.dumps(mode.get("detail") or [])))
            # The source file is recorded on the FIXTURE, and the patch
            # sheet reads it, so a profile that came from rev9044.gdtf
            # says so in the export rather than looking hand-made.
            results.append({"fixture_id": fid, "manufacturer": item["manufacturer"],
                            "model": item["model"], "modes": len(item["modes"])})
    return {"file": source, "imported": results}


def reapply_aux(db_path: Path) -> int:
    """Give the channels of fixtures ALREADY in the database their own
    controls (fixlib.apply_aux), without needing the original file - a GDTF
    Share download no longer in the cache, a manual read, a hand-made
    profile.  Effect and laser modes are left alone.  Returns modes changed."""
    from app.lights import fixlib
    changed = 0
    with db(db_path) as conn:
        rows = conn.execute("SELECT id, channels, detail FROM modes").fetchall()
        for r in rows:
            try:
                changed += _reapply_one(conn, r, fixlib)
            except Exception:             # noqa: BLE001 - one odd fixture never
                continue                  # stops the rest from being upgraded
    return changed


def _reapply_one(conn, r, fixlib) -> int:
    """apply_aux on one stored mode; 1 if it changed."""
    try:
        channels = json.loads(r["channels"] or "[]")
        detail = json.loads(r["detail"] or "[]")
    except (TypeError, ValueError):
        return 0
    if not isinstance(channels, list) or not isinstance(detail, list):
        return 0
    if not channels:
        return 0
    if not detail or len(detail) != len(channels) or not all(isinstance(d, dict) for d in detail):
        detail = [{"n": i + 1, "label": c, "name": c, "role": channel_role(c)}
                  for i, c in enumerate(channels)]
    for d, c in zip(detail, channels):
        d.setdefault("role", channel_role(d.get("label") or c))
    if any(str(d.get("role") or "").startswith(("fx_", "laser_")) or d.get("role") == "fog"
           for d in detail):
        return 0                          # an effect / laser: its own roles
    before = json.dumps([channels, detail])
    item = {"fx_kind": "", "modes": [{"channels": list(channels), "detail": detail}]}
    fixlib.apply_aux(item)
    mode = item["modes"][0]
    if json.dumps([mode["channels"], mode["detail"]]) != before:
        conn.execute("UPDATE modes SET channels = ?, detail = ? WHERE id = ?",
                     (json.dumps(mode["channels"]), json.dumps(mode["detail"]), r["id"]))
        return 1
    return 0


def _safe_reapply(db_path: Path) -> int:
    try:
        return reapply_aux(db_path)
    except Exception:                     # noqa: BLE001 - never block boot
        return 0


def refresh_imports(db_path: Path, folders) -> dict:
    """Re-read installed GDTF fixtures when the parser has improved.

    Each fixture remembers its source file name; the file is looked for
    in `folders` (the GDTF Share cache, the inbox).  Patched heads keep
    working because a re-import replaces modes by name.  Cheap when there
    is nothing to do: one read of the stored version.
    """
    with db(db_path) as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
        row = conn.execute("SELECT value FROM meta WHERE key = 'parser_version'").fetchone()
        have = int(row["value"]) if row and str(row["value"]).isdigit() else 0
        if have >= PARSER_VERSION:
            # the stored-data upgrade still runs on every start: it only
            # writes what changes, and one that was cut short (an odd
            # fixture made it stop) finishes next time instead of never
            return {"refreshed": _safe_reapply(db_path), "missing": 0, "errors": []}
        sources = [r["source"] for r in conn.execute(
            "SELECT DISTINCT source FROM fixtures WHERE lower(source) LIKE '%.gdtf'"
            " OR lower(source) LIKE '%.qxf' OR lower(source) LIKE '%.json'"
            " OR source LIKE 'haze:%' OR source LIKE ?", (fixlib_old() + ":%",))]
    refreshed, missing, errors = 0, 0, []
    for name in sources:
        if ":" in name and name.split(":", 1)[0] in ("ofl", "qlc", "haze", fixlib_old()):
            try:                          # a bundled library fixture
                from app.lights import fixlib
                src, key = name.split(":", 1)
                store_parsed(db_path, fixlib.load(src, key), name)
                refreshed += 1
            except Exception as exc:      # noqa: BLE001 - one bad fixture
                errors.append(f"{name}: {exc}")
            continue
        path = next((Path(f) / name for f in folders
                     if f and (Path(f) / name).is_file()), None)
        if path is None:
            missing += 1
            continue
        try:
            import_file(db_path, path)
            refreshed += 1
        except Exception as exc:          # noqa: BLE001 - one bad file
            errors.append(f"{name}: {exc}")
    refreshed += _safe_reapply(db_path)
    with db(db_path) as conn:
        conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('parser_version', ?)",
                     (str(PARSER_VERSION),))
    return {"refreshed": refreshed, "missing": missing, "errors": errors}


def _override_table(conn) -> None:
    conn.execute("CREATE TABLE IF NOT EXISTS channel_overrides (manufacturer TEXT NOT NULL,"
                 " model TEXT NOT NULL, mode TEXT NOT NULL, role TEXT NOT NULL,"
                 " key TEXT NOT NULL, value TEXT, PRIMARY KEY (manufacturer, model, mode, role, key))")


def set_override(db_path: Path, manufacturer: str, model: str, mode: str,
                 role: str, key: str, value) -> None:
    """What the operator found out about a real light (e.g. the value that
    opens its shutter).  Kept apart from the imported detail, so a library
    update or a re-import never throws it away."""
    with db(db_path) as conn:
        _override_table(conn)
        if value is None:
            conn.execute("DELETE FROM channel_overrides WHERE manufacturer=? AND model=? AND mode=?"
                         " AND role=? AND key=?", (manufacturer or "", model or "", mode or "", role, key))
        else:
            conn.execute("INSERT OR REPLACE INTO channel_overrides VALUES (?,?,?,?,?,?)",
                         (manufacturer or "", model or "", mode or "", role, key, json.dumps(value)))


def get_overrides(db_path: Path, manufacturer: str, model: str, mode: str) -> dict:
    """{role: {key: value}} set by the operator for one fixture mode."""
    with db(db_path) as conn:
        _override_table(conn)
        rows = conn.execute("SELECT role, key, value FROM channel_overrides WHERE manufacturer=?"
                            " AND model=? AND mode=?", (manufacturer or "", model or "", mode or "")).fetchall()
    out: dict = {}
    for r in rows:
        try:
            out.setdefault(r["role"], {})[r["key"]] = json.loads(r["value"])
        except (TypeError, ValueError):
            continue
    return out


def _motion_table(conn) -> None:
    conn.execute("CREATE TABLE IF NOT EXISTS motion (manufacturer TEXT NOT NULL,"
                 " model TEXT NOT NULL, pan_s REAL, tilt_s REAL,"
                 " PRIMARY KEY (manufacturer, model))")


def get_motion(db_path: Path, manufacturer: str, model: str) -> dict | None:
    """A fixture model's measured movement: seconds for a full pan and a
    full tilt at top speed (right-click the light -> Movement -> Calibrate movement speed…), or None."""
    with db(db_path) as conn:
        _motion_table(conn)
        row = conn.execute("SELECT pan_s, tilt_s FROM motion WHERE manufacturer = ?"
                           " AND model = ?", (manufacturer or "", model or "")).fetchone()
    return {"pan_s": row["pan_s"], "tilt_s": row["tilt_s"]} if row else None


def set_motion(db_path: Path, manufacturer: str, model: str,
               pan_s: float | None, tilt_s: float | None) -> dict | None:
    """Store (or with both None, forget) a model's measured movement."""
    with db(db_path) as conn:
        _motion_table(conn)
        if pan_s is None and tilt_s is None:
            conn.execute("DELETE FROM motion WHERE manufacturer = ? AND model = ?",
                         (manufacturer or "", model or ""))
            return None
        conn.execute("INSERT OR REPLACE INTO motion (manufacturer, model, pan_s, tilt_s)"
                     " VALUES (?,?,?,?)", (manufacturer or "", model or "", pan_s, tilt_s))
    return {"pan_s": pan_s, "tilt_s": tilt_s}


def _output_table(conn) -> None:
    conn.execute("CREATE TABLE IF NOT EXISTS light_output (manufacturer TEXT NOT NULL,"
                 " model TEXT NOT NULL, lm REAL, beam REAL,"
                 " PRIMARY KEY (manufacturer, model))")


def get_output(db_path: Path, manufacturer: str, model: str) -> dict | None:
    """A fixture model's light output as the operator corrected it for the
    3D: lumens and / or the beam angle (degrees), or None."""
    with db(db_path) as conn:
        _output_table(conn)
        row = conn.execute("SELECT lm, beam FROM light_output WHERE manufacturer = ?"
                           " AND model = ?", (manufacturer or "", model or "")).fetchone()
    return {"lm": row["lm"], "beam": row["beam"]} if row else None


def set_output(db_path: Path, manufacturer: str, model: str,
               lm: float | None, beam: float | None) -> dict | None:
    """Store (or with both None, forget) a model's corrected light output."""
    with db(db_path) as conn:
        _output_table(conn)
        if lm is None and beam is None:
            conn.execute("DELETE FROM light_output WHERE manufacturer = ? AND model = ?",
                         (manufacturer or "", model or ""))
            return None
        conn.execute("INSERT OR REPLACE INTO light_output (manufacturer, model, lm, beam)"
                     " VALUES (?,?,?,?)", (manufacturer or "", model or "", lm, beam))
    return {"lm": lm, "beam": beam}


def list_modes(db_path: Path, fixture_id: int) -> list[dict]:
    """Every mode of one fixture: id, name, footprint, and channel labels.

    This is what the fixture editor draws.  A profile with no modes is a
    stub (a mis-parsed import), so the labels can legitimately be empty -
    which callers must show as "no channels", not as "a fixture with none".
    """
    with db(db_path) as conn:
        rows = conn.execute(
            "SELECT id, name, channel_count, channels, detail FROM modes "
            "WHERE fixture_id = ? ORDER BY id", (int(fixture_id),)).fetchall()
    out = []
    for row in rows:
        try:
            labels = json.loads(row["channels"])
        except (TypeError, ValueError):
            labels = []
        try:
            detail = json.loads(row["detail"] or "[]")
        except (TypeError, ValueError):
            detail = []
        out.append({
            "id": row["id"], "name": row["name"],
            "channel_count": row["channel_count"] or 0,
            "channels": [str(x) for x in labels] if isinstance(labels, list) else [],
            "detail": detail if isinstance(detail, list) else [],
        })
    return out


# The label that produces each role, for the editor's dropdown.  Role is
# DERIVED from the label everywhere in this codebase, so the editor
# rewrites the label rather than inventing a second source of truth - a
# profile that stored roles separately would drift the first time anything
# read it through a different path.
ROLE_LABEL = {
    "dimmer": "Dimmer", "red": "Red", "green": "Green", "blue": "Blue",
    "white": "White", "amber": "Amber", "uv": "UV", "cyan": "Cyan",
    "magenta": "Magenta", "yellow": "Yellow",
    "pan": "Pan", "pan_fine": "Pan fine", "tilt": "Tilt",
    "tilt_fine": "Tilt fine", "speed": "Speed",
    "shutter": "Shutter", "strobe": "Strobe", "wheel": "Color Wheel",
    "gobo": "Gobo 1", "gobo_rot": "Gobo 1 Rotate", "zoom": "Zoom",
    "focus": "Focus", "iris": "Iris", "frost": "Frost", "prism": "Prism",
    "macro": "Macro",
}
# Roles an operator can assign.  `raw` and `unused` are excluded on
# purpose: `raw` is the state being FIXED, and offering it as a choice
# would make "this channel does nothing" a normal, clickable answer
# rather than something you have to mean.
ASSIGNABLE_ROLES = tuple(sorted(
    r for r in ROLES if r not in ("raw", "unused")))


def set_channel_label(db_path: Path, mode_id: int, index: int,
                      label: str) -> dict:
    """Rename one channel of one mode, and report the role it now maps to.

    THE ONLY WAY TO GIVE A `raw` CHANNEL A CONTROL.  A channel whose
    vendor label is not in the role table ("CTO", "Motor Speed", "Custom
    7") carries DMX and responds to the light, but the desk has no control
    for it - and that state was invisible everywhere until the channel
    sheet.  Rewriting the label is the fix, because role is derived from
    the label: one source of truth, and a profile that stored roles
    separately would drift the first time anything read it another way.
    """
    from app.engine.support import channel_role

    text = str(label or "").strip()
    with db(db_path) as conn:
        row = conn.execute("SELECT channels FROM modes WHERE id = ?",
                           (int(mode_id),)).fetchone()
        if row is None:
            raise ValueError(f"no mode {mode_id}")
        try:
            labels = json.loads(row["channels"])
        except (TypeError, ValueError):
            raise ValueError("this mode has no readable channel list") from None
        if not isinstance(labels, list):
            raise ValueError("this mode has no readable channel list")
        i = int(index)
        if not 0 <= i < len(labels):
            raise ValueError(f"channel must be 1..{len(labels)}")
        was_role = channel_role(labels[i])
        labels[i] = text
        conn.execute("UPDATE modes SET channels = ? WHERE id = ?",
                     (json.dumps(labels), int(mode_id)))
    invalidate_cache()
    return {"mode_id": int(mode_id), "channel": i + 1,
            "label": text, "was_role": was_role,
            "role": channel_role(text),
            "summary": (f"channel {i + 1}: {was_role} -> "
                        f"{channel_role(text)} ({text or 'unnamed'})")}


def mode_channels(db_path: Path, manufacturer: str, model: str,
                  mode: str) -> list[str]:
    """The channel LABELS of one fixture mode, in DMX order.

    A patched head stores its `map` - the resolved ROLE per channel - but
    not the vendor's own name for that channel, and the role alone is not
    enough to answer "what is channel 7?" to an operator.  GDTF files and
    the curated library both keep the labels, so read them back here.

    Returns [] when the fixture is unknown, which callers must treat as
    "no labels available" and not as "no channels".
    """
    manufacturer = str(manufacturer or "").strip()
    model = str(model or "").strip()
    mode = str(mode or "").strip()
    if not model:
        return []
    # match_model, not a strict filter: a head records the manufacturer it
    # was PATCHED with, and a superseded profile is stored under a name
    # the Share spells differently.  A strict filter here returned no
    # labels at all, so the channel sheet showed the ROLE ("raw") where
    # the operator needs the vendor's own channel name.
    row = match_model(db_path, model, manufacturer)
    if row is None:
        return []
    with db(db_path) as conn:
        modes = conn.execute(
            "SELECT name, channel_count, channels FROM modes "
            "WHERE fixture_id = ?", (row["id"],)).fetchall()
    chosen = None
    if mode:
        for m in modes:
            if (m["name"] or "").strip().lower() == mode.lower():
                chosen = m
                break
    if chosen is None and modes:
        chosen = modes[0]
    if chosen is None:
        return []
    try:
        labels = json.loads(chosen["channels"])
    except (TypeError, ValueError):
        return []
    return [str(x) for x in labels] if isinstance(labels, list) else []


def match_model(db_path: Path, model: str, manufacturer: str = "") -> dict | None:
    """Find one fixture row by model, tolerating how sources spell it.

    Three passes, strictest first:
      1. exact (manufacturer, model) - what a freshly patched head records;
      2. model alone, case-insensitive - the manufacturer was renamed;
      3. model with spacing and case ignored, any manufacturer.

    Pass 3 exists because a head records the name it was PATCHED with and
    re-resolves its channel map from the library on every load, so when a
    profile is superseded by an equivalent one whose name is spelled
    differently - "SlimPAR T12 USB" curated, "Slim Par T12 USB" from the
    GDTF Share - a strict lookup leaves the head as `raw`: patched,
    listed, and unable to do anything.  It is a real failure, it is
    silent, and a renamed profile must never be able to cause it.

    Search cannot do pass 3: `LIKE '%slimpar t12 usb%'` does not match
    "Slim Par T12 USB", so this compares in Python over a list the
    database returns whole.  That is fine because callers cache the
    result, so it runs once per distinct fixture name.
    """
    model = str(model or "").strip()
    manufacturer = str(manufacturer or "").strip()
    if not model:
        return None
    with db(db_path) as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT id, manufacturer, model, source FROM fixtures").fetchall()]
    for row in rows:
        if (row["model"].strip().lower() == model.lower()
                and (not manufacturer
                     or row["manufacturer"].strip().lower()
                     == manufacturer.lower())):
            return row
    for row in rows:
        if row["model"].strip().lower() == model.lower():
            return row
    tight = _squash(model)
    if tight:
        for row in rows:
            if _squash(row["model"]) == tight:
                return row
    return None


def _squash(text: str) -> str:
    """Lower-cased, spaces and punctuation removed.

    Sources disagree about spacing for the same product: the GDTF Share
    publishes "Slim Par T12 USB" where a curated profile library wrote
    "SlimPAR T12 USB".  Comparing those directly leaves the SAME LIGHT in
    the picker twice under two names, which is the exact confusion the
    replace-on-download path exists to prevent.
    """
    return re.sub(r"[^a-z0-9]+", "", str(text or "").lower())


def _match_rows(db_path: Path, manufacturer: str, model: str,
                loose: bool) -> list[sqlite3.Row]:
    """Rows for one fixture - exactly, or by model alone when loose."""
    manufacturer, model = str(manufacturer).strip(), str(model).strip()
    with db(db_path) as conn:
        if not loose:
            return conn.execute(
                "SELECT id, manufacturer, model, source FROM fixtures "
                "WHERE manufacturer = ? AND model = ?",
                (manufacturer, model)).fetchall()
        # Loose matching is a squash, not a LIKE, and cannot be pushed into
        # SQL portably - so it filters in Python.  The library is hundreds
        # of rows, not millions, and correctness beats cleverness here.
        want = _squash(model)
        return [r for r in conn.execute(
            "SELECT id, manufacturer, model, source FROM fixtures").fetchall()
            if _squash(r["model"]) == want]


def model_sources(db_path: Path, manufacturer: str, model: str,
                  loose: bool = False) -> list[str]:
    """The `source` of every stored copy of one model.

    `source` is the file the profile was imported from, so this is how a
    caller tells "already have this exact revision" from "a different
    revision is superseded" - two cases that look identical if all you
    do is count rows.

    `loose` matches on the model alone, ignoring case, spacing and
    manufacturer.  That is what the GDTF Share needs, because the Share
    and the curated library spell the same product differently.
    """
    return [r["source"] or "" for r in _match_rows(db_path, manufacturer, model, loose)]


def remove_model(db_path: Path, manufacturer: str, model: str,
                 loose: bool = False) -> list[str]:
    """Drop every stored copy of one fixture, modes included.

    `fixtures` is keyed on (manufacturer, model, source), so importing a
    second revision of the same light would otherwise leave the picker
    showing the same model twice with different modes - and the operator
    has no way to tell which one is current.  Callers that replace a
    fixture (the GDTF Share downloader does) run this first, so the
    library holds exactly one entry per model: the newest thing fetched.

    Returns "manufacturer/model" for each row removed (so the caller can
    tell the operator exactly what was superseded), or [] if there was
    nothing to remove.
    """
    with db(db_path) as conn:
        manufacturer, model = str(manufacturer).strip(), str(model).strip()
        if loose:
            want = _squash(model)
            found = [r for r in conn.execute(
                "SELECT id, manufacturer, model FROM fixtures").fetchall()
                if _squash(r["model"]) == want]
        else:
            found = conn.execute(
                "SELECT id, manufacturer, model FROM fixtures "
                "WHERE manufacturer = ? AND model = ?",
                (manufacturer, model)).fetchall()
        for row in found:
            conn.execute("DELETE FROM modes WHERE fixture_id = ?", (row["id"],))
            conn.execute("DELETE FROM fixtures WHERE id = ?", (row["id"],))
    return [f"{r['manufacturer']} {r['model']}" for r in found]


def import_directory(db_path: Path, folder: Path) -> dict:
    """Import every .gdtf/.zip/.qxf/OFL .json in a folder.

    Returns {imported, errors, scanned, total_fixtures}, always all of them.  Errors
    are a FIRST-class part of the result rather than a pseudo-entry
    appended to the import list, because a corrupt GDTF that only shows
    up as "0 imported" reads like a quiet no-op, and the operator then
    wonders why their fixture is missing.
    """
    out: list[dict] = []
    errors: list[dict] = []
    scanned = 0
    for path in sorted(folder.rglob("*")):
        if path.is_dir() or path.suffix.lower() not in (".gdtf", ".zip", ".qxf", ".json"):
            continue
        scanned += 1
        try:
            out.append(import_file(db_path, path))
        except Exception as exc:          # noqa: BLE001 - report and go on
            errors.append({"file": path.name, "error": str(exc)})
    return {"imported": out, "errors": errors, "scanned": scanned, "total_fixtures": count(db_path)}
