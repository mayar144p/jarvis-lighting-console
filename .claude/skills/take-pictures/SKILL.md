---
name: take-pictures
description: Start Haze on scratch data and photograph its screens, to look at a change or to show the operator. Use after changing anything visible.
---
# Take pictures of the desk

Every screen and window at once, one picture a step:

```
node tests/checks/uicheck.mjs OUTDIR --widths 1440 --only "^(01|42)"
```

One thing in particular: start the desk on scratch data, then drive it with
Playwright.

```
D=$(mktemp -d); PORT=8901 CONSOLE_DATA_DIR=$D FIXTURE_DB=$D/fixtures.db CONSOLE_SHOW_DIR=$D/shows \
  CONSOLE_AUTORESTORE=false CONSOLE_AUTOSAVE=false DMX_HOST=127.0.0.1 python3 -m app.main
```

- Fill it first: `POST /api/console` with `{"action": "...", "params": {...}}`
  does anything the screens can.
- Open a page: `import("/app/shell/workspaces.js").then((m) => m.usePage("program"))`.
  The 3D in a window of its own: `/?window=stage`.
- A picture for the operator: `deviceScaleFactor: 2`. One only for you: 1.
- There is no graphics card in the cloud: the 3D is slow there, not wrong.

Then look, closely:

- Does it look made by a professional, or plain, old, toy-like?
- Is anything cut off, squeezed, unaligned, or there twice?
- Is something left that lost its purpose when other things moved?
- Is it right with nothing in it, with a lot in it (40 lights, 30 cues), and
  with big buttons?
