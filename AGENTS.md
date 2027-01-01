# Haze - start here

Haze is a lighting desk for clubs, DJs and live shows: a Python engine that
sends DMX 40 times a second, and screens in plain JavaScript with a 3D view.
It runs real lights in rooms full of people. A wrong value is a strobe in
someone's face or a dark stage, so nothing goes out unchecked.

Read this file first, then only what the task needs:

| You need | Read |
|---|---|
| where the work stands now | `docs/STATUS.md` |
| how the engine and the screens fit together | `docs/ARCHITECTURE.md` |
| the tests and checks, one by one | `docs/DEVELOPING.md` |
| what a function does for the operator | `docs/GUIDE.md` (search it, it is long) |
| what is planned | `docs/BACKLOG.md` (finished work: `docs/archive/`) |
| the rules for one part of the code | `.claude/rules/` |
| step by step: checks, pictures, a new function | `.claude/skills/` |

## Who it is for

The owner is a lighting operator, not a developer.

- Write plainly, in the language they write in: what a change means on the
  desk and on the real lights, not how the code does it.
- The bar is high for everything, design as well as function: look at real
  pictures of the result, redraw what looks old, plain or toy-like, and check
  it again before calling it done.
- When something moves or goes, change every text that names its old place:
  the guide, the tours, the help, the tests.

## Rules that always hold

- Work on the branch you were given. Never push to `main`, and open or merge
  a pull request only when the operator asks.
- `.env` holds the AI key: never commit it, never print it.
- `data/` is the operator's own shows and lights: never commit it, never let a
  test or a tool touch it. Everything runs on scratch data
  (`CONSOLE_DATA_DIR`).
- The engine uses Python's standard library only, and the screens have no
  build step. Everything must work with no internet.
- No AI model names in code, commits or pull requests.
- Never skip or switch off a test to get past it. If the app changed on
  purpose, change the test to say what is right now.
- Never `pkill` or `pgrep -f` a pattern: stop what you started by its number.

## Where things are

```
app/                 the engine (Python)
  main.py            the server: routes, sign-in, the live stream
  config.py          settings from .env
  ai_models.json     the offline AI's models. Stays here: desks already
                     installed fetch it from this address
  engine/            the desk itself: one class (core.py), a file per part
  effects/           movement, colour and pixel effects; the beat, sound, autopilot
  connect/           DMX out and in, RDM, MIDI, OSC, Hue, Link, the network
  lights/            what a light is: libraries, profiles, manuals, GDTF, MVR
  room/              the room, zones, truss, where the DJ stands, matching the real room
  shows/             templates, starter looks, backups, songs, checks before doors
  ai/                the Copilot, the AI operator, their tools, the offline AI
  system/            updates, bug reports, web safety, the phone remote's way in
web/
  index.html         the desk's page;  remote.html + remote/  the phone
  app/main.js        starts the desk
  app/core/          requests, the state, actions, buttons and menus every page uses
  app/shell/         title bar, pages, command box, help, Settings, Checklist
  app/program/       the programmer: colour, position, beam, effects, saved
  app/rig/           the live pictures of the rig
  app/lights/        adding lights, the list, one light's windows
  app/play/          cue lists, cues, faders, what runs by itself
  app/buttons/       the button pages and the full-screen show surface
  app/music/         timeline, songs, tempo, sound, timecode
  app/room/          the room, zones, truss, matching the real room
  app/view3d/        the 3D view's toolbar, films, the light card
  app/connect/       outputs, controllers, phones, video, monitors
  app/copilot/       the AI's page, voice, how-to answers
  app/css/           one stylesheet per part; colours and sizes in tokens.css
  js/stage/          the 3D itself (three.js)
desktop/             the desktop app round it all (Electron)
tools/               tests and checks; selftests/ holds the suites
docs/                the guide, how it is built, the plan
```

A file goes where the operator would look for what it does. No two files in
`web/app` share a name, and no two in `app` outside `engine/` do.

## Before you say it is done

1. `python3 tools/selftest.py` is green (about 2 minutes).
2. The checks for what you touched have run (skill `run-checks`).
3. You have looked at pictures of every screen you changed (skill
   `take-pictures`).
4. The guide says what the desk does now.
5. `docs/STATUS.md` says where the work stands.
