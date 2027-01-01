---
paths:
  - "tests/**"
  - "tools/**"
---
# Tests and checks (`tests/`)

- The suites are in `tests/suites/`, a file per subject (`cues.py`, `colour.py`,
  `phone.py`). A new one is a function with `@suite("What it is about")` over
  it, in the file of its subject: nothing else to list. One that measures time is
  `@suite("...", alone=True)`.
- One that wants a folder of its own takes `tmp`. Each suite makes its own
  Engine there (`dry_run=True`) and closes it. Never `data/`.
- Several run at once: take a free port (`_free_port()`), never a fixed one.
- A light from the library: `fixtures.store_parsed(db, fixlib.load(src, key),
  f"{src}:{key}")`, one made up: `make_light(db, maker, model, mode, channels)`
  (`tests/fakes.py`); then `e.act("add_heads", query=..., mode=...)`. The DMX is
  `e.build_frames()[universe]`, the 3D's feed `e._looks()`.
- A page script is found by its file name: `app_js("ui.js")`; a screen in several
  files as one text: `app_src("quickbuttons.js")`; the 3D: `stage_js()` (all in
  `tests/common.py`).
- Say in the check's own words what the operator gets, not what the code does.
- On Windows the clock ticks every 16 ms: a test may see no time pass.
- The checks in `tests/checks/` are programs of their own; each browser check needs a
  port of its own.
