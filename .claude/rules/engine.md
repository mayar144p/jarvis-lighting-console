---
paths:
  - "app/**/*.py"
---
# The engine (`app/`)

- Import by folder: `from app.room import venue as venue_mod`. Inside
  `app/engine/`, the shared constants and helpers come from `base.py`, and
  `core.py` is the class: `from app.engine.core import Engine`.
- A part of the desk is a mixin in its own file in `app/engine/`; `self` is
  the whole Engine. No two parts may have the same name for two things (a
  test says so): the one listed last would win in silence.
- The output thread takes the engine's lock every 25 ms. No files, network or
  long sums while holding it. Another program is only run through
  `app/system/procs.py`, which stops it when time is up.
- `app/connect/merge.py` and the other pure files (fx, match, venue,
  timeline, tempo) keep no state and read no clock: keep them so.
- Undo copies the show only one level down. Never change a nested list or
  dict in place: build a new one and put it in its place.
- Blackout, the emergency stop and the strobe and laser locks win over
  everything. Never add a way round them.
- A new address of the web server goes in `app/server/reads.py` (GET) or
  `writes.py` (POST). Everything under `/api/` needs the desk's key.
- A new action has several places to be listed: skill `add-a-function`.
- `app/ai_models.json` and the addresses the desktop app fetches from `main`
  must not move.
