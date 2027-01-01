# Backlog: what is done

Moved out of [../BACKLOG.md](../BACKLOG.md), word for word, in its old order.
Kept for the notes on why and how things were built.

## A17. NDI video in and out (2026-11-12) - DONE (a real NDI source still to try)

**Done:** the desktop app talks to the NDI runtime the operator installs
(free NDI Tools) through koffi, already in the app: nothing to build,
nothing of NDI shipped (desktop/ndi.js; the runtime found by
NDI_RUNTIME_DIR_V6 / V5 or its usual place on Windows, Mac and Linux).
- **In:** a source on an LED screen in the 3D (Venue -> a screen -> Shows ->
  Live video from the network), kept with the venue by name; over the
  lights (Paint the rig -> + NDI source), kept with the show by name, its
  frames sent to the desk like a video's.  One receiver per source, shared;
  NDI's lower size, RGBA; the 3D wakes for each new frame.
- **Out:** Settings -> Video (NDI): the 3D view as an NDI source - its name,
  960x540 to 1920x1080, 25-60 a second.  The 3D window sends when it's
  open, else the 3D in a desk window; the last frame goes again twice a
  second while the 3D rests.  Settings shows how many are watching.
- **Checked** (tools/ndicheck.mjs, in CI): the desktop side against a
  stand-in runtime built from the real headers' struct layouts
  (tools/ndifake/fakendi.c) - sources, frames in with padded rows, nothing
  leaked, frames out byte for byte, no runtime = a plain reason; the pages
  with a stand-in link - the screen red in the drawn 3D while the room
  rests, the lights take the source's colour, the 3D goes out at the size
  asked, only from the window the app picked.

**Still open:** a real NDI source and receiver on the operator's network
(OBS with NDI, NDI Studio Monitor) - nothing here could run the real
runtime.  Sound from NDI isn't used.

## A16. Phone and tablet remote, group colours (2026-11-11 / 12) - DONE

Asked by the operator after the desk went desktop-only (A6): play the show
from a phone without squeezing the desk onto it.  Sized against a real show
(214 buttons on 5 pages, 11 groups, an auto-built timeline).

- **PR #175 - the remote** (web/remote.html, web/remote/): buttons as big
  tiles under their headings (a heading over a block keeps its block, one at
  a row's start its row), 3 across upright and more on its side; a tablet on
  its side shows the desk's own grid.  Cues / Timeline tabs only when the
  show has them; Blackout, the master and Release all (a hold) always at the
  bottom; CO2, confetti, sparks, flames, fog and lasers play on a tap as on
  the desk (2026-11-13: the phone's own short hold taken out - ARM FX is the
  safety, the same everywhere).  Home-screen app (manifest, Apple tags), Full screen where the
  browser allows it, the screen kept on (wake lock on https, a silent video
  loop on the Wi-Fi address).  Settings -> Phone & tablet: the address and a
  QR code with the pairing code (/api/remote, app/system/remote.py; qrcode-generator
  in web/vendor/qrcode, MIT).  A phone opening the desk's address gets the
  remote (?desk=1 keeps the desk).  Fits phones from the 2016 iPhone SE
  (320 px) up; colours worked out in the script for iOS 15 phones.
- **PR #176 - group faders in colour:** a Faders tab on the remote (grand
  master + a slider per group); on the desk each group fader takes its
  group's colour, changed from the dot under its name (twelve colours, any
  colour, its own again).  Kept with the group (group_edit colour); groups
  without one get theirs by their place in the list (web/app/play/groupcolour.js,
  shared by the desk and the remote).
- **PR #177 - this phone's own layout:** hide a tab on this phone; arrange
  the buttons on this phone (drag tiles and headings, normal / wide / big /
  full row, hide), kept on the device per show and page, the desk's buttons
  untouched; Desk's layout puts a page back.  Fixed on the way: a tap outside
  the ⋯ menu also pressed the button under it.
- **Checks:** tools/remotecheck.mjs (in CI): 8 phone / tablet sizes, plays
  the desk, CO2 needs the hold, Faders, colours match desk and phone, hidden
  tabs, arranging (and the desk unchanged), a phone opening the desk.
- **Also fixed (PR #172-#174):** the 3D redrew ten times a second with
  nothing changing (the same selection again), which made the nightly
  screen check time out on CI; each screen-check width and each round of
  presses now starts from a quiet desk; the "+" colour swatch's picker stuck
  out of it; the odd-input timing check takes the best of 3 tries on
  Windows CI.

- **PR #181 (2026-11-13):** one home-screen icon for every venue (the desk
  answers to haze.local, app/connect/mdns.py; the remote moves there); the icon named
  after the venue; smooth dragging (a lifted copy, a slot, the others slide);
  on its side the tabs left and Blackout / Master / Release all right; full
  screen at a phone's first touch; CO2 / confetti / fire play on a tap as on
  the desk, ARM / KILL FX in the ⋯ menu; a held button never outlives the
  phone (let go when hidden; the desk lets go after 3 s without a check-in).
  Then: ARM on the phone as on the desk - the same box, armed until disarmed.

**Open:** a test on a real phone at a gig (home-screen full screen, the
screen staying on, haze.local on iPhone and Android); a cut-down DJ-only
remote (an idea, not asked yet).

- **Then (2026-11-13):** the **screen lock** - the padlock locks with a tap
  (buttons, tabs, pages, swipes, ⋯, Release all stop answering; Blackout and
  the master stay live; what's held is let go), unlocks with a 1 s hold, stays
  locked through a reload.  And **the desk and the phone in sync** checked
  hard (tools/synccheck.mjs, in CI): both screens and the desk agree after
  every press of a long random run from both sides, held buttons show on the
  other screen, the other screen follows in ~0.1 s, the phone catches up after
  dropping off.  It found that a desk button press could be lost: a quick tap
  (or a busy page) ended the finger before the button could hold on to it,
  and the press failed with it - fixed on the Buttons page, its X/Y pad,
  Live's hits, the playback flash buttons and the faders (ui.js grab).
  (ARM switching itself off after a while from the phone: not wanted - the
  phone arms as the desk does, until disarmed.)

## A15. Operator's feedback after the first gigs (2026-10-21) - DONE (B1-B7)

The operator's notes from real use, the three open GitHub issues (#105,
#106, #107) and the UI/UX and layout audits of 2026-10-16.  Six pull
requests in this order; AI bugs come later (B7), the operator will list
them.  What was already found in the code is noted under each item.

### B1. Real lights first (GitHub issues and safety)
1. **Confetti / one-shot effects (#107, Chauvet Funfetti Shot):** a button
   can be *press to shoot* (one shot), *hold to shoot* or *on / off*; the
   programmer gets the same three plus Stop, so a shot stops without
   un-arming FX (today: hold one second in the programmer, and only
   un-arming stops it).
2. **Intimidator Wave 360 IRC shows extra colours (#106):** the desk sends
   exactly what the fixture file says (red picked: R on all four heads,
   G/B/W 0, dimmer full, shutter "On"), so the 33-channel layout in the
   file may not be the real light's.  Check it against Chauvet's manual,
   fix the profile, and add *Test channels one by one* to a light's menu
   so the operator can confirm on the real light.
3. **Intimidator Spot 260 strobe (#105):** the programmer's strobe does not
   strobe (the generated Strobe button does), and the 3D strobes when it
   should only be lit: the shutter's open / strobe ranges.
4. **One head at a time on multi-head lights:** picking head 2 after
   colouring head 1 shows head 1's colour; each head keeps its own.
5. **Rotating a truss flips the real lights:** turning a truss in the 3D
   must change the aiming maths only, never flip pan already programmed.

**Done (B1):** confetti buttons can be Shot / Hold to fire / On-off, and the
programmer has the same plus STOP (effects stay armed).  The light test's
colour step, when a colour is wrong, lights each colour channel on its own
and reports which one lit the wrong thing (the likely cause of #106: the
light's own menu in another mode, or a wrong colour layout in its file;
Chauvet's manual was not reachable from here to check).  The programmer has
a *Desk strobe* (the level flashed from the desk, as Strobe all does) for
lights whose strobe channel does not strobe the real light, and a Closed
shutter shows dark in the 3D (#105).  A head tap picks that head on its own
(Ctrl / Shift adds), with Odd / Even and each head's colour shown.  Turning
a truss with lights on it asks whether the real truss turned too; *only in
the app* keeps the lights facing as they were, so the real ones don't move.

### B2. Groups
1. **Add / remove lights in a group after it exists** (today there is only
   create and delete): from the selection, from the group's menu, rename.
2. **No more "Auto · ..." copies:** the auto show / timeline makes its own
   groups every time; use the operator's groups (or the lights directly)
   instead, and offer to tidy the copies already made.

**Done (B2):** a group's ⋯ (or a right-click on its chip or folder) adds
the selected lights, takes them out, makes it exactly the selection,
renames or deletes it (`group_edit`, one Ctrl+Z each); a light's menu adds
it to a group or takes it out.  Buttons and faders that use the group
follow.  The auto show makes no groups: each look selects its lights, and
an operator's group with exactly those lights lends its name to the
timeline and the buttons; *Tidy N auto copies* (and a button after a
build) deletes the old *Auto · ...* groups (`group_delete auto=true`).

### B3. Buttons and pages, MagicQ style
1. **Edit a button = open it in the programmer** with the same lights and
   values, change it, *Update button*.
2. **Pages fully customisable:** any number of named pages; button kinds:
   a look, a *label only* (a heading), *go to page*, a folder; size (1-4
   wide, 1-4 tall), colour, icon; drag to arrange; the full-screen buttons
   view uses the same pages.
3. **A colour-only button, obvious:** a button keeps only what was set
   (colour only, move only, ...) and says so ("Colour · 4 lights"), so a
   colour button over a move button just changes colour; no need to have
   the move running or the dimmer at 100 to make it.  The Make-a-button
   window shows what goes in and how buttons stack.
4. **Ready-made programs, adjustable:** which lights take part (all, odd /
   even, 2 of 4 off, a pattern), order, and pan / tilt offsets for the
   ready-made moves.

**Done (B3):** *Open in the programmer* (Edit → a button) puts a button's
lights, values and effects in the programmer; *Update button* there saves
them back (`quick_edit` / `quick_update`).  32 pages; Heading, Go to page
and Folder (with ◂ Back) tiles; tiles up to 4 x 4.  *Make a button…* shows
what goes in (Brightness / Colour / Position / Beam); a colour-only button
says "Colour · 4 lights" and leaves the movement and level in the
programmer (`keep`).  Buttons take a pattern of lights (2 on 2 off, 1 in
3...), an order (reverse, centre out, ends in) and pan / tilt offsets in
degrees.  A colour on lights at 0 % brings them up (or names the ones held
at 0).  Drag to arrange, colour and icon were already there.

### B4. Movement, full control
1. **Moves in real degrees:** pan from -100 to +40, tilt from ... to ...,
   loop / bounce / once, speed in seconds or beats, the light's whole
   range when asked (no 90 / 180 / 270 stops).
2. **A smooth wave across heads / lights:** a phase spread per head.
3. **Multi-head lights head by head:** head 1 from A to B degrees, head 2
   ..., colour per head; a head strip with each head's colour, *copy to
   all*, *spread a gradient*.
4. **The preview says what will happen:** the start / end angles and a live
   degree readout on the light, not only a shape and a ball.
5. **Wave 360 simplified:** its heads as a bar (tilt per head, wave, colour
   per head) instead of raw channels.

**Done (B4):** a new movement, *A → B* (`range` in fxlib / motion.py):
from / to in each light's own degrees, bounce / loop / once, the whole
travel (`full_pan` / `full_tilt`), speed in seconds a trip or beats; the
arc and the wave spread take any degrees; per-head from / to on multi-head
lights (`cells`, run across the heads).  The Move tab says what will happen
in degrees and shows the first light's live pan / tilt in degrees (the
patch rows carry `span`).  The programmer's head strip: Copy 1 to all,
Spread a gradient, and on a Wave 360 a tilt bar per head with a Wave.

### B5. The visualiser knows the room
1. **Front, centre and the DJ booth:** set where the front and the booth
   are; dragging lights, the camera and the Move pad then work from the
   DJ's point of view, and the lights know where the middle is.
2. **The plan in Move follows the room:** it updates when objects move
   and can be rotated; fix the tracking between the map and the 3D.

**Done (B5):** the venue keeps where the DJ booth and the middle are and
which way the DJ faces (`venue_orient`; `venue.orientation` works them out
when not set: a DJ booth, a mark, a DJ zone or the stage; the dance floor
or the room's middle; booth → middle).  Move → Aim: the map shows them, sets
them with a tap, turns *From the DJ* / *From the audience* / 90°, and has a
spot pad as the DJ sees it; it redraws when objects, trusses or lights move
(they were missing from its redraw key: the map / 3D tracking bug).  A
*Middle* spot; the 3D has a DJ view (key 7); the AI's room summary names
the booth and the middle.

### B6. Layouts
1. **No visualiser at all, if wanted:** layouts without the 3D (buttons,
   faders, programmer); the full-screen buttons fully customisable.
2. **Small screens (from the layout audit):** the dock's height follows
   the window, group faders fold / scroll, the fixture list keeps 5 rows,
   panels have minimum sizes; Live on 1280x720 shows hits, tempo,
   autopilot and blackout first; fewer ready-made layouts; Theatre shows
   the cue list.
3. **From the UI/UX audit:** a colour on lights at 0 % brings them up;
   *Record cue* says why it is off; Ready? check fixes are buttons; a
   *Mobile DJ* template; a tour per mode.

**Done (B6):** workspaces can hide the 3D (`stage: false`; the 3D stops
drawing) and show the cue list beside the faders (`cues`); the ready ones
are fewer: Set up, Live, Programming, Theatre (with the cue list), No 3D.
Full-screen buttons get their own Blackout.  Small screens: the dock's
height follows the window, group faders fold and scroll, 5 fixture rows,
panel minimum widths, Live's first row is blackout / hits / tempo /
autopilot.  Record cue says why it is off; Ready? fixes are buttons (`do`
on each item); a Mobile DJ template; a tour per mode, offered the first
time in each.  (The colour-on-dark-lights fix landed in B3.)

### B7. AI bugs - DONE
**Done (B7, PRs #160-#166):** the copilot runs the whole desk with a plan
first for big jobs, live steps and a Stop button, and knows what is on
screen ("this button"); it learns only what it can show (pending notes the
operator keeps or drops, habits that need more shows for a change than
against it, a Pause and a "What the AI has learned" panel); DJ requests and
the AI keep the room's rules (no strobes on VIP / bar / DJ unless asked;
strobe safety, 3 Hz by default); shows are built on palettes and on the
song's parts; a new button profile never overwrites one; live voice (Talk).
Random-request storms (`tools/aifuzz.py`, in every selftest; two runs of
600 requests clean) found and fixed bad arguments crashing a turn, Ctrl+Z
missing or bringing back effects, roam buttons dropped on load and a Hits
page overwrite.

### B8. After B7 (2026-11-04)
- **Real lights:** the Wave 360 IRC's colour macros and the Spot 260's
  strobe match the real lights (the screen's colours through gamma 2.2).
  **Sparkle machines** (Showven Sparkular and the like): their own Sparks
  section, the heights by the names in their file (Height 1-10, "low" /
  "high") and a shot fires at the height picked - before, always the
  lowest, and the Height chips did nothing; the heater (ARM) noted.  A
  fixture name the desk doesn't know is no longer patched as a PAR because
  "par" is inside it ("Sparkular").  **ADJ Encore FR150z** (and FR50z / FR
  Pro) is a fresnel, not a strobe unit; its strobe ranges were already right.
- **Line up** (now Match the real room): two marks the light can reach (taped
  marks, the dance floor, the DJ), never the bar / VIP, each step shown.
- **A newer Haze is out:** a version tag builds and publishes the
  installers; the installed desk says so (it never installs by itself).
- **Screens clicked through** in a real browser (`tools/behave.mjs`, in CI).

## A11. Report a bug from the desk (agreed 2026-10-07) - v1 DONE

**Done (v1):** right-click a light (Fixtures list or 3D) or its ⋯ menu ->
Report a problem with this light; Help -> Report a bug.  The form: what's
wrong, where (DMX / 3D / programmer / effects / cues / crash), "attach the
whole show" (ticked), and the list of files before anything is saved.  The
desk saves `DATA/bug_reports/haze-report-....zip` (app/system/bugreport.py: the
light's file and how it was read, its DMX, its light-feed row, a 3D
picture, version, computer, recent server and page errors, the show),
blanks every secret (AI key, desk token, GDTF login, anything shaped like
a key) out of every file, downloads it and opens the matching GitHub form
filled in (labels light-bug, brand:..., model:...).  The fixture-debug
skill reads the zip for "fix issue #N".  Selftest `test_bug_report`.
**v2 DONE 2026-10-08:** the relay (tools/report-relay/: a Cloudflare
Worker with a fine-grained Issues-only token; the zip kept in R2 behind a
maintainers' download key; 6 reports an hour per address; the form's
labels only; no @mentions).  A desk with REPORT_RELAY in its .env shows
**Send report** - no GitHub account needed; the description is scrubbed
of keys like the zip.  Selftest `test_report_relay`.  To go live: deploy
it (its README, ~10 minutes); for outside testers point its REPO at a
public "bug reports" repo.

So problems arrive with the evidence attached instead of typed by hand.

- **Where:** right-click a light (fixture list or 3D) or its menu ->
  "Report a problem with this light..."; Help -> "Report a bug" for
  anything else; "Request a fixture" (A10/8) uses the same path.
- **The form:** one line "what's wrong", ticks (DMX / 3D view /
  programmer / effects / crash).
- **Attached automatically (a "bug bundle"):**
  - the light's fixture file, mode, address;
  - its live DMX (channel report) and what the 3D thinks it does;
  - screenshots of the 3D view and the screen;
  - desk version, computer, recent log errors;
  - optionally (ticked, can be unticked) the whole rig / show, so the
    exact rig can be loaded for testing.
- **Privacy:** `.env` and the AI key are never included; the reporter sees
  the full list before sending.
- **Lands in GitHub Issues**, labelled (`light-bug`, `brand:...`,
  `model:...`), visible to the operator and Claude.
  - v1: the desk saves the bundle and opens a pre-filled issue in the
    browser (needs a GitHub account; drag the bundle in).
  - v2: a small relay service with a bot key creates the issue directly,
    so no GitHub account is needed (the key never ships inside the app).
- **Decided (2026-10-07):** the repo stays **private**; bug reports go to
  its own Issues tab (only the operator and Claude see them), with two
  forms in `.github/ISSUE_TEMPLATE/`: "Problem with a light" and
  "Something else is wrong".  The desk's report button (above) fills these
  same forms.  Before a public release with outside testers: a separate
  public "bug reports" repo + the v2 relay, so the code stays private.
  (History checked 2026-10-07: no `.env`, keys or `data/`; all bundled
  libraries are MIT / Apache 2.0, fine for a closed app with an
  "Open-source licences" page.)
- **Fixing:** the fixture-debug skill learns "fix issue #N" - download the
  bundle, load the rig, reproduce with the checks (DMX, safety,
  programmer fit, 3D), fix, add a test, link the fix to the issue.

**Next (planned 2026-10-16): switch the relay on.**  Cloudflare chosen
over Firebase (checked 2026-10-16: Workers free = 100,000 requests a day,
R2 free = 10 GB with free downloads, no card; Firebase needs the Blaze
plan with a card for Functions and, since 2024/25, for Storage).  Steps:
the operator makes a free Cloudflare account and an Issues-only GitHub
token, runs `npx wrangler deploy` in tools/report-relay/ (its README),
and sends the address; then REPORT_RELAY becomes the default in
.env.example and the installer, so every desk shows **Send report**.
Until then: Save report -> the zip in Downloads (its folder opens) + the
GitHub page in the browser (PR #96).

## A12. Plug-and-play offline AI, with a switch to Gemini (agreed 2026-10-07) - DONE (but the installer tick)

**Done:** the switch - Online / Local / Auto - in Settings -> AI and the
copilot's header (app/ai/llm.py; kept in DATA/ai.json with the key, which is
never shown back, never in a show or a bug report).  Auto: Gemini first;
at its limit, with no internet or no answer, the offline AI carries on at
once (no waiting out "retry in 46 s") and the copilot says so.  The desk's
own offline AI (app/ai/localai.py): llama.cpp's server ships in the desktop
app (the build takes the latest release: Vulkan on Windows, Metal on
Mac), started on first use, stopped after 10 idle minutes and with the
desk; the model (Qwen3 8B, or 14B on 32 GB) downloads in Settings -> AI
with pause / resume, checked against its SHA-256, never while live; an AI
pack (.gguf) imports from a path; Remove frees it; the desk suggests the
model from memory and free disk.  In the browser version: Ollama / LM
Studio's address.  An app installed before the engine shipped with it,
or run.bat: the download fetches llama.cpp's server first (~30 MB, the
build for this computer from llama.cpp's own releases, into DATA/ai/engine;
an archive that writes outside it is refused).  Selftests
`test_ai_switch`, `test_ai_engine_fetch`.
**Done 2026-10-08:** the installer's "Include the offline AI" tick
(desktop/res/installer.nsh, ticked by default): the app hands it to the
desk as DATA/ai/wanted.json and the desk downloads the model that fits in
the background on its first start (`localai.auto_download`; waits while
live; forgotten once a model is there, the computer can't run one, or the
operator pauses).  Selftest `test_ai_installer_tick`.
**Done 2026-10-08:** Choose an AI pack… (streamed to the desk).
**Not yet:** the Mac .dmg has no installer
page (Settings -> AI offers it).

Today the copilot uses one online AI from `.env` (Gemini, any
OpenAI-compatible service works).  Free online plans have daily limits;
an AI running on the laptop has none and works without internet.

- **Nothing to install.** The AI runtime ships inside the desk (llama.cpp
  server - tens of MB - or Ollama in portable mode), started in the
  background only when the copilot is used, stopped when the desk closes.
  No installer, no admin rights.
- **The model is one file** (e.g. `qwen3-8b.gguf`, ~5 GB) in the desk's
  data folder (or a drive the operator picks):
  - one click: "Download the offline AI (5 GB)?" with a progress bar,
    pause / resume, checked when done;
  - or an **"AI pack"** file - downloaded once at home or copied from a USB
    stick - dropped onto the desk, for venues with no internet;
  - "Remove" gives the space back.
- **Install once, use it - no further action:** the desk's installer has a
  ticked box "Include the offline AI (5 GB)"; the model downloads during
  the install, so the copilot works the moment the install finishes.
  (Unticked or offline while installing: the desk offers it later, or the
  AI pack.)
- **It survives updates:** the model file lives in the desk's data folder
  (with the shows and settings), not in the app's folder, so an app update
  never touches it; the small runtime is part of the app and updates with
  it.  Only a better recommended model is ever offered - "download?" - and
  the old one keeps working until the operator says yes.
- **The desk suggests the model** from the computer (RAM, graphics card,
  free disk): 8B for 16 GB laptops, 14B for 32 GB / a 12 GB graphics card.
- **The switch:** an AI button in the copilot (and Settings -> AI) with
  three positions, remembered:
  - **Online (Gemini)** - the AI in the code today, smarter, needs
    internet and has daily limits;
  - **Local** - unlimited, offline, slower without a graphics card;
  - **Auto** - Gemini first; when it hits its limit, has no internet or
    doesn't answer, the desk carries on with Local and says so ("Gemini
    limit reached - using the offline AI").
  The AI settings live in the desk (no `.env` editing); the key stays
  private as now.
- **During a show:** no downloads while the output is live; the local AI
  frees the graphics card when idle, so the 3D view keeps its speed.
- **Needs:** 16 GB RAM and ~6 GB disk for the 8B model.
- **When:** the switch and the fallback can come first (they also work
  with Ollama installed by hand); the bundled runtime and the one-click /
  AI-pack download come with A9 step 1 (the desktop app).

## A13. The AI runs the whole desk - and only the desk (agreed 2026-10-07) - DONE (but a real-AI run on the operator's PC)

**Done:** app/ai/aitools.py and app/ai/assistant.py.  139 desk actions the AI may
do, 30 it may only PREPARE (going live, dry run, ARM, fire, fog, laser,
save / open / restore a show, change the venue, every delete): they come
back as **Do it** / **No** in the copilot and run only on the tap
(`{"confirm": id, "yes": true}` to /api/console/assistant).  Network, lock,
calibration, blind and undo are never the AI's.  New tools:
`what_lights_can_do` (per model, from its file: moves, mixes or wheel-only
with the slot names, dims, strobes, gobo / prism / zoom / focus, effects
machines), `place_lights` (a rig by name or by where it is - front, rear,
upstage, left tower...; middle / left / right / both ends / spread / 0-1;
a height = the rig's trim, inside the room's limits) and `add_to_room`
(truss, pole, zones, marks in words: front left, back, middle).  Every
action reports the lights it couldn't touch, by model ("6 x Mega PAR: no
tilt - left as they were"), to the AI and in the step the operator reads.
The instructions say: desk only, one line otherwise.
`tools/aicheck.py` = item 5: 52 sentences (the example first) on a scratch
club rig, each checked on the desk afterwards; it asks the AI chosen in
Settings -> AI (`--mode local|online`).  It can't run here (no key, no
model): **run it on the PC with Gemini and with the local AI** and fix
what fails.  The selftest runs its checks against a scripted AI.

Example the operator wants to just work: "add Chauvet something something,
put it on the truss in the middle, make it flash yellow and hover over the
dance floor at a slow speed, 20% for now."

Today (app/ai/assistant.py): 67 desk actions, look / do / check, ask,
remember.  Placing on a truss, colour, flash / strobe effects and roaming a
zone at a speed already work.  Missing:

1. **Desk only.** Anything not about the show, lights, room or desk gets
   one polite line ("I only run the desk - try: 'warm wash on the
   movers'"): no essays, no general chat.
2. **Honest about each light, from the desk not the model's memory.**
   Before acting, the AI gets what every selected light CAN do (tilt, pan,
   colour mixing / wheel only / no colour, gobo, zoom, strobe - the same
   facts as the programmer fit check); it does what's possible and says
   what isn't: "Done on 8 movers; the 6 PARs can't tilt, so they stay."
   Actions that partly fail report per light, never silently.
3. **Every part of the desk as a tool:**
   - **(DONE 2026-10-07)** the fixture library: fuzzy search over the whole
     library ("chauvet something spot", typos fine), install, patch;
     several models fit -> ask with tap answers; a model not in the
     library -> say so and offer the nearest (never a near model in its
     place) - `find_fixtures` / `add_fixture` in app/ai/assistant.py;
   - placement in words: "middle of the front truss", "left side", "both
     ends", "6 m high";
   - the room: add truss / pole, zones, marks;
   - groups, cues, playbacks, buttons, timeline, palettes: make, edit,
     rename, delete (delete asks first);
   - safe settings; save the show (asks first).
4. **Safety stays with the operator:** going live, ARM, firing confetti /
   CO2 / flame / lasers - the AI prepares it, the operator taps to confirm.
5. **A test list of ~50 real sentences** (like the example) run against the
   desk: after each, the result is checked (patched, placed on the right
   truss, flashing yellow, roaming the dance floor at 20%); impossible and
   off-topic requests get the right short answer.  Run with Gemini and
   with the local AI (A12) - small models need the tools kept simple.

## A7. Operator's debugging list (DONE, 2026-10-01)

- **Button from your moves:** "Make a button…" on the programmer bar and
  the Move tab captures what the picked lights do (aim, movement, colour),
  frees the programmer and turns the button on.  While it is on, it
  overrides everything and the programmer can't change those lights'
  movement ("turn the button off to change them"; a strip on the
  programmer says which button holds them, with Turn it off).  The
  movement keeps running round the captured aim.
- **Aim speed in 3D:** the visualiser follows the desk's glide (the Aim
  speed chips work for spots, formations and Follow); a first aim glides
  from home instead of jumping.  Instant / Fast are still limited by the
  3D motor model, as the real motors are.
- **Colour names, not Colour 1..6:** wheel slots get names from their
  colour (and a colour from their name); unnamed wheels say so and offer
  "Name the colours…".
- **Lights that didn't change colour:** default modes prefer RGB modes over
  1-channel macro modes; amber / UV / lime / white mix into the 3D colour;
  orphan fine channels (Lixada) fixed; Already-patched lights are re-read
  at start-up (PARSER_VERSION 11); a light in a poor mode shows "Use the …
  mode".  Sweep of 1,624 library lights: 89 failures -> 7 (truly unnamed
  wheels, now explained).
- **Built-in programs** (auto / sound / program channels) now show in 3D
  (hue wander, spin) and are labelled on the light.
- **Lasers:** standing lasers aimed up and back (now over the crowd); lasers
  defaulted to 1-channel auto modes or had no output channel (mode-switch
  "laser on/off" now found): fireable lasers 21 -> 54 of 81.  27 still
  have no channel that can be fired safely.
- **Locate vs Highlight:** Locate now centres pan / tilt and takes the
  lights back from effects you started; a cue's or button's effect keeps
  playing and Locate says Highlight shows them anyway.
- **FX tab:** bigger cards and rows; every running effect has Speed (and a
  movement Size) as Slow / Medium / Fast, − / +, ½× / 2× and a typed
  number, changed live with no restart or jump (`fx_tweak`).  The Move
  tab's speed is the same (seconds per turn).
- **Buttons screen:** the dock is taller in Buttons mode, its top edge
  drags to resize (remembered per mode, double-click resets), empty rows
  under the last button are hidden while playing, bigger text.

## A6. Desktop only (DONE)

(2026-11-11: the desk itself stays desktop only; a separate phone and tablet
remote came back as its own page - see A16.)

Done: tablet.js, the manifest and home-screen icons, the remote page,
the Settings rows, gig mode on by itself for touch screens and every
narrow-screen layout are gone; the window is at least 1280 px wide (the
page scrolls below that).  Also fixed while there: multi-head lights
(Wave 360) now follow per head - the heads picked alone, or fanned out.


Haze runs on a desktop / laptop screen only.  Remove what exists for
phones and tablets:
- web/app/tablet.js (screen wake lock, "Install as an app", the iOS
  add-to-home-screen hint) and its Settings rows (Keep this screen awake,
  Install as an app); web/manifest.webmanifest, the manifest link and the
  home-screen icon sizes only it uses.  Keep the reconnect re-sync that
  lives there (it matters on a laptop's Wi-Fi too) - move it into main.js.
- Gig mode turning itself on for touch screens (`pointer: coarse` in
  main.js); the Gig mode switch itself stays for a laptop at a gig.
- The phone / small-screen layouts in app.css (the max-width 820 / 700 /
  560 / 520 / 480 / 380 px rules, the phone bottom bar with its Blackout)
  - with a sensible minimum window width instead.
- The DJ-booth remote page (web/remote.html, web/remote/, the Settings
  link to it): it is a phone page.  OSC in stays (Companion, QLab and
  other desktop apps use it).
- Tablet wording ("on phones and tablets", "a tablet at the DJ booth",
  "turn auto-lock off in the tablet's settings", touch hints) in tooltips
  and help.
- The selftests for the removed parts (wake lock / install / remote page),
  and the tablet notes in item 3 of A1.
Keep: pointer events (they work with a mouse), the floor map on the Move
tab (useful on a desktop), full screen for the buttons page.

## A0. Full debugging pass (DONE, 2026-09-30)

Tools: `tools/rigcheck.py` (every light type + ~15 brands + CO2 / flame /
spark / confetti / hazer / laser, hung / stood / dragged / snapped on
trusses, a pole and a pipe in an L-shaped room; every action and button
kind; DMX vs 3D feed: 4,266 checks) and `tools/rigcheck_3d.mjs` (the same
lights in the real visualiser: model, beam, where it lands, SFX firing). Both
retired 2026-10-16 (their beam maths predated the lights' base yaw);
`gigcheck.py`, `vischeck.mjs` and the selftest cover the same ground.
Fixed:
- **Lights looking at the roof after "aim here":** a mode with fine pan but
  no fine tilt got a 16-bit tilt (full tilt, also on the rig); an
  unreachable spot left the light at home (up) - now as close as it can and
  it says so; lights high on a tower stood upright (now hang above 2 m);
  a light dragged up past 2 m kept "standing"; the solver used one pivot
  height for every model (now each 3D model's); scanners aimed as if the
  beam left upwards.
- **RGB-only lights (3/4/6-ch PARs, bars, panels): "Full" did nothing.**
  A virtual dimmer now scales their colour (white with none set) for the
  fader, cues, flash / dim buttons and the master.
- "Shutter, strobe, reset" channels were maintenance (light never opened);
  default modes skipped 1-channel "sound active" modes but still picked
  SFX modes that can't fire; lamp-only lights show lit (Ready? warns).
- Rigging: bars can be turned (rotate tool, Turn 90/45), resized, stood
  up / laid flat, hung from the ceiling; a drag stays inside the room and
  snaps to the ceiling; rigs off-screen or level with the camera (low
  rooms) are framed when selected; a resized room scales its zones.
- Programmer: stray "null" text on the FX / colour tabs; SFX-only
  selections no longer get Level / FX tabs.

# Part B - the first items

## 1. Bug fixes (DONE)

- **(DONE) Laser "hold" sticks on; needs a second click to stop.**
  `web/app/program/fxpanel.js` `holdButton`: the Laser tab re-renders while the
  button is held (attribute reloads on every snapshot), the element under
  the finger is replaced, and the browser sends `lostpointercapture` to the
  document instead of the old element, so the release is never sent.  Also
  press/release are two independent HTTP requests to a `ThreadingHTTPServer`
  and can be handled out of order (a quick tap can end as "on").  Fix: one
  window-level pointerup/cancel that releases every hold, plus a per-owner
  sequence number the engine uses to ignore a stale "down".  Same pattern in
  `web/app/buttons/quickbuttons.js`.
- **(DONE) FX tab "Stop" and Looks tab "Record" flicker / sometimes unclickable.**
  `web/app/program/programmer.js` `refresh()` runs on every `lite` push and rebuilds
  `renderRunning()` and `renderLooks()` from scratch, many times a second; a
  click needs the same element from mousedown to mouseup.  Fix: keyed
  re-render (only when the content changes), as `renderOpenWarning` does.
  Sweep every panel for the same pattern.
- **(DONE, Move tab) Circle (and pan sweep, tilt bounce, figure-8) make movers go berserk.**
  `app/effects/fxlib.py` `_circle` etc. write 0..1 of the FULL pan/tilt travel
  (540 x 190 deg after `logical16`) at one cycle per second by default.
  Fix: move around the head's current position with a `size` knob (default
  ~20% of travel), a slower default (~4 s per circle), and cap the rate by
  the model's calibrated motor time (`motion`).

## 2. Every channel gets a control (DONE: aux1..aux24, PARSER_VERSION 7)

Channels whose label maps to no role become `raw` and have NO programmer
control (held at 0).  Example: Chauvet Intimidator Wave 360, 33 ch (QLC+):
ch 4 Continuous Pan Rotating, ch 9 Built-In Auto Tilt, ch 28 Heads On/Off,
ch 29 Auto Programs, ch 30 Program Speed.  Fix: expose every non-maintenance
channel under its own name on the Beam tab, its capability ranges as chips,
recorded in cues (needs unique per-channel roles for unnamed channels).

## 3. Multi-head / multi-cell fixtures (DONE, see 15)

Channels that repeat per head collapse onto one role, so one control drives
all heads.  Example: Wave 360 has 4 heads - ch 5-8 tilt x4, ch 11-26 RGBW x4,
and ch 3 + ch 10 share `speed`.  Fix: sub-fixtures (#9.1..#9.4) selectable
alone or together, per-head values, and effects that run ACROSS the heads
(colour chase, rainbow, tilt wave).  Also covers zoned LED bars.

## 4. Group buttons and laser recording (DONE)

- The group chips (yours and the automatic ones): tap = select the group,
  hold = flash that group (`group_flash`, never stored or an undo step).
- Laser tab: **Record as a cue…** (the cue dialog) and **Make a laser
  button** (`quick_from_laser`: an on / off laser button from the laser
  look in the programmer, on the first empty slot).  Output stays
  armed-only.

## 5. Programming and cues redesign (DONE: items 10, 16, 8 Looks)

- Programmer: one attribute grid for every fixture type, plus a bar showing
  what is in the programmer, each with its own clear.
- Cues: a real cue list (number, name, fade, follow, drag to reorder, inline
  edit), current and next cue on every playback, Update / Merge / Replace
  when recording over a cue.
- Looks: palette tiles with a live colour/position preview.

## 6. Patch safety (DONE)

- (DONE, item 14) DMX map per universe with clashes in red and "Move #n".
- **(DONE) Change fixture type** (a light's ⋯ menu, or the selection):
  number, place, rigging, name, groups, cues and looks stay; the address
  stays when the new footprint fits, else the first free block (and it
  says so, and which cue values the new type has no channel for).
- **(DONE) RDM** (fixture list ⋯ → Ask the lights): over Art-Net
  (ArtTodRequest / ArtTodData / ArtRdm, app/connect/rdm.py) each RDM light says
  its maker, model, DMX address, channel count and mode; the list shows
  it against the patch - ok, "different" (→ Change type…), "new" (→ Add
  it) and patched lights that didn't answer - and "Set address…" sends a
  new start address to the light itself.  Tested against a fake node;
  needs a node with RDM switched on.
- **(DONE) Ready? check** (Show ▾, or the command bar): no lights, DMX
  clashes, unnamed channels, cues pointing at unpatched lights, no cues,
  stay-on-the-floor off, lasers, blind output, send errors, never saved -
  each with what to press.
- **(DONE) Show versions and export:** every save that changes a show
  keeps the one before (last 20, shows/versions/<show>/); Show ▾ →
  Earlier versions… opens one (the current show is kept as a version
  too); Export downloads the show file.

## 17. More 3D models (DONE)

Of the ~2,400 fixtures in the bundled libraries, 102 (in their largest
mode) fell back to the generic model.  Now 55: two new types with their
own models - **Scanner** (a lamp housing with a pan / tilt mirror, the
beam off the mirror, 44 fixtures) and **Effect light** (flower / derby /
moonflower: a dome of lenses throwing four beams, turning while lit, 22) -
and name matching for lasers, hazers, studio COB lights (fresnel model),
strobes and follow spots that the channels alone didn't give away.  A
selftest keeps every light type paired with a 3D builder.  The rest
(dimmer packs, colour-changer accessories, "Other") stay generic.

## 16. Cue list (DONE)

- Recording over a cue: Replace / Merge (adds the programmer's changes,
  keeps the rest) / Insert before; the cue keeps its name and times unless
  new ones are typed ("Update" used to rename it "Cue 2" and zero its fade).
- Record dialog: "Where" (new cue at the end, or over cue N) + the mode.
- Cue list: drag a row by its ⋮⋮ to reorder, "Update ▾" (merge / replace
  / record before), live refresh (not while typing).
- **Effects in cues (DONE):** the effects running on the programmer's
  lights (or the selection) are recorded into the cue and leave the
  programmer; GO starts them, the next cue replaces them, release stops
  them; merge swaps an effect of the same kind; saved with the show.  The
  cue list shows them (⚡ Circle).
- **Part times (DONE):** a cue's level, colour, position or beam can have
  a fade of its own ("parts" in the cue list), e.g. colour snaps while the
  movers glide 4 s.

## 15. Multi-head lights (DONE)

A Wave 360's four tilts and RGBW cells: a value for one head is kept as
`red@2` / `tilt@3` (merge: LTP, a running effect wins; limits and invert
apply; a button setting the whole role covers every head); the frame
writer sends the k-th copy of a role its head's value.  set_colour /
set_attribute take `cell`; the programmer shows "Heads: All 1 2 3 4"
for such lights and sends only to the picked heads; cues and looks keep
per-head values; effects run "across each light's heads" (colour chase /
rainbow step head to head); a tilt wave across the heads on the Move
tab; a multi-head 3D model (heads on a bar, each tilting and coloured on
its own).

## 14. Patch safety: DMX map and clashes (DONE); LED extras (DONE)

- Every overlap between two lights' channels is found (the load-time check
  missed a light starting inside an earlier one: 20 + 13 ch vs 25), shown
  as a red warning above the list with "Move #n" (first free block), and
  in a DMX map (512 squares per universe, clashes red, per-light list).
- The Colour tab adds White / Amber / UV / Lime sliders on top of a pure
  picked colour, for the lights that have them.
- (Change fixture type and RDM: DONE, item 6.)

## 13. My venues, room shapes, rigging up front (DONE)

- "Venues ▾" in Arrange: save this venue (room, rigging, zones, objects,
  and - if you say so - the lights with their addresses and positions),
  open a saved one (room and lights, or room only), delete.  Stored under
  shows/venues/, never listed as a show.
- "Draw room shape" (any outline: L-shaped, custom) and "+ Truss",
  "+ Pole" (a vertical pipe), "+ Pipe" up front; the rest under "+ More".
- **(DONE)** Reshaping or shrinking the room brings rigging (and the
  lights hung on it) and objects back inside the new walls; a truss slides
  in whole, keeping its length, when it fits.
- **(DONE)** At start-up, an empty desk with saved venues asks "Where are
  you playing tonight?" (once per browser session).

## 12. Gig mode (DONE)

Every control at least 44 px (40 for chips / small), text 12 px and up,
row menus always shown: on by itself on phones and tablets (pointer:
coarse), a "Gig mode" switch in Settings for a laptop.  Phones keep a
Blackout button in the bottom bar on every tab.  Measured: 0 visible
buttons under 40 px on a 390 px phone and a 1024 px tablet (was 64 of 96
under 32 px on a laptop).  Also done: only the playbacks in use plus one
"+ Record a cue" slot; 3D labels are "#7" (full name on hover or for one
light) and never pile up; the status bar reads "BLIND - safe to program,
nothing reaches the lights" / "LIVE - the lights follow the console", the
numbers on hover.

## 11. Grouping for big rigs (DONE)

- Automatic groups (never stored, follow the rig): one per kind of light
  ("LED PARs 12", "Moving spots 6") and one per truss / pole / pipe they
  hang on (attached, else the nearest), plus "Floor".  Dashed chips above
  the list; tap selects, Shift adds.
- Lights of the same model patched in a row fold into one row
  ("LED PARty RGBW × 12 · 1.049-1.115"): tap selects them all, ▸ opens.
- Selection bar: "6 selected · Moving spots" and Odd / Even / Left / Right.
- Buttons can aim at an automatic group (and a split of it) and follow it.
- Shift-drag on the stage draws a box and selects the lights inside.

## 10. Quick fixes from the audit (DONE)

- ARM lasts 10 min, 1 hour or **until you disarm** (remembered); a laser
  switched on has no time cap of its own (the library's 600 s is ignored):
  ARM / KILL FX is its safety.
- Programmer tab dots use the same kinds as the "In the programmer" bar.
- Programmer tabs wrap onto a second row; fixture names show on two lines.
- Lights with no dimmer: the Level tab shows big On (open) / Off (closed)
  instead of a fader that does nothing.
- Colour-wheel-only lights: their wheel colours lead as big buttons; the
  picker waits behind "Pick any colour".
- (The laser hold sticking and FX Stop / Looks Record flicker were fixed
  earlier; the button editor's cut-off dropdowns are gone with item 9.)

## 9. Buttons as customisable as possible (DONE)

Added 2026-10-08 (asked: shape, size "and other stuff"): any tile size
1-4 x 1-3 (`w` / `h`; old "wide" / "tall" / "big" still read and are
still written for older desks), shape, fill, text size, name only, blink
while on (off under reduced motion), icon only, 32 icons, a dot on a lit
tile (not colour alone), a page's own grid (`quick_layout`: 4-12 across,
rows, row height; up to 48 a page), Copy / Paste look (`quick_style`), a
live preview in the editor.  Fixed on the way: page names were lost after
a restart (the autosave didn't keep them).

Done: every option in the button editor is a tap.
- **Lights:** all, the selection, a group or a type, or only the odd /
  even / left / right half of them.
- **Does:** flash (level, a colour or "keep their colour"), dim to a level
  (a ceiling, `cap` in the merge), colour, strobe (rate + colour), blackout
  these lights, an effect with its own knobs (arc / direction / size /
  speed for movements), **Mix** (any of level, dim, colour, strobe,
  blackout plus up to 4 effects), and **From the stage** (captures the
  programmer's values and the effects running on those lights).  GO,
  release, preset, SFX, fog, laser, ARM and KILL FX as before.
- **Behaviour:** hold, on / off, a timed shot; "turn off after N s"; radio
  groups ("one at a time with…").
- **Looks and layout:** its own tile colour; 8 named pages; drag to move,
  Alt-drag to copy, onto a button to swap; Duplicate.

- **Fades (DONE):** Fade in / Fade out (0.5-5 s) on flash, dim, Mix,
  From the stage and blackout buttons.  Brightness eases up on press and
  down on release (effects and movement keep running under it); pressing
  again mid-fade picks up from where it is.
- **Keyboard key (DONE):** one letter or digit per button, shown on the
  tile.  Holding the key holds a hold button; the console's own shortcut
  keys (B, X, A, L, C, R, O, I, D, G, F, /, ?, Space) can't be taken.

- **Tile size and icon (DONE):** Normal, Wide (2 across), Tall (2 down)
  or Big (2 x 2), using the empty spaces next to / under it (the editor
  says when they're taken; it then shows at normal size).  16 icons
  (bolt, sun, moon, star, heart, fire, snow, drop, music, strobe, spin,
  sparkle, eye, stop, up, down) drawn in the tile colour.

- **Button speed (DONE):** effect, My move and Mix buttons have a speed
  of their own (¼× to 4×, times the Speed master, or "Own speed" to ignore
  the master).  Live: scroll on the tile or right-click it; the tile shows
  the speed when it isn't 1×.  Changing it live is not an undo step.

- **MIDI note (DONE):** each button can take a note (0-127); "Learn"
  in the editor waits for a pad hit on the desk's MIDI input.  A note given
  to a button plays it ahead of the MIDI map file; note off lets go of a
  hold button.  The tile shows it (♪36) next to its keyboard key.

- **MIDI on this device (DONE):** Settings -> "MIDI on this device" (Web
  MIDI, Chrome / Edge): a controller plugged into the tablet or laptop the
  browser runs on plays the buttons; off until switched on, so a controller
  heard by the desk too never plays a button twice.  Learn listens to both.
- **Speed by touch (DONE):** in gig mode effect tiles show their speed
  badge; tapping it opens the speed menu (a long press would fight with
  holding a hold button).

**My moves (DONE):** "+ Save this as my move" on the Move tab; tap a move
to play it on the selected lights, tap again to stop; ⋯ to update it to
the knobs now, rename or delete; "My move" on a button follows the move
when it is updated; saved with the show.  As agreed: save a movement (shape, arc, direction, size,
speed, wave, where it is centred) under a name and pick it from a list on
the Move tab, next to a light's built-in programs.  It runs and loops on
any selected lights until stopped: not a cue, and not tied to particular
lights or a venue.  It can go on a button or into a Look.

## 8. UI/UX overhaul (DONE: items 9-17; audited with a 21-light mixed rig)

Found in the audit (same features kept, all of it re-laid out):

- **Gig-readiness:** 64 of 96 visible controls are under 32 px (GO / back /
  stop on faders, tabs, chips); 9 text sizes from 9.5 px; muted grey on
  near-black.  Target 44 px, text >= 12 px, 4.5:1 contrast; Blackout / GO /
  GM always on screen (the phone layout has no Blackout without a tab switch).
- **Type-aware programmer:** Level shows a dead dimmer fader for lights
  without a dimmer; Colour shows an RGB picker + 25 swatches on wheel-only
  lights; tab dots disagree with the "In the programmer" bar (shutter is
  Level in one, Beam in the other).  Lead with each type's own controls.
- **Clutter:** 10 empty "Record a cue here" playbacks; fixture names and
  button-dialog options truncated; programmer tabs cut off ("Setu");
  status bar shows raw Art-Net addresses.
- **Visualiser:** the crowd hides the rig and floor-level lights; head
  labels overlap; lights are tiny at default zoom.  Truss / pipe / tower
  (vertical when its ends differ in height) and a drawn room outline already
  exist in the engine but are hidden behind Arrange -> Draw room: make
  "Truss - horizontal / Pole - vertical / Pipe / Stand" first-class tools.
- **Venues:** no save / load per venue (a venue lives only inside a show).
  Add a venue library: room, rigging, positions and patch per venue.
- **Custom buttons:** the button dialog works but hides its options in
  truncated dropdowns; make "which lights" (selection, all, a group, a
  type) and "what it does" (flash, dim, colour, flash red / blue, strobe,
  movement, a saved look) tap choices.
- **Looks (DONE):** the Looks tab is named look tiles (colour preview,
  tags); "+ Save look" with a name and what to include (level, colour,
  position, beam, effects & movements, other); a look keeps its effects
  and its lights, so one tap with nothing selected brings the whole thing
  back (on a selection, it plays there); update / rename / make a button /
  delete from ⋯.  Palettes sit under a fold.  (DONE since: a search box
  once there are 7+ looks - name, colours, effects, kinds of light; a look
  keeps the kinds of light it was made on, so where its lights aren't
  patched it plays on every light of those kinds, and ⋯ → "Play on every
  LED PAR" does that on purpose.)
- **Effects:** ARM switches itself off after 10 min (`_a_fx_arm` default)
  and disarming stops the lasers; laser latch buttons cap at 600 s.  Offer
  "armed for 10 min / 1 h / until I disarm" and laser ON until stopped.
  Confetti (one load) wants hold-to-fire; CO2 quick 0.5 / 1 / 3 s shots.
  (DONE: ARM until disarmed, lasers uncapped, CO2 / flame / sparks hold +
  quick shots, confetti fires only after a 1 s hold, haze Off / Light /
  Medium / Thick.)

## 7. Move tab: floor-safe movement for every light, simple speed (DONE)

Built: one-tap spots and formations from the venue, nudge arrows, movement
tiles with direction / arc / size / speed / wave / lock, Speed master,
per-light range (Set top / bottom / left / right), dance-floor safe zones
for every mover + Check the floor, a light's own spin / program speeds,
laser safe zone (beam height / size), FX tab without movements, Tools ->
Setup, "In the programmer" bar with per-kind clear.  Since: Tap tempo on
the Speed master (120 BPM = 1×), "Make a button" and "Record as a cue…"
straight from a movement, "Make a button" on a saved move.  (The live
preview is the 3D view; no separate floor-map preview.)

Replaces movement spread over Position / FX / Tools with ONE "Move" tab.

- **Where it points:** top-down floor map; tap/drag aims the selection (aim-at
  from each head's venue position).  Old pan/tilt pad behind "Fine".
- **Stay on the floor (every mover, on by default):** draw the dance floor
  once (or use the venue zone); each light's pan/tilt safe zone is computed
  from where it hangs; "Check" points all movers at the floor's front / back
  / left / right edge to nudge any that are off.  Shown as a green zone.
  Effects FIT inside the zone (not clipped).  New lights get it on placing.
  Lasers get a laser safe zone (beams off audience eye level).  Static lights
  (PARs, bars, SFX) show "no movement".
- **Movement tiles:** Circle, Sweep, Bounce, Figure-8, Turn; knobs:
  direction (CCW / CW), arc (90 / 180 / 360), size (S/M/L), speed,
  together / wave; live preview on the map; Record as cue / Make button.
- **Speed, made easy:**
  - one Speed control per movement (very slow ~30 s per turn ... fast) with
    1/2x / 1x / 2x;
  - a light's own spin/programs as plain controls: Spin CCW / stop / CW +
    spin speed slow->fast (Haze maps into ranges like "1-127 CCW fast->slow"),
    built-in tilt speed and program speed as slow->fast sliders;
  - a Speed master fader next to GM: slows/speeds everything that moves
    (effects and lights' own spins), 1/2x, 2x, Tap tempo; also caps each head
    at its motor's real speed (motion calibration).
- **Tidy:** FX tab = colour/brightness effects only; Tools -> Setup; an
  "In the programmer" bar with per-attribute clear.

Build order: (1) engine - movement relative to aim point with size / arc /
direction / speed, fitted to safe zones (also fixes Circle), speed master;
(2) Move tab UI; (3) floor drawn once + auto safe zones + Check; (4) spin /
built-in speed controls, laser safe zone, tab tidy.
