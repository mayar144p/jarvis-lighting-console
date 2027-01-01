---
paths:
  - "tools/**"
---
# Tests and checks (`tools/`)

- Suites live in `tools/selftests/part*.py`. A new one goes in the newest
  part and is registered in `tools/selftest.py` twice: the import and the
  list of names.
- Each suite makes its own Engine on a temporary folder (`dry_run=True`) and
  closes it. Never `data/`.
- A light from the library: `fixtures.store_parsed(db, fixlib.load(src, key),
  f"{src}:{key}")`, then `e.act("add_heads", query=..., mode=...)`. The DMX is
  `e.build_frames()[universe]`, the 3D's feed `e._looks()`.
- A page script is found by its file name: `app_js("ui.js")` (common.py).
- Say in the check's own words what the operator gets, not what the code does.
- On Windows the clock ticks every 16 ms: a test may see no time pass.
- The browser checks need a port of their own each.
