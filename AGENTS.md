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
| what is planned | `docs/BACKLOG.md` |
| the rules for one part of the code | `.claude/rules/` |
| step by step: proving the work, checks, pictures, a new function | `.claude/skills/` |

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

## How to work

- **Verify against the real artifact:** Never mark work done based on code reading or a clean compile alone. Run the app/tests and include output or logs as proof.
- **Test behavior, not implementation:** Assert user-visible outcomes so tests break when behavior breaks and survive refactors.
- **Fix root causes:** Trace issues to where the system first went wrong instead of adding superficial guards.
- **Do not block on the human:** On reversible work, execute, verify, and report results instead of asking permission.
- **Encode lessons in code:** When a mistake repeats, propose a lint rule, type check, or CI test rather than adding more prose rules.

## Where things are

```
app/                 the engine (Python)
  main.py            starts everything, and stops it again
  config.py          settings from .env
  ai_models.json     the offline AI's models. Stays here: desks already
                     installed fetch it from this address
  server/            the web server: addresses, sign-in, the live stream, uploads
  engine/            the desk itself: one class (core.py), a file per part
  effects/           movement, colour and pixel effects; the beat, sound, autopilot
  connect/           DMX out and in, RDM, MIDI, OSC, Hue, Link, the network
  lights/            what a light is: libraries, profiles, manuals, GDTF, MVR
  room/              the room, zones, truss, where the DJ stands, matching the real room
  shows/             templates, starter looks, backups, songs, checks before doors
  ai/                the Copilot, the AI operator, their tools, the offline AI
  system/            updates, bug reports, web safety, the phone remote's way in
web/                 the screens (JavaScript)
  index.html         the desk's page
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
  remote/            the phone and tablet remote
  requests/          the page guests ask the DJ for songs on
  plot/              the paperwork: light plot, patch sheet, rigging
  lost/              "this address isn't here"
  streamdeck/        the Stream Deck plugin
desktop/             the desktop app round it all (Electron)
tests/
  run.py             the self-test
  suites/            what it tests, a file per subject
  checks/            bigger checks, each a program: real browsers, every light
  data/              old shows, a light's file, the AI's exam
tools/               helpers run by hand or by GitHub: updating, the light
                     libraries, room pictures, Stream Deck icons, the report relay
docs/                the guide, how it is built, the plan
```

**Keep thinking about this structure while you work, in every session, not only
when asked to tidy:**

- A file goes where the operator would look for what it does. Before making a
  new one, look at what its folder already has.
- No two files in `web/app` share a name, and no two in `app` outside
  `engine/` do.
- A file that does two things, or grows past about a thousand lines, is two
  files: split it by what they do, in the same work.
- What nothing uses any more goes, with its styles, its tests and its texts.
- No scratch files, reports or pictures in the project.
- A folder that is added, moved or removed changes the map above and
  `docs/ARCHITECTURE.md` in the same commit.

## Before you say it is done

Follow `.claude/skills/verify-work/SKILL.md`, every time, for every feature and
fix: its six steps, and the proof in your report. For Haze that includes:

1. `python3 tests/run.py` is green (about a minute).
2. The checks for what you touched have run (skill `run-checks`).
3. You have looked at pictures of every screen you changed (skill
   `take-pictures`).
4. The guide says what the desk does now.
5. Every file you added or grew is in its right place (the structure, above).
6. `docs/STATUS.md` says where the work stands.
