# Backlog

Work agreed with the operator.  **Part A is the open plan**, in the
suggested order; Part B (items 1-17) is DONE and keeps the notes on how it
was built.  Each item notes the cause already found in the code, so
whoever picks it up starts from the diagnosis, not from scratch.

# Part A - the plan (open)

## A20. UI/UX review (2026-12-22): what is wrong on screen - redesign on `claude/serene-gates-72o24y`, waiting for the operator

Found by running the desk (club night template and the 20-light test rig)
at 1280x720, 1440x900 and 1920x1080, with no AI key.  The
redesign on that branch (pages in a column on the left, the output on the
right, 23 December) deals with the six faults and with most of the smaller
ones below; the operator has yet to try it, so nothing here is closed.
Still to check on a real graphics card: "Drop" close to white in the 3D.

**Six faults, in this order:**

1. **BLACKOUT can't be reached while a dialog is open.** `.modal-scrim`
   (parts.css) and `.cmdbar-scrim` (copilot.css) lie over the rail, and the
   keyboard shortcuts are off (shortcuts.js), so there is no other way.
   There is also no Blackout in Set up or in the 3D's own window.  The rail's
   Blackout should sit above every scrim, on every screen.
2. **"red" + Enter + Enter in the command box clears the venue.** `candidates()`
   (cmdbar.js) matches any keyword that *starts* with the word, so "red" finds
   "redesign"; then `resetVenue()` (venuepanel.js) has "Clear, keep the walls"
   as its primary, focused button.  14 things went, Undo brought them back.
   A destructive action must never be the first hit on a loose match, and
   Cancel should have the focus.  The box also doesn't know colours, palettes,
   looks or effects ("strobe" offers Tonight's rider first).
3. **Position -> Point is cut off on a laptop.** `.prog-body` is
   `overflow: hidden` there (program.css): at 1440 the Tilt field, Mirror and
   every second position palette can't be reached; at 1280 the right arrow
   goes too.  Fine at 1920.
4. **Notices cover the controls in Play.** `.hintbars` (parts.css) lies over
   the group faders and the Copilot's Hold to talk, and over Settings.  The
   Blind notice shows twice at once (`.hintbars` and helpmode.js's
   `.stuck-hint`).
5. **The offline Copilot drops words silently.** "make it blue and slow" plans
   only the colour and never says "slow" was left out, nor which lights it is
   for.  (Its header also says "On this computer" with no offline AI
   installed.)
6. **Small:** the API key and Model fields in Settings -> AI are 19 px high
   (`flex: 1` in a column field, dialogs.css `.ai-panel input`); Arrange's hint
   names W, E and Del, which are off (venuepanel.js, stagepanel.js).

**Smaller, for the redesign:**

- Level's Full / Out move by up to 52 px between the programmer's tabs.
- One white means both "on" and "press me" (Position: Dance floor / Start
  roaming).
- One thing, several names: Cues / Playback 1 / PB1 / Fader 1, while P1-P4 are
  pages; lights / heads / fixtures; Level / Dimmer / Intensity.
- Two padlocks in Play that do different things; Release all beside Release
  buttons.
- The desk's buttons don't say HOLD or ON / OFF; the phone remote's do.
- The button editor in the dock has about one row of room at 1440x900.
- The lights' "more" menu runs the full height of a 900 px screen.
- Move shows four rows all called "Spin" on a Sharpy Plus.
- The template's own palettes read "A High-Energy Cl..." five times.
- The 3D is off in the main window; the switch is far down Settings -> Screen.
- "Drop" in the club template is close to all white in the 3D at the exposure
  it starts at (seen without a graphics card - check on a real one).
- Set up: each next step has two buttons that do the same.
- Texts for developers on screen: "DMX_HOST in .env".

## A19. Easier, and what's missing (review 2026-12-14, agreed: "do all")

The review: the desk does a lot (278 actions, 10 Settings pages, 27 tabs);
what holds it back is too many ideas to learn, words that mean two things
and screens that don't fit a laptop (1440x900).  In this order:

1. **Clean-up, no new features:**
   - one "live": the screens are Set up / Program / **Play**; the output's
     switch (Blind / LIVE) is the only "live";
   - the Program screen fits 1440x900: the buttons fold away while
     programming, the Level column's note doesn't run over its buttons,
     the colour page isn't cut off, a light's shutter warning sits on that
     light (patch / Beam), not above the colour wheel;
   - one **Save**: what is on the lights, as a button, the next cue, or both;
   - one AI box: the command box and the Copilot are one way in;
   - first-time questions (lock for tonight...) as a bar, never a dialog
     that blocks the screen;
   - Set up: one **Next step** button to what is left to do.
2. **Run by the clock** (house look at 18:00, autopilot from 23:00, off at
   03:00) - DONE 2026-12-14 (app/engine_clock.py, Play -> By the clock…).
   (Timecode in was already there: Music -> Follow timecode, MTC and LTC.)
3. **Import a QLC+ show** (.qxw: lights, scenes, chasers) DONE 2026-12-14:
   Show -> Open a QLC+ show… (also Set up's lights step and the command
   box). Lights at their address (generic RGB/RGBW from the mode name, a
   dimmer pack as a light per channel), every scene a cue, every chaser /
   sequence its own cue list that steps with the QLC+ times. EFX and RGB
   matrices come too (2026-12-14, second pass): each a one-cue list running
   the movement (a square / diamond / leaf as a movement shape) or the
   nearest pixel pattern over its group; the group's grid gives a panel its
   wiring. The virtual console, the timeline, scripts and picture matrices
   are named, not brought in.
   **LED panels** (same day): a panel is a grid (app/pixels.py grid_of,
   set_grid / Panel layout…), pixel patterns (run_matrix: stripes, wipe,
   plasma, waves, sparkle, balls, rings, checker, chase, scrolling text),
   and Draw on the panels… (frames, kept as a picture, played "on each
   panel"). Buttons and cues keep patterns and drawings.
   **Times per light in a cue** was already there (the review was wrong):
   a cue's Delay and fan (delay_s / fan_s / fan_dir, the cue dialog).
4. **A sheet to print**: already there (the review was wrong): Show ->
   Paperwork… (light plot, patch sheet, rigging; print / PDF) and the
   patch CSV export.
5. **Ideas** (2026-12-14):
   - DONE **Safe start**: going live (or opening a show live) fades up from
     black over 3 s (Settings -> Output; real output only).
   - DONE **The night's recap**: counted while live, kept when the output
     stops (last 30), offered in a bar; Copy as text.
   - DONE **Hand over to a guest** (the house show): the lock menu locks the
     desk and prints a one-page handover sheet (also on Paperwork).
   - DONE **Practise at home**: the Sound window plays a recorded set and
     the desk listens to it as to the room (124 BPM heard as 123.8).
   - DONE **Tonight's rider**: paste a rider; plain rules find the lines
     about the lights, quote them, offer strobe safety / disarm; the AI
     operator is told.
   - DONE **Make it look like this**: a photo's main colours in the browser
     (no AI), spread across the selection; a seeing AI copies the whole look.
     Not yet tried with a real vision model.
   - Kept as it is: **the phone remote** is already simple (Buttons, Faders,
     Cues, a screen lock, Blackout, Master, Release all).
   - Open: **the room lined up from a photo** (needs a vision model and real
     photos of a rig to get right); **the installed app restarts into its
     update on Windows** (tools/update.py already updates a git install; an
     installer feed needs a signed release channel); **a second operator**
     (the desk has one programmer; two people programming at once is a
     bigger change - two screens already share one programmer).

**Later (keep on the list):** languages (A14 item 1 - Swedish first).
**Waiting on things the cloud can't do:** Ableton Link against Live, a
real NDI source, the offline AI on the operator's PC and a vision model
reading a real photo, the signed Mac app (an Apple account), the report
relay (a Cloudflare account), Pro DJ Link phrases (a CDJ-3000), the last
248 lights' gobo pictures (a GDTF Share account).

## Next, in this order (agreed 2026-09-30)

1. **(DONE) Desktop only** (item A6 below): the phone / tablet features are out.
2. **(DONE) Review everything since PR #30** for bugs, then a full mock gig
   in the browser (patch, venue, cues, buttons, timecode, roam, blackout);
   fix what breaks.  Found: 7 review bugs (trim height, macro undo, bad OSC
   packets, colour-match throttle, 0-255 positions, camera reframe, colour
   calibration order); in the gig, the Add dialog kept a stale fixture after
   a search, and Record cue was only reachable from the Level tab (now on the
   programmer bar too).
3. **(DONE) Finish item 23** (AI that programs): 3D preview before a roam /
   effect is applied; "the back truss chases red and white on the beat
   during the drop"; "build me 8 buttons for this rig"; "a 32-bar
   build-up" on the timeline.
4. **(DONE) On the beat:** buttons / strobes that fire on the next beat; Ableton
   Link; effect size from the sound; an audio-input picker.
   Done:
   * Buttons fire on the next half beat, beat, 2 beats or bar. The desk
     setting is on the Buttons page; each button can override it (Fires).
     A press just after the beat counts as on it, and a tap between beats
     gives a hit on the beat.
   * Ableton Link, listen-only (app/link.py). Discovery and clock
     measurement give the tempo and the place in the bar. Tested against a
     fake peer on localhost, not yet against Live itself.
   * A sound link to the effects' size (movement size, dimmer depth).
   * An input picker in the Sound dialog, remembered per computer, falling
     back to the default when unplugged.
5. **(DONE) Effects:** two-colour gradients across the room; bars / panels as
   pixels; images / video mapped onto the rig; step effects in cues and
   buttons; a key-frame shape editor for movement.
   Done:
   * **Pixels** (app/pixels.py): every cell of a pixel bar or panel is a
     pixel at its own place along the bar; other colour lights are one.
   * **Gradient** (FX tab -> Paint the rig): 2-6 colours across the room
     in any direction (left-right, stage-out, up, centre-out, round),
     still or scrolling, or locked to the beat.
   * **Pictures / video**: a picture is shrunk in the browser (at most
     64 px a side) and kept with the show. A video plays in the browser
     and its frames go to the desk while it plays. Either is laid over the
     rig seen from the front or from above.
   * **Step effects, gradients, pictures and shapes in cues**: recorded
     and played again on GO. A button can run a step effect (on the beat
     too); "capture" buttons take running step effects.
   * **Shapes** (Move tab -> Shapes): key points on a square, smooth or
     straight, with presets (triangle, square, star, wave, zig-zag). They
     run with the Move tab's size / speed / direction / wave, and are kept
     with the show.
   * Fixed on the way: speeds below 1 given to the new actions were rounded
     to whole numbers (an integer clamp).
6. **(DONE) Instant buttons from moves** (asked 2026-10-01): when you are done
   setting a movement up on the Move tab (a roam over your own zones, a
   preset movement with its knobs, a shape), one press makes a button that
   plays exactly that, with no cue in between. The button is only for the
   lights selected when it is made, or the selected group (kept as the
   group, so lights added to the group later follow it). It keeps the
   zones / shape, speed, size, direction and beat lock. Today a roam can
   only become a button through a cue and a GO button. The Move tab's
   "Make a button" covers only preset movements and saved moves, and
   targets the movers rather than the group.
7. **(DONE) Follow speed in the engine** (asked 2026-10-01).  The Follow speed
   (Move tab -> Aim: instant / fast / medium / slow) already moves the real
   lights: the glide changes the pan / tilt sent on DMX, not just the 3D
   view.  But the glide is worked out in the browser:
   * a hidden or minimised tab slows its timers to about once a second,
     so the real lights move in jerky steps;
   * closing the page mid-glide leaves them where they are;
   * new positions go out about 14 times a second, not at the full DMX
     rate.
   To do: the browser sends only the target and the speed.  The engine
   glides the pan / tilt at the full 40 updates a second, whatever the
   browser does, the same for every screen.  Optional: use the fixture's
   own pan / tilt speed channel when it has one.
   Done (6 and 7):
   * Move tab -> Make a button (also in the Roam row) makes the button at
     once for the roam / shape / movement running on the selection. It is
     for the selected lights, or their group (kept as the group).
   * aim_at takes `glide`: the engine moves the aim every frame (glide
     state, a tick in the frame builder) and lets go when the lights are
     moved by hand. The live feed shows where the beams are.
   * Fixed on the way:
     - Slow roam (0.5) ran at 0.05: an integer clamp. Button seconds and
       strobe Hz were rounded the same way.
     - No way to stop effects without clearing the lights: an Effects chip
       (×) on the programmer bar and Stop mine. Clear and the chip leave
       cue / button / timeline effects playing, and each running effect
       says where it comes from.
   * The fixture's own pan / tilt speed channel: not used yet.
8. **(DONE) Show only what a light can do** (asked 2026-10-01):
   * The pan / tilt pad (Move tab, programmer) shows a light's real travel.
     That means its pan and tilt degrees from the fixture file (a 180° pan
     scanner, a tilt-only bar, a head with limited tilt) rather than the
     full square for everyone. Places it can't reach are greyed out, and
     the readout is in its own degrees. With several lights selected, the
     pad shows the range they share.
   * The 3D view, the aim tools (Follow me, the floor map, spots) and the
     movement effects respect the same limits.
   * No colour or movement controls on a unit that hasn't got them. The
     tabs already hide by channel for the whole selection, but the Laser
     and SFX panels can still show colour and move controls for a laser or
     CO2 that has no such channels, and a mixed selection shows controls
     some of its units can't use. To do: audit every panel per unit type,
     hide what a unit lacks, and say which selected lights a control won't
     reach.
   Done:
   * The pad: `pad_info` (axes, degrees from the fixture file, the part all
     selected lights can reach: their limits, the dance floor when it is
     locked).  The pad greys what they can't reach, labels its edges in
     the lights' degrees, reads out in degrees, and a drag stops at the
     limit.  A light that only tilts (a CO2 jet) gets a tilt-only pad and
     sends tilt only; one that only pans, pan only.
   * The Move tab: movements a light can't do are hidden (only Bounce for
     tilt-only; Sweep / Fan for pan-only).  Aim / follow / spots / roam
     need pan and tilt, so tilt-only lights get a note to use the pad.
   * Level / Colour / Beam / FX tabs count real lights only.  A laser's or
     effect machine's colour channels (a laser's red / green / blue diode
     channels) are on its Laser / SFX tab ("Other channels"); colour and
     level never reached them anyway.  A mixed selection keeps the tabs for
     its lights.
   * The output already clamps every value to a light's limits, so the
     3D view, cues and movements respect them too.
9. **(DONE) A real AI assistant** (asked 2026-10-01; replaces "more copilot
   commands").  Today the copilot is one shot: one message in, one list of
   allowed steps out, Apply.  Without a key it is the offline keyword
   compiler, which really is hard-coded.  It should work like an assistant:
   * **A loop, not one shot.**  Tools (read the rig / programmer / cues /
     DMX, set lights, record, make buttons, a 3D snapshot...) that the
     model chooses and chains itself, many steps a request.  It sees the
     result (DMX values, the 3D picture) and corrects itself ("the movers
     hit the ceiling" -> it checks the aim, re-aims, checks again).
   * **Feelings, not commands.**  "Make the drop hit harder", "more
     sunset", "calmer for the speeches", "this looks cheap, fix it".  It
     chooses colour / level / movement / timing and says why in a line.
   * **It talks back.**  It asks when unclear ("back truss or upstage
     truss?"), suggests ("a blackout hit on the 1?"), and answers about the
     show ("why is head 7 dark?" -> "parked since cue 3").
   * **It sees.**  The 3D view as a picture ("the left side looks empty");
     a dropped-in photo to match.
   * **It remembers.**  Your style, the venue, what you kept or undid
     ("warm white for speeches"), per show and per user.
   * **With the music.**  Optional: it follows tempo, sections and drops,
     suggests the next look, or runs an "AI operator" mode you can take
     over at any moment.
   * **Safety stays.**  3D preview first, one Ctrl+Z, never arms the
     output / fires pyro or CO2 / deletes without asking; the offline
     compiler stays as the fallback with no key.
   * Works with the Gemini key in `.env` (tool use); a stronger model is
     smarter.  The key stays in `.env`, never in the repo.
   Done (app/assistant.py, /api/console/assistant, the copilot chat):
   * A tool loop (up to 14 rounds, 40 actions).  Tools: look_at_rig,
     check_lights (level, colour, where each beam lands - a floor point and
     its zone - and the effects on it), music (tempo, sound, timeline part),
     do (the copilot's allowlist plus gradients, shapes, buttons, beat /
     space locks, highlight, tempo), ask (a question with answers to tap,
     the turn stops), remember / forget (notes kept in
     data/assistant_memory.json, given to it every turn).
   * The conversation is kept per screen; New chat starts over.
   * Preview in blind, Keep / Throw away; the whole turn is one undo
     step.  An AI failure half-way leaves nothing behind.
   * It sees: a small JPEG of the 3D view with each message (switchable),
     and a photo you attach, paste or drop.
   * Tested with a scripted model, with a stand-in OpenAI-compatible
     service end to end in the browser, and against Gemini itself (free
     plan) on a club rig: sunset on the dance floor, "the drop needs to hit
     harder", "why is head 2 dark?".  What that taught:
     - the free plan allows 15 requests a minute: Haze now paces its
       requests, and on "too many" waits the time the service names (up
       to 70 s) and tries again, else says plainly when to try again;
     - aim_at takes a zone ("Dance floor"), not only a mark;
     - `do` accepts the action's settings flat as well as in params;
     - a question is answered, not acted on: it checks, then says.
   * Fixed on the way: the pad's pad_info and venue_info became undo steps
     ("Undo pad info"); every read-only action is now outside undo.
   * **Sees its own changes:** the AI can ask to look at the 3D view after
     what it did (see_3d, up to 2 a request): the request pauses, the
     screen draws the preview and sends a picture, the AI carries on and
     fixes what looks wrong.  Tried with Gemini: it asked to look.
   * **AI operator** (copilot -> ▶ Run the show…): the AI runs the lights
     live with the music - a first look at once, then one change every
     8 / 16 / 32 bars on the beat clock and straight away on a drop (Sound),
     each one undo step, from a brief ("house night, warm, purple and
     amber") and what it did lately.  A green AI RUNNING pill in the top
     bar; touching the desk (a cue, a button, a fader, the programmer -
     not selecting or the venue) or "I've got it" hands the lights back at
     once, and a change it was still thinking about is dropped.  It never
     arms or fires effects.  Tried with Gemini end to end.
   * Later, separate (not planned yet): the AI changing Haze's own code
     on request - a branch + PR made by a coding agent, tests run, you
     review and merge, Haze updates itself (never patching the running
     app).
10. **(DONE) Venue / 3D:**
   * Arrange -> + More: **Draw a door** (two clicks along a wall: it goes in
     the nearest wall, as wide as drawn, turned along it), **Draw pillars**
     (click where each stands, floor to ceiling, until Enter / Esc),
     **Draw a balcony** (two corners; the deck high enough to walk under).
   * **Align / distribute:** Shift+click rigging and objects (blue marks),
     then line their middles up left / centre / right, back / centre /
     front, the same height, or spread them evenly across, in depth or in
     height.  A piece of a shape moves the whole shape; lights on a rig go
     with it; one undo step.
   * **A ceiling height per area:** + More -> Draw a ceiling area (lower
     under a mezzanine, higher over the floor).  The 3D cuts it out of the
     room's ceiling and hangs it at its height with a drop round the edge;
     rigging under a lower one comes down, drags snap to it, trims and
     "hang under the ceiling" use it, the rigging report warns against it.
   * Fixed on the way: a truss seen from above could not be clicked (the
     click fell between its rods, or picked the stage under it) - an unseen
     hull along each rig now takes the clicks.
   * **LED screens** show a clip or picture from this computer (inspector ->
     Shows -> A clip or picture from this computer…): sent to the desk,
     kept by content, played back in the 3D.  Links still work.
   * **Real gobos:** a light's own gobo pictures from its library file
     (QLC+ / OFL, 554 pictures in app/fixlib/gobos.zip) are projected on
     the floor and walls for the slot the gobo channel is in; lights whose
     file has no pictures keep the drawn patterns.
   * **Shadows:** the crowd, performers, objects and the stage block the
     brightest beams (Crowd menu -> Shadows; off on Fast quality).
   Lens-flare streaks: DONE 2026-10-09.
11. **Output extras:** LTC timecode and OSC out DONE 2026-10-08; Pro DJ Link
    phrase data still open (it needs the players' database protocol and a
    CDJ-3000 to check against).

Dropped for now (maybe later): the phone room scan.

## A18. The 3D view, better than the other visualisers (agreed 2026-11-13)

Asked: compared with Capture, Depence, Vectorworks Vision, WYSIWYG,
grandMA3 3D, MagicVis and the DJ apps, make Haze's 3D the better option.
The audit (Zyped show and the 124-light test rig): beams were see-through
shells (no hot core, no brighter looking into them, gobos painted on the
shell, cut flat where the centre line hit, through people and truss);
brightness came from the beam angle only; 121 lit lights, 153 beams, only
32 reached the floor and 8 cast shadows; no bounce, no reflections; a
film-style colour curve turned bright red orange and green yellow; fast
strobes ran at the wrong speed (30 pictures a second, sampled); one haze
number for the room.  Kept: the fixtures, motors, gobos from the files,
the room, crowd, effects, screens, NDI - the lighting part is rebuilt.

1. **(DONE) A measuring stick:** tools/stagecheck.mjs (CI) - small fixed
   scenes handed to the real 3D code and read back pixel by pixel; a look
   book of a club scene saved to judge changes by eye.  It found a bug at
   once: the drawn "rings" gobo (and the petals' fade) never showed - a
   shader value first worked out inside another pattern's branch.
2. **(DONE) Colour-true picture, exposure, strobes:** the old film curve's
   contrast now works on each colour's brightest channel, so the hue and
   saturation the desk sent are kept (stagecheck: red, green, deep blue and
   amber pools within 3 degrees, dim and bright); only far past white does
   a colour run to white.  Exposure slider (stops, the lights untouched).
   Strobes counted from everything since the last picture, and the 3D draws
   every picture while one strobes: 2-30 Hz flash exactly that many times a
   second at 60 pictures a second, faster ones every other picture; random
   strobes keep their dice.  Calm flashing (Settings -> Screen & 3D): a
   steady glow, under three changes a second.  No auto-exposure on purpose:
   it would brighten a fade-out and hide it.
3. **(DONE) Real beams** (web/js/stage/beams.js, Medium and High): the
   room is drawn first with its depth; each beam's closed cone then only
   marks pixels, and per pixel the line of sight is cut against the real
   cone (maths, not the mesh), ended at the room's depth, and the haze's
   scattered light added up along it (8-24 steps, fewer through a narrow
   beam): the beam's light thinned by its spread (bright at the lens),
   forward scattering (Henyey-Greenstein, g 0.35), the same gobo / prism /
   split as the floor, a drifting 3D haze texture, the shadow picture of
   the brightest beams.  Drawn at half size, stretched back with the depth
   as a guide; FXAA on High replaces 4x multisampling (the depth must be
   readable).  Low keeps the old beams.  Found on the way: every shadow was
   on the wrong side of its light on WebGL 2 (three.js already turns
   render-target pictures over there; shadows.js turned them again), and a
   view set while the camera was still flying was overridden.  stagecheck:
   brightest at the lens, brighter looking into the beam, gobo shafts in the
   air, a balcony stopping half a beam with its shadow in the haze, a
   slanting beam reaching the floor all round.
4. **(DONE) Every light lights the room:** lumens and lens angles read
   from the fixture files (QLC+ Bulb / Lens, OFL physical; about a third of
   the files give lumens, most give watts) or estimated from watts and kind,
   corrected per model (Light output in the 3D…, output_get / output_set,
   kept in the fixture database like movement speed).  A pool's light is
   the output spread over the beam (narrower = brighter) and falls with the
   distance squared.  The 32-brightest list is gone: every light goes into
   a grid over the floor plan (web/js/stage/lightgrid.js, data textures)
   and each point lights from its cell only - 120 downlights, 120 pools,
   and faster than before (fewer lights per pixel).  16 shadow pictures on
   High (6 Medium), soft for washes, crisp for spots, kept by their light
   and redrawn only when a light moves or the room changes; a light inside
   a box (under the deck) is shadowed from where its beam comes out.  The
   brightest 12 pools bounce (their colour times the surface's) and the LED
   screens glow onto the room.  stagecheck: lumens, narrow vs wide, 120
   pools, 16 / 6 shadows, no redraw at rest, a red wall reddening the floor,
   a red screen lighting the floor; behave: the dialog; selftest: the files
   and output_set.
5. **(DONE) Mirror floors** (web/js/stage/reflect.js): Medium and High,
   a shiny floor (black, tiles, wood, concrete - by its sheen), the camera
   above it: the room is drawn again from a camera turned over at the floor
   (High half size, Medium a quarter), the beams in haze into that view
   with its own depth (8 steps), mipmapped; the floor's shader reads its
   point there, a blurrier level the rougher the floor, Fresnel-weighted.
   Found while checking it: a picture that was only cleared kept its old
   blurry levels - a rough floor showed a beam that was gone (now drawn
   empty, so they're made again).  stagecheck: the beam in a black floor,
   none in carpet or on Low, gone when the light is.
6. **(DONE) Atmosphere:** Haze -> Auto (web/js/stage/atmos.js): the room's
   haze is what the rig's hazers make - each at full fills 400 m3 a minute
   (a small room fills faster), the room's haze halves in five minutes once
   they stop; a cloud rolls out of each running hazer's nozzle (up to four,
   to the beams as soft blobs) and thins in seconds after; the slider is the
   most there can be, its label the live amount; no hazer in the rig: the
   slider as before.  Haze areas: a venue object ("haze", density 0.05-1,
   nothing solid: no beam stops on it, no shadow, not in the MVR or the
   plot), soft-edged boxes in the beams' haze (up to four).  CO2, fog and
   confetti are lit by the light grid at each particle (materials.js
   scatterAt) - a CO2 jet glows the colour of the beam it's fired through;
   flames and sparks keep their own light.  stagecheck: the room fills and
   settles, a haze area shows the beam only in it, Auto clear / full /
   a cloud round a running hazer, CO2 red in a red beam; selftest: the area.
7. **(DONE) Pro tools:** a light map (lux), sky pictures, projectors, a
   movie render, VR.
   - **(DONE) The light map** (web/js/stage/luxmap.js, >> -> Light map
     (lux)): every surface and person in false colour by the lux the rig
     puts on it (log scale, 0 to 5,000, contour lines at each step), the
     beams in the air hidden, a key with the reading where the pointer is.
     The surfaces' shader sums the rig's direct light it already works out
     (luminance of colour x output / distance squared x angle, with gobos and
     shadows); the computer's side does the same sum for a point (the same
     light list, gobos read from the atlas, blocked by anything solid).  The
     AI's measure_light pauses the turn like see_3d: the screen's 3D reads
     the stage, a face on it, the DJ and each zone (or the spots it names),
     after the heads have got there, and answers with the lux and the
     lights giving most of it.  stagecheck: the photometric lux under a
     3000 lm 30 degree light within 3 %, the distance squared, nothing
     facing away / outside the beam / under a slab, the map's colour for
     that lux on screen, beams gone and back, people white and back;
     webgpucheck: the map the same on WebGPU; selftest: the AI's pause,
     readings checked, picture and reading together.
   - **(DONE) Skies** (web/js/stage/sky.js, Settings -> Venue -> Sky): over
     a venue with no roof, drawn behind everything (and in a shiny floor):
     night with stars (a pixel or two at any screen size), a city night,
     sunset (the glow behind the stage, deep blue high up), overcast,
     daylight (the sun behind the audience), or the operator's own 360
     photo (kept on the desk, or a web link; nothing else); Turn moves it.
     Each sky lights the field and takes a fixed exposure of its own (day
     -2.5 stops, its sky and light that much brighter), so the rig's beams
     and pools show as little as they really do at noon - not an automatic
     exposure, a fade-out still fades.  The glow follows that exposure (a
     bright sky glowed all over).  venue_room takes sky / sky_turn (the AI
     too); the outdoor grass runs on past the field.  stagecheck: night dark
     with stars, day blue and lighting the field with a red pool all but
     gone, sunset warm low and blue high, a photo as the sky, no sky indoors
     or in the line drawings; selftest: the kinds, pictures checked, turn.
   - **(DONE) Projectors** (web/js/stage/projectors.js, Arrange -> + More ->
     Projector): a venue object that shows what an LED screen can (the rig's
     colours, a clip or picture kept on the desk or by link, NDI) thrown onto
     the room.  Each is a light in the rig's light list with gobo id 200 + k
     and its picture as PROJ.tex[k] (up to four): the surfaces read the
     picture's colour inside its rectangle (rx, ry in the light grid's spare
     texels), so it lands on anything, with shadows, in the light map
     (the meter weighs it by the picture's average), and in haze as a
     pyramid of its colours (beams.js uProj / uRect).  Lumens over the
     picture's solid angle (4 asin(sin a sin b)); throw ratio, aspect, tilt.
     Found on the way: a colour picked in If branches of a plain helper lost
     what was done with it afterwards (the picture filled the round beam) -
     select instead, and a check that would have caught it; and a projector
     vanished because its object's tag was overwritten after building.
     stagecheck: four coloured quarters land the right way up and round,
     nothing beside or above the picture, the meter counts it, a beam in
     haze, off is off; webgpucheck: the same with a projector on WebGPU;
     selftest: its settings kept real, in the MVR.
   - **(DONE) The best-quality film** (web/app/movierender.js, Record a
     video -> Quality -> Best): two passes.  The show plays once while the
     3D notes each light's look when it changes and the camera when it
     moves; then the 3D draws every picture on a clock of its own (stage
     now(), _tick, beginFilm / filmLooks / filmFrame / endFilm: W x H, High,
     no automatic lowering, the desk's live looks held until it ends, a
     screen's clip seeked to each picture) and WebCodecs encodes it (H.264
     in an MP4, else VP9 / VP8 in a WebM; mp4-muxer / webm-muxer vendored,
     MIT) with the timeline's music (AAC or Opus) from where it starts.
     Progress with time left and Cancel.  Found on the way: a WebGPU
     canvas can't be read back once drawn (the film came out black) - on
     WebGPU the picture is drawn into a texture of its own and read back,
     by way of a 2D canvas so the encoder tags it as ordinary video colour.
     stagecheck: one second at 10 pictures a second - played back, red
     early and blue after half a second, the music in it, the 3D back as it
     was; webgpucheck: a film from each backend, not blank, the same
     picture (not upside down); tried through the dialog: 5 s noted, 156
     pictures drawn, a WebM saved.
   - **(DONE) VR** (web/js/stage/vr.js, >> -> Walk round in VR): WebXR
     immersive-vr on the WebGL 2 path (a WebGPU backend needs the
     session's "webgpu" feature: when the browser hasn't it, the desk
     offers to switch the 3D to WebGL 2 and reload).  The camera hangs on
     a rig at the dance floor (standingSpot) facing the stage; local-floor
     puts the eye at the wearer's height; the left stick walks the way the
     head looks, the right one snap-turns 30 degrees, inside the room.  The
     headset draws the scene straight (the simpler beams, no mirror, the
     true-colour curve as a custom tone mapping).  Found on the way:
     three.js takes the animation loop set when the session starts - set
     after, the head pose never came (eyes at the floor).  stagecheck, with
     Meta's IWER emulating a Quest 3 (tools/vendor/iwer, the checks only):
     drawn on the headset's clock, the eye at 1.6 m on the dance floor,
     walking, turning, facing a stage off to one side, the 3D back after.
8. **(DONE) Fixture looks:** the stand-in bodies were already built for
   what each light is (yoke and head, cans, cells, cups, a base display);
   what read badly was the lens - a flat black disc, the light a hole.  Now
   (web/js/stage/lensglass.js) an unlit lens is coated glass with a lighter
   rim and the room's light in it, an LED cell shows its die, a Fresnel its
   rings; lit, an emissive map makes each cell brightest at its die.  The
   makers' own bodies and gobos (GDTF Share) no longer send the operator off
   to Add lights to sign in: the 3D asks for the gdtf-share.com sign-in
   right there (web/app/gdtfsignin.js) and carries on.  stagecheck: an LED
   PAR's lens is a die under glass glowing brightest at the die, the dark
   face shows its cells, lit it glows with its cells telling apart (and
   close-ups of the stand-ins for the look book); behave: not signed in, the
   sign-in box comes up, says what it needs, cancels cleanly.

9. **(DONE 2026-11-14) One quality, the best, everywhere** (asked: "remove
   the simpler ones, keep it always high quality ... regardless of pc
   specs").  The Low / Medium choice (Settings -> Screen & 3D), the
   automatic lowering on a slow computer (`_adapt`: resolution down to
   35 %, the surface detail off) and the simpler cone beams are gone, with
   the detail switch in the shaders (`DETAIL`, `setDetail`).  Every view
   draws the same: the screen's own sharpness (up to 2 pixels a point, and
   again when the window moves to a sharper screen), every beam as light in
   the haze (24 steps), 16 shadow pictures, 12 bounced pools, the mirror
   floor at half size, the glow, FXAA.  Found on the way: High had never
   had its smooth edges or its full sharpness unless the quality was
   changed by hand (the pipeline started without FXAA at 1.5 pixels a
   point; nothing changed it back).  An older desk's saved quality is
   dropped at start; `setOptions({quality})` is ignored.
   **VR at full quality:** each eye is drawn as the screen is (stage.js
   `_presentEyes` / `_view`): the headset's eye as a camera of its own (its
   lopsided view and its near / far from its projection), the mirror's
   camera given the same view turned over left for right (reflect.js:
   checked numerically - every floor point the eye sees lands where the
   mirror looks), the pipeline's pictures at the eye's size (three.js's
   `_setXRLayerSize`, put back after), its last step into that eye's half
   of the headset's picture (viewport and scissor).  Each eye has its own
   pipeline: the glow is worked out once a picture per pipeline.  The
   headset's coarser edges (foveation) are off.  VR draws with WebGL 2:
   WebGPU's VR gives each eye a picture of its own (an array), so the desk
   offers to switch, as before.  stagecheck reads each eye's picture back
   from the emulated Quest 3 (its stereo on): the beam in the haze in each
   eye (and gone with the haze), two mirrors a picture; the look book keeps
   the two eyes (25-vr-both-eyes.png).  The UI checks no longer ask for Low
   (they draw the 3D at its one quality); fpscheck measures the one;
   vischeck waits for a picture drawn after each change, and for Ctrl+Z to
   land, rather than a fixed time (software drawing at full quality takes
   longer a picture).  What the old lowering protected - the desk's own
   buttons on a computer with no graphics card - stays without a simpler
   picture: after three pictures in a row that took a quarter of a second
   or more, the page gets as long again (two seconds at most) before the
   next (`_loop`; one slow picture while shaders are made doesn't count;
   films and VR draw every picture).  Found by the nightly screen check
   (three widths, software drawing): at 1920 three clicks timed out once
   the 3D drew at its one quality.  The guide also says how to keep the
   desk quick on such a computer: the 3D in its own window.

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
  QR code with the pairing code (/api/remote, app/remote.py; qrcode-generator
  in web/vendor/qrcode, MIT).  A phone opening the desk's address gets the
  remote (?desk=1 keeps the desk).  Fits phones from the 2016 iPhone SE
  (320 px) up; colours worked out in the script for iOS 15 phones.
- **PR #176 - group faders in colour:** a Faders tab on the remote (grand
  master + a slider per group); on the desk each group fader takes its
  group's colour, changed from the dot under its name (twelve colours, any
  colour, its own again).  Kept with the group (group_edit colour); groups
  without one get theirs by their place in the list (web/app/groupcolour.js,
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
  answers to haze.local, app/mdns.py; the remote moves there); the icon named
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

## A9. Desktop app and a better visualiser (agreed 2026-10-07)

In this order.  Steps 1 and 2 are the plan; step 3 is optional / future.

### Step 1 - the desk as a desktop app (Electron)

**Status (2026-10-07): first part DONE** - `desktop/`, `run-desktop.bat` /
`.sh`, checked by `tools/desktopcheck.mjs`: engine hidden on a free
loopback port with a private key, clean stop on close, Show mode (3D /
programmer + fixtures / playbacks, each remembering its monitor), safe
keys, close asks, screens stay awake, the desk runs without 3D on a
computer whose graphics can't.  **The installer: DONE** - the
"Desktop app (installers)" workflow builds `Haze Setup.exe` with
Windows' embeddable Python inside (the engine is stdlib-only, so no
PyInstaller), checks the built app with desktopcheck, and keeps it as a
private artifact; installed, data / `.env` / inbox live in `%APPDATA%\Haze`.
**Then DONE:** phones / tablets (Desk -> Phones and tablets: network on a
fixed port, a 10-character pairing code, "New code" signs phones out),
USB DMX (Enttec USB Pro protocol, Settings -> Output; `app/usbdmx.py`,
stdlib serial), MIDI permitted in the app (nothing else), the app icon, a
Mac build (python-build-standalone, unsigned dmg).  **Waiting on a
decision:** the app updating itself needs a place to publish installers
(a public releases repo or a download page); the operator chose to wait
until Haze leaves testing.

Nothing is rewritten: the Python engine and the screens stay as they are,
wrapped in a program with its own icon.  The engine still listens on
localhost, hidden inside the app (the operator never sees an address).

- **One icon starts everything:** the app starts the engine (packed with
  PyInstaller, so no Python install) and stops it on close.
- **Windows across monitors** (the real fix for "everything on one page"):
  - the visualiser, full screen;
  - programmer + fixtures;
  - playbacks + buttons (a touch screen);
  - each remembers its monitor and size; a "Show mode" opens the set.
- **Safe during a show:** Ctrl+W / F5 / Ctrl+R / Backspace belong to the
  desk (nothing closes or reloads by accident); closing asks first; the
  computer and screen stay awake while the app is open.
- **Same graphics everywhere** (Electron's Chrome), so the 3D looks the same
  on every computer.
- **USB DMX interfaces and MIDI** directly; real menus; one installer that
  updates itself (Windows first, then Mac).
- **localhost, tightened:**
  - the engine answers only this computer by default;
  - the app and engine share a private key at start-up;
  - a free port is picked automatically;
  - phone / tablet remotes become a setting ("Allow phones and tablets")
    with a pairing code.
- Checks: the existing ones (selftest, uicheck, vischeck, brands) run
  against the app's windows too; a packaging check on Windows.

### Step 2 - the visualiser upgraded to WebGPU (same code, inside the app)

The three.js visualiser moves to its WebGPU renderer; nothing is thrown
away, and the same desk feeds it.

**Status (2026-10-07): the visible part DONE on the current (WebGL)
renderer** - most of the list was already there (gobos projected onto every
surface, shadows from the brightest beams, drifting haze, beams adding up
where they cross, auto quality); added: gobos out of focus / frosted go
soft, a prism splits the pool and the gobo into three, gobo shafts in the
haze, lenses mirrored in shiny floors (per floor type), 8 shadow-casting
beams on High, quality named High / Medium / Low (Low leaves the new detail
out and is exactly as fast as before), a light whose file names gobo slots
but has no pictures shows a drawn gobo instead of an open beam, and
`tools/fpscheck.mjs` (the 20-light test rig, `BIG_RIG=1` for 124 at each quality).
**Then (operator's call, 2026-10-07): the WebGPU renderer, DONE** - the 3D
runs on three.js's WebGPURenderer; every custom shader (beam-lit surfaces
with gobos, prisms, focus, reflections and shadows; the crowd; beams with
haze and gobo shafts) is rewritten in TSL, bloom is a RenderPipeline, fog /
CO2 / flame / confetti are sprites (soft round puffs).  A browser whose
WebGPU can't run it (none, or an older Chromium that rejects this
three.js's texture options) gets the same renderer on WebGL 2;
`localStorage haze.renderer = "webgl"` forces that.  `tools/
webgpucheck.mjs` runs the 3D on real WebGPU in the desktop app and checks
it draws the same picture as WebGL 2.

- **Haze and beams:** beams that light up real haze (volumes, soft edges),
  brighter where they cross.
- **Gobos** projected onto the floor, set, truss and people, sharp or soft
  with focus; prisms and frost visible on the projection.
- **Shadows** from every beam; reflections on shiny floors and set.
- **Quality settings** Low / Medium / High (and the current one as the
  fallback for weak laptops or no WebGPU), so 124+ moving lights stay
  smooth.
- Checks: vischeck and the fixture-debug fit check stay green; a
  frame-rate check with the 124-light rig on each quality.

### Step 2b - each light as the real one (asked 2026-10-07)

1. **Every head on its own - DONE.**  Each head of a multi-head light
   gets its own colour, tilt and (when it has one) pan, in the engine's
   light feed and on the model.  A light's dimmer is one value for the
   whole light on the wire (HTP), and a second zoom / strobe channel is an
   Aux channel, so those stay whole-light - the 3D shows only what the
   DMX does.
2. **What a channel MEANS, not its number - DONE.**  `app/beamlook.py`
   reads the fixture file's own words for the range each channel is in
   (also a light's Aux channels, found by name: a Sharpy's 8-facet prism,
   its prism and gobo turning) and the feed says what the beam does:
   prism facets (any number, linear too) and its turn (spinning or
   indexed), gobo turn / shake / wheel scroll, half-and-half colours, a
   colour wheel turning through its colours, pulse / ramp / random
   strobes.  The beam in the haze and the pool it lands on use the same
   frame, so a gobo or a split reads the same way round in both.
   Selftest `test_real_light_look`.
3. **Real bodies (GDTF models from GDTF Share) - DONE.**  View -> The
   makers' 3D bodies: each light model in the rig is looked up on GDTF
   Share (same model, same maker however it is spelled) and its file kept
   for the 3D only, when it has a 3D model; the light's own profile,
   channels and programming stay as they are.  Needs a (free) GDTF Share
   sign-in on the desk.  Selftest `test_real_bodies`.
4. **A per-model check - DONE.**  `tools/lookcheck.py` steps every channel
   of the test rig's lights through every range its file lists; no range
   may be MISSED (selftest `test_lookcheck`).  It found a Sharpy's
   misspelled "Stobe" and "Pulsation" ranges not taken as strobes (fixed;
   PARSER_VERSION 13 re-reads installed lights).

A second gobo wheel (shown when the first is open) and an animation wheel
(a moving break-up pattern) DONE 2026-10-08.  Was not yet: a second gobo wheel's pictures (a Sharpy's rotating gobos show
open), animation wheels, random-colour and sound / snap colour macros.

### Step 3 (optional / future) - a separate pro visualiser (Unreal Engine)

Only if film-quality previs for clients is wanted, or a visualiser to offer
on its own: an Unreal Engine program that listens to Art-Net / sACN like a
real rig (so it also works with grandMA, Onyx...), with photographic haze,
light bounce and GDTF / MVR fixtures.  A separate project measured in
months (C++ / Blueprints), needs a gaming-class graphics card (RTX 3060 or
better), ~300 MB+ to install.  Godot is the lighter, free alternative if
the quality bar is lower.

## A10. Premium features (agreed 2026-10-07, after A9)

Suggested order: the operator's top picks first (1-4), then the rest.

1. **(DONE 2026-10-08) Hardware controllers with feedback**
   (web/app/ctrlprofiles.js + controllers.js, through Web MIDI with
   SysEx): APC mini / mk2, Launchpad Mini MK3 / X, Mackie Control (X-Touch,
   X-Touch Compact) - recognised by name; pads = the buttons page on
   screen in the buttons' colours, faders = playbacks + GM (motor faders
   follow, not while touched), GO / release / page buttons lit.  APC40 and
   APC40 mkII added 2026-10-08 from Akai's protocol (Ableton-mode SysEx,
   5 x 8 grid, track faders + master, TRACK SELECT = GO, CLIP STOP =
   release, SCENE LAUNCH = pages); still to try on a real unit.
   Was: **Hardware controllers with feedback** - ready layouts for Akai APC40 /
   APC mini, Novation Launchpad, Behringer X-Touch: lit buttons show what
   is on, motor faders follow the playbacks; plug in and play.
2. **(DONE 2026-10-08) Show templates + first-run tour + demo show**
   (app/showtemplates.py, web/app/welcome.js): club, wedding, band,
   theatre, corporate - room, library lights on its trusses, groups,
   colour + zone position palettes, buttons, cues + timeline, one undo
   step; `show_new`; the demo = the club night with its timeline playing;
   a welcome on a new empty desk; a 7-step tour (Help -> Take the tour).
   Was: **Show templates + first-run tour + demo show** - wedding, club night,
   band, theatre, corporate: a ready rig, groups, palettes and buttons (a
   new show starts 80% done); a tour and a demo show so a new user sees
   lights moving within 30 seconds.
3. **(DONE 2026-10-08) MVR / GDTF import and export** (app/mvr.py, Show ▾).
   In: GDTF from inside the file (to the GDTF Share folder, so 3D bodies
   work), address, mode, place, hang / stand, nested groups; lights in a
   row -> a truss; missing GDTF / mode said; one undo; "add" or "start
   from the plot".  Out: patch + trusses + our GDTF files.  **Done 2026-10-08:** the MVR's own trusses
   (place, angle, length from the truss GDTF's model or its name; the
   lights along one mounted on it, turned with it) and the scene objects
   the desk knows by name (PA / sub, screen / LED wall, bar, DJ booth,
   riser, pillar, table), in and out.  A light whose GDTF isn't in the file is matched from the installed
   fixtures or the libraries (2026-10-08).  Was not yet: a light whose GDTF isn't
   in the file matched from our library; curved / shaped truss pieces
   (each comes in straight).
   Also asked and done: **Lights only** in the 3D view (hides the venue).
   Was: a plot from Vectorworks or Capture
   comes in with every light patched and placed; ours goes back out.
4. **(DONE 2026-10-08) DJ sync** - the beat and bar from the CDJs were
   there; added the players' status packets (udp 50002): the desk follows
   the MASTER deck, else sticks with one deck until it goes quiet (no
   flip-flopping); "Phrase starts here" counts 8-bar phrases; buttons can
   fire on the next 2 / 4 bars or phrase.  Left: the CDJ-3000's own phrase
   marks (verse / chorus) - they live in the players' track database.
   Was: **DJ sync** - lock to Pioneer DJ decks / rekordbox (Pro DJ Link) for
   beat, bar and phrase, so the lights hit the drops without tapping.
5. **(DONE 2026-10-08) More universes and sACN in Settings** - Art-Net /
   sACN and the target were already in Settings -> Output; added a node per
   universe (`routes`) and the sACN priority, saved with the show.
   Was: **More universes and sACN in Settings** - sACN output already exists
   (`DMX_TRANSPORT=sacn` in `.env`); bring the choice and more universes
   into Settings -> Output, for bigger rigs and pro nodes.
6. **(DONE 2026-10-08) Customisable workspaces** (web/app/workspaces.js):
   Programming / Busking / Theatre / Show and your own, Alt+1..9; side
   panels shown or hidden, swapped, resized by their edge; the dock and
   its height; the programmer tab.  Per computer (each operator's own).
   Panels placed freely (2026-10-08): each side panel left or right
   (both on one side too) by dragging its title, the dock at the bottom
   or the top.  Panels floating over the 3D: DONE 2026-10-09.
   Was: **Customisable workspaces** - drag panels into your own layout per show
   or per user (busking, theatre, programming); switch with one key.  (Pairs
   with A9 step 1's windows.)
7. **(DONE 2026-10-08) Offline programming with a video render**
   (web/app/videorec.js): View -> Record a video - the timeline played
   from the start or the show run by hand, Full HD / 4K / small, MP4
   (WebM fallback), the 3D's quality held while it records.  The
   timeline's music goes in the video too (2026-10-08).  Left:
   frame-exact (offline) rendering - it needs the engine to work out the
   looks at any moment of the timeline without playing it (fades, effects
   and chases are run live by the output thread today), then the page to
   draw and encode each frame (WebCodecs + an MP4 muxer).  A bigger job.
   Was: **Offline programming with a video render** - program at home, export a
   video of the 3D preview for the client.  (Pairs with A9 step 2.)
8. **(DONE 2026-10-08) Fixture library updates** - a weekly job
   (.github/workflows/library-update.yml) rebuilds the OFL / QLC+ zips,
   and only when a fixture file changed runs rulecheck + the self-test and
   opens a PR listing new / updated / gone lights (build tool `--summary`);
   desks get them on their next start (tools/update.py).  The Libraries
   tab shows each library's "updated" date.  **Request it…** in Add
   fixtures (and under an empty search) opens a filled-in "Request a
   fixture" issue form (brand, model, mode, manual link).  Needs: repo
   Settings -> Actions -> "Allow GitHub Actions to create pull requests".
   Was: **Fixture library updates** - new lights arrive automatically; a
   "Request a fixture" button (it becomes an A11 report).
9. **(DONE 2026-10-08) Fine / coarse rotary encoders on screen**
   (web/app/wheels.js; `nudge` takes any attribute).  Was: **Fine / coarse rotary encoders on screen** for precise pan, tilt and
   colour, like real desk wheels.
10. **(DONE 2026-10-08) Themes and a "show dark" mode** (web/app/theme.js:
    show dark, accent, panel brightness - the 3D view untouched).
    Was: **Themes and a "show dark" mode** - an extra-dim, red-safe screen for
    dark venues; accent colours.
11. **(DONE 2026-10-08) Help built in** (web/app/help.js: a quick tip on
    every control, the ~40 that had none got one; off in Settings).
    Was: **Help built in** - hover any control for a short explanation (and a
    short video link).

## A11. Report a bug from the desk (agreed 2026-10-07) - v1 DONE

**Done (v1):** right-click a light (Fixtures list or 3D) or its ⋯ menu ->
Report a problem with this light; Help -> Report a bug.  The form: what's
wrong, where (DMX / 3D / programmer / effects / cues / crash), "attach the
whole show" (ticked), and the list of files before anything is saved.  The
desk saves `DATA/bug_reports/haze-report-....zip` (app/bugreport.py: the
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

## A14. Ideas from similar apps (research 2026-10-16)

Compared with grandMA3, ChamSys MagicQ, Obsidian ONYX, QLC+, Lightkey,
SoundSwitch, Capture and the mobile-DJ forums.  Haze already has what
most of them sell as their headline (3D in the app, timeline + timecode,
Pro DJ Link / Ableton Link / MIDI clock, sound-to-light, autopilot,
GDTF / MVR, paperwork, show versions, remote desk, an AI copilot).

**Done 2026-10-16** (PRs #98, #99 and the one after):
1. Cheap "Open DMX" / FTDI USB boxes (app/usbdmx.py, OpenDmxSender).
2. A light show per song: Find the song's parts, Auto show per part,
   Songs (keep / play / edit), tied to Pro DJ Link tracks and following
   the master deck's beat and pitch (app/engine_songs.py).
3. Stream Deck plugin (web/streamdeck/, over OSC in).
4. Show backup off the computer + Restore from backup (app/showbackup.py).
5. A backup desk: follows the main desk live, takes over if it stops
   (app/engine_standby.py).
6. Philips Hue lamps follow desk lights (app/hue.py).
- Placeholder 3D variety for profiles, strobes, bars and panels.
- The UI fits the operator: density, size (zoom, capped to what the
  window holds), eight accents or your own, reduced motion; every desk
  action has a way in on screen (selftest `test_look_and_reach`).
- The installer's "Include the offline AI" tick (done 2026-10-08, A12).

**Still open, in order:**
1. **Languages - later (the operator, 2026-11-04: keep it on the list).**  The screens are English only.  Plan: all on-screen
   words through one `t("...")` table per language (web/app/i18n/),
   English as the key so nothing breaks while a language is partial;
   Swedish first, then German / Spanish.  The guide stays English.
2. **The installed app updates itself.**  Half done (2026-11-04): a version
   tag publishes the installers as a GitHub release and the desk says a
   newer one is out, with Download.  Still open: installing it for you
   (electron-updater, "restart to update", never while live) - needs a
   signed Mac app (3).
3. **Mac app signed and notarised.**  Needs an Apple developer account
   (99 USD/year); then the build signs and notarises in CI with the
   account's secrets.
4. **(DONE 2026-11-04) ADJ Encore FR150z** - it is an LED fresnel (dimmer,
   strobe, dimmer curve), not a fog machine: it was drawn and treated as a
   strobe unit.  Now a fresnel (fixture_kind); its strobe was already right.
5. **Gobo pictures for the last 248 lights.**  Neither bundled library
   has pictures for them (226 have no twin in the other library, the rest
   a twin without pictures or with a different count).  They come from the
   maker's GDTF (*Get the maker's gobos*, a GDTF Share account).  Next
   step: on that fetch, add the light to a "fixed" list so the library
   rule stops counting it.
6. **Library rules baselines:** 16 lights in `lit_shows_colour`, 4
   multi-head lights not coloured per head (tools/rules_known.json).
7. **The report relay** (A11): built (tools/report-relay/) and, since
   2026-11-04, built into every installer from the repo's REPORT_RELAY
   variable.  Waiting on the operator: a free Cloudflare account and an
   Issues-only token, then its README (about 10 minutes).
8. **NDI video in / out (ONYX 4.10)** - DONE 2026-11-12 (see A17).  Screens
   and LED walls: NDI in on the 3D's screens and the pixel mapper, NDI out
   of the 3D view, in the desktop app.

## A12. Plug-and-play offline AI, with a switch to Gemini (agreed 2026-10-07) - DONE (but the installer tick)

**Done:** the switch - Online / Local / Auto - in Settings -> AI and the
copilot's header (app/llm.py; kept in DATA/ai.json with the key, which is
never shown back, never in a show or a bug report).  Auto: Gemini first;
at its limit, with no internet or no answer, the offline AI carries on at
once (no waiting out "retry in 46 s") and the copilot says so.  The desk's
own offline AI (app/localai.py): llama.cpp's server ships in the desktop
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

**Done:** app/aitools.py and app/assistant.py.  139 desk actions the AI may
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

Today (app/assistant.py): 67 desk actions, look / do / check, ask,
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
     place) - `find_fixtures` / `add_fixture` in app/assistant.py;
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

## A8. Leftovers from the library sweeps (open, 2026-10-02)

Found by `tools/libsweep.py` (default modes) and `--all-modes` (all 8,093
modes).  None is a crash; each is one light type behaving oddly.  The
counts are modes, not lights.

1. **Combo lights with a laser (33 lights, 60 modes):** the laser module
   has no "on" channel the console finds ("nothing fires it").  This is
   a **safety** question, so no output is guessed: the laser part stays
   dark and ARM-gated until someone with the light confirms which
   channel and value turn it on.  Examples: American DJ Boom Box Fx2,
   Stinger, Fusion FX Bar 5; Chauvet GigBar IRC, COLORstrip Mini FX;
   Briteq Spectra 3D Laser 2CH; Cameo Wookie 3-channel modes.
   *Update (brand debug):* a laser whose beam is switched by a mode /
   colour channel with "Laser off / No beam / Blackout / Blanking" (or
   "No function" next to "Red laser switched on") now fires from its
   armed button and is held off otherwise (Laserworld RS400G, Stairville
   DJ Lase, All FX Bar...).  The rest still need a person with the light.
2. **(DONE 2026-10-08, PR #81) Vari-Lite "Blue / Amber / Magenta Mixer"** (VL2402 Spot, VL3000
   Wash, 6 modes): subtractive mixers the console doesn't treat as CMY,
   so Locate comes out blue.  Needs a "mixer flag" kind of colour, like
   CMY with different filters.
3. **(DONE 2026-10-08) CMY-only light with no dimmer and no shutter** - its
   flags are filters, so it is a lamp that is lit and white at rest (and
   listed by Ready? as a lamp DMX can't close); red is red.  Was: **CMY-only light with no dimmer and no shutter** (Generic CMY Fader,
   3 modes): Full shows dark in 3D.  With no way to dim, "Full" on such a
   light should mean "flags out" and the 3D should draw it lit.
4. **(DONE 2026-10-08, PR #81) Shutter flicker / random strobe / alternate never change the DMX**
   (Studio Due Shark 150C x4 modes, Mac Mah Mac Follow 1200, BoomToneDJ
   Strob LED 18 2ch, Pro-Lights Ra 2000Profile 44ch alternate / fan).
   The effect is offered but finds no range to move on that channel.
5. **(Mostly DONE 2026-10-08) Locate not white, from odd files** - "Lime" /
   "Mint" is now a colour role (`lime`, PARSER_VERSION 14): on red + lime +
   blue lights it is their green (Locate white, a green pick lights it, the
   3D mixes it as green); a white LED beside a partial mix is white alone
   (Rocklite).  Hue + saturation modes and colour-temperature-only modes are
   understood (2026-10-08: 3D colour, Locate white, colour picks).  Was: HSI / CCT-only modes (hue + saturation channels) show
   the 3D's "colour unknown" grey; Cameo CLBAR10RGBA 2ch's macro.
   Was (still 18 modes):
   - ETC Source Four LED Series 2 Daylight / Tungsten HD "Direct": the file
     names two channels "Red" and one "Mint", so the white mix is off;
   - Blizzard Rocklite RGBAW 4-channel (red, amber, white only): Locate
     should use the white emitter alone, not red + white (pink);
   - Cameo CLBAR10RGBA 2-channel (dimmer + colour macro): slot 0 is not
     white; the macro's white slot isn't named in the file;
   - Varytec Typhoon 10 / 13 channel: Locate is cyan-ish (white + green +
     blue, red is called "Intensity red" in one mode only).
6. **Colour wheels whose slots have no names** (Vizi Beam 5RX, Martin
   RoboColor III / Roboscan 812, High End Trackspot HR, Lite-Works
   ColorChanger, PR Pilot 575): red and blue land on the same slot.  Fix
   per light with **Teach the wheel** (Colour tab); a library-wide fix
   would need the slot colours from the manufacturers.
7. **(DONE 2026-10-08) Not wrong, the sweep should skip** (libsweep skips a
   partial red / green / blue mix whose channels share other functions): Cameo P2 FC CCT modes are
   white-only (red and blue *should* give the same DMX); Chauvet
   ColorStrip Mini "Default" has one channel for "speed / red / fade".
8. **(DONE 2026-10-08) Tell the operator when the autosave was unreadable** -
   a one-time notice on screen (snapshot `notice`, OK -> `notice_seen`).
   Was: **Tell the operator when the autosave was unreadable.**  The desk now
   starts empty and keeps the file as `autosave.broken.json` (batch 2),
   but only the log says so; a one-time notice on screen would be kinder.
9. **Lamps DMX can't close** (72 modes, mostly old scanners and HMI
   moving heads in short modes): no dimmer, no shutter, no colour LEDs.
   BLACKOUT can't darken them on the wire, so the 3D shows them lit in
   BLACKOUT too (true to the real light).  The Ready? check lists them
   before doors.  (Found 2026-10-02 by the libsweep Blackout check.)
10. **(DONE 2026-10-09) Lights whose only on / off is a colour-macro
    channel**: asked once in Test this light ("with its colour channel at
    0, dark or lit?"), kept for the model; Full / Out / Blackout and the 3D
    follow; Ready? lists the unasked.  Was: **Lights whose only on / off is a colour-macro channel** (1- and
    2-channel modes): Full, Out and Locate now use a slot named
    "Blackout" when the file has one; a file that names nothing leaves the
    desk guessing.  Worth a "Test this light" question for these.
    Example from the brand debug: Showtec Dynamic LED v3 "d-P2" (Programs:
    0 "No function", then Red, Green...; a strobe with no ranges) - the
    3D shows it lit white at rest; the real light is probably dark there.
    Same with Varytec LED Derby ST 4-channel (colour channel: 0-5 "No
    Function", then Red, Green, Blue, White): on an LED light "No function"
    at 0 is likely dark, on a lamp light's wheel it is open white - the
    file can't tell which, so ask once with the real light.
11. **(Drawn: DONE 2026-10-09)** a combo bar is drawn as a bar with its
    LED heads and the laser window; still a laser to the desk (its laser
    part keeps needing ARM - safety first).  Left: Full / colour reaching an
    LED part that has real colour channels (the All FX Bar's has only auto
    shows).  Was: **Combo bars drawn as one thing** (Stairville All FX Bar: PARs,
    derbys, strobe and a laser on one bar): the desk treats it as a laser
    (so the laser part needs ARM), and the 3D draws a laser projector.  A
    combined model - a bar with its lenses and a laser fan - and Full /
    colour reaching its LED part would match the product.  Found by the
    fit check (`tools/vischeck.mjs --brands`).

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

## A1. Engineering (bugs, steady DMX, tablets, code health)

1. **(DONE)** The 8 bugs from the review of PR #28: undo after recording
   a cue loses its effects; cue effects survive loading another show; one
   unpatched light drops a whole cue effect; RDM ignores DMX_NET and > 32
   universes; show_versions / show_export reload every screen; hold-chip
   slide-off swallows the next tap; Ready? never clears after one DMX error.
2. **(DONE) Steady DMX with several screens.**  Measured before: 286
   lights, 3 screens, frame gaps up to 52-58 ms instead of 25.  Now: the
   effect lookup is answered once per role set (frame build 11.3 -> 5.3
   ms); the 3D look is made once per tick on the output thread just after
   the frame goes out and shared by every screen (p99 gap 25.1 ms with 3
   screens); a screen gets only the snapshot parts an edit changed
   (`snapdiff`); ArtSync (unicast Art-Net) and E1.31 sync
   (`SACN_SYNC_UNIVERSE`); `tools/frametiming.py` in CI; a timing dot in
   the status bar ("smooth" / "a few late frames" / "stuttering").
   Left: DMX and the 3D look from one resolve - no longer on the DMX
   path, so only CPU; do it with the engine split (item 4).
3. **(DONE) Tablets.**  Screen wake lock (Settings -> Keep this screen
   awake, on by default; browsers only allow it on https or the desk
   computer itself, and Settings says so); installable full-screen app
   (manifest, icons, "Install as an app" in Settings, Add to Home Screen
   on iPad); a stream that goes quiet for 3 s is dropped and re-opened
   with a full snapshot, retries are at most 2 s apart, and coming back
   online or to the tab retries at once.
4. **(DONE) Code health.**  engine.py (10.7k lines) is the Engine core
   (1.3k) plus twelve mixins, one per area, and engine_base.py for the
   shared constants and helpers (re-exported, so `from app.engine import
   X` still works).  selftest.py (11.8k) is a 320-line runner plus
   tools/selftests/ (common.py and eight parts).  app.css: the 22
   selectors defined twice are merged; the computed style of every element
   at four widths, gig mode on and off, every programmer tab, is unchanged.
5. **(DONE)** A built-in virtual Art-Net / RDM node (Settings -> Output
   -> Virtual node: the output goes to it on loopback; it shows every
   universe byte by byte with whose channel each is, the frame rate and
   ArtSyncs, and answers ArtPoll and RDM for every patched light, which
   can be readdressed without touching the patch) and a MIDI monitor
   (Settings -> MIDI: every message from the desk computer's controller
   with what it did, and every message a controller on the tablet sends).

## A8c. Gobos in the 3D match the light (2026-10-09)

Reported on a Chauvet Intimidator: the 3D's gobos didn't look like the
light's.  Sending was right (library rule `gobo_pick_matches_3d`: on all
467 library lights with a gobo wheel, the gobo picked is the one the 3D
shows).  The pictures were the gap: 250 of the 467 files have none, so
the 3D drew stand-in patterns (rule `gobo_real_pictures`, baseline in
rules_known.json - a light that gains its pictures shows as fixed, a new
stand-in fails CI).  Now: the same light's pictures from the other library
(twin, same number of gobos), and the maker's own gobo images from its GDTF
(imported, or fetched from GDTF Share: Beam tab -> Get the maker's gobos).
Left: more pictures for the 250 - each one a GDTF from the maker, or a
picture added to the library upstream (OFL / QLC+).

## A8b. Prevention, not one light at a time (2026-10-08)

- **(DONE) Library rules** (tools/rulecheck.py, CI job library-rules): the
  desk's promises checked on all ~2,400 library lights; each bug found on one
  product becomes a rule.  First run found a real one no report had: on 10
  multi-head lights with 16-bit pan / tilt (Event Bar Pro, Robin Spikie...)
  heads 2-4 were stuck at the end of their travel (merge.pair_map).
  Known and left: 16 lights whose files name no wheel colours (teach once),
  4 combo bars treated wholly as lasers (A8 combo bar).
- **(DONE) Light check asks the light's own mode first** (Test this light):
  one press switches every light of the model to the mode on its display;
  strobe and every head checked; offered when a new model is patched.
- Left: more rules as reports come in; a model's taught colours and fixes
  shipped to everyone with library updates (A10 item 8).
- **(DONE) Nothing waits for ever:** other programs only through
  app/procs.py (the whole process tree stopped on time - Windows'
  subprocess.run(timeout=) waits for output a helper still holds); every
  request from the screen has a time limit (api.js).  Both enforced by the
  self-test.
- **(DONE) The problems badge** (errorbadge.js): page errors, desk crashes
  inside actions (marked `internal`) and unanswered requests show at once;
  Report it attaches them.
- **(DONE) CI screen check** (13 key screens) on every change; nightly: the
  self-test x3 on Linux + Windows (flaky-test hunt), the full screen check,
  both installers built and checked.  Test ports come from 20000-29999,
  away from the ports the system hands out at random.

## A2. Programming features (from grandMA3, MagicQ, Avolites, Onyx, QLC+, Lightkey, SoundSwitch, rekordbox)

6. **(DONE) A live beat clock** (app/tempo.py): a tempo pill in the top
   bar with a light on each beat (pink on the 1); tap it or press T,
   Shift+T is the 1; a typed BPM and nudges; MIDI clock from the desk's
   MIDI input or the browser's (Start = the 1); Pro DJ Link from the
   CDJs (tempo with the pitch fader and the beat of the bar).  The Speed
   master follows it (120 BPM = 1x) until moved by hand; any running
   effect or movement can lock to it (one cycle per 1/4 beat .. 8 bars,
   in phase with the bar, kept in cues and buttons).
   Left: nothing (Ableton Link and buttons on the beat: done, plan step 4).
7. **(DONE) Sound-reactive control** (tempo menu -> Sound): a screen
   listens (microphone / line in; https or the desk computer itself) and
   sends loudness, bass, mids and highs (each with its own automatic
   gain), beats, a tempo estimate and drops (the bass back hard after a
   breakdown) ~25 times a second.  Links: a sound (or the beat as a
   pulse) moves everything's, a group's or some lights' brightness, or
   the effects' speed, with depth and sensitivity; triggers: each beat /
   bar / drop (every Nth) presses a button; the room's beat can be the
   tempo.  With nothing listening nothing is dimmed.  Saved with the show.
   Left: nothing (effect size from the sound and the input picker: done).
8. **(DONE) Autopilot** (tempo menu -> Autopilot): a cue list is a pool
   of looks; every 4 / 8 / 16 / 32 bars on the beat clock another one -
   ranked calm / medium / big from the cues themselves (brightness,
   effects, strobing) and picked by how loud the room has been (Sound),
   the biggest straight away on a drop, round the list in order with no
   sound.  Next look now / Biggest now; AUTO on the tempo pill.
   Left: Pro DJ Link phrase data (verse / chorus) when a CDJ-3000 sends it.
9. **(DONE, first part) Spatial effects:** any running effect or
   movement can run through the room by where its lights are - left to
   right, right to left, from the stage out, back to the stage, up,
   down, centre out, outside in, round the room - instead of by light
   number: lights side by side move together, a gap in the rig is a gap
   in the wave (FX / Move tab -> the effect's "which way").
   Left: nothing (gradients, pixels and pictures / video: plan step 5).
10. **(DONE) Step effects from your own looks** (FX tab -> Step effects):
    steps taken from the programmer (the look the selected lights have)
    or from palettes (the effect follows the palette), a time and a
    crossfade share per step, smooth / straight / snap, a spread round
    the cycle (by light number or, with a direction, by where the lights
    are), beat lock; saved with the show.  Gobos and other slot channels
    change at the middle of a fade instead of sliding through the wheel.
    Left: nothing (in cues and buttons, and shapes: plan step 5).
11. Desk tools.  **DONE:** highlight / solo (programmer -> Highlight, H /
    Shift+H), park dark or as it is (Fixtures ⋯; saved with the show),
    group masters (a fader per group next to the GM), macros (command
    lines in one go, one undo step; buttons), OSC in (Settings -> MIDI),
    the DJ-booth remote page (removed with Desktop only), MIDI timecode (the timeline
    follows MTC from the desk's MIDI in: MTC in the timeline bar, with
    the timecode where the timeline starts), tracking or cue only per
    cue list (+ block, record cue only), move in black, cue actions
    (buttons, macros, other lists, timeline, tempo), preview / blind (3D only;
    preview-edit a cue, PREVIEW in the top bar - BLIND already means dry
    run here), Move tab rebuilt: Aim (follow me on the 3D floor, floor
    map), pan/tilt pad with nudge.  OSC out (2026-10-08: Settings
    -> MIDI & OSC; cues Send OSC; GO / master / blackout / buttons reported;
    saved with the show) and LTC in (2026-10-08: web/app/ltc.js decodes
    a timecode track from a sound input; the TC button).

## A3. Visualiser and venue editor

Research: Capture (truss library by manufacturer with end snappers and
fixture snappers along the tubes, rigging points in reports), Vectorworks
Spotlight (draw a truss by dragging a line to length; plots, legends,
auto-numbering, paperwork from the drawing), Depence R4 (photoreal real-
time beams, video mapping onto any surface, pixel-mapped lasers, motion
blur, VR).
12. **Many ways to make a room, drawing is only one.**  DONE: Arrange ->
    Room... (also Settings -> Venue and the start-up venue picker) with
    five ways: *Shape & size* (rectangle, L, T, U, octagon, round, fan /
    wedge; typed width, depth, ceiling and the cut-out; optionally a
    starter layout that fits the shape - DJ or stage at the stage end,
    dance floor, bar, trusses wall to wall - or only the walls, keeping
    the rigging); *Describe it* ("a 12 x 8 m club, bar on the left, DJ
    booth on a 40 cm riser": read offline, or by the AI when there is a
    key; it says what it read and what it guessed); *Template*; *Draw it*;
    *Floor plan*.  Every way previews the room first, drawn from what the
    engine will build.  Walls are drawn like a plan: right angles and a
    10 cm grid by default (Shift: any angle), the last wall lines up with
    the first corner, a typed length + Enter makes a wall exactly that
    long.  Copies of a truss or object N m apart (inspector -> Copies...).
    Doors, pillars, balconies, ceiling areas and align / distribute:
    done (plan item 10).
13. **Rigging library.  DONE:** Arrange -> Rigging…: box (22 / 29 / 40
    cm), triangle and ladder truss, 48 mm pipe, truss poles, wind-up stands
    and base plates, each with a typical kg/m; shapes - straight, corner,
    frame, circle (arc pieces), goal post, pole, stand - at typed sizes,
    position, turn and **trim** (underside height).  A shape is one thing:
    moving a piece moves it, Trim… (inspector) hangs all of it, lights put
    on it spread round all of it, one automatic group.  Ends join when
    dragged within 40 cm of another piece's end.  **Rigging report**: each
    piece / shape, its own weight, the lights on it (their weight from
    the library file, typical for the kind where the file doesn't say),
    pick-up points and kg per point, warnings (point load, stand load,
    hung at the ceiling), a parts list in standard lengths, CSV.
14. **Look.**  Already there: haze beams, gobo projections on every
    surface (the surface shader), a head-on lens glow, saved views per
    venue (Views -> Save this view).  **DONE now:** LED screens show the
    lights (a live mirror: every light's colour as a tile, cells of a bar
    each their own), a clip or a picture by link, or nothing (inspector ->
    Shows); Views -> Take a photo (the view re-rendered at 4K, PNG);
    Views -> Walk around (eye height, W A S D / arrows, Shift runs, drag to
    look, stays inside the walls, Esc).  Shadows and clip upload: done
    (plan item 10).  Lens-flare streaks: done 2026-10-09.
15. **Paperwork.  DONE:** Show ▾ -> Paperwork… (/plot.html): the light
    plot (the room from above - walls, stage, zones, objects, marks,
    rigging with names and trims - a symbol per kind of light with its
    number and universe.address, a legend with the models, a 2 m scale,
    a title block: show, venue, lights, rigging load, date, power; a
    deep room turns on its side to fill the page), the patch sheet (by
    universe and address: channels, name, maker / model / mode, kind,
    what it hangs on, x y z, kg and W) and the rigging report with the
    parts list.  A4 landscape; Print / Save as PDF.
16. **DONE:** the view goes to the front of the room it is showing (on
    load and whenever the room's size changes; it was placed once for the
    stand-in room - 24 m back from a 3 m room); the crowd follows each
    zone's area and thins evenly past 2,500 people in a big hall.

17. **(DONE 2026-10-08) Lights stay on their trusses when a room is
    rebuilt** - old and new hung rigs paired front to back (towers by
    side), each light at the same place along its new truss; one undo.
    Was: **Open (asked to keep for later): lights stay on their
    trusses when a room is rebuilt.**  Arrange -> Room -> Shape & size
    *with a starter layout* builds new trusses, so the lights on the old
    ones lose their truss and float where they were (with "only the
    walls" they stay on).  Wanted: move each light onto the nearest new
    truss of the same height (spread as before), or ask "keep the old
    trusses?".  Turned trusses already turn their lights and aiming
    follows (done 2026-10-08, PR #81).

## A4. Programmer, per light type and brand

The pass walked every tab for one light of each type (see A0).  Next:
17. **Show only what the light can do.  DONE:** a wheel of whites is
    "White presets"; a colour wheel / gobo / prism the file doesn't
    describe has **Teach the…** (step through it on the real light, name
    each position, a swatch for colours; saved with the fixture for every
    light of the model; forget); gobo / prism / a light's own rotation
    channels as ↺ ■ ↻ + slow-fast (from the file's named ranges);
    lamp / reset / fan / display / control channels under an "Advanced"
    fold; named ranges (macros, auto programs) were already one-tap chips.
    Gobo pictures: done (plan item 10).
18. **Mixed selections.  DONE:** the Beam tab shows one section per model
    ("3 × Moving Head · colour, position, beam"; "4 × LED PARty · more
    channels") with that model's controls, sent to those lights only
    (set_attribute / set_attr_range take `heads`).
19. **Brand colour matching.  DONE:** Colour tab -> Match colours across
    brands…: show white / red / amber… on the selection next to a
    reference light and take each emitter down (40-100%); kept with the
    fixture (every light of that model and mode, not an undo step),
    applied as the frame is written (cues, effects, buttons - 16-bit
    too); the 3D view keeps the colour asked for; reset.
20. **DONE (already there):** lights with an unknown shutter "open" value:
    the Level / Beam warning and Test this light find it on the real
    light and `remember_open` stores it for every light of that model.
21. **DONE:** "this light mixes any colour" / "all 7 mix any colour";
    the programmer bar's "Other" says what it is (Laser, Effects, Own
    channels); dimmer-less lights: "the fader dims their colour. Their
    strobe channel: Open - light on / Closed - dark".

## A5. A buttons screen (MagicQ execute-window style) and AI that programs

22. **A full-screen buttons page.  DONE:** Buttons -> ⛶ Full screen (the
    whole screen, browser full screen too); tiles can now also be
    **Fader** (grand master, Speed master, a playback, a group master -
    vertical in a tall tile, live), **XY pad** (pan / tilt of the tile's
    lights), **Tempo** (BPM, tap on the beat), **Cue list** (cue now and
    next, tap = GO, ◀ back) and **E-stop** (every effect and laser off,
    disarmed); with the existing ARM / hold-to-fire SFX buttons, sizes,
    colours, icons, pages and in-place editing.  **Lock** (per device)
    hides Edit so nothing can be moved.
23. **AI that programs.  DONE (roam):** "These lights should only hover
    around the dance floor and the DJ booth" becomes a program - the new
    *roam* movement: every mover on its own smooth path inside the zones
    (several zones share the lights out; "the crowd" = standing / seating
    / dance floor), aimed each frame by the aim solver from where it hangs
    (truss, pole, floor: 96 of 96 sampled beams on the zones), Speed
    master and beat lock, recorded in cues; Move tab -> Roam (zones,
    slow / medium / fast); the copilot knows it, offline too ("hover /
    wander / roam / move around the …").  Fixed on the way: the 3D view
    eased pan / tilt from a standstill on every update, so heads following
    a moving target (roam, the floor map, an XY tile) hardly moved.
    **DONE (the rest):**
    * **Preview in 3D** on a copilot plan: blind now holds back the effects
      and roams started in it as well as the programmer (the 3D view shows
      them). Keep hands it all to the rig, Throw away drops it. A cue's,
      a quick button's or a timeline clip's effect still plays live.
    * **"The back truss chases red and white on the beat during the drop"**:
      `chase_colours` makes a step effect (each light takes the next colour
      every step, neighbours apart) and runs it now, or as a clip over a
      named part of the song. A rig is found by what people call it (back =
      rear = upstage, nearest word first), and the copilot target is
      "rig <name>". Timeline effect clips run step effects and lock to the
      beat.
    * **"Build me 8 buttons"**: `quick_defaults` takes a count (the most
      useful first: flash, strobe, blackout, colours, a chase, movement), a
      focus (strobe / colour / effects / movement) and the first free page.
    * **"A 32-bar build-up"**: `timeline_build` adds a dimmer chase at 8, 4,
      2 and 1 beats a round, sixteenth-note pulses in the last bar, and the
      master going from half to full. It ends at the drop.
    * Fixed on the way: Rainbow ignored *spread*, so "rainbow across the
      rig" was one colour everywhere. The 3D view's colour easing restarted
      on every update, so on a slow GPU a fast-changing look (rainbow,
      chase) stayed the colour it started.

# Part B - done

## 1. Bug fixes (DONE)

- **(DONE) Laser "hold" sticks on; needs a second click to stop.**
  `web/app/fxpanel.js` `holdButton`: the Laser tab re-renders while the
  button is held (attribute reloads on every snapshot), the element under
  the finger is replaced, and the browser sends `lostpointercapture` to the
  document instead of the old element, so the release is never sent.  Also
  press/release are two independent HTTP requests to a `ThreadingHTTPServer`
  and can be handled out of order (a quick tap can end as "on").  Fix: one
  window-level pointerup/cancel that releases every hold, plus a per-owner
  sequence number the engine uses to ignore a stale "down".  Same pattern in
  `web/app/quickbuttons.js`.
- **(DONE) FX tab "Stop" and Looks tab "Record" flicker / sometimes unclickable.**
  `web/app/programmer.js` `refresh()` runs on every `lite` push and rebuilds
  `renderRunning()` and `renderLooks()` from scratch, many times a second; a
  click needs the same element from mousedown to mouseup.  Fix: keyed
  re-render (only when the content changes), as `renderOpenWarning` does.
  Sweep every panel for the same pattern.
- **(DONE, Move tab) Circle (and pan sweep, tilt bounce, figure-8) make movers go berserk.**
  `app/fxlib.py` `_circle` etc. write 0..1 of the FULL pan/tilt travel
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
  (ArtTodRequest / ArtTodData / ArtRdm, app/rdm.py) each RDM light says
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
