# Haze — user guide

How to use the desk. Getting it running is in the [README](../README.md)'s quick start.

## The desk

Everything is one press away in the column on the left, in the order a show
is made. **Set up** gets the rig ready, **Build** makes the show, **Play**
runs it.

| Page | What it is for |
|---|---|
| **Checklist** | what is still to do before the show, in order, with the next thing at the top, and what the desk found wrong by itself |
| **Lights** | every kind of light with its picture and its lights by number and address (**Table** has them one on a line), with a strip for each universe. **+ Add lights**, **Import** (a plot or a CSV), **Auto-address**; **DMX map…** is on the universes' strip, and **⋯** has RDM, *Match colours across brands…*, the *Fixture library…* and the exports. Pick a light, or a kind for all of its lights: where they hang and their settings are beside the list, and **Light it up** shows which one it is in the real room |
| **Room** | the room from above with every light where it hangs, and beside it the room's shape and rigging, matching it with the real lights, the zones, where beams may go, each light's own range and the sky |
| **Connect** | what the desk talks to, with how each stands: output, the DJ's decks, MIDI controllers, phones, requests, Stream Deck and OSC, a spare desk. **Something else…** adds what most desks don't have: Philips Hue lamps, video over the network (NDI), timecode. Pick one and its settings are beside the list |
| **Program** | pick lights on the left, set them in the middle: *Saved*, *Colour*, *Position*, *Beam*, *Effects* (and *Laser* or *Special FX* when one is picked). **Level** with **Full** and **Out** stands beside every tab |
| **Cues** | the cue lists, and every cue of the one picked |
| **Buttons** | the button pages you play from, and each button's settings |
| **Timeline** | the show against the music |
| **Play** | the show running: the cue lists with their GO, your buttons full size, the group faders |
| **By itself** | what plays with no hand on the desk: the autopilot (or the AI), songs, the clock, and one Stop |

What stays in the same place on every page:

* **The title bar**: two menus at the left. **HAZE** has what belongs to the
  desk: **Phones and other computers…**, **Settings…** and **Help…** (the tour,
  **What's this?** and **Report a bug…** are in Help; in the desktop app also
  **Screens…** and **Close Haze**).
  **The show's name** has what belongs to the show: its name (click it to type
  a new one), save, open, new, **Earlier versions…**, **Paperwork…**, **Bring in, send
  out** and **Show backups…**. Then undo and redo with the last changes named, one box for
  the AI and commands (**Copilot** beside it is the AI's panel), the tempo and
  the lock.
* **The output column** on the right: **Blind** / **Go live…**, **Arm FX** and
  **Kill FX** (with lasers or effect machines in the show), the master (its
  number turns amber below 100) with a meter beside it: how much light the rig
  gives now, and in what colours. Then **Release all** (hold it, or tap it twice quickly) and **BLACKOUT**.
* **3D view**, at the foot of the column on the left.
* **The status bar**: where the output goes, the rig, what is connected, the
  last save.

The 3D view opens in a window of its own: put it on a second screen.
**Settings → Screen & 3D → In this window too** also puts it beside
the programmer. The desk is made for a desktop or laptop screen
(1280 px wide and up).

### Groups and lights

On **Program**, the side panel has the **Groups** at the top: click one to
select its lights (Ctrl / Shift + click adds them or takes them out), hold it
to flash them, right-click for the rest. Under a group's name is a strip of its
lights as they are now, each in its colour and as bright as it is. **Lights**
below has every light: its number, its picture, its name and address, and on
the right its level and colour now. A run of the same light folds into one
line, and its numbers open it. The magnifier filters the list, **+** adds lights, **⋯** has the rest
(every moving light, every light with gobos, **Highlight**, **Solo**, parking). Drag a light onto a group to put it in. At the foot, the
selection: how many lights and what they are, and arrows to go through them
one at a time (**All … again** brings them all back). **Odd**, **Even**,
**Left** and **Right** keep part of them; each is drawn as your own selection,
the lights that stay lit, and resting the pointer on one shows it on the live
picture first. Then **All**, **None**, **Locate** and **Group…**.

### Your lights, live

Over Program, Cues, Buttons and Play is a picture of your rig: every light
where it hangs, in its real colour, level and beam, moving as the show moves.

* **Click** a light to select it, again to let go; **Shift** adds one. **Drag**
  a box round several. **Double-click** picks every light of that kind. The
  numbers of the picked lights are lit.
* **Rest the mouse** on a cue, a look, a saved position or a button and the
  picture shows it, with an amber frame and its name. The real lights don't
  change. (Off: Settings → Screen & 3D.) The 3D window shows it too.
* **Its height**: drag its lower edge, double-click the edge for the usual
  height. The small arrow at its corner puts it away and brings it back.

Lights on the same spot are drawn beside each other, so each can be clicked.

### The programmer

What the selected lights are being told to do. Along its foot: **Clear** with
what it holds beside it (*Dimmer · 3 lights ×*: **×** clears just that kind),
**Update** (it names the cue it changes) and **Save…**.

**Save…** is the one place everything is kept from: as a button, as the next
cue, both, a cue with its options, a look, a saved colour, position or beam,
or an effect. What can't be saved now says why.

The bar under the programmer shows what you have changed and not saved yet: a
part each for level, colour, position, beam and effects, with the colours
themselves and how many lights. **×** drops that part only, **Clear** drops it all.

The programmer follows the rig: with nothing selected it shows the tabs the
patched lights can use at all - no moving heads, no Position tab.

* **Colour**: every hue round a disc, pale towards the middle, white in it.
  Drag on it and the selected lights follow. Lights in different colours each
  have their own spot on the disc, with the light's number (or *3×* for three
  in one colour). Under it **Dark to full** and **From a photo…**. Beside it the
  quick colours, your saved colours with **+ Save this one**, and the whites
  with **Warm to cold**. A light with a colour wheel shows the wheel's own
  colours, the one it is on ringed.
* **Position**: your own room to point on, or *Pan and tilt* by hand; beside
  it *Point at* (the dance floor, the DJ, the bar...) and your saved
  positions, each with its picture. Anything that moves is on Effects.
* **Beam**: zoom, focus, iris, frost and prism as pictures to tap with a slider
  under them, the light's own gobos as pictures, and strobe: the light's own,
  or flashed by Haze. Your saved beams are beside them, and under them the
  other channels the light has.

### Play

**Play is not Live.** Play is a page; **Live** is only the output (**Go
live…**, top right). On Play with the output still Blind, a bar says so.

At the top is one cue list, large: what is on now with the time it has left,
what comes next, and **GO**, **Flash** and back one cue. The names can be read
from across the booth. Your other cue lists are small beside it, each with its
own GO; click one to make it the large one. (It never changes by itself, so GO
stays where your finger is.) Under them is the buttons page, big enough to hit
in the dark, and the group faders: each group's name, colour and level
over its fader. Take hold anywhere on one and slide; twice quickly is full again.
(Many groups stand in two or more rows, so all stay in reach.) The key at their end
puts them on every page, at the side or upright: see **Group faders…** below.
While something plays, a slim strip says
what: the song (or the track on the master deck), the part it is in with a bar
running to the next part, and the autopilot (a new look every so many bars,
*the next now*, stop). **By itself**, under Play in the navigation, has everything
that plays with no hand on the desk: the autopilot, the songs and the clock.

A new, empty show opens in Set up; otherwise the desk opens as you left it.

**What is connected** shows in the status bar as small chips - CDJs ×2 ·
master 1, Link, MIDI clock, a controller by name, OSC in (Stream Deck,
Companion), Hue, Spare desk, Songs follow decks - green when well, amber
when listening but nothing is heard. Click one to set it up. Nothing
connected, nothing shown.

### Check the show

*Where:* Checklist (in Set up)

The desk looks over the lights, the room, the cues and the output by itself,
and says on the **Checklist** what would go wrong during the show.

1. Open **Checklist** in Set up (or type *check the show* in the box at the
   top). The list keeps itself up to date while you work.
2. Red won't work on the night: nothing the desk sends can reach the lights,
   two lights on the same address, a cue with lights no longer in the show, a
   beam in the DJ's eyes. The first red one is the **Next step** at the top. Amber may surprise you: a light that might stay
   dark at full, one Blackout can't darken, lights hanging in mid air.
3. Press the key beside it. Some put it right at once (**Put it
   there**, **Spread them out**, **Turn it on**; Undo takes it back), others open the
   place for it (**Test one…**, **Choose the light…**, **Choose where it
   goes…**). With several kinds of light each kind has its own key.
4. **Good to know**, folded under the list, is nothing to worry about:
   an unused universe, a channel without a name, no groups yet.

### Ask the lights

*Where:* Lights → ⋯ → Ask the lights… (the Checklist has it too)

A show made for one rig meets another at each venue. The desk asks the lights
here what they are and lines them up against the show.

1. Press **Ask the lights…**. The lights that answer as they are in the show
   are settled at once: they are the last part of the list.
2. **Lights to swap in**: a light of the show that isn't here, and one of the
   same kind that is (*#5 LED PAR isn't here; the SlimPAR at 1.033 is a PAR*).
   **Use it** makes it take that light's place: its type and address change,
   its number, place, groups, cues and songs stay. Another found light can be
   picked instead.
3. A light here that is a different one from the show's: change it to the one
   that answered.
4. A light of the show with nothing like it here: park it dark.
5. Lights here that the show doesn't have: add them.
6. **Set address…** gives the light itself another address, from here.

The lights answer over RDM, which needs a node with RDM on and lights that
have it. Without it, do the same by hand: a light's **⋯** menu, then *Address, type and
channels*, then *Change type…*.

### The venue

*Where:* Room → Make the room… (**Arrange in the 3D** for what stands in it)

The stage sits in a real room: floor, walls, ceiling or an open roof, a stage
deck, zones (dance floor, bar, seating, VIP, DJ, FOH) and the rigging lights
go on. A fresh desk opens in a **club**. **Room → Make the room…** shows
ten ready-made ones as pictures: club, small club, VIP lounge, basement,
warehouse, tent, concert stage, theatre, ballroom, outdoor stage. Pick one,
change its size and its walls if you like, **Use this room**. To build
your own room, the same window makes one from its shape and size, from words, from a drawing or from a
floor plan. To add a stage, a bar, speakers or walls: **Arrange in the 3D**,
then **Add**.

* **Walls and floor.** Painted, brick, concrete, wood, drapes, metal or
  tiles, on the **Room** page, under **Walls**; six floors under **Floor**. A light
  raking along bricks or drapes shows every edge and fold, as it does in the
  real room.
* **Ready-made corners.** At the top of **Add**: a VIP corner, a couch
  with a table for a smaller one, a bar with stools, a DJ booth with its
  speakers. (Single couches, booths, chairs and tables are under **Club
  furniture**.) Tap one and it goes where such a
  thing goes in your room, clear of what is there; or drag it to its place.
  It moves and turns as one. Its panel has a button for each piece, to
  change just that one, and **Take apart**.
* **The lights go with the room.** Choose another room and every light finds
  its place in it: what hung goes on the truss that stands where its own one
  stood, shared out evenly; what stood on the stage goes on the new stage. One
  Undo brings the old room and the old places back. Lights you add share a
  truss out evenly too; one you placed by hand stays where you put it.
* **House lights** (bottom right of the 3D view, beside Haze and
  Exposure) make the room visible with the rig dark. Walls between you and the stage are cut away automatically.
* **Exposure** (next to House and Haze) brightens or darkens the picture, the
  way a camera's exposure does; the lights themselves don't change.
  Double-click it to put it back to the middle.
* **Rigging**: truss, pipes, towers, ladders, tripod stands and floor bases.
  New lights place themselves by type: movers and washes on the trusses,
  PARs and bars on the stage lip. A light on a truss is *mounted*, so moving
  the truss moves its lights.
* **Show ▾** switches what is drawn, and stays open while you do: in the room
  **The crowd** (the key beside it: figures, how packed, dancing; lit by the
  rig), **Shadows**, **Zones** and **Lights only** (just the lights and their
  beams); written on it the light numbers, room sizes, **Throw and beam
  size**, **Rings to aim by** and the **Light map (lux)**. **More…** has a
  second view, **Layers…**, the lights' colours on the plans, the makers' 3D
  and **Frames per second**. **Capture ▾** takes a
  photo (4K) or records a video.
* **Camera ▾** has every place to look from, each drawn from above: front,
  house left and right, back, above, a corner, the crowd (eye level) and the
  DJ booth. Under them **Fit the whole room**, **Frame the selection** and
  **Through the selected light** along its beam, the way you would check a
  focus. **Save this view…** keeps one of your own by name; the bin beside it takes it away.
* **3D, Plan, Front, Side** switch between the lit room and line drawings to
  scale.

### Programming straight from the 3D

*Where:* the 3D view

You can build a look without leaving the picture. Clicking a light (or drawing
a box round several with **Select box**) opens the light card at the bottom left, and each selected moving light gets a blue ring where
its beam lands.

* **Aim:** drag a ring and the light follows, over the floor, the stage, the
  walls or the ceiling. With several lights, drag any of the rings and they all move
  together, keeping their shape; hold Shift and they all go to the one spot
  (**To one spot** on the card does it too). It works with the light off, and
  in **Plan**, **Front** and **Side** as well. A ring you clicked moves with the
  arrow keys, a little at a time with Shift. If a light can't reach that far,
  its ring goes back to where it really points.
* **Aim at ▾** sends them to a place in the room (the dance floor, the DJ,
  the bar…) or lays them out: a fan across the dance floor, crossed over, or
  split.
* **Colour:** tap a colour on the card for the selected lights. Or **drag it
  off the card onto any light** in the picture: just that light takes it, and
  what you had selected stays selected. The rainbow key has any colour.
* **Level:** the fader on the card, with **Full**, **Out** and **Locate**.
* **Save ▾** keeps it: as a button, the next cue, a look, a saved colour. **Clear**
  lets the lights go back to the cues and buttons.

The rings are only for you: they aren't in photos or videos. **Show ▾ → Rings
to aim by** turns them off.

### Haze in the 3D

The **Haze** slider (next to House and Exposure) sets how thick the haze is,
so the beams show in the air.

* **Auto**: the haze follows the hazers in your rig. While the desk runs a
  hazer the room fills (faster in a small room), thickest in a cloud that
  rolls out from the hazer at first; when it stops, the cloud thins in
  seconds and the room's haze settles over minutes. The slider is then the
  most haze there can be, and its label shows how much there is now. Off
  (the usual for programming), the slider sets the haze. A rig with no hazer
  keeps the slider's haze either way.
* **Haze area** (Arrange → Add): a part of the room where the haze is
  thicker - under a balcony, round the DJ, by the smoke machine. Nothing
  solid: the beams show it. Its box shows only while arranging; **Thicker**
  sets how much.

### The sky over an outdoor stage

A venue with no roof (the **Outdoor** template, or a room with no ceiling)
has the sky over it. **Room → Sky**: night with stars, a city
night (an orange glow, few stars), a sunset, overcast or daylight - or your
own 360° photo of the real place (a wide panorama, twice as wide as it is
high). The sky lights the field too: at night the beams own the dark; in
daylight the lights hardly show, which is worth seeing before an early slot.
**Turn it** moves where the sun sets, or which way your photo faces.

### Projectors

Arrange → **Add** → **Projector (throws a video or picture)** puts a video
projector in the room, at the back pointing at the stage. Select it to set
what it shows - the same choices as an LED screen: the rig's colours, a clip
or a picture from this computer or a link, or live video (NDI) - and its
how big its picture is (Small to Big; it says how wide the picture is from
6 m), its **Lens (throw)** as on its data sheet, its **Brightness** in
lumens, **Up / down** and the picture's shape. Turn it
with Rotate. Its picture lands on whatever is in front of it - a cyc, a
drape, the stage, the crowd - with the shadows of what stands in the way,
shows in haze as a beam of its own colours, and counts in the light map.

### Arrange mode

*Where:* Room → Arrange in the 3D (the same key is on the 3D view)

**Arrange** (on the 3D view's bar) turns the room into an editor. Everything
is in one panel beside the room, so the room is never covered: **Add**,
**Draw** and **Room**, and the settings of whatever you pick. **Back** goes
one step back; **Done** leaves.

* Click a light, truss, object, zone, the stage or the floor plan to get a
  **3D gizmo**. Drag its arrows to move in X, Y and Z (5 cm snap). **E**
  rotates, which is also how a fixed light is aimed. Truss ends and zone
  corners have their own yellow handles.
* Drop a light near a truss and it **snaps on** and hangs from it. Drag a
  whole selection and drop it on a truss to hang the whole row.
* The panel gives its exact numbers in metres, in the same words for
  everything: **From the left wall**, **From the back wall** (the one behind
  the stage), **Off the floor**, **Wide / Deep / High** and **Turned**; for a
  light also how it hangs, on what, and where along it. A truss has
  **Underside at…**, and its two ends under **Exact ends**.
* **Draw** draws on the plan: **Walls** by clicking the corners (type a
  length and Enter for an exact wall, lines lock square, Shift for any angle,
  **R** rounds the next corner), walls with rounded corners, rounding the
  corners of the room there is, a **Truss** or **Pipe** in two clicks at its
  height, **Measure** (the distance stays on the plan), **Zones…**, doors,
  pillars, a balcony, a lower ceiling over part of the room, and
  **A floor plan to trace** (an image, a **PDF** or a CAD **DXF**). Set a picture's
  scale by clicking two points and typing the real distance, then trace it.
* **Room from a photo or sketch** sends a picture (a floor plan, a hand
  drawing, a photo inside the venue) to the Copilot, which reads its sizes
  and builds the walls, the stage or DJ, the bar and pillars, then says which
  sizes it read and which it guessed. It needs the online AI.
* **3D model of the room** brings in a model from SketchUp (File → Export →
  3D Model → COLLADA **.dae**), Blender or a CAD program (**.glb**, **.obj**,
  **.stl**). It sits on the floor in the middle of the room, its units
  guessed; **Room model…** moves, turns, scales or makes it see-through, and
  **Make the room its size** fits the room to it. A SketchUp **.skp** or a
  **DWG** has to be exported first (DAE, or DXF for a plan).
* **Truss in a shape** (in **Add**, or type *truss*): corner, frame, circle, arc, S
  curve, spiral, goal post, tower or stand, each as a picture. Press where it goes on
  the small plan and drag it to size; the 3D shows it at once.
* **Add** is one library, searched by typing; tap a thing, or drag it into
  the room, on the plan or in 3D, to where it goes: rigging (trusses, poles,
  pipes, towers, ladders, stands, bases), the stage and objects (DJ booth,
  bars, speakers, subs, pillars, LED screens, risers, tables, seating,
  marks), **your saved trusses, with their lights**, and circles, arcs,
  spirals, frames and goal posts of truss.
* **Room → Make the room…** has a ready-made room, one you
  draw, or one you describe in a few words. The board shows your room from
  above with what stands in it. Drag a wall and its neighbours follow; drag a
  corner, or tap one to round it or take it out; tap a length to type it. For
  a new shape tap corner after corner (typed lengths work too), and tap the
  first corner to close it. Drop a picture, PDF or DXF of the floor plan on
  the board to trace it. *Keep what is in it* changes only the walls; *Fill it*
  puts a stage and truss in. One undo takes it all back.
* **Arrange → Room** in the 3D also has **Check the plot** (lights outside the room, above the
  ceiling or not hung, lights pointing into a wall, trusses too low over the
  stage: a card for each light or truss, with **Show it** and a fix), the **Rigging report** (a
  window with the total weight, the pick-up points on a plan, what each truss
  carries, and what to bring; it saves as a spreadsheet), **Name, floor, walls and sky**,
  **Where the DJ is**, and saving.
* On the plans (Plan, Front, Side) drag a light to move it: it snaps to
  wall corners, truss ends, the stage, the centre line and other lights
  (Alt: free), and hangs on a truss it is dropped on. Arrow keys nudge 5 cm
  (Shift: 50 cm). The round knob beside a picked truss, object or light
  turns it (15° steps, Alt: free).
* Save a truss with its lights (**Save for later…** in its settings)
  and drop it into any venue with **Add**. **Duplicate with lights** copies
  a truss and the lights on it.

Outside Arrange mode a click only selects, so nothing moves by accident
during a show. A click on a light shows a small card: its name, address and
level, with **Full**, **Out** and **Locate**. On a light with several heads,
click it again to pick just the head you clicked. **Select box** lets you
drag a box round lights to pick them all.

In the 3D view's own window, **BLACKOUT** and **Blind** / **Live** are always
at the top right, whatever else is open.

### The 3D visualiser

Add a fixture and its model appears on the stage immediately, before a cue
exists and even while the output is dry. Each light is built for what it
physically is and who made it:

* **Type** comes from the fixture's channels and name:
  moving spot, moving wash, beam, profile, PAR, batten/bar, pixel bar, blinder,
  strobe, fresnel, followspot, laser, hazer, and more, each with its own
  procedural body: yoke and head, can, panel, batten, cells.
* **Brand** (around 30 manufacturers recognised) sets the body colour, finish
  and a badge on the housing.
* **GDTF geometry.** When the profile came from a GDTF file with models, the
  real meshes (3DS, GLB, STL, OBJ) replace the procedural body, with the yoke
  and head as the file's own pivots.
* **Light.** Beams are driven by the live output: colour, intensity, zoom,
  pan/tilt, gobo and strobe, lighting the floor, the flown truss and the
  performers, with bloom and optional haze. A lens that looks straight at
  the camera draws a thin flare streak, as a camera sees it.
* **Beams in haze** are light in the air, worked out along your line of
  sight: brightest at the lens and fading as the beam spreads, brighter when
  it points at you, with the gobo and the prism making real shafts that match
  the pattern on the floor. A beam stops exactly where
  it meets anything solid - a person, the truss, a balcony, a wall at any
  angle - and the brightest lights leave a shadow in the haze behind what
  stands in them. The haze drifts slowly.
* **Real light output.** How bright a light's beam and pool are comes from
  how much light it really puts out (lumens) and its lens: a small LED PAR
  next to a big spot looks like it does in the room, and the same light in a
  narrower beam makes a brighter pool. The numbers come from the fixture's
  file when it has them; otherwise the desk estimates from its wattage and
  kind. To correct them from the maker's data sheet, right-click the light → **Address, type
  and channels** → **Light output in the 3D…** (it applies to every light of that model;
  **Back to the fixture file** undoes it).
* **Every light lands.** A rig of hundreds of lights puts every pool on the
  floor, the walls, the truss and the crowd - not just the brightest few.
  The brightest 16 cast shadows: soft from washes, crisp from spots and
  profiles. Their shadow pictures are only redrawn when a
  light moves, so a rig holding its position costs nothing extra.
* **Light bounces.** The brightest pools light the room back in their
  colour times the surface's: a red wash on a white wall turns the floor in
  front of it red; a black floor sends little back. LED screens light what's
  in front of them with what they show.
* **CO2, fog and confetti in the light.** A CO2 jet fired through a red beam
  glows red, fog takes the colours of the beams in it, confetti flashes in the
  colours it falls through.
* **Mirror floors.** A black dance floor, tiles or polished concrete shows
  the beams, the lenses, the truss and the screens reflected in it - sharp in
  a black floor, softer in concrete, stronger at a glancing angle than looking
  straight down (the floor is chosen on the Room page).
* **True colour.** The colour you pick on the desk is the colour on the
  screen, dim or bright: bright red stays red, green stays green. Only far
  brighter than the screen's white - a lens, the core of a narrow beam - does
  a colour run to white, as it does to a camera and to the eye.
* **Strobes at their real speed.** While a light strobes the 3D draws every
  picture the screen can show and counts the flashes, so a 10 Hz strobe
  flashes ten times a second. Faster than half the screen's pictures a second
  (30 on most screens) it flickers as fast as the screen can.
  **Settings → Safety → Calm flashing** shows strobes as a slow shimmer
  instead, for anyone who mustn't watch flashing light; the real lights
  strobe as programmed.
* **Gobos.** A light's own gobo pictures are projected for the slot its gobo
  channel is in. They come from its fixture file; when that file has none,
  from the same light in the other library (the two often describe one light,
  only one with pictures), or from the maker's own GDTF. A light still drawn
  with stand-in patterns says so on the Beam tab: **Get the maker's gobos**
  fetches its GDTF from GDTF Share (signed in; the same as the 3D view's **Show ▾** →
  **More…** → **Standard models…**). The gobo you pick always sends the value
  the 3D shows - a library check proves it on every light.
* **Effect bars** (PARs, derbys, strobes and a laser on one bar) are drawn
  as the bar they are; the desk still treats them as a laser, so the laser
  part needs **Arm FX**.
* **Lenses.** A dark light's lens is coated glass, not a black hole: an LED
  light's cells each show the little die under their lens, a Fresnel shows
  its rings. Lit, each cell glows brightest at its die.
* **Stand-ins that look like the light.** With no maker's 3D, a light is
  drawn as a modern one of its kind, by its type and its name: spots, beams
  and washes (a Spiider's ring, an Aura's glowing rim, a square LED panel),
  round, slim, one-lens, weatherproof and battery PARs, pixel and wash bars,
  strobes with their bright line, blinders with one to eight lamps, tubes,
  LED profiles and Fresnels, hazers, foggers and jets. "18x10W" in the name
  gives it 18 lenses. Hung, it has its clamps on, and its screen reads the
  right way up.
* **How to make the 3D look better.** Pick the floor your venue has: floors are laid in real planks, tiles,
  concrete or carpet at their true size; booths have their players and
  mixer, bars their panels and foot rail, sofas their cushions. The metre
  grid on the floor shows while you arrange.
* **People as people.** The crowd wears dark, plain clothes, so what colours
  it is your light. Most stand or move to the music, a few have their hands
  up; at seating they sit on chairs, and whoever stands behind a DJ booth
  has their hands on the decks.
* **The makers' own 3D.** Until it has the maker's drawing of a light, the desk
  draws a standard model of that kind, and the light's name says so when you
  point at it. The 3D view's **Show ▾** → **More…** → **Standard models…** (with how many of
  your lights have one; **The makers' 3D and gobos…** when none do) fetches each
  model's GDTF from GDTF Share - its real body and gobos, for the 3D only.
  Not signed in, it asks for your gdtf-share.com sign-in right there (a free
  account; the password stays in this app's memory only).
* The fixture picker shows the same 3D model before you patch anything.
* **Always at its best.** The 3D has one quality, the best, on every
  computer, and never lowers it by itself: sharp at the screen's own
  resolution, every beam as light in the haze, sixteen lights casting
  shadows, mirror floors, the glow round bright light and smooth edges - on
  the screen, in films and in VR. A slower computer shows fewer pictures a
  second, never a simpler picture: one that takes a quarter of a second or
  more over every picture waits as long again (up to two seconds) before the
  next, so the desk's own buttons still answer. Fixture parts and truss are merged into a few draw
  calls, and the view only redraws when something changes. On a computer
  that struggles, keep the 3D in its own window (**HAZE → Screens…**), and choose **In a window of its own**
  (Settings → Screen & 3D): the desk's own buttons stay quick however long a picture takes.

Views: the 3D view's **Camera ▾** (front, house left, house right, back,
above, corner) and **Frame the selection**.

### The light map (how much light lands where)

The 3D view's **Show ▾** → **Light map (lux)** paints every surface and
person by how much light the rig puts on it, in lux: dark blue for none,
then blue, green, yellow, orange and red to pink for the brightest. The key
on the left says how many lux each colour is, and thin lines mark each step,
like the lines on a map. Point at the floor, a wall, the stage or a person
to read the lux there. It counts each light's real output, its beam and
gobo, the distance and the angle, and anything solid in the way - not the
house lights. The beams in the air go while it's on; the × on the key (or
its switch again) turns it off.

A rough guide: a club dance floor 20-200 lux, a bar 50-150, a stage wash
500-1500, a face on camera 300-1000 (TV 1000 or more).

With an AI key, ask the copilot "is the DJ lit enough for the stream?": it
measures the stage, a face on it, the DJ and each zone, and can set the
lights to suit.

### Walk round in VR

With a VR headset, the 3D view's **Camera ▾** → **Walk round in VR** puts you
in the room: on the dance floor at your own height, facing the stage, the
rig and every light live as the desk sends them. The left stick walks the
way you look, a flick of the right one turns you 30 degrees; you stay inside
the room. The headset's menu button (or the menu entry again) leaves.

It needs a headset this computer's browser can use - a Quest with Link or
Air Link, SteamVR or Windows Mixed Reality with Chrome or Edge - or a
headset's own browser. Each eye sees the whole picture the screen does: the
beams as light in the haze, the shadows, the mirror floor, the glow and the
same colours, sharp to the edges of the lenses. VR needs the 3D drawn
another way (WebGL 2): Haze offers to reload the 3D once for it, then choose
**Walk round in VR** again.

### Quick buttons

*Where:* Buttons

**Buttons** is a grid of instant buttons on up to 32
named pages (double-click a page's tab on the Buttons page to name it).

**Add…** (or a press on an empty place) opens ready-made ones beside the page,
drawn as they will look on your rig: **Hits**, **Colours**, **Effects**,
**Looks**, **Sliders**, **Cues**, **Text** and **More**. Choose for which lights along the
top, then carry one onto the page, or tap it to put it in the next free place.
**The + after the last page** starts a new one: empty, or made for your rig
(colours, hits, sliders, effects, cues and looks), or this page again.

**Move one** by dragging it. A frame shows where it will land:

* On an empty place it goes there. Onto another button, they change places.
* **Snap** off: it stays wherever you let go of it, between the places too.
* **Snap** on again: the next one goes to a place of the grid, or right beside
  one that stands free. There is always the page's gap between two buttons, so
  a finger can't press both.

Hold it over another page's tab for a moment and that page opens. Drag its
corner to size it.

**Titles and text:** Add… → **Text**. A title over some buttons gets a low row of
its own; a note, or the name of a row, goes anywhere. Press the words to change
them: what they say (more than one line if you like), how big, left, middle or
right, their colour, and a solid colour behind them.

**Pictures or solid colours:** buttons show a picture of your lights. If you
would rather read, choose **Solid colour** under **⋯** → **The buttons show**, for
every page, or in **Grid…** for one page: each button is one colour with its name
on it. A button can also choose for itself (**How it looks**).

**Set one up myself…** (under the ready-made ones) makes any button there is.
There are ten kinds:

| kind | does |
|---|---|
| **Look** | everything lights do: brightness, colour, strobe, effects, in any mix |
| **Several things** | one press does them one after the other: buttons, a cue, a look, a wait, a command |
| **Cue list** | **GO** (the next cue, or one you choose), **Release**, or **Now and next** (a tile with pictures of the cue now and the one after; a tap is GO) |
| **Special effect** | **Fire** (confetti, CO2, flames, sparks), **Fog**, **Laser** or **ARM** |
| **Stop** | **Everything dark** while held, or **Effects and lasers**: stops every special effect and laser at once, and disarms |
| **Fader** | the master, the Speed master, a cue list, a group, or some lights |
| **XY pad** | drag to point lights |
| **Tempo** | the BPM and the beat; tap it on the beat |
| **Page** | opens another page of buttons, or a folder with a ◂ Back |
| **Title or text** | words on the page; pressing them does nothing |

**A Look.** Pick **Which lights**, then say what they do. Each part starts at
**Leave it**, so it only touches what you set:

* **Brightness:** **Bring up** (a flash), **Hold down** (never brighter than
  this) or **Dark**.
* **Colour**, and **Strobe** with its speed.
* **Effects:** up to four at once, each with its own size and speed. Your own
  saved effects and step effects are in the same list.

Or take the look from somewhere else: **What's on now** (what these lights show
on stage, as it is) or **A saved look**. If you give it no name, it is called
what it does: "Red Circle", "Dim 30%".

**The picture on a button** is your own rig as it looks with the button on:
each light in its place, with the colour and beam it gets. Rest the mouse on
the button and the live picture above plays it, effects and all, without
touching the lights.

**A button that is on** glows in the colour of its light, says ON, and its
picture plays what it does: a chase runs, a sweep moves. A solid one gets its
full colour and a white edge.

**Press as many as you have fingers.** Every press counts, however fast. Of two
colours held on the same lights the last one shows; let it go and the one you
still hold, or the one that was on, is back.

**How it plays:** **Hold** (on while pressed; a small ring in its corner),
**On / off** (a small dot), or **Timed shot**.
Buttons from older shows keep working as they did.

A **Fader** tile can also be **Some lights**: pick the lights (the
selection, a group, a type, odd / even...) and whether the fader is
*their brightness* (up from dark, over whatever else they do - a light's
own dimmer on the buttons page, in full screen too) or *a master* (a share
of what they are doing, like the grand master for just those lights).
The whole tile is the fader: put a finger anywhere on it and move, and the
level follows without jumping. Twice quickly puts it back to its default. A
tile taller than it is wide stands up like a desk's fader.

**Colour row…** (on the Buttons page, or a light's right-click menu) makes a row of
colour buttons for the selected lights or a group in one go: one button
per colour, side by side, all *one at a time* - pressing Blue turns Red off,
pressing it again leaves the light's own colour.

A *Go to page* or *Folder* button can also **turn off what's on** on its own
page and **turn on** some buttons of the page it opens: a *SHOW* button on
the Preshow page ends the preshow looks and starts the show's first look
as it turns the page.  **Pages…** on the Buttons page lists every page: name it, open
it, move it up or down (its buttons, grid and name go with it, and the
go-to-page buttons, timeline clips and sound triggers follow), empty it,
or add the next one.

Targets are all lights, a group, a type (movers, PARs, washes, bars, beams) or
a fixed set of lights, and of those all, odd / even, left / right, or a
pattern (*2 on, 2 off*, *1 in 3*...). Effect, move and look buttons have an
**Order** (1 → last, last → 1, centre out, ends in: which way a chase or a
wave runs) and, for a movement, a **Pan / Tilt offset** in degrees.
**Change a button on stage:** Buttons → the button → *Edit in Program* opens
its lights and values in Program; change them there, then press
**Update button** (same place, name and look).
**Suggest buttons for this rig** fills a page from what
is patched. Blackout and the grand master still win over a flash. Pressing a
button is never an undo step; setting one up is. Buttons save with the show.

**How they look** (a button → **How it looks**, with a live preview of the
tile off and on): its colour; its size, up to 12 buttons across and 12 down;
its shape (rounded, square, pill, circle); what it shows (the lights, a solid colour...);
text size S-XL; *Name only* (no small line under it); *Blink while on*
(slow, and still when the computer asks for less motion); one of 33 icons,
or the icon alone. A lit button says ON as well as its colour.
**Grid…** (on the Buttons page) sets the page's grid: 2-12 buttons across (fewer =
bigger), the rows, and the row height, for one page or every page.
Right-click a button on the Buttons page to **Duplicate** or **Clear** it, or to
**Copy look** and **Paste look** onto another button or the whole page (what the
buttons do stays the same). Duplicate and Clear also stand beside
**Try it (hold)** in the button's settings.

### Several things in a row

*Where:* Buttons

One button for a whole sequence: a look, then the strobe two seconds later,
then the next cue. One press starts it.

1. **Buttons** → press an empty place → **Several things** (or type *make a
   button that does several things* in the box at the top).
2. Under **What happens first?** press what it should do: **Press a button**
   (on or off), **Play a cue**, **Put on a look**, **Wait**, **Set the
   master**, **Set the tempo**, **Tell another program** (OSC), **Type a
   command** and more. Fill in what it asks for.
3. **Add another** for the next one. Drag the number of a step to move it, or
   click it and use the up and down keys; **×** takes it out.
4. **Save**.

It plays from the top. What stands before the first **Wait** happens at once,
and one Undo takes it back. While it waits the button is on; press it again to
stop it there. **Release all** stops it too.

A cue can do the same: in the cue's **⋯**, **Do something else with it…**.

**Macros** of older shows open as such buttons: the button that ran one does its
lines itself, and a macro without a button gets one on a page called *Macros*.

### Groups

*Where:* Groups (the side panel, top) → + (or the selection's Group… under the lights)

A group is a set of lights you pick often (the back truss, the floor PARs).
The first lights you add come with theirs: one for each kind of light and one
for each truss. With no groups in the list, **Make them for me** makes those.

1. Select the lights (click, Ctrl+click, or drag in the 3D / the list).
2. Press **+** beside *Groups* (or **Group…** → **Make a group of them…**
   under the list of lights), name it, **Make it**.
3. The groups sit at the top of the side panel, each with its colour: click
   a group to select its lights again, and hold it down to flash them (full,
   until you let go). Right-click a group: type a new name over the old one, pick
   its colour, **Add** the selected lights, **Take out** those that are in it, or make
   it **Only these**; **Delete group…** is there too. Buttons and faders that use the group follow the change.
4. Each group gets a **fader**: its lights at that share of whatever they
   are doing. Everything about them is in one menu, **Group faders…**: the key
   at the end of the faders, **⋯** on Play, **View** in full screen, or type
   *group faders* in the command box.
   - **On Play** (and its full screen), **Every page**, or **Hidden**.
   - **Bottom** or **Side**: along the bottom, or a column beside the grand
     master. (Where a page is too narrow for
     the column they stand at the bottom, and the menu says so.)
   - **Horizontal** or **Vertical** sliders. (Vertical ones lie down in Program
     while Buttons or Cues are open under it on a screen too low for both.)
   - The groups in a list: drag one to its place (or the up and down arrows on
     its handle), the **eye** hides one or shows it again, and its colour square
     opens twelve colours and **Any colour…**. (The square on the fader itself
     opens them too, with **Its own colour again**.)

   Where they stand belongs to this screen: a touch screen can have them
   at the side and the laptop not at all. The order, the hidden ones and the
   colours go with the show, and the phone remote's **Faders** tab follows them.
   A hidden fader keeps its level; the list says it when it isn't 100%.

### Saved looks, colours, positions and beams

*Where:* Program → Saved

A colour, a position or a beam you save by name (other desks call it a palette)
is used everywhere: cues and buttons point at it, so changing it changes every
cue that uses it. A look is all of it together. The **Saved** tab keeps
them in five rows: your looks, the colours, the positions, the beams and the
effects (effects you saved by name, step effects, and the paths you drew). Each
tile has its number and its name; a look and a position show your rig with it
on, a colour its colour, a beam its gobo.

**Starter looks…** (on Program → Saved, on the Checklist, and offered when you
add the first lights of a show) shows twelve looks made for the lights and the
room you have, from doors open to the big white moment, each as a picture of
your own rig; rest the pointer on one to see it move. Untick the ones you
don't want and press **Keep**: they are saved as looks, with a button for each
on a page called Looks. Tick **A cue each** and they go into the first empty cue
list too, in the order of a night, so **GO** plays them one after another. A rig without moving lights, or without colour, is
offered the ones it can do. Moved the rig to another room? Open it again: the
ones you kept are made anew for it.

1. Select lights and set the look in the programmer.
2. **Save…** → **As a saved colour…** (or position, or beam), or **As a
   look…** for all of it. Give it a name.
3. Tap a tile to put it on the selected lights. It is outlined while the
   selected lights hold it, and faded when they can't take it (a gobo
   on lights with no gobo wheel). Your saved colours, positions and beams are
   on the Colour, Position and Beam tabs too.
4. To change it everywhere: set the new look, then right-click the tile →
   **Update to what the lights do now**. Its name is typed over at the top, and **Delete…** is there too.
5. **Where is this used?** is in the menu of anything saved, and of a group: it
   lists every cue, button and song that plays it, and a tap goes there. Before
   something in use is changed or deleted, the desk says what would change.

### Make it look like this (a photo)

*Where:* Program → Colour → From a photo… (or type photo)

Pick a photo of another show, a club you liked or a mood picture. The desk
finds its main colours (the light in it, not the dark around it), each with
its share of the light: the wider, the more. Select the lights, then click a
colour to put it on them, or **Spread them over the selected lights** (every other light, or
every third...). Then **Save…** keeps it as a button or a cue. This works
with no AI. With an AI that sees pictures, **Copy the whole look** sends the photo to the copilot, which reads where each colour is
(back, front, floor), beams or washes, how bright and any movement, builds
it on your rig and says what your rig can't do.

### Cues and cue lists

*Where:* Program → Save…

A cue is a look kept in a cue list (each list has a fader), played one after
another with **GO**. The **Cues** page has every list, and the cues of the one
picked, each with a picture of your rig in that cue. A list's card shows the
cue on now and the next one side by side, and how long is left: of a fade, or
until the next cue when the list moves on by itself.

1. Select lights and set the look (Level, Colour, Position, Effects...).
2. **Save…** on the programmer bar: **As the next cue** puts it at the end of
   the cue list in hand, in one tap; **A button and the next cue** also makes a button. For
   the options, **A cue, with its options…**: pick the cue list and where it goes: a new cue
   at the end, or pick an existing one and **Replace it**, **Add to it** or
   **Put it before**. **Fades in over** sets how it arrives; tick
   **Clear the lights I set after recording** to start the next look clean.
3. Raise the list's fader and press **GO** for each next cue; the square
   (Stop) lets it go.
4. To change a cue: open it, change the look, and **Update** on the
   programmer bar. Cues can be dragged to reorder, and everything else about
   one is in its **⋯**; Undo brings any of it back.
5. **Fades in** is how long the cue takes to come. **Then** says what comes
   after: it **Waits for GO**, or the **Next by itself after** some seconds,
   counted from the start of the cue. The strip under its name draws both. The desk
   says so when the next cue would come before this one has faded in.

For the few cues that need more, in the cue's **⋯**: **Its timing…** (it starts
later than GO, runs **Light by light** across the stage, or its parts fade apart: colour
at once, movement in 4 s) and **Do something else with it…** (press a
button, start the timeline). What is set shows in words under the cue's name;
press it to change it.

**Cues from your looks.** With looks saved, **Make cues of your looks…** makes
them all in one go: tap the looks in the order you play them, set how long each
**Fades in over**, and press **Make the cues**. It is on the Cues page, in the
middle of an empty list and in the **⋯** at the top of one with cues in it.

**A note** in the cue's **⋯** (**Note…**, "wait for the singer") is for whoever
plays the show: it stands on Play and on the phone when that cue is next.

For the whole list: **Plays by itself** and **Loops** are at the top, and in the
**⋯** beside them **Carry on from the cues before** (tracking: a cue holds only
what it changes) and **Move while dark** (move in black: the lights go to their
place unseen, before the cue that needs them there).

### Change several cues together

*Where:* Cues (tick the box beside a cue)

1. Tick the cues (Shift+click ticks all of them up to there). The top of the list
   becomes the keys for the ones you ticked.
2. **Fade in** gives them all the same fade. **Then…** says what comes after each of
   them.
3. **Add the look in Program** puts what you have set there into every one of them;
   the rest of each cue stays. **Take out…** takes a part out: the level, the
   colour, the position, the beam or the effects, of the selected lights or of
   all. To swap something, take it out and add the new one.
4. **Copy…** puts them in the list once more, or in another cue list. For one cue
   it is in its **⋯** too.
5. **Delete** takes them away. Each of these is one Undo.

On the keyboard: Ctrl+A ticks them all, Ctrl+C and Ctrl+V copy them (also
into another list), Ctrl+D makes one more, Delete takes them away.

### Copy from light to light

*Where:* Lights → ⋯ → Do as another light…

One light does what another one does. Pick the light to copy, what to take
(all of it, or only its level, colour, position, beam or effects), and how it
should point: **At the same spot**, **The same way** or **As a mirror**.

* **Now** puts it on the lights as if you had set it by hand.
* **In the whole show** puts them in every cue, look, button and group the other
  light is in, with pictures of each cue before and after. That is how new lights
  come into a finished show: after adding lights the desk offers it (**Put
  them in the show…**). Copies of a light (**Duplicate**) are in the show at once.

Lights of another kind get the same colour in their own way, and point at the
same place in the room. One Undo takes it all back.

### One colour for another, in the whole show

*Where:* Cues → ⋯ → Change a colour in the whole show…

Pick a colour the show uses and the one that should take its place: every cue,
look, button and saved colour changes, with pictures before and after. Only
in some cues: tick them on the Cues page and press **Change a colour…**.

### Only a part of a look or a cue

*Where:* Program → Saved (right-click a look; for a cue, its ⋯ on the Cues page)

Under **Only a part of it** are its level, colour, position, beam and effects: a
press puts that part alone on the selected lights, such as only the colours of
your opening cue.

### Effects

*Where:* Program → Effects

Every effect is made the same way: **what changes** (a row), **in which shape**
(a tile that shows it moving), then beside them **how fast** and **how it
spreads** over the lights.

1. Select the lights and tap a tile: it starts at once. Tap it again to stop
   it. The rows are **Position** (circle, sweep, figure 8, A → B, a path of
   your own), **Colour**, **Level**, **Beam** and **One value** (any one channel,
   in a wave). Another tile in the same row takes over from the last one and
   keeps its speed, beat and spread.
2. On the right are the lights themselves, live, and the knobs. **How fast**:
   seconds or a rate, or lock it to the beat (♩).
3. **Spread**: drag across the picture of your lights. All the way left they
   move together; in the middle one wave runs across them, at the right two.
   **Runs** picks the way through the room: left to right, centre out, from
   the stage out, round the room.
4. Under them are the knobs only some effects have: the size, the colours it
   goes through, the lowest and highest level, where a movement is drawn.
5. **Also running** lists the rest: tap one for its knobs. An effect of a cue
   or a button says so and is changed there. **Stop mine** leaves those
   running. The × on *Effects* at the programmer's foot does the same.
6. **Save…** keeps it: it is recorded into cues, looks and buttons like
   anything else, and **As an effect…** keeps the effect with its knobs in
   Saved, to play on any lights.

Some tiles open their settings on the right first, with a **Start** of their
own; once they run, what you change there changes them at once. They are
**Roam** (the lights wander inside a zone) and **Its own moves** (the programs
built into a light) in the Position row, and under the rows **Paint the rig**
(a gradient, patterns, pictures and video). **New step effect…** makes one from
your own looks.

### Timeline

*Where:* Timeline

An empty timeline offers three ways to start: **Add music…**, **Use a cue
list…** (every cue in a row, timed by its fades) or **Ask for a show…** (the
Copilot makes one). Then the show runs against the music:

* **The light.** The first row is what your lights do along the song: a line
  for each light, the highest hung at the top, in its own colour from left to
  right. Rest the pointer on it and the picture of your rig shows that moment;
  click it to go there. The desk works it out from the tracks, so it changes
  as you work, and the real lights don't.
* **Tracks.** **+ Track** adds one. **Cues** plays a cue list's cues, each
  shown as its picture up to the next one. **Buttons** holds one of your buttons
  for as long as you draw it, such as strobe hits on the beat. **Effects** runs
  an effect on a group or a kind of light. **Level** moves a cue list's fader or
  the master along the song. Under them, **Cues from** lays a cue list out in
  time in one go.
* **Music…** Add an MP3, WAV, OGG, FLAC or M4A; its waveform is drawn over the
  tracks, in the colour of the light at each moment. The tempo: click *Bars at
  120 BPM* over the track names to type it, or **Music… → Tap the tempo** (tap
  along) or **Find the tempo** in the music itself. The ruler names the bars with
  their time (*17 · 0:32*) and, under them, the song's parts; there is snap
  (beat, bar, seconds, off; Alt for free), markers and loop. It opens with the
  whole song in sight: − and + (or Ctrl+wheel) zoom, **Fit** goes back. Each
  track has its colour down its edge (an effect track its group's), **Mute**
  and **⋯** (its name, delete).
* **Editing.** Double-click a track to add to it. Drag a clip to move it and
  its edge to resize it; right-click for **Edit…**, **Duplicate after it** or **Delete**.
* **Timecode.** **Connect → Something else… → Timecode** makes the timeline
  follow the show's own clock (a **Timecode** key shows on the timeline's bar while it does): *MIDI timecode (MTC)* from
  the desk's MIDI input, or *audio timecode (LTC)* - a timecode track into the
  sound input picked in Sound (a line in from the playback computer). The
  timeline jumps to it and plays along, and pauses when it stops; you say
  which timecode is the timeline's 0.
* The **engine owns the clock**, so the lights stay in time even if the browser
  stutters, and the audio follows it. Seeking puts the rig where it would be
  at that moment.

### A light show per song

A song can keep its own show, so the same track looks the same every night:

1. **Music… → Add music…**, then **Music… → Find its parts**: the desk listens
   to how loud each 8-bar phrase is and puts *Intro, Build, Drop, Breakdown,
   Outro* markers on the timeline (move or rename them if it guessed wrong;
   your own markers named *verse, chorus, bridge…* work too).
2. Ask the **Copilot**: *"design me a show for this song"*. It builds one section per part, at those very
   bars: the drop hits where the drop is.
3. **By itself → Songs → Add songs → Keep the timeline as a song…**. The song keeps the timeline
   (music, markers, tracks) and the cue lists its cue tracks play.

**Songs** (on the By itself page) lists them: **▶** puts a song's timeline and
cues back and plays it; under its ⋯, **Edit on the timeline** opens it to
change, then **Update from the timeline** keeps the change. Any
number of songs share the same cue list: each brings its own cues with it.
Undo takes back keeping, deleting and renaming.

**With Pro DJ Link (CDJs / XDJs):** play the track on the tempo-master deck
and press **Tie to track…** next to its song (the desk remembers the track's
rekordbox id - the same USB stick gives the same id every night). Tick
**Play a song's show when the DJ plays it**: when the master deck plays a tied track, its
song starts from where the deck is, runs at the deck's speed (pitch
included), jumps when the DJ jumps, pauses when the deck pauses, and stops
when the next track has no song. The deck plays the music; the desk stays
quiet.

**Changing songs.** The desk follows the deck that is tempo master, so in a
mix the lights change when the master moves to the new deck (most DJs hand
it over during the mix). The new song's look fades in from the one before
over 2 seconds - no cut to black. **Between songs** (the master plays a
track with no song) you choose:
- **The autopilot fills in** (as it comes): the song's look fades out and the autopilot's
  own looks fade in, picked by the music, until a tied track plays again.
  Give the autopilot a cue list of its own with a few looks (cues); the
  page says so if it shares the songs' cue list.
- **The last look stays**: the lights stay as they were.

**Shows for many songs at once:** Songs → Add songs → **Make shows for songs…**. Pick
the songs and say what they should be like ("dark techno, red and white,
hard drops"). For each song in turn the desk puts it on the timeline, finds
its parts from its music when it has none yet, has the show designed for
this rig and those parts, builds it and keeps it in the song. The AI
designs it (Settings → AI): it is told the rig - each group of lights, what
it can do (colour mixing, pan / tilt, gobos, zoom), where it hangs, the
room's targets (the DJ, the floor, the crowd) - and the song's tempo, length
and parts, and answers with a design, never DMX: a look per group per part
(brightness, colour, aim, effect), strobe and flash hits on the beat or
the bar, master moves. The desk checks it (nothing a light can't do) and
builds the cues and the timeline. With no AI, or *the desk's own designer*
ticked, built-in rules design it the same way. Each song is its own undo
step; **Edit on the timeline** a song to change its show by hand.

**The designer hears the music.** Finding a song's parts also notes what
each part sounds like - how loud, the drums (a steady kick, half-time, none),
the bass, a mid-range lead (a voice or a melody: the sound alone can't tell
which), how bright, rising or falling away - and the designer follows it: no
kick, no strobes on the beat; a vocal part gets warmer, softer looks with the
movers on the DJ; a rising part climbs and hits in its last bars. Songs made
earlier are listened to when Make shows for songs runs on them.

**Songs from a rekordbox USB stick (no music files).** Songs → Add songs → **From a
rekordbox USB…**, pick the DJ's stick (or its PIONEER folder). Every
track rekordbox analysed with *phrase analysis* on is listed; tick the ones
you want. Each becomes a song with rekordbox's parts (Intro, Up → Build,
Down → Breakdown, Chorus → Drop, Outro; or verses, chorus and bridge), its
tempo and its length - only those few bytes of the analysis files are read,
not the music. Then **Make shows for songs** designs their shows, and **Tie
to track…** (play the track on the master CDJ) lines the song up with
rekordbox's beat 1 by itself. Read from the analysis format as Deep Symmetry
documents it; checked against files built to that description, not yet
against a real stick.

**Change part of a show by asking.** Tell the **Copilot**, or press **Change it
by asking…** in a song's ⋯: “make the second drop harder”, “the
breakdown in blue and white”, “no strobes in the intro”, “movers on the crowd
in drop 2”. The AI gets the show as it is and changes only what you name; the
desk checks it like a new show. You get three versions as pictures and pick
one; one Undo takes it back. With no AI the desk's own rules understand
harder / softer, strobes or no strobes, colours, where the movers aim, and
slower or snappier fades - and say so when they don't understand. A show
made before this version has no design kept with it: make it once more
(**Design the show**) and it can be changed from then on.

**A laptop DJ** (Serato, Traktor, rekordbox on a laptop) sends no track
over the network, so songs don't start by themselves. Start one with
its **▶**, or from a Stream Deck / Companion key with the OSC message
`/haze/song <name>`; run the autopilot for the rest.

### Runs by itself: the autopilot, the AI and one Stop

*Where:* By itself

Everything that plays with no hand on the desk is on this one page: the
**Autopilot**, the **Songs** and **By the clock**. The top says what runs now,
what it plays and how many bars until the next change.

* **Stop everything**, top right, stops all of it at once; the lights stay as
  they are. **Start again** brings back what you stopped. On any other page,
  while the lights change by themselves, a key at the top of the screen says
  so: click it, **Stop: I've got the lights**.
* **Autopilot.** For a set nobody programmed: a new look every 4, 8, 16 or 32
  bars, on the beat (tap it, MIDI clock, the CDJs or the room). **Who picks**:
  * **Your looks**: record a handful of looks as cues of one list and pick it
    under **Looks from**. The page shows which of them are calm, medium and
    big. When the desk listens to the room (**Let it listen…**) it plays calm
    ones when it is quiet, big ones when it is loud, and the biggest on a drop.
    Tap a look to play it now. It needs at least two looks to go round.
  * **The AI**: say **What kind of night** it is; every phrase, and on a drop,
    it makes one change that suits the music, and plays your buttons if the
    show has them. Below is what it did and why. Touch the desk - a cue, a
    button, a fader, a light - or press **I've got it**, and you have
    the lights back at once. It never arms or fires effects. With no AI set
    up, the desk plays your buttons by rules of its own.
* **Next look**, **Biggest look** (and **Change it now** for the AI) don't wait
  for the phrase.

The songs are under *A light show per song*, the clock under *Run by the clock*.

### Run by the clock

*Where:* By itself → By the clock → Add a time… (or type clock)

For a bar or a venue with nobody at the desk: at set times of day the desk
does something by itself. Each line is a time, the days it runs on, and one
thing to do: **GO a cue**, **press a button**, **autopilot on / off**, the
**master** to a level, **blackout** on / off, or **release everything**.
For example: 18:00 every day, GO the house look; 23:00 Fri, Sat, autopilot
on; 03:00, blackout. The line shows the night from noon to noon, with every
time on it and now. Under a line's ⋯, **Do it now** tries it and **Skip it for
now** leaves it out until you turn it on again.

It uses this computer's clock and is kept with the show. It plays only what
the show has, and never goes live by itself: leave the output **Live**. If
the desk starts in the evening (a restart at 22:30), the last thing that
would have run today runs once, so the room comes back in the right look.
The AI can't change the schedule.

### The night's recap

*Where:* Hold to stop (the output, top right) → See the recap (also in the output's menu, or type recap)

From the moment the output goes live the desk counts the night: how long it
was live, how many cues went and button presses, the songs, blackouts, the
busiest hour, and every thing that didn't work (a cue that wasn't there, a
button that failed), with the time. When you stop sending, a line in the
title bar offers **See the recap**. The last 30 nights are kept on this
computer; pick one from the list. **Copy as text** puts it on the clipboard
for the venue or your notes. Closing the app while live keeps the night too.

### Fix later

*Where:* Play → Fix later (also in full screen and on the phone)

Something looks wrong in the middle of the show and there is no time for it?
One tap on **Fix later** keeps the cue that is on, what ran with it and the time.
**Say what…** on the message adds a few words, or leave that for tomorrow.

The next day the list is on the **Checklist**, with a picture of each cue:
**Open the cue** goes to it, **Fixed** takes it off the list. It is kept even if
you never pressed Save that night.

### Tonight's rider

*Where:* Checklist → Read the rider… (or type rider)

Paste the DJ's or the artist's rider (all of it: hotel, drinks and all) and
press **Read it**. The desk picks out the lines about the lights and says
what each means here, quoting the rider: no strobes, no haze or fog, no
lasers, no CO2 or confetti, keep the booth dark or light the DJ, colours
to use or avoid, a dark and moody room, a blackout at the start, filming,
visuals on a screen, lights in time with the music. Where the desk has a
setting for it there is a button: **Turn on strobe safety**, **Disarm the
effects**. Nothing changes until you press one. The AI, when it picks the looks, is told
the rider too, for tonight. It is kept until you **Clear tonight's rider**
or restart, never in the show. From a PDF: open it, select all, copy and
paste.

### Hand over to a guest

*Where:* the padlock (top right) → Hand over to a guest… (or type hand over)

For a guest operator or the house running your show tonight. The padlock
has three settings: **Design** (edit anything), **Operate** (play and busk
with the programmer; the show can't be edited) and **Locked** (playing only:
GO, faders, buttons, blackout); each shows what works in it. Its state stands beside the padlock in words;
while the show can't be edited, the keys that would edit it are dimmed and a line
over the page says what still works, with **Unlock…**. **Hand over to a guest…** does it in one go:
it is the way to lock with a password too. Choose **Play only** or **Play and make looks**, give it a password if you like
(needed to unlock), and leave **Print a sheet for them** ticked. The sheet
is one page for someone who has never seen the desk: what to do when
something goes wrong (blackout, the master, Release all, the output must say
Live, a restart), each cue list with its cues and whether it steps by itself,
each page of buttons with how to press them, the times the desk runs by
itself, and a box for notes. It is also under **the show's name → Paperwork…** (tick
*Handover*).

### Turned trusses

Turn a truss in Arrange and the lights on it turn with it, just as the real
fixtures do when the truss is hung at an angle. Pointing still lands on the
spot you press (on the room, a place, a saved position, the Copilot): the
desk works out each light's pan and tilt from the way its base now faces,
so the 3D view and the real lights agree. A light keeps its own pan and
tilt when you slide it along the same truss.

### Matching the real room (line up the lights)

*Where:* Room → Match…

In a new venue a moving light never hangs exactly as it is drawn: a little to
the side, not quite level, turned round. So it isn't aimed right, and your
movers miss. Match the rig once per venue and the desk knows how each light really hangs. From then on a light you move in the
3D goes to that same place in the real room, and so do your saved cues,
buttons and effects, also the ones you made at home. It is saved with the
show.

1. **Make the room.** Room → Make the room…, with its real width and depth,
   and in **Arrange** the lights about where they hang. Half a metre off is
   fine: the desk finds the rest by itself.
2. **Put the crosses down.** Room → **Match…** shows four crosses on the plan
   and how far each one is from the wall and the stage. Tape them on the real
   floor. Drag a cross on the plan if something stands there, then press
   **The crosses are down**.
3. **Put each light on its cross.** The desk is live and one light comes on
   alone, already near the cross. Move the real beam onto it with the
   arrows (a tap is 5 cm, held down it runs; the keyboard's arrows work too)
   or drag on the plan, and press **It's on the cross**. The desk goes to the
   next cross, and to the next light as soon as it is sure: two to four
   crosses each.
4. **Nowhere near it, or the arrows send it the wrong way?** Press
   **Try another way round** until the beam comes close. The light hangs back
   to front or runs backwards, and the desk remembers which. A cross it can't
   get to: **It can't reach this one**.
5. **Check.** Click anywhere on the plan and every light goes there. If one
   lands beside the others, click it in the list to match it again.

**From a phone.** **Do it from a phone…** at the top of the window shows the
code to scan. The phone follows the desk's step and has the arrows, so you can
stand at the cross instead of running back to the desk.

The list says how close each light comes ("within 4 cm"). Lights with only
coarse pan and tilt move in steps and land within 10 to 50 cm. If a whole truss
hangs somewhere else than drawn, the desk says by how much and allows for it.
A light you hang somewhere else in Arrange has to be matched again. **Forget
the matches**, under the list, puts these lights back as they are drawn.

### Zones: what each part of the room is for

*Where:* Room → Zones…

A zone says what a part of the room is for: the dance floor, the VIP, the bar,
the DJ. The AI, the ready-made shows and roaming beams go by them (the show on
the dance floor, soft light on the VIP, nothing in the DJ's eyes). **Room →
Zones…** (or Arrange → Draw → Zones…, or the search at the top) shows them on a
picture of your own room, or on its plan: **In the room** and **Plan**, under
the picture.

- **Find them for me** puts them in from what stands in the room: the DJ round
  the booth, the bar with room for the staff, the VIP round its couches, the
  dance floor as the biggest open piece of floor.
- **Add one yourself.** Press a kind and it goes where it belongs, or carry it
  onto the room. Drag it to move it, pull its corners and edges: they come to
  rest on the walls, the furniture and the other zones (hold Alt for anywhere).
  Its card has its name, its size in metres, **Box**, **Round** or **Draw it**
  (corner by corner, any shape), and how full of people it is.
- **Point a light.** Once a light is matched, the desk knows exactly where its
  beam lands, so a real light can mark the room out: press the room and the
  light goes there, the arrows do the last bit, and "Corner 1 is here" puts a
  corner where the beam is. Corners outside the room as drawn mean it is bigger
  than the desk thinks: **Make the room fit**.
- **Keep out.** No beam ever lands there, whatever a light plays: cues, saved
  positions, effects, roams, the programmer. A beam that would cross it stops at
  its edge. Draw it like any zone, or aim a light at what must never be hit (a
  mirror, a camera, the bar staff) and press **Keep beams off here**: do it
  again close by and the area grows; on a wall, the whole wall is kept out.
- **Keep lights in it…**, on a zone's card, keeps the lights you choose inside
  it (the floor spots on the dance floor), whatever they play.

Each kind has its colour here, on the plan and in the 3D; keep-outs are red. The
programmer keeps what you set: only what goes to the lights is held. **Effects →
Roam** makes lights wander inside the zones you picked.

### Move the DJ

*Where:* Room → Where the DJ is…

The DJ can stand at any wall, in any corner or in the middle of the floor.

1. **Where the DJ is…** shows the room from above. Drag the DJ to where they
   stand, or pick one of the nine small pictures. The booth turns its back to
   the wall beside it, and looks out of a corner. The handle in front of the
   DJ turns them, and the middle of the floor can be dragged too.
2. Or drag the booth in the 3D (**Arrange**): near a wall it turns by itself. Hold **Alt** to put it
   down exactly as it is.
3. Everything goes by the new place: its riser, speakers and zone come along,
   and so do the maps, the names on the 3D floor and *front* and *back*.
   **The lights that point at the DJ point there again**, in your saved
   positions, looks, cues, step effects and buttons too (every set of
   buttons), and one that is running moves over at once. The same goes for the bar and a VIP couch.

One Undo takes all of it back. You can also tell the copilot: *"move the DJ
to the back left corner"*.

### Point the lights at a spot

1. Select moving lights and open **Program → Position**. **In the room** is
   your own room with the beams the lights have right now.
2. Press any spot - the floor, the stage, a wall - and the selected lights
   point there; drag and they follow the pointer.
3. Every selected light has a **ring** where it lands. Drag a ring and they
   all move along, keeping their shape (hold **Shift** to bring them all to
   the one spot). The arrows in the corner (or the arrow keys) move them a
   little. In a big room come closer with **+** or the mouse wheel; the right
   button (or two fingers) moves the picture, and the key with the four
   corners shows the whole rig again.
4. **Audience**, **DJ** and **Above** are where you see the room from. The
   headphones beside them open **Where the DJ is…**; seen from above, the round
   arrow turns the picture a quarter.
5. **Point at** on the right has the places of your room: the dance floor,
   its front, back, left and right, the DJ, the bar, and every mark you put
   in the room. **Across the dance floor** spreads the lights out, crosses
   them or splits them. Rest the pointer on one and the lights on screen show
   it first; the real lights don't change until you press.

### Pan and tilt by hand

**Program → Position → Pan and tilt** is a square of how far the lights turn,
in their own degrees (in percent when a light's file doesn't say). Every
selected light is a dot in its colour. Press anywhere and they all go there;
drag a dot and they all move along, keeping their shape. The striped part is
where they can't go: their limits, or the dance floor when they are kept on it.

Under it are **Pan** and **Tilt**: the arrows move the lights a step (hold one
to keep going), **Step** makes the steps small for exact focus, and you can
type a number and press Enter. **Centre** is the middle of their travel,
**Flip** reaches the same spot from the other end of the travel, **Mirror**
turns left into right.

### What a button of your look keeps

**Save… → As a button** (at the foot of the programmer) shows what goes in -
Brightness, Colour, Position / movement, Beam - each on when the
programmer holds it for those lights.  Leave only *Colour* on for a
colour-only button ("Colour · 4 lights" on the tile): pressed over a
movement button it changes only the colour, and the movement keeps
running.  A colour picked for lights at 0% brings them up to full (lights
you put at 0 yourself stay there, and the desk says so).

The same goes for what the selected lights are doing: the roam (its zones,
speed and size), a shape or a movement with its knobs. The button is for
those lights only, or for their group when the selection is exactly a
group (lights added to the group later follow it). Rename it on the Buttons page.

**Stopping effects:** the foot of the programmer shows **Effects** with
a ×: it stops the effects you started and leaves the lights' colour, level
and position (and the effects of cues, buttons and the timeline) alone.
The Effects tab's Also running list says where each effect comes from; **Stop mine**
and **Stop all** are there too. **Clear** leaves the effects
of cues and buttons running.

### Only what a light can do

The pan / tilt pad shows the selected lights' real travel: their degrees
on the edges, the readout in degrees, and the part they can't reach (their
limits, the dance floor when it's locked) greyed out. A drag stops at the
limit. A light that only tilts (a CO2 jet, some bars) gets a tilt-only pad,
only the movements it can do (Bounce), and no aim tools. The Level, Colour,
Beam and Effects tabs are for lights. A laser's or effect machine's own colour
and settings are on its Laser or Special FX tab.

### Painting the rig and shapes

* **Effects tab → Paint the rig.** A **gradient** of 2 to 6 colours across
  the room (left to right, from the stage out, bottom to top, centre out,
  round the room), still, scrolling or on the beat. Or a **picture or
  video** laid over the lights as seen from the front or from above. A
  picture is kept with the show. A video plays in the browser that opened
  it, and the lights follow while it plays. Pixel bars and panels take it
  cell by cell. It paints colour, not brightness: bring the lights up
  first.
* **Position: the room from the DJ's side.** **Audience**, **DJ**
  and **Above** choose where the room is seen from. The headphones beside them,
  **Where the DJ is…**, put the DJ, the way they face and the middle of the
  floor where they really are (Undo takes it back); seen from
  above, **Turn the picture a quarter** turns it.  The 3D's **DJ** view looks from the booth the way the DJ faces, so
  dragging lights there works from the DJ's side.
* **Effects → A → B.** A move between two angles in each light's own
  degrees (0 is the middle of its travel): *pan −100° → +40°*, tilt from
  and to, or *whole pan* / *whole tilt* for the light's full travel.
  *Bounce* goes there and back, *loop* starts from A again, *once* goes to
  B and stays.  Speed is seconds a trip (or on the beat).  The line under
  it says what will happen, and *Now:* shows where the first light points,
  in degrees, live.  The arc takes any number of degrees, not only the
  chips.  *Spread* starts each light a little after the one before, for a
  smooth wave.  On a multi-head light
  (a Wave 360) *Per head* gives each head its own tilt from → to.
* **Head strip** (programmer, multi-head lights): each head's colour dot,
  in its **⋯** *Copy head 1's colour to all* and *Spread a gradient* from head
  1 to the last, and on a
  light with a tilt per head a bar of tilt sliders in degrees and a *Wave*
  through the heads.
* **Effects → Draw a path….** Draw your own movement in one stroke. The square
  is the way the lights can swing round where they aim, with its degrees at
  the edges. Drag a point to move it, tap the line to add one, tap a point to
  take it out; curved or straight lines; or start from a triangle, square,
  star, wave or zig-zag. Beside it your room shows the selected lights moving
  that way, while the real ones stay still. It runs with the movement's size,
  speed, direction and spread.
* Cues record what is running, including gradients, pictures, shapes and
  step effects, and GO plays them again. An effect button can run one of
  your step effects, on the beat if you like.

### LED panels: patterns and drawing

*Where:* Program → Effects → Paint the rig

An LED panel (a 5 x 5 matrix, a 6 x 6 tile) is a grid of pixels here, not a
line: its pixels sit in rows, as you see them from the front. A pixel bar
stays a line.

* **What is offered fits the lights you picked.** One normal light has nothing
  to paint across, so none of this shows. A row of lights gets the gradient
  and the patterns that run along it. Rings, balls, checkerboard and
  scrolling text come with a panel, a few pixel bars or very many lights, and
  the panel tools only with pixel bars or panels.
  Pictures and video are added with panels or eight lights and more; one that
  is already in the show plays over three lights or more.
* **Pattern.** Pick one: stripes, wipe, plasma, waves, sparkle, bouncing
  balls, rings, checkerboard, a chase pixel by pixel, or **scrolling text**
  (type the words). Up to 4 colours: the second is the background (black is
  off). Pick which way it moves, how big and how fast (or on the beat), then
  **Start**. It runs over the selected lights as one picture across
  them all; with two or more panels picked, **On the panels** → **Each on its
  own** puts the whole pattern on every panel. Bars, panels and ordinary pars all take part.
* **Draw on the panels…** Select the panels first: the drawing is their
  size. Pick a colour, then click or drag over the squares. **Fill**,
  **Clear**, **Mirror** and the four arrows (move it all one pixel) work on the frame you see. **+ Frame**
  adds another frame (a copy of this one) to animate it, played
  1 to 15 frames a second. **Keep and play on the panels** keeps it with the
  show and plays it on every selected panel, pixel for pixel. The drawing
  gets a tile under **Pictures and video**: tap it, then **On each panel** and
  **Start** play it again, **Draw on it…** opens it to change it.
* **PNG onto the panels…** Select the panels, pick a PNG (a logo, an icon;
  JPG, GIF and WebP work too). It is shrunk to the panel's pixels, each pixel
  the average of what it covers, so a logo still reads on a 5 x 5. The
  see-through parts of a PNG are off. Choose Whole picture (black round it),
  Fill the panel (the edges cropped) or Stretch to the panel, touch it up
  with the brush, then **Keep and play on the panels**. Inside the drawing,
  **Choose a picture…** puts a picture on the frame you see: a different PNG on each
  frame makes a slideshow or a simple animation.
* **An animated GIF** keeps moving. Through **PNG onto the panels…** (or
  **Picture…** in the drawing) it brings all its frames, shrunk to the
  panels' pixels, each shown for its own time as in the GIF; the timing
  menu says "Its own timing", or pick a steady speed instead. Touch up any
  frame, then **Keep and play on the panels**. Through **+ Picture or
  video…** it is kept as it is (up to 64 pixels across) and plays over the
  rig, from the front, from above or on each panel. Up to 64 frames are
  kept: a longer GIF keeps 64 of them at the same speed. A saved show keeps
  them moving.
* **Panels side by side: one bigger screen.** The desk knows where every
  pixel hangs (where each panel is in the room, and the spacing of its
  pixels), so a picture, a drawing or a pattern can run across several
  panels as one screen. Select the panels and press **Make a wall…**: say
  how many across, and the desk hangs them edge to edge, by number (the
  lowest stays where it is, top left; the rest fill each row from there),
  all facing the way the first one faces. Then:
  * Tap a picture's tile: **Across the wall** spreads the picture over
    the whole wall, each panel showing its own part, pixel for pixel.
    **On each panel** still shows the whole picture on every panel.
  * **Draw on the panels…** and **PNG onto the panels…** start at the size
    of the whole wall (four 6 x 6 panels two by two: 12 x 12), and play it
    across them. "Each panel" in the drawing's first menu draws one panel's
    worth, the same on all of them.
  * A pattern set to **Across them all** runs across the wall
    as one screen.
  * A bigger wall holds fewer frames of a drawing or GIF; the desk thins a
    GIF to fit, at the same speed, and says so.
  Panels set out by hand work the same, as long as they touch: if the
  drawing shows "Each panel" only, they are apart or overlap, and **Make a
  wall…** lines them up. A wall turned to face a corner works too.
* **Video onto the panels…** Select the panels (or the wall), pick a video
  file (MP4, WebM or MOV, up to 500 MB). It starts playing straight away:
  across the wall when the panels are side by side, otherwise on each
  panel. Each frame is shrunk to exactly the wall's pixels (20 x 5 for four
  5 x 5 panels in a row), so every pixel shows its own part of the picture.
  In the list of pictures, the menu beside a video says what happens when
  its shape isn't the wall's: **Fill (crop the edges)**, the usual for
  video, fills every pixel; **Whole picture** shows all of it with black
  bars; **Stretch** squashes it to fit.
  * **It saves with the show.** The file is sent to the desk once and
    kept on its computer, with the stage screens' clips. Open the show
    again and the video is there: press **Across the wall** (or a button
    that plays it) and it runs. **Save everything to a file…** takes the
    video along to another computer.
  * **The desk plays it by itself.** With FFmpeg (a free video program)
    on the desk's computer, no window has to stay open: close the desk,
    use other programs, turn the screen off, and the video keeps playing
    on the panels, looped, at its own speed. The list says "the desk
    plays it". Opening Haze with run-desktop installs FFmpeg the first
    time; otherwise install it once yourself (Windows: `winget install
    Gyan.FFmpeg`; Mac: `brew install ffmpeg`; Linux: your package
    manager's `ffmpeg`), and the desk finds it within a minute.
  * Without FFmpeg, the list says so, and a desk window plays the video
    from the desk's copy (no file to pick again); keep one window open
    while it plays. A video saved before this (kept by name only) shows
    **Pick the file…**: pick it once and it is kept from then on.
* **Panel layout…** If a pattern looks scrambled on a panel, the panel is
  wired another way. Set how many pixels across and down, how it is wired
  (row by row, column by column, or back and forth) and which corner pixel 1
  is in: the picture draws the line from pixel 1 to the last. **Run a dot
  over it** sends a red dot
  across the rows: when it runs smoothly, the layout is right. **Back to the
  guess** undoes it.
* A cue records a pattern or a drawing like any effect, and a button made
  from the programmer keeps it: press the button and it runs again.
* A panel the fixture library doesn't have: build it yourself (Lights →
  + Add lights → Can't find it? → Build it yourself…) and start from the usual layout "LED panel
  5 x 5", "6 x 6", "8 x 8" or "Pixel bar": one red, green and blue channel
  per pixel.

### On the beat

The tempo pill in the top bar is the desk's beat clock: tap it on the beat.
Its **▾** has the rest: type over the BPM, **−0.5** and **+0.5**, **Half** and
**Double**, **This is the 1**, the phrase and the speed of every effect.
**Where the tempo comes from…** (Connect → Tempo and DJ decks) lets it follow MIDI clock, the CDJs (Pro DJ Link), the room's sound, or
**Ableton Link** (Live, Traktor,
rekordbox, djay and the rest on the same network; the desk listens to the
session's tempo and its place in the bar, and joins no session of its own).

* **The CDJs** (Connect → Tempo and DJ decks → **The DJ's decks**): with two decks playing,
  the desk follows the one the players say is **master**, and the tempo's
  hover text names it (*from CDJ-B (master)*). With no master it stays on the
  deck it is following until that one goes quiet for 2 seconds, so it never
  jumps between two tempos mid-mix.
* **The speed of everything** (the tempo's **▾** → *Speed of every effect*): half,
  as set, twice as fast or a percentage, for all that runs at once. *Faster and
  slower with the tempo* lets the BPM set it: 120 is as they were made.
* **One button's speed**: right-click it while playing, or tap the speed on it:
  a quarter to four times. *Keeps its own speed* leaves it alone when the speed
  of every effect changes.
* **The phrase** (the tempo's **▾** → **Phrase starts here** on the drop or the
  first beat of a section): the desk counts 8 bars from it (*bar 3 of 8*).
* **Buttons on the beat** (the Buttons dock -> *On the beat* in Play; on the Buttons page, its **⋯** -> *On the beat*: off, half beat,
  beat, 2 beats, bar, 2 bars, 4 bars or the phrase). A press waits for the next one, and the tile blinks
  while it waits. Pressed just after the beat, it fires at once. A quick tap
  between beats still gives a hit on the beat. Each button can say
  otherwise (**How it plays** → **When it starts**: like the page, straight away, on the next beat,
  bar or phrase). Stop, ARM, tempo, faders and XY pads always act at once.
* **The sound** (Connect → Tempo and DJ decks → **Sound…**): press **Listen** and pick the input (a line in from the
  mixer is steadier than a microphone). The window shows the sound as it goes by,
  low, mid and high in their own colours, with the tempo it hears and each drop marked. A link can move the effects' **size**
  as well as their speed and the brightness: loud is the effect as made,
  quiet shrinks the movements and the dimmer effects' depth.

### Practise at home

*Where:* Connect → Tempo and DJ decks → Sound… → Practise with a recorded set…

No club, no DJ? Pick a recorded set or a mix (an MP3, WAV or other audio
file). It plays out of this computer and the desk listens to it exactly as
it would listen to the room: the beat and the tempo, the drops, your sound
links and triggers, the autopilot. Stay **Blind** and watch the 3D, and
practise your buttons and cues against real music. **Pause** and **Stop**
are beside the track's name; the track loops until you stop it.

### Shows

The show's name, top left, is a menu: **Save**, **Save as…**, **Open a show…**, **New show…** (a
template or empty), and **Bring in, send out** for
files from and to other computers and programs. The name at its top can be typed over.
**Open a show…** lists every one with when it was saved and its earlier
versions; find one by name, and **Open** it; its **⋯** has its name to type over, **Copy…** (start next
week's venue from this one) and **Delete…**. A deleted show goes to the
shows folder's `.bin` (the last 20 are kept), not gone. Renaming, copying
and deleting need Design mode, like saving. The desk also autosaves as you
work, and **Earlier versions…** opens any saved state of the show.

**Show backups…** copies every show you save to a second place too: a USB stick,
OneDrive or another folder (**Browse…** picks one in the desktop app).
**Back up all shows now** works while the show is locked; choosing the folder
and bringing a show back wait until it is unlocked.

### A video for the client

The 3D view's **Capture ▾** → **Record a video…** films the 3D view: pick the camera first, then
either **The timeline** (it records it from the start and
stops at its end) or **What I do** while you run the show by hand (up to
10 minutes; the red REC button on the 3D view stops early). Full HD, 4K or a
small one for chat apps; saved as MP4 (WebM where the browser can't make
MP4), named after the show. Only the 3D picture is filmed, not the desk
around it, and the real lights needn't be connected - program at home, send
the client the video. Playing the timeline, its music goes in the video too.
A slow computer films smoother at Small.

**Quality → Best** makes the film the way a renderer
does: the show plays once while the desk notes every look and where the
camera is (the button on the 3D view says NOTING), then the 3D draws every
picture at full quality - High, every shadow - taking as long as each
takes, and saves the video (MP4 where the computer can make one, else WebM)
with the timeline's music. It's smooth on any computer: a slow one just
takes longer (the progress shows how long is left; Cancel stops it). Full
HD, 4K or small, at 30 or 60 pictures a second (60 shows fast strobes as
they are).

### The layout: panels, the dock and the 3D view

The pages are the layout: no menu of screens. On **Program**, **Buttons**,
**Cues**, **Timeline** and **Group faders** can also stand under the
programmer (**Also show**, along the bottom). **Cues** is one slim row there:
the list by name (tap it for another list), its cues as pictures, **Record a cue**,
Back, Stop and **GO**. Faders, times and loops are on the Cues page. Drag the side panel's inner edge
and the top edge of what is under the programmer to size them (double-click:
back to the normal size). The 3D view is a window of its own - close it to
hide the 3D; **Settings → Screen & 3D → In this window too** puts
it beside the programmer. These belong to this computer (each operator's own),
not to the show.

**Small screens (1280 x 720):** the dock's height follows the window, the
group faders fold away when they stand along the bottom (drag their top edge down, or double-click it), the list of lights
keeps at least 5 rows, and panels never squeeze below what they can show.
In
full screen the buttons keep the whole output column beside them, Blackout included.

**HAZE → Help… → Take the tour** shows round the part you are in (Set up,
Build or Play); the first time in each the desk offers it once.  A greyed
*Record cue* says why (hold the pointer on it).  The **Checklist** is
where the desk says what is wrong, each thing with the button
that puts it right.

### Touch screens

The desk behaves like a control panel, not a web page: a swipe, a pinch or a
stray palm doesn't scroll, zoom or go "back", and nothing gets text-selected.
Every button, fader, pad and knob follows its own finger - hold BLACKOUT with
one finger and tap Flash with another; a second finger landing on a fader
already being moved is ignored. A finger held still on a button is a held
button, never a menu (the mouse's right-click still opens its menu).

Show keys act the moment they are touched, not when the finger lifts: **GO**,
**BLACKOUT**, **Back**, Full and Out, the quick colours, **Clear** and the
timeline's Play and Stop, as well as the buttons. They light up at once, and
every tap counts however fast you go - twelve quick taps on BLACKOUT end
where twelve taps should.

Windows' own gestures (a swipe in from an edge for Task View, notifications or
the taskbar; three or four fingers to switch apps or show the desktop) are
locked by the desktop app **while a desk window is full screen** (Windows 10 and 11:
the window's own edge lock, and Windows 11's own switches for the left and
right edges and three/four fingers) - the
buttons page's ⛶ Full screen, or **HAZE → Screens… → Fill the whole screen** -
and come back as they were when it leaves full screen.
**Settings → Screen & 3D → Windows' touch swipes** is where you choose:
**Leave them on**, **Off while Haze fills the screen** (how it comes), or
**Always off**, in every program. The last one is for a computer that never
leaves the show: Windows asks for an administrator's OK once, and it starts
after you sign out and back in.

If Haze itself ever stops in the desktop app, it starts again by itself in a few
seconds and carries on: the same cue, faders, buttons and timeline, the same lock,
the output on if it was on. The lights hold their last look meanwhile. Arm FX is
always off afterwards. If it stops a second time within five minutes, a small
window asks instead: press **Start it again**, then **Go live…**. **Report it**
opens a report in your browser and shows the log to drag in.

### The show surface: your buttons on a touch screen

*Where:* Play (the full-screen key, top right of the buttons)

It opens by itself on a monitor you gave to Playing (HAZE → Screens…).

The page of buttons takes the whole screen, with everything a finger touches
made larger. Along the foot, where your hand is: **Buttons**, **Cues** and
**Timeline**, a key for every page (a green lamp says something on that page is
on), the tempo to tap, **Edit**, **View** and **Leave**. The output column stays
beside it. With many pages the keys take two rows, then slide sideways.
**View** chooses what else is on it: the cue lists above the buttons,
a picture of the lights, and **Group faders…** (where they stand, which ones, their order). The buttons can show a solid colour
instead of the lights.

**Edit** turns the same page into one to arrange. Nothing plays until **Done**.

* **Move:** carry a button to its new place, or onto another one to change
  places. Hold it over a page's key to take it to that page.
* **Snap:** off, a button stays wherever you let go of it. On, the next one goes
  right beside it, with the page's gap between them. **To the grid** puts a free
  one back.
* **Titles and text:** Add → **Text**. Tap the words, then **Text…** to change them.
* **Add:** ready-made buttons, sliders and cue lists, as on the Buttons page.
  The **+** after the page keys starts a new page.
* **Change:** tap a button and its keys stand along the foot: **Set up…**,
  **Name**, **Colour**, how wide and how high, **Copy** and **Remove**. Or drag
  its corner.
* **Remove:** while you carry a button, **Add** becomes **Remove**: drop it there.
* **The grid:** **Across** and **Rows**. Every button keeps its place; one that
  no longer fits moves to a free one.
* **The page:** tap the key of the page you are on for its name, a copy, its
  place in the row, or to delete it.

**Undo** takes back each step. **View → Lock the layout on this device** makes
Edit a key to hold for a second, so nobody moves anything by accident.

### More than one monitor

*Where:* HAZE → Screens… (the desktop app)

The window draws your monitors as they stand on the table. Press one, then
choose what it shows:

* **The whole desk**: every page, in one window.
* **Programming**: the lights and their looks.
* **Playing**: buttons, cues and faders. Good on a touch screen.
* **3D view**: only the room.
* **Nothing**: free for other programs.

**Spread it out for me** puts the desk on the main monitor, the playing on a
touch screen and the 3D on the biggest of the others. **Which is which?**
shows a number on each monitor for a moment. **3D view in front of the desk**
keeps the 3D in a small window that is never covered, for one monitor.
Nothing moves until **Use these screens**, and Haze opens the same way next
time.

### Keyboard

The usual keys always work: Ctrl+Z and Ctrl+Y (undo, redo), Ctrl+S (save the
show), Ctrl+A (all the lights, or all the cues on Cues), Ctrl+C, Ctrl+V and Ctrl+D
(copy, paste, one more), Delete on what is picked, / or Ctrl+K for the box at
the top, Esc to close, ? for the list of keys.

The keys that play the show are off until you want them, so a stray key can't
fire the rig: **HAZE → Settings → Screen & 3D → Play from the keyboard**. Then Space
is GO, X is Blackout (Shift+X brings the lights back), T taps the tempo, and a
button or a cue list can have a key of its own. It counts for this computer.

### Command bar

**Ask, or type a command…** in the title bar opens it: one box for the AI and the desk (plain English goes to the Copilot). It searches every action and also takes desk syntax:
`1-4 red`, `1-8 at 60`, `all dimmer 40`, `1-4 pan 90`, `cue 3 go`.
`at` (or `@`) is the level, as on other desks: `1 thru 6 at 70`,
`3 @ full`, `1-4 at out`. `1-4 aim 90 -30` points them (pan, then
tilt); `cue 3 at 50` runs cue 3 at half.

## The Copilot

### The Copilot: your AI assistant

*Where:* Copilot (top bar)

**Copilot** in the top bar opens it, in a column of its own beside the master
(the master and **BLACKOUT** stay in reach; drag its left edge to make it
wider). Say what you want in plain words and it works the desk for you. It
looks at the rig, does the work, then **checks the real lights** (level,
colour, which zone each beam lands in) and puts right what isn't.

1. Type in the box at the bottom, or press one of the pictures: they show
   your own rig in that look.
2. Watch it work: its steps are ticked off as they are done. You can add
   something while it works, and the red key stops it.
3. Look at the 3D. What it changed is only there so far.
4. **Keep** it, or **Throw away**. Both stand over the box until you choose.
   After Keep it is one step of Undo, and **Take it back** stands under the
   answer.

Ask for a feeling (*"the drop needs to hit harder"*, *"calmer for the
speeches"*, *"this looks cheap, fix it"*), for something to be made (*"8
buttons for the DJ"*, *"a slow walk-in cue list"*), or ask a question (*"why is
light 7 dark?"*). When something is unclear it asks you, with answers to tap.
The picture in an answer is your rig as that answer left it.

Short, plain commands are done at once, on the real lights when you are live:
*"blackout"*, *"go"*, *"master 50"*, *"release all"*, *"undo"*.

### Give it a whole job

*"Prepare a Halloween night at the club"* gets a plan first: its steps and its
colours. **Go ahead** starts it, **Change something** lets you say what should
be different. While the job runs it stands on top of the chat, with its steps
ticked off. Press it to see every step.

Ask something else in between and it answers, then goes back to the job
(**Go on with the job**). It stays with lighting and with your show, and it
searches the web only for what the job needs.

### Chats

Every job has its own chat, kept on this computer with the show it belongs to.
Press the name at the top of the panel to see them all, this show's first.
Search them, open an old one and go on where you stopped, or use its **⋯** to
rename or delete it. The pen beside the name starts a new one. They are still
there after you close Haze.

### Three versions to pick from

Ask for a whole show (*"design me a techno night"*) or for a change to one
part of the show on the timeline (*"three versions of the drop"*), and it
draws three versions: pictures of your rig, the colours, and the shape of the
song. Nothing is built until you press **Use this one**. Then it is in the
preview, and **Use this instead** swaps it for another one.

- **It reads the rig and the song**: what each light is, where it hangs, what
  it can do, the zones, and the parts of the song on the timeline.
- **It builds** a cue per part, the effects the lights can really run, hits on
  the beat, the master's fades, and a set of buttons to play the same show by
  hand. Your own tracks on the timeline stay.
- **Every part of it** opens the list: each part, its lights, colours and hits.

The change to one part leaves the rest of the show as it was. A song's own
show works the same: **By itself → Songs → ⋯ → Change it by asking…**.

### Make a light from its manual

A light that is in no library:

1. Press the paper clip and choose the manual's PDF, or a photo of the page
   with the DMX chart (or drop it on the panel).
2. **Make this light**. It reads every mode and channel.
3. Read **Look at these before you save it**: what the manual doesn't say, or
   what it wasn't sure of.
4. **Save to the library**, or **Check every channel…** first. Then **Add it
   to the rig…**.

You can also ask for a light by name; it then looks for the manual on the web.

### What it may do

- **By itself, in the 3D first:** looks, cues, effects, buttons, groups,
  palettes, the timeline, adding and hanging lights, trusses, zones and
  furniture, starter looks, songs. It also opens the right window for you.
- **Only when you tap Do it:** going live, arming and firing confetti / CO2 /
  lasers / haze, saving or opening a show, every delete, the limits and how
  lights are turned, anything that runs by the clock. These stand in the
  answer with **Do it** and **No**.
- **Never:** the lock and its password, where the DMX goes, the spare desk,
  matching the real room, tests on the real lights, pairing Philips Hue.

It knows what each light can really do, from its own file, and says what it
couldn't: *"the 6 PARs can't tilt, so they stay"*.

When it reads something on the web, the pages stand under the answer with
their links. It never opens addresses on your own network.

### Pictures and photos

The paper clip (or paste, or drop) gives it a photo: a rig to copy, a room to
draw, a look to match, a rider to read. With every message it also gets a small
picture of the 3D view; **⋯ → Show it the 3D view** turns that on or off.

Settings → AI says whether the AI answering now can see pictures. Of the AIs
for this computer, those marked **sees pictures** can. A picture is never sent
to one that can't: it says so in one line, without guessing.

### Talking with the copilot (voice)

*Where:* Copilot → the microphone

**Hold** the microphone and say one thing: your words go in as if typed. **Tap**
it to talk back and forth (with the online AI): you talk, it answers out loud,
and you can talk over it. Tap it again to stop.

Talking out loud changes the real lights at once when you are live, without
the preview, because your hands are busy. The room's rules hold, and each
thing it did is one step of Undo.

### Without an AI

With no AI set up, the box still does short, plain requests: levels, colours,
named effects (rainbow, circle, figure eight, breathe, chase, sparks), where
the lights point, the beam, and kinds of light such as *movers*, *washes*,
*spots*, *bars* or *pars*. It answers questions from this guide, and it says
when it left something out. It also reads a manual's PDF.

### Choosing the AI

*Where:* HAZE → Settings → AI

Under the box stands which AI answers: **Online**, **On this computer** or
both; press it to change it.

**Keeping up with new models.** Settings → AI → **Advanced** reads the list of
models the online service offers and lets you pick from it. If the service stops
offering the model you use, it warns you before the show, with
**Use …** for the nearest one it still has. If the service has a newer
model of the same family, it shows **Newer: …** with **Use it**. Talking
moves to the service's newest talking model by itself when its own is
retired. If the list can't be read (no internet), nothing changes.

**New offline models without a new desk.** The offline models Settings → AI
offers (the best one for this computer first, the others under **Other AIs to
download**) come from a list. Once a day the desk fetches
the newest one from Haze's page on GitHub, and
**Check for new models** does it at once. New models show up marked
**new**. Every entry is checked: a model only ever comes from Hugging Face,
never from an address in the list, and its file is checked when it
downloads. If the list is older than the desk's own, isn't sound, or can't be
read (no internet), the list the desk has stays. The line under the models
says where the list came from and when it was last checked. Turning off
update checks (Settings → Screen & 3D) turns off this daily check too.
The recommended model is the biggest text model that runs well on this
computer. An offline model that sees pictures comes with a second small file
(its picture part), downloaded with it and removed with it.

### What the AI has learned

*Where:* Copilot → ⋯ → What it has learned…

Everything it uses about you, in one list. It keeps to it in the chat, in the
shows it designs, and when it runs the lights by itself.

1. Say how you like things in the box at the top: *"warm white for speeches"*,
   *"no strobe before midnight"* (it knows the time from this computer). Or say
   it in the chat: *"remember: …"*.
2. Pick where it counts: **In every show**, or **Only in this show** for what
   belongs to one night or one room (*"the bar stays dim blue"*). Save the show
   first, so it has a name.
3. **Remember**. Say the opposite of something it knew, and the new one takes
   its place; **Keep both** in the notice brings the old one back. Is it only
   much like another, it asks which counts.

Click the words to change them. **⋯** has where it counts, **Forget** takes it
away (**Undo** in the notice brings it back).

Below are the things it learned by itself: what it noticed and would like to
remember (**Remember** or **No**), habits from your own changes to its shows,
the examples you kept, and what you took back. **Learn from what I do** off:
it notices nothing new, what is there still counts. **⋯** on an answer in the
chat has **Keep as an example** and **Not a good example**.

### DJ requests from a phone

*Where:* Connect → Requests from the DJ

The DJ or the host asks for things from their phone (more energy, a speech,
blackout for the intro) and you decide.

1. **Connect → Requests from the DJ** → **Copy the link**, and send it to them.
   On another device use this computer's network address in place of
   localhost.
2. Each request shows as a card on the desk: **Do it** (the copilot does it
   live, within the room's rules) or **Not now**. Their phone sees the answer.
3. The link can only send requests, never run the desk. **New code** stops an
   old link working.

### Your phone or tablet as a remote

*Where:* HAZE → Phones and other computers…

Play the show from a phone or tablet: **Buttons** (your button pages),
**Cues**, **Faders** (the grand master and a fader per group, in the groups'
colours) and **Timeline**, each on a tab at the bottom when the show has it,
with **Blackout**, the **Master** and **Release all** just above. The remote
can't edit the show.

1. **HAZE → Phones and other computers…** and switch it on (**Only this
   computer can use the desk** becomes **Other devices are let in**). The desk
   starts again once: during a show the lights hold their look for a few
   seconds, then the same cue plays on.
2. Scan the **QR code** there with the phone's camera, on the same Wi-Fi: the
   remote opens, signed in. No camera? Type the address under it and the code.
3. **On the home screen:** on an iPhone or iPad tap Share → **Add to Home
   Screen**; on Android Chrome ⋮ → **Add to Home screen**. It's named after the
   venue (or the show) - type another name in that box if you like. On Android
   it goes full screen at your first touch (⋯ → *Full screen at the
   first touch* turns that off). The remote has the steps too: ⋯ → **Put it on
   the home screen**.

**One icon for every venue.** A desk letting phones in also answers to the
name **haze.local** on the network, whatever its address there. The remote,
opened from the QR code, moves itself to that name when the phone can reach
it - add it to the home screen after that, and the same icon opens the desk at
any venue, on any Wi-Fi, with nothing to scan. iPhones and iPads find the name;
some Android phones can't, and the remote says so once - there, scan the QR
code again at a new venue. A Wi-Fi that keeps its devices apart (some hotel and
venue guest networks) hides the name; use your own router or a hotspot. A
second Haze desk on the same network becomes haze-2.local.

**At the top** is a small live picture of what your lights do right now, with
the name of the cue that is on. Tap the show's name to fold it away or bring it
back. The word beside the name says whether the desk is **Live**, **Blind** or
**Ready**.

**Buttons.** Big tiles under their headings, three across on a phone. Swipe
left or right to change page, or tap the page's name. A swipe or a scroll never
plays the button it starts on, and a button you hold stays held wherever your
finger slides. The small sign in a tile's corner says how it plays: a ring with
a dot plays while you hold it, a switch stays on until the next tap.

**Cues.** One cue list leads: what is on now, one big **GO** with the picture
and name of what comes next, and the cues still to come. Tap a cue in the list
to put it on GO (nothing plays yet); tap it again to go back to the usual next
one. More than one cue list? They stand along the top, each with where it is.

**Faders.** They stand side by side like on a desk; slide them sideways for
more. A fader moves along with your finger and never jumps to it. Slide off
sideways while you hold it to move finer. Two taps bring a group to 100%.

With the phone on its side the tabs go down the left and Blackout, the Master
(standing up) and Release all down the right, so the rest gets the whole
height. A tablet on its side shows each page in your own grid, the same as on
the desk, with the cues beside it; held upright it puts four or five across.

**CO2, confetti, sparks, flames, fog and lasers** play on a tap, the same as on
the desk: fire and lasers go only while the desk is armed (**Arm FX**).
**Release all** is a hold. **Arm FX** and **Kill FX** are in the ⋯ menu (only
when the show has effects), out of a stray touch's way. Arm FX works as on the
desk: it asks first, then it is armed until you disarm (one tap).
Kill FX needs a second tap within 3 seconds.

**Screen lock:** tap the **padlock** at the top and the buttons, tabs, pages
and the ⋯ menu stop answering (a wet, cracked or sweaty screen can touch by
itself; so can a phone in a pocket). **Blackout** and the **Master** still
work. Hold the padlock for a second to unlock - a tap only says so. It stays
locked if the page reloads.

The phone and the desk always show the same: a button lit on one is lit on
the other within a tenth of a second or so, whichever you pressed it on.

*If the phone lets you down:* a button you're holding is let go the moment the
phone is locked or you switch to another app. If the phone loses the Wi-Fi
with a finger still down, the desk lets go by itself after 3 seconds. A tap
made with no Wi-Fi is not sent later. The remote doesn't run in the
background: locked, it sends nothing. The screen stays on while the remote is open (after the
first tap). A phone opening the desk's own address gets the remote by itself.
A tablet can still open the whole desk: ⋯ → **Full desk**.
**⋯ → Arrange the buttons** lets a phone lay out each page its own
way: drag a tile or a heading to move it - it lifts under your finger, a
dashed slot shows where it will land and the others slide aside once your
finger rests there (hold it at the top or bottom edge and the page scrolls
along), the **arrows** in its corner make a tile normal, wide, big or a whole
row, the **eye** takes it off that phone. **Done** keeps it on the phone; the
desk's buttons don't change. **Reset** puts the page back as the desk
has it. A button added on the desk later shows at the end of the page.
⋯ also hides a tab you don't use on that phone (switch **Timeline tab**
off): each phone or tablet keeps its own choice, and **Buttons** always
stays. **New code** (in
HAZE → Phones and other computers) signs every phone out.

### Working from another computer

*Where:* HAZE → Phones and other computers…

A second computer, a laptop at the back of the room for example, gets the
whole desk in its browser and works on the same show at the same time.

1. On the main computer, **HAZE → Phones and other computers…** and switch it
   on.
2. On the other computer, open the address shown there in a browser
   (**Copy** takes it) and type the code, once.
3. If the page never loads there, Windows is blocking it: **Let Haze
   through…** in the same window. Windows asks you once.

Both must be on the same network. From another town, install Tailscale on
both and pick it under **They come in over**. **New code…** signs every other
device out.

## Connecting a rig (Art-Net / sACN)

*Where:* Connect → Output

Every venue's node has its own address, so you set it in the app for each
venue. Open **Connect → Output**:

1. **Send DMX to:**
   * **My lighting network** reaches every node on the network facing the rig (it
     broadcasts). The Art-Net 2.x
     range comes first, using the adapter's real mask (2.0.255.255 on a
     2.0.x.x/255.255.0.0 network).
   * **One node** sends to that IP only. This is the most reliable option,
     for example a Chauvet DMXAN2 labelled `2.0.0.10`.
   * **Another network** sends to every node on a network you name by its
     broadcast address.
   * **A USB DMX box** needs no network: one universe over USB.
   The picture at the top shows the way the one you choose goes. It counts once you
   press **Use this**.
2. **Find nodes** polls every network the computer is on. Click **Use this
   node** next to the one you want. Some nodes don't answer polls; if so,
   type the IP from its label.
3. The network check tells you when the computer has no address on the
   node's network, and what to set. For a node at `2.0.0.10 / 255.255.0.0`,
   give the Ethernet port a fixed address such as `2.0.0.100`, mask
   `255.255.0.0`, and no gateway, and keep Wi-Fi on for the internet.
4. The target is saved with the show, so each venue's show file brings its
   own node back. It changes live, with no restart.

   `DMX_HOST` and `DMX_TRANSPORT` in `.env` still set the default that
   **My lighting network** uses. With an address set there, the first choice is called
   **The usual address** and says which. Universe 1 in Haze is Art-Net universe 0, which is
   port A on most nodes. The OS firewall must allow Python on private
   networks.
5. Press **Go live…**, top right. It shows what your lights will do the moment it
   goes on and the way it goes there, and says so when no light would react yet
   (it is set to this same computer): **Choose where it goes…** opens Connect →
   Output.

Try it before touching the rig: turn on the **Virtual node** (Connect) and see
every channel arrive with no hardware, then one cheap fixture, then the rig.

**Matching the lights.** While the desk matches the lights to the real room, the
phone shows a **Match** page with the arrows: see *Matching the real room*.

### Safety

* `CONSOLE_DRY_RUN=true` (default): frames are built and counted, never sent.
* With it `false`, output still needs an explicit **Go live…**, and that is
  per session: a restart comes back dry.
* `DMX_BLACKOUT_ON_EXIT=true` sends blackout frames when the app closes.
* `CONSOLE_TOKEN` is **required** once `HOST` is not loopback. The browser
  asks for it and keeps it for that tab only.
* Every API write must be same-origin `application/json`, and on a loopback
  bind the `Host` header must be a loopback name. That blocks cross-site
  requests and DNS rebinding from other web pages.

### Strobe safety

*Where:* HAZE → Settings → Safety → Strobe safety

Settings → Safety → **Strobe safety**: tick *Strobes at most 3 flashes a
second* and nothing the desk sends flashes faster - buttons, the desk's
strobe, and every light's own strobe channel, even a cue that asks for more.
It is the usual guidance for people with photosensitive epilepsy, and many
venues and events require it. The copilot also keeps strobes off the VIP, the
bar, the DJ and the stage unless you ask.

### Safe start

*Where:* HAZE → Settings → Safety → Safe start

When the output goes live, the lights fade up from black over 3 seconds
instead of the whole look landing in one frame: no rig slamming on at full
in front of a waiting room, no moving head swinging across lit. Opening a
show while live fades up the same way. Choose 1, 3, 5 or 10 seconds, or
**At once**. Blind is never slowed (nothing goes out). Kept for this
desk, not the show.

### A spare desk (a backup for the main one)

A second computer can stand by as a spare desk, so a dead laptop doesn't
take the show with it:

1. On the **main** desk: **HAZE → Phones and other computers…**
   and switch it on. Note its address (e.g. `192.168.1.20:8787`) and pairing
   code.
2. On the **spare** desk: **Connect → Spare desk**, type the address and
   the code, and **Follow the main desk**.

The spare desk copies the main desk's show (every change: lights, cues, buttons,
the room…) and what is live (each playback's cue and fader, the master,
blackout, the programmer, the timeline and the buttons that are on) twice a
second. Its own output stays **off** while it follows, and the status bar
says *Spare desk, following …*: two desks sending to the same lights would fight. Cue
actions (OSC to QLab, pressing a button) run on the main desk only.

If the main desk stops answering for the seconds you set (3 by default),
the spare desk **takes over**: it does what the main desk was doing (if that
one was live, this one goes live too, out of blind, with no fade up from
black) and carries on from its last cue, faders, timeline and buttons, and
every screen says so. If the main desk's output was off, this one stays off too. **Take over now** does it by hand (e.g. when the main desk's output
broke but the computer still answers) and always goes live. If the main desk
is sending too, or comes back and sends, this desk warns you until one of them
is stopped; it never hands back by itself. **This is the main desk now** clears
the mark when you stay on this one. Both desks need to reach the lights (the same network, or a
USB box moved over). The pairing code stays on the spare computer and is
never saved in a show.

### Philips Hue lamps

Smart bulbs can follow the desk, so a party room or a small bar needs no
DMX. **Connect → Something else… → Philips Hue lamps** (once it is there it
stays in Connect's list):

1. **Find it** looks for the bridge (or type its address: the Hue app shows it
   under Settings → My Hue system → the bridge).
2. Press the round button on top of the bridge, then **Pair** within 30
   seconds.
3. The lamps are listed (**Ask again** looks once more): next to each, pick the desk light it follows.
   **Blink** makes a lamp blink once, to find it in the room.

Each lamp copies its desk light's colour and brightness (blackout and the
grand master too). Patch a plain colour light for each lamp (e.g. *LED PAR
4ch* on a spare universe) and program it like any other light. Which light
drives which lamp is saved with the show; the pairing stays on this computer
and is never saved in a show. The bridge takes about ten changes a second in
all, so lamps follow looks and slow fades well; chases and strobes are too
fast for them.

## New shows: templates and the demo

The first time the desk opens with nothing patched, it offers **the demo**:
a club night already programmed and playing in the 3D view (nothing leaves
the computer). It also offers a **template**, or an empty show, and a short
**tour** of the desk (later: HAZE → Help… → *Take the tour*).

**The show's name → New show…** has the templates: **Club night**, **Wedding**,
**Band / concert**, **Theatre**, **Mobile DJ** (two movers and a Wave
360 on the DJ's truss, uplights round the floor) and **Corporate event**. Each one builds:
- a room of that kind;
- real lights from the library, hung on its trusses;
- groups;
- colour palettes, and position palettes for each zone of the room;
- a page of buttons;
- a first set of cues and the timeline.

It's a normal show, so change anything. A template, or **Empty show**, is
one Undo, and that brings back the show that was open.

### The first lights, and looks for them

*Where:* Checklist → Add lights…

1. On the **Checklist**, press **Add lights…** and type the rig: "8 mac aura,
   8 led par". Press **Enter**, then the bright key at the bottom. They hang where such
   lights go, with free addresses, and come in groups.
2. The bar at the top asks if you want a dozen looks: **Show me**. Tick **A cue
   each** if you want a cue list as well, and press **Keep all 12**.
3. That is a show: **Play** opens with a button for each look and, if you
   ticked it, **GO** for the cues.
4. Make your own the same way as ever: a group, its colour, **Save…**. A button
   you give no name is named after what it does ("Amber circle").

## Look and help

*Where:* HAZE → Settings → Look

**Settings → Look**, per computer:
- **Density:** *Compact* fits more on screen, *Roomy* gives every button
  and row more room; *Standard* sits between.
- **Gig mode:** big buttons and text everywhere, for a touch screen or a dark
  booth.
- **Text size:** *Standard*, *Large* or *Extra large*; buttons and rows grow
  with it. A big monitor gets bigger text and buttons by itself.
- **Accent:** eight colours or your own.
- **Panel brightness**, and **Show dark:** the panels in dim red for a dark
  venue. Eyes stay used to the dark, and the 3D view keeps its true colours.
- **Reduce motion:** nothing slides, fades or pulses.
- **Put the look back** undoes all of it.

**Hover help** (Settings → Screen & 3D): rest the pointer on any control for
what it does (on by default).

**Placing several lights at once:** select them, then press **Arrange** on
the light card in the 3D view: in a row across the stage or front to back,
all at the same height, spaced evenly, or flipped left to right. Each is one
move, and Undo takes it back.

**The Lights ⋯ in Program** has what you do with the picked lights: pick by
kind, **Highlight**, **Solo**, **Park** and
**Clear their values** (takes only those lights out of the
programmer). Addresses, DMX and import are on the Lights page;
**Open the Lights page** goes there.
**Room → Make the room… → Describe it** builds a room from words ("a 12 x
8 m club, bar on the left, DJ booth on a 40 cm riser"); *What would it
build?* shows what it understood first.

**The value bar:** under the programmer's tab, a cell for each attribute
of the open tab (colour, pan / tilt, zoom, focus, iris, frost, gobo spin),
with its value now; one the selected lights don't have is greyed in its
place. Drag a cell sideways or scroll on it to change it - every selected
light moves by the same share of its travel. **Fine**, or holding Shift,
moves a tenth as far; arrow keys work too. **Spread** turns
the same drag into a fan: the value opens out over the selected lights
instead of moving all of them, and each cell shows the lights as bars. Level
and Hue join the row, so you can spread brightness or a rainbow the same way.
Pick the shape (one end to the other, out from the centre, every other one, at
random) and the order (across the room, or as you picked them); the lights
follow at once. **No spread**, or a double-click on the value, puts every
light back.

**More universes:** Connect → Output → *More universes* sends any universe
to a node of its own (one node per truss), over Art-Net or sACN. With sACN
you can also set the desk's **priority** (0-200). Both are saved with the
show.

### Getting help

*Where:* HAZE → Help…

1. **Ask the copilot.** "How do I match the real room?", "what is a gobo?" - the
   answer comes from this guide, as numbered steps with the real button names.
   Tap a button name to see it lit up on the screen; tick the steps as you go.
2. **Open it for me.** On an answer, it opens the window it is about.
3. **Show me step by step.** One step at a time over the real screen, with the
   button to press lit up; pressing it moves on. Esc stops.
4. **Search.** Type in the box in the title bar: a topic ("strobe safety"), a word
   ("gobo") or a button's name ("match") finds it.
5. **What's this?** **HAZE → Help… → What's this?**, then click
   anything to see what it is; **HAZE → Help… → Explain this screen** explains where you are.
6. **Hints.** When something looks stuck (blackout on, the master at 0, a
   fader down, playing the show while BLIND) a line says so, with a button that
   fixes it.
7. **Undo history.** The arrow beside Undo lists the last changes in words, with
   how many lights and how long ago (*Colour · 4 lights*); pick one to go back to
   before it (Redo brings them back).

### Report a bug

*Where:* HAZE → Help… → Report a bug…

**HAZE → Help… → Report a bug…**, or right-click a light →
**Report a problem with this light…** (its fixture file, its DMX and a 3D
picture go with it).
Say what's wrong, tick where (DMX, 3D, programmer, effects, cues, a crash) and
whether to attach **The whole show** (off until you tick it: a report is
public, names in the show and all); you see every file before anything goes.
Keys and passwords are never included. **Send report** files it directly
(when the desk has the report relay); otherwise **Save report and open
GitHub** saves a zip to drag into the page that opens.

### A newer Haze

*Where:* HAZE → Settings → Screen & 3D

The installed app checks once a day. When a newer version is out,
*Haze 0.2.0 is out* shows in the top bar: **Download Haze 0.2.0** (the installer for
this computer - install it when there's no show on), **What's new**, or **Not
now**. Nothing installs by itself. Settings → Screen & 3D → *Tell me when a
newer Haze is out* turns the check off.

## Tell another program: OSC out (QLab, Resolume, video servers)

**Connect → Stream Deck and OSC → Tell another program what this desk
does**: the address and port of the other
program (QLab listens on 53000, Resolume on 7000). **Send a test** sends
`/haze/hello`. Tick *Tell it every GO, button and fader* and it gets
`/haze/go <list> <cue>`, `/haze/master 0-1`, `/haze/blackout 0|1` and
`/haze/button <id>` as they happen. A cue or a button sends its own: in the
cue's **⋯**, **Do something else with it…** → **Tell another program** (e.g. `/go`, or
`/composition/layers/1/clips/2/connect 1`). Saved with the show, since each
venue has its own video computer.

## Video over the network (NDI)

NDI is live video over the network: OBS, Resolume, vMix, a media server
or an NDI camera on the same network sends it. The desktop app can show it
and send the 3D out as NDI. It needs the free **NDI Tools** (ndi.video/tools)
installed on the desk computer; start Haze again after installing them.
Nothing of NDI comes with Haze. (In a web browser there's no NDI.) With no
NDI on the computer the desk doesn't show it; **Connect → Something else…**
brings it up all the same.

* **On an LED screen in the 3D:** Room → Arrange in the 3D → the screen → *Shows* → **Live
  video from the network (NDI)…** and pick the source (the list fills as
  sources come on; or type its name, as the other computer shows it). The
  3D shows it live. The screen keeps the source's name with the venue: on
  another night it shows the same source again when it's on the network.
* **Over the lights:** Effects → Paint the rig → **+ NDI source…**, then
  tap its tile, *Front* or *From above* and **Start**, as for a video. The lights follow the source
  while this screen has it (**▶ Use here** / **■ Stop here**).
* **The 3D out:** Connect → **Video (NDI)** → *Send the 3D view as an NDI
  source*, its name on the network (*Haze 3D*), its size (960 × 540 to
  1920 × 1080) and pictures a second. What the 3D window shows goes out (or
  the 3D in a desk window when that's all that's open); labels and buttons
  don't. A media server, an LED processor or OBS takes it like any other
  NDI source; the same page says how many are watching.

The video comes in at NDI's lower size, plenty for a screen in the 3D and
for the lights. NDI® is a registered trademark of Vizrt NDI AB.

## Hardware controllers

*Where:* Connect → MIDI controllers

Switch on **Connect → MIDI controllers → Listen to controllers plugged into
this computer**, then plug in a
controller. These are recognised by name and work straight away:

| Controller | Pads | Faders | Buttons |
|---|---|---|---|
| Akai APC mini / APC mini mk2 | the buttons page, lit in each button's colour (dim off, full or blinking on) | playbacks 1-8 and the grand master | under the pads: GO 1-8; down the side: buttons page 1-8 |
| Novation Launchpad Mini MK3 / X | the buttons page in each button's own colour | - | top row: GO 1-8; right side: buttons page 1-8 |
| Akai APC40 / APC40 mkII | the 5 x 8 clip grid: the buttons page in each button's colour (blinking / pulsing on) | playbacks 1-8 and the master | TRACK SELECT: GO 1-8; CLIP STOP: release; SCENE LAUNCH: buttons page 1-5 |
| Behringer X-Touch / X-Touch Compact (Mackie Control mode) | REC 1-8: the first 8 buttons | playbacks 1-8 and the grand master, **motor faders follow** | SELECT: GO, MUTE: release, SOLO: buttons page |

The APC40 layouts are built from Akai's published protocol and haven't been
tried on a real unit yet: if a button does the wrong thing, **Connect → MIDI
controllers → MIDI monitor…** shows what it sends - report it.

The pads always play the page that's on screen, and the screen follows the
page you pick on the controller. Other controllers still play buttons by
their MIDI note (Buttons → a button → How it plays → Pad on a controller).

### Stream Deck

**Connect → Stream Deck and OSC → Get the Stream Deck plugin** saves
`com.haze.desk.streamDeckPlugin`. Double-click it and the Stream Deck app
(6.4 or newer) adds a *Haze* group:

| Key / dial | What it does | Its settings |
|---|---|---|
| GO, Back | the next / previous cue | a playback number (empty: the selected one) |
| Blackout | on / off, the key lights red while it is on | - |
| Desk button | one of the buttons, held while the key is held | page and button number (counted left to right, top to bottom) |
| Tap tempo | taps the beat | - |
| Button by name | presses the button with that name | the name on the button |
| Grand master (dial) | turn: the master; press: full / out | % per click |
| Playback fader (dial) | turn: that playback's fader; press: full / out | playback number, % per click |

The plugin needs **Listen for OSC** (the same page), so switch that on first (port 8000). A Stream
Deck on another computer works too: put the desk's address and port in any
key's settings (all keys share them). The dials start at 100% when the
Stream Deck app starts; the first turn sets the desk to the dial's level.

## MVR plots (Vectorworks, Capture, grandMA3…)

**Lights → Import → A plot (MVR)…** reads an `.mvr` file. Every light is
installed from its own GDTF inside the file, with its 3D body when the file
has one. It is patched at its universe and address, in its mode, and placed
where the plot has it, hanging or standing. The plot's own **trusses** come in
at their place, angle and length (the length from the truss's GDTF model, or
from its name such as "Pipe 4m"), and the lights hung along one go on it,
turned with it. Lights hung in a row with no truss get one of their own.
**Scene objects** the desk knows by name come in too: PA and subs, LED walls
and screens, the bar, the DJ booth, risers, pillars, tables (other objects,
like chairs, are counted and left out). With a show already patched you choose **Add to this
show** or **Start again from the file** (the old lights and trusses go, and the room
is sized to the plot). What couldn't come in is listed: a GDTF missing from
the file, or a mode the file doesn't have (the light gets its first mode).
The whole import is one Undo, and **Take it all back** in that window does the same.

A light whose GDTF isn't in the MVR comes in from the desk's own fixtures or
the libraries when one has the same maker and model (the import says so;
check its mode). A plot that Haze itself saved brings back every light, the
plain ones with no fixture file too.

**Lights → ⋯ → Export the plot (MVR)** saves the patch, the trusses (at their angle,
with their length in the name) and the objects as an `.mvr`, with the GDTF
files the desk has for those lights, for other programs.

## Moving over from QLC+

**The show's name → Bring in, send out → Open a QLC+ show…** reads a QLC+ show file (`.qxw`) and brings
in what took the evenings:

- **The lights**, at their universe and address. A light the fixture library
  knows gets its channels named; QLC+'s generic RGB / RGBW pars are read from
  their mode name; a generic dimmer pack becomes one light per channel, each
  with its own fader. A light the library doesn't know comes in with plain
  channels (the import names it: find it under **+ Add lights** and change its
  type).
- **Every scene** as a cue, in one cue list called "QLC+ scenes", with its
  fade-in time.
- **Every chaser and sequence** as its own cue list on a free playback. It
  steps by itself with the QLC+ step times (fade and hold), and loops if it
  looped in QLC+. A step set to wait for ever waits for **Go** here.
- **Every EFX** (movement effect) as its own cue list of one cue: the
  movement on its lights, round the EFX's centre, its size and speed, one
  light after another if it was serial in QLC+. A circle is a circle and an
  eight a figure eight; a line is a pan sweep or a tilt bounce; a square, a
  diamond or a leaf becomes a path of your own (Effects, the Position row).
- **Every RGB matrix** as its own cue list of one cue running the nearest
  pixel pattern (plasma, stripes, fill, balls, rings, sparkle, text...) in
  its colours over the lights of its QLC+ group. The group also tells each
  LED panel how its pixels are wired, and where single LEDs sit in the grid.
  A matrix the desk has no close match for runs as stripes, and the import
  says which.

QLC+ keeps no positions, so the lights stand in a row on a truss: drag them
where they hang. With a show already patched you choose **Add to this show**
(a QLC+ light at the same address as one of yours is taken to be that light)
or **Start again from the file** (your lights and cue lists go). What doesn't come over is
listed: the virtual console, the timeline, scripts and matrices that show a
picture. Make those again with the desk's own buttons, timeline and Draw on
the panels. The whole import is one Undo, and **Take it all back** in that window does the same.

### Build a fixture yourself

*Where:* Lights → + Add lights → Can't find it? → Build it yourself…

For a light with no library file and no manual to hand: type it in.

1. **Name it.** Its maker and name (Generic is fine), so you can find it later, and
   press the picture of its kind.
2. **Start from the nearest layout** (RGB PAR, RGBW, a moving head spot or wash, a strobe,
   fog, confetti) or from nothing.
3. **List its channels in order.** Press **Level**, **Red**, **Pan**… or **+ Add a
   channel** for each, as the light's menu, sticker or manual lists them: a name and
   what it does (level, red, pan, shutter, colour wheel, fire...). ▲ ▼ move one, ✕ removes it.
4. **Values (optional).** For a strobe, a shutter, a wheel or an effect, one line per range
   (`0-9 Off`, `10-255 Strobe slow to fast`) so the desk knows which numbers do what.
5. **Another mode?** **+ Add another mode** for the light's other channel counts.
6. **Save to library** - it shows in the Add list, ready to add to the rig. Test it with
   the real light (right-click → Test this light…).

## Fixture library

*Where:* Lights → + Add lights

Type a brand, a model or a type of light. One search looks everywhere:

* **your library:** the lights this desk already has;
* **the open libraries:** the [Open Fixture Library](https://open-fixture-library.org)
  (MIT) and the [QLC+](https://www.qlcplus.org) fixture definitions
  (Apache 2.0). Together that's about 2,400 lights, including budget DJ
  fixtures. They ship with Haze, so you can search them offline at a venue;
* **[GDTF Share](https://gdtf-share.com):** the manufacturers' own files.
  It needs a free account; press **Also search GDTF Share** under the results
  once to sign in.

Under each light it says where it comes from and which DMX modes it has.
Press the star to keep a light at the top: your **Favourites** and the lights
you **Used lately** are there before you type anything.

**One light.** Pick it, set the **Mode, as set on the light** and **How many**,
and press **Add it**. Typing the number works too: "6 slimpar" adds six.

**A whole rig.** Type it in the search, all on one line: "8 mac aura, 6 slimpar,
2 hazer". What each part finds shows underneath; **Enter** puts them all on
**Your list**. Or press **+** on each kind of light to put it there.
The list shows how many of each, their mode and the DMX addresses they'll get,
with the universe drawn underneath: what is there now, and what is coming.
Press an address to choose the universe and first address yourself, or to give
those lights a name ("Back truss" becomes Back truss 1, Back truss 2…). A line
that doesn't fit says why. Then press **Add lights** once for all of them; one
**Undo** takes them all back.

**Have the list already?** Paste it into the search, a line for each kind:
"6 SlimPAR 64", "4x Sharpy", "2 LED Bar 12". Each line's best match goes on the
list. Where the name isn't quite what you wrote, it says so: check that one.

New lights hang where that kind of light goes in the room. Move them in the
3D view.

**Can't find it?** has the other ways: **From its manual…** (paste the DMX
chart or give it the PDF), **Build it yourself…** (type in the channels) and
**Request it…**.

You can also drop `.gdtf`, QLC+ `.qxf` or Open Fixture Library `.json` files
into `fixtures_inbox/` and press **Import** in Lights → ⋯ → *Fixture library…*.

**New lights arrive by themselves.** Every week the newest Open Fixture
Library and QLC+ lights are fetched and checked against the desk's rules. A
desk gets them with its next update, and they're still searchable offline.

**Request a fixture.** A light none of the libraries has? In **Add
lights**, press **Can't find it?** → **Request it…**. Fill in the brand, model, mode and a link to the manual.
It opens a filled-in request on the desk's GitHub page; press Submit there
(that needs a GitHub account) and drag in the manual's PDF. Can't wait?
**From its manual…** adds the light yourself straight away.

Every format is read into the same model: DMX modes, 16-bit channels, pan and
tilt travel, the shutter's open value (so a light whose shutter reads 0 as
closed still lights on **Full**), and the colour and gobo wheel slots with
their names and colours. Community libraries are sometimes wrong, so check
an unfamiliar light's mode against its manual. Downloaded files stay on your
computer.

**Test this light.** A fixture file can be wrong in ways Haze can't see: a
shutter whose open value it never states, or a channel order that doesn't match
the light's mode. If a new light misbehaves, run the 30-second test: right-click
it → **Test this light…** (also on the programmer's warning, and offered when you
add a model the desk hasn't seen pass the test). Go live first, then:

0. Haze asks whether the light's own display (or DIP switches) shows the mode
   and address the desk expects. Most "some heads don't move / wrong colours"
   is a light set to another mode. **It shows another mode** lists the model's
   modes: pick the one on the display and every light of that model switches to
   it, keeping its number, place, groups and cues. If one has to move to a new
   address because the mode is bigger, Haze says which, so you can set it on
   the light.
1. Haze lights it at full, white and centred, and asks whether the real light
   is on.
2. If it's dark, Haze tries the shutter's likely open values one at a time. Press
   **It's on!** when the light comes on. If none work, it tries each of the light's
   other channels the same way.
   If it's still dark, or you'd rather skip ahead, **Set channels by hand** gives
   every DMX channel of the light its own fader, sent straight to the light: the
   likely ones first, the rest under **Its other channels**. Move
   them until the real light comes on, then press **It's on - keep these**. That
   works even when the fixture file is wrong. A channel the file never named is
   then held at that value for the model.
   A light whose colour channel is its only on / off (a derby's "Color
   macro", a small LED's "Programs") and whose file calls 0 only "No
   function" is asked once more: with that channel at 0, is the real light
   **Dark** or **Lit**? The answer is kept for the model: Full lights it,
   Out and Blackout darken it, and the 3D draws it that way. The **Checklist** lists
   such lights until they've been asked.
3. It then moves pan and tilt, shows red, green and blue, and strobes fast then
   slow, asking each time whether the real light did the same (on a multi-head
   light: all of its heads). A wrong answer usually means the light's
   DMX mode doesn't match the one you added, and Haze tells you which mode to set.

What works is saved for that model, so every head of it lights on **Full** from
then on, even after a re-download. A model that passed isn't asked about again.

**Match the 3D view to the real lights.** The visualiser moves heads with a
motor model: it speeds up, travels and brakes, and follows the Pan/Tilt Speed
channel, instead of snapping into place. To match your light exactly,
right-click it → **Movement** → **Calibrate movement speed…**. The real head sweeps pan (then
tilt) at top speed and you tap when it stops. The time is saved for that
fixture model. Strobes show on screen only when the light really strobes: a
strobe button, or the strobe channel inside a range its fixture file marks as
strobe, never an "open" value.

## Lasers and special effects

*Where:* Program → Special FX

Confetti, CO₂, flame, sparks, fog, haze and lasers are **effects**, not
lights, and Haze treats them that way.

**How effects are recognised.** Every fixture Haze stores is sorted into
light, laser or SFX, whatever its source. An effect's channels get their
own jobs: *fire*, *arm*, *fog output*, *laser output*, *pattern* and so on.
The "fire", "armed" and "on" values come from the fixture's own chart and
are never guessed. For example, a MagicFX Psyco2Jet's safety channel is
armed at 100–155, and 156–255 is its **test mode**.

**Beam bars** (like the Laserworld BeamBar 10B MK3, in the Haze library) get
one control per beam. On the **Laser** tab:

- Tap beams on and off, or lay a pattern across the bar: All, Odd, Even, Left,
  Right, Centre or Ends. **Beam level** sets how bright the lit beams are.
- Beams record into cues like any attribute. Record a few patterns on one
  playback to make a beam chase.
- **When it is on, it plays** picks what the laser does when fired: your own beams, its
  built-in programs, auto or sound. It records into cues like the beams, so
  each cue can switch mode. A laser button can also carry its own mode.
- Channels the fixture file gives no name are folded under **Other channels**,
  so every channel has a control.

The beams still only light while the laser is **armed and fired**. With no
beams programmed, firing lights them all.

**What never reaches an effect:**
- light controls: Flash, Strobe, Full, colour, Locate, effects, the
  master and **Select all** (lights only);
- cues, the programmer and the auto show;
- the AI copilot: it only prepares arming and firing, and you tap **Do it**.

**Blackout** stops every effect.

**How effects run:**
- **Arm FX** (on the right, above the master) arms fire and laser output, until
  you press it again. **Kill FX** stops everything and disarms. Blackout and loading a show also disarm, and the desk
  always starts disarmed.
- **FX buttons:** an automatic **FX** button page has ARM, KILL, confetti
  shot/hold, CO₂/flame bursts, fog (10 s, hold, haze) and laser
  hold/latch. You can make your own in the button editor.
- **Time limits:** every burst stops at the machine's limit, even if a
  button sticks: a few seconds for CO₂ and flame, and the tank time for
  confetti. The Funfetti Shot empties in 25 s, and its tank counts down
  until you press **Refilled: reload**.
- **Programmer tabs:** **Laser** has **Hold** (on while you hold it) and
  **Switch on** (on until you switch it off), the patterns, the colours, size,
  rotation, position and speed. **Special FX** has hold to fire, on / off,
  STOP, quick shots, tank levels, and for fog how much, for how long and a
  steady haze. While nothing is armed a line across the top says so, with
  **Arm FX** in it. Fog and haze need no arming.
- **"This laser has no on/off key"** on the Laser tab: its fixture file doesn't
  name what switches the beam on. Haze sends it nothing at all until **Arm FX**
  is on; from then on, what you set goes straight out, until you disarm, press
  **Kill FX** or black out. For a proper **Hold** key, change it to a mode or a
  file that names its channels (another library often has one), or enter its
  manual's chart.
- **Recording:** patterns and other settings are recorded in cues like any
  attribute. Output never is.
- **3D view:** laser fans, confetti bursts, CO₂ plumes, flames, sparks and
  fog, exactly while the real machine is firing.

**Adding a fixture that isn't in any library.** In **Add lights**, click
**From its manual…**, then paste the DMX chart or drop the manual's PDF.
With an AI the Copilot reads it, a photo of the page too; without one the offline reader
handles the usual chart layouts, including multi-language manuals. You
check the table, then save it to your library.
