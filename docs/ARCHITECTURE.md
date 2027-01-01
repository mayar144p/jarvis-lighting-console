# Architecture

Haze is two programs that ship together: a Python engine that owns all
state and the DMX output, and a browser front end that renders it. The
browser holds no state the engine does not have.

## Engine (`app/`)

The files stand in folders by what they are for: `engine/` (the desk itself),
`server/` (the web server), `effects/`, `connect/`, `lights/`, `room/`, `shows/`, `ai/`
and `system/`.  A path here starts from `app/`.

Standard library only. `main.py` starts three things, and stops them again:

1. **The web server** (`ThreadingHTTPServer`) for `web/` and the JSON API. One
   request is a `server/handler.py` Handler: who may ask, the pages, the live stream.
   It is put together from `reads.py` (what a screen asks for), `writes.py` (what it
   sends), `uploads.py` (files) and `replies.py` (how an answer goes back).
2. **The output thread.** At `DMX_HZ` (40 by default) it asks the engine
   for a frame per universe and hands it to the Art-Net or sACN sender.
   `app/connect/merge.py` builds frames and is pure: it takes the patch, the
   programmer, the running playbacks and FX, and returns bytes. It resolves
   HTP/LTP, applies fades, curves, limits, the grand master and blackout,
   and packs 16-bit channels.
3. **Optional inputs.** DMX input (`connect/dmxin.py`) and MIDI (`connect/midi.py`). Both
   turn into a status entry when unavailable.

### Actions

Everything that changes the desk goes through one entry point:

```
Engine.act(action, **params) -> dict
```

`ACTIONS` in `engine/base.py` (re-exported by `engine/core.py`) is the registry.
The `Engine` class is assembled from mixins, one per area
(`engine/patch.py`, `engine/cues.py`, `engine/output.py`, ...); a handler
`_a_<action>` lives in the part for its area and reaches the rest through
`self`. `act()` takes care of the things
every caller would otherwise get wrong:

* **Undo** (`engine/undo.py`). A snapshot is pushed before any action not in `UNDO_EXCLUDED`
  (reads, selection, status). Undo and redo restore it.
* **Failure rollback.** If an action raises, the state is restored and the
  error is returned. A half-applied action never survives.
* **The patch lock** (`engine/locks.py`). Actions in `LOCK_PATCH` are refused while it is on.
* **Revision.** `act_rev` goes up on every state change, but not for
  read-only actions or dry runs. The live stream uses it to decide when to
  send a new snapshot.
* **Autosave.** A trailing-edge write on the writer thread, so a fader drag
  saves once when it stops rather than 60 times.

`Engine.act_batch(calls, label)` runs a list of actions as **one** undo step
and rolls all of them back if any fails. The copilot uses it.

### Fixtures

* `lights/fixtures.py` is the SQLite library. `lights/gdtf.py` reads GDTF files into
  modes, channels, roles and ranges; `lights/gdtfshare.py` fetches them from GDTF Share.
* `lights/fixlib.py` reads the Open Fixture Library (`.json`) and QLC+ (`.qxf`)
  formats into the same shape as `parse_gdtf`: roles from capabilities or
  presets, 16-bit pairs, pan/tilt travel, shutter open values and wheel
  slots. Both libraries are bundled as zips in `app/lights/fixlib/`, each with a
  search index, and are parsed only on install (source `ofl:<key>` or
  `qlc:<key>`). `refresh_imports` re-reads them, and any cached `.gdtf`
  file, when `PARSER_VERSION` goes up.
* `lights/gdtf_geom.py` extracts the geometry tree and model files for the
  visualiser, cached per definition.
* `lights/fixture_kind.py` classifies a head from its channel roles and name into a
  **physical type** (moving spot, wash, beam, PAR, batten, pixel bar, blinder,
  strobe…) and a **brand**, picks its design role for show generation, and
  places newly added heads on stage in rows by type.

### Venue, quick buttons and the timeline

* `room/venue.py` is the room as data (the ready-made ones are in
  `room/roomtemplates.py`): size or a traced outline, stage, zones,
  rigging (every rig is a segment a→b), objects, marks, saved cameras, crowd
  settings and a floor-plan underlay (stored by content hash under
  `data/underlays`). Heads carry an optional `mount` ({rig, t}) and
  `stance` (hang/stand); `_reflow_mounts` puts mounted heads back on their
  rig after any venue edit, so a moved truss carries its lights.
* Quick buttons (`engine/quick.py` plays them, `quickmake.py` makes them, `quickpages.py` the
  pages, `quickvalues.py` what each puts on a light) are an **override layer** passed into `merge.resolve_head`:
  a flash raises intensity (HTP floor), kill forces it to zero, a colour bump
  overrides colour, and strobe gates the output in time. Blackout and the
  master still apply after it. Button holds track their owners (a hand, a
  timeline clip) so one never releases the other.
* `shows/timeline.py` is the timeline document. The engine runs a 50 Hz timeline
  thread: point events (cue GOs, one-shot buttons) fire when the playhead
  crosses them, span clips (held buttons, effects) start and stop as the
  playhead enters and leaves them, and level tracks are interpolated each
  tick. A seek chases: last cue re-fired, spans re-held, levels applied.
  The transport is never an undo step; timeline edits are.

### Lasers and special effects

`fixlib.apply_fx` runs on every fixture `fixtures.store_parsed` stores,
whatever its format. It classifies the fixture (`fx_kind`: laser, confetti,
co2, flame, spark, fog, haze…) and relabels its effect channels into the
effects roles in `engine/support.py` (`fx_fire`, `fx_arm`, `fog`, `laser_on`,
`laser_pattern`…). Each channel's `on_value` and `off_value` come from its
capability ranges, never from a guess. `fixture_kind.describe` gives every
head a `class`: light, laser or sfx.

In `merge.resolve_head`, the effect **output** roles (`FX_OUTPUT_ROLES`)
ignore the programmer, playbacks and effects. Only the FX layer's override
sets them, anything not driven rests at its off value, and blackout forces
them off.

The engine's FX layer (`engine/specials.py`: `_sfx_*`, `fx_*` actions) holds the ARM state with
its auto-disarm, the running fires/fogs/lasers (each with a hard `until`),
and the confetti tank levels. It is never saved, so a desk starts
disarmed. Light actions and light quick buttons filter to class `light`.
FX quick buttons (`sfx`, `fog`, `laser`, `arm`, `fxkill`) filter to
effects, and the look feed's `fx` field drives `web/js/stage/sfx.js`.

`app/lights/manual.py` turns a manual's DMX chart into a reviewable draft (AI, or
the offline reader) and stores it through the same path.

### Output target

Every venue's node has its own address, so where the DMX goes is desk
state, not only `.env`. `Engine.dmx_target` is `{mode, host, transport}`:
**auto** (the broadcast of the adapter facing the rig, the Art-Net 2.x
range first, then 10.x, then any private network, using each adapter's real
mask), **node** (unicast to one IP) or **broadcast** (an address you give).
It is saved in show files and autosave but is never an undo step, and the
copilot can't change it. `_get_sender` resolves the target on every frame
from cached values and swaps the sender when it changes, so there's no
restart. `connect/netif.py` lists the adapters (`ipconfig`, `ifconfig` or `ip`) and
checks whether a node is reachable, suggesting an address when it isn't.
Scans poll each adapter's own broadcast as well as 255.255.255.255, which
leaves by the default route only.

### AI

* `ai/llm.py` is a small OpenAI-compatible client. `structured()` gets one JSON
  object back by forcing a tool call against a schema, falling back to
  JSON-in-text for endpoints without tools. It retries once on 429 and 5xx.
* `ai/console_ai.py` builds a compact **rig context** (types, groups, palettes,
  cues, selection), asks for a plan, and validates every step against an
  **allowlist** of actions and parameters. It denies arming, show files,
  imports and deleting heads. Plans are previewed, then applied with
  `act_batch`. A deterministic keyword compiler covers the offline case.
* `effects/colournames.py` has a colour's name, and the colour a name means.
* `shows/autoshow.py` builds a whole show in three layers. `analyse` makes groups by
  type and location, capabilities, aim targets and song facts. The **design**
  (sections × group looks, hits, master) comes from the model or an offline
  designer, and is validated against the rig. `compile_calls` turns it into
  engine actions (groups, one cue per section, quick buttons, a timeline
  document) applied through `act_batch` as one undo step.
* `shows/doctor.py` looks over the rig, the room, the show and the output;
  `shows/showreview.py` judges the design. `ready_check` returns both as one list,
  each with a level and what puts it right: `act` (an action) or `do` (a key
  of `FIXES` in `web/app/shell/showcheck.js`, which draws them on the Checklist).

## HTTP API

| Route | Method | Purpose |
|---|---|---|
| `/api/status` | GET | public: branding, output, AI availability |
| `/api/fixtures` | GET | public: library search, with the physical type of each |
| `/api/console` | POST | `{action, params}` → `Engine.act` |
| `/api/console/stream` | GET | live server-sent events (below) |
| `/api/console/peek` | POST | what a cue, look, button, palette or effect would look like (`{cue, playback}`, `{look}`, `{button}`, `{palette, kind}`, `{fx, params}`, `{steps}` `{spot}` or `{formation}` for the selected lights, `{at}` seconds into the timeline, or `{ask}` for a Copilot plan); changes nothing |
| `/api/console/song_colours` | POST | the light of the whole timeline as colours, a column per moment and a row per height the lights hang at (`{v, have}`: only the parts not worked out yet); changes nothing |
| `/api/console/look_pics` | POST | the small pictures: `{want: {key: what}, have: {key: v}}` → those that changed |
| `/api/console/scan`, `/patch`, `/save`, `/load`, `/midi`, `/look` | POST | rig and show operations |
| `/api/gdtf/*` | GET/POST | GDTF Share login, search, download, geometry and models |
| `/api/console/underlay`, `/api/console/audio` | POST/GET | floor-plan images and timeline audio, stored by content hash |
| `/api/console/network` | GET | adapters, output target, reachability check |
| `/api/console/autoshow` | POST | design a whole show for the rig, or build a previewed design |
| `/api/fixtures/*` | POST | the library: a channel's label, from a manual, import, delete |
| `/api/fixtures/library` | GET | search the bundled OFL + QLC+ libraries |
| `/api/fixtures/library/install` | POST | install one bundled fixture (`src`, `key`) |

**Security.** Everything under `/api/` needs the token except the two
public GETs, so a new endpoint is private by default. A token is required
when the server is not bound to loopback, and it is compared in constant
time from a header only. Every request also passes `_same_origin`: a
matching `Origin` if one is sent, `application/json` on writes, and a
loopback `Host` on a loopback bind to block DNS rebinding.

### Live stream

`/api/console/stream` is one long response of server-sent events. It
replaces polling:

| event | rate | content |
|---|---|---|
| `snapshot` | on change, at most 4/s | full desk state (patch, programmer, playbacks, selection) |
| `lite` | 10 Hz | output counters, faders, now-playing |
| `look` | up to 30 Hz, while anything changes | per-head light: colour, intensity, pan/tilt, beam |

The client reads it with `fetch` (so it can send the token header),
reconnects with backoff, and shows a banner while disconnected.

## Front end (`web/`)

Vanilla ES modules loaded by an import map. No bundler; three.js is vendored.
The desk's modules stand in folders under `web/app/` (`core/`, `shell/`,
`program/`, `rig/`, `lights/`, `play/`, `buttons/`, `music/`, `room/`, `view3d/`,
`connect/`, `copilot/`); a path here starts from there, and the 3D's own files
are in `web/js/stage/`.

* `core/store.js` holds the latest snapshot and look and notifies subscribers.
  `core/api.js` does requests and the stream. `core/actions.js` wraps
  `run(action, params)`, the only way the UI changes the desk.
* Panels (`lights/fixtures.js`, `program/programmer.js`, `play/playbacks.js`, `shell/topbar.js`,
  `view3d/stagepanel.js`, `copilot/copilot.js`, `shell/cmdbar.js`, `shell/dialogs.js`) subscribe to
  the store and render. The pages of the left column are `usePage()` in
  `shell/workspaces.js` (check, lights, room, connect, program, cues, buttons,
  timeline, play). `lights/setupscreen.js` is Lights (the patch, each universe, the
  lights picked; the pictures are `lights/lightpics.js`: each light's 3D photographed
  once by `web/js/stage/portrait.js` and kept in the browser); `program/selbar.js` is the bar of what is selected on Program;
  `play/cuestrip.js` the slim row of cues under the programmer; `play/groupfaders.js`
  the group faders and their menu: one strip, moved to where this screen wants it
  (Play, every page, the side), its order and hidden groups from the show;
  `shell/setuppages.js` is the Checklist, Room and Connect, fed
  their steps by `shell/modehub.js`. `shell/settings.js` holds every settings page:
  Settings shows the ones about this desk, Connect the ones about what it
  talks to. `program/programmer.js` is the programmer and its tabs: `program/palettes.js`
  (Saved), `progcolour.js` (Colour), `program/movepanel.js` (Position, movements), `progbeam.js` (Beam),
  `effects.js` (Effects); `wheels.js` is the value bar, `progcells.js` picks single cells of a bar, `progin.js` what is in the
  programmer, `progsave.js` saving it. Position
  points lights on a photograph of the room (`program/aimroom.js`, taken once by
  `web/js/stage/roomphoto.js`; `program/aimfollow.js` sends it) or by pan and tilt
  (`program/byhand.js`).
* The button pages: `buttons/quickbuttons.js` shows and plays them; `qbkinds.js` is what each
  kind does, `qbface.js` its face, `qbcontrols.js` the faders and speed
  knobs on them, `qbpages.js` the pages. Editing: `qbedit.js` and `qbform.js` (one button),
  `qbadd.js`, `qbdrag.js`, `qbplace.js` (where it may stand). `surface.js` is the full screen.
* The rig in pictures: `rig/rigpic.js` draws the lights on a canvas (no three.js),
  `rig/rigfeed.js` runs the live ones (one loop, eased between the desk's reports),
  `rig/rigview.js` is the one over the pages, `rig/rigthumb.js` the small ones on
  cues, looks, positions and buttons. `rig/peek.js` shows whatever the pointer
  rests on (anything with `data-peek`) in the live one and the 3D. The desk
  works both out in `app/engine/peek.py`, on a copy of itself with no outputs.
  (`app/engine/rehang.py` gives every light its place when the room changes.)
  The phone remote uses `rig/rigthumb.js` too, on the same state.
* The pages beside the desk stand in folders of their own: `web/remote/` (phones and
  tablets), `web/requests/` (guests asking the DJ for songs), `web/plot/` (the paperwork) and
  `web/lost/`. Their addresses are `/remote.html`, `/requests.html` and `/plot.html` (`PAGES` in
  `app/server/handler.py`): QR codes and bookmarks hold them.
  The phone's files: `remote.js` (starts it), `base.js` (what the others share; imports
  nothing), `link.js` (the connection), `tiles.js` (the buttons), `faderview.js` and
  `fader.js` (faders that never jump to the finger), `cuedeck.js` (one cue list with its GO),
  `livepic.js` (the rig as it is now), `phonemenu.js`, `phonelock.js`, `plan.js` (arranging),
  `match.js` (matching the real room).
* Windows and Connect pages share drawn parts: `lights/lightwin.js` (one light's face,
  the lights found when asked), `core/winparts.js` (cards to choose by, a page of
  buttons in small, a saved room from above, a panel's wiring), `core/dropzone.js`
  (drop a file here), `room/itemform.js` (the fields, picture tiles and small
  drawings of Arrange's settings), `connect/connectpanes.js` (each Connect page) and `shell/outmeter.js`
  (the output column). Their look is in `windows.css`.
* Matching the real room: a pan / tilt in a cue or the programmer means the
  light *as drawn*. `app/room/match.py` (pure) works out from two to four marks how
  the real light hangs; `app/engine/match.py` holds the session (one, whoever
  shows it) and gives each light a sender that `connect/merge.py` calls last, so what
  goes out lights the same spot in the real room. `web/app/room/matchplan.js` is
  the plan and the arrows, used by the window (`room/matchroom.js`) and the
  phone (`web/remote/match.js`).
* Several things in a row (a button's `steps`, a cue's `actions`):
  `app/engine/several.py` plays them, waits included; `web/app/play/steplist.js` is
  the one editor for both.  Macros of older shows become such buttons on load.
* Starter looks: `app/shows/starters.py` (the recipes), `app/engine/starters.py`
  (offering and keeping them, worked out on a copy of the desk),
  `web/app/program/starters.js` (the window).
* The room: `room/roomdialog.js` chooses or makes one, `room/roomfiles.js` opens and keeps them, `room/finishes.js` is the wall
  and floor pictures, `app/room/roomsets.py` the furniture placed in sets.
  Where the DJ stands is `app/room/djplace.py` (`web/js/djway.js` on screen), and
  what follows a moved booth, bar or couch (zones, and the aims saved in
  positions, looks, cues, step effects and quick buttons) is
  `app/engine/follow.py`. `room/djplan.js` is the window it is set in. The
  pictures in `web/img/rooms` are photographs of the real 3D, taken by
  `tools/roompics.mjs`: run it again after changing a room, a finish or a set.
  The numbers behind a beam (travel, motors, strobe) are in
  `js/stage/lightmath.js`, shared with the 3D.
* The 3D is a window of its own, and only that one draws it. The other
  windows ask it through `view3d/view3d.js`: `in3d(what)` does something in it
  (Arrange, Add truss, show a light), opening it when it is closed (the ask
  waits in localStorage, `haze.3d.ask`); `ask3d` gets an answer (its picture,
  light readings, for the Copilot) and `tell3d` just tells it, both over the
  BroadcastChannel `haze.3d`. Don't call the stage from anything the desk's
  own window can open: it isn't there.
* Round the 3D: `view3d/stagepanel.js` is its toolbar and menus, `view3d/lightcard.js` the
  card of the light picked. `room/arrangepanel.js` is the panel Arrange opens
  beside the room; `room/venuepanel.js` fills it from `addtab.js`, `drawtab.js`, `roomtab.js` and
  `itemcard.js` (the picked thing's settings). A dialog that belongs to Arrange calls `sheet()`, not
  `modal()`: it opens in that panel while arranging, else as a window.
* `js/stage/` is the visualiser:
  * `models.js` builds a procedural body for each physical type (`modelmovers.js`,
    `modelstatics.js`, `modeleffects.js`, from the pieces in `modelparts.js`), styled by
    brand (colours, finish, badge texture), out of the shapes in
    `shapes.js`; the name picks the closest look (slim PAR, 2-lite blinder).
    All fixed parts share one palette material, so a moving part is one mesh.
  * `gdtf.js` and `parse3ds.js` swap in real GDTF meshes when the profile
    has them. The 3DS parser validates every chunk, because real files are
    often truncated or padded.
  * `materials.js` has a shared surface shader lit by up to 32 beams (with
    analytic gobos) and additive volumetric beam cones.
  * `venue.js` builds the floor, flown truss with hoists, and performers;
    `furniture.js` the furniture, `people.js` the figures, `surfaces.js` what
    floors, walls and cloth are made of.
  * `stage.js` is the `Stage` class: the rig and its looks. The rest of the class stands
    in parts that `mix.js` puts in: `camera.js` (views, flying), `plan.js` (from above),
    `pointer.js` (picking and dragging), `lightwork.js` (which beams light what, shadows)
    and `frames.js` (each picture drawn, films, VR). `editor.js` moves, turns and draws
    things in the room. `preview.js` draws one model, for the fixture picker.

A head's model is built as soon as the head exists in the patch, from the
type and brand the engine reports, so it appears the moment it is added.

## Tests

`tests/run.py` finds every function with `@suite(...)` in `tests/suites/` (a file per
subject) and runs them side by side, each by itself on an empty folder;
`tests/common.py` holds `check()` and what they share, `tests/fakes.py` the stand-in DJ deck,
MIDI port and lights. They work the engine directly, start the server on a free port for
addresses and security, and run page modules under Node (with an import hook that maps
three.js to the copy in the project). The bigger checks, in real browsers and over every
light, are in `tests/checks/`: [DEVELOPING.md](DEVELOPING.md).
