# What is planned

Only what is still open. What is finished is in the guide and in git's
history. Nothing here is started without the operator asking for it.

## Waiting for something the cloud hasn't got

| What | What it needs |
|---|---|
| The whole desk with real lights | an Art-Net node and a few lights: [the 15-minute checklist](REAL_LIGHT_CHECKLIST.md) |
| The 3D's true speed, and whether a look at full is too white on screen | a computer with a graphics card: `fpscheck.mjs` with `CHECKS_GPU=1`, and an eye on the club template's "Drop" |
| Controllers' ready layouts (APC, Launchpad and the others) | the controller itself |
| Ableton Link, Pro DJ Link | Ableton Live, a pair of CDJs |
| The phrases (verse, chorus) a CDJ-3000 knows | a CDJ-3000: they come from the players' own track database, which Haze doesn't read yet |
| NDI in and out | another NDI program on the network |
| VR | a headset |
| The offline AI, and an AI that sees pictures | the operator's own computer, a real photo |
| The weekly new lights | GitHub → Settings → Actions → "Allow GitHub Actions to create pull requests" switched on |
| **Send report** without a GitHub account | a free Cloudflare account and a token: `tools/report-relay/README.md`, about 10 minutes |

## The app

1. **Other languages.** Every word on the screens through one `t("...")` table a
   language, English as the key, so a half-done language breaks nothing.
   Swedish first. The guide stays English. There is no code for it yet.
2. **The installed app updates itself.** Today it says a newer Haze is out and
   offers the download. Installing it on "restart to update", never while
   live, needs signed installers.
3. **A signed Mac app.** Needs an Apple developer account (99 USD a year); the
   build then signs it by itself.
4. **Two people programming at once.** The desk has one programmer, shared by
   every screen.
5. **The room lined up from a photo of the rig.** Match the real room does it
   from marks on the floor today.
6. **VR on WebGPU.** The 3D offers to reload in WebGL 2 for a headset.
7. **A visualiser of its own, film quality** (Unreal Engine or Godot, listening
   to Art-Net / sACN like a rig). Months of work, a separate project.

## Lights

Found by stepping every light in the library through everything
(`tests/checks/libsweep.py`, `tests/checks/rulecheck.py`). None is a crash, and none can
be put right by guessing.

1. **Lights with a laser that no channel switches on** (about 30: American DJ Boom
   Box Fx2, Stinger, Chauvet GigBar IRC...). The file doesn't say what fires the
   laser, so Haze sends it nothing until **Arm FX**. Someone with the light
   has to find the channel.
2. **Bars with LEDs and a laser in one** count as a laser. An LED part with real
   colour channels should follow Full and the colours like any light.
3. **Colour wheels without names** (Vizi Beam 5RX, RoboColor III, Trackspot HR...).
   **Teach the wheel** fixes the one you have; for everyone it needs the
   makers' colours.
4. **Gobo pictures for about 250 lights.** No open library has them. They come from the
   maker's GDTF (**Get the maker's gobos**).
5. **A few odd files:** ETC Source Four LED Series 2 in "Direct", Cameo
   CLBAR10RGBA in 2 channels, Varytec Typhoon in 10 and 13 channels: Locate isn't
   quite white.
6. **Lamps DMX can't put out** (old scanners in short modes): no dimmer, no
   shutter. Blackout can't darken them, and the Checklist says so. Nothing
   to build; here so nobody reports it twice.
7. **What one desk is taught, for everyone:** a model's wheel, shutter and limits
   sent along with the weekly new lights.
8. The known exceptions to the library rules are in
   `tests/checks/rules_known.json`: shorter is better.
