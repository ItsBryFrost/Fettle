# Fettle

Checks, calibrates and tunes game controllers on Windows. By Rubber Duck Studio.

**Where it stands:** 0.1.0, not released. It recognizes controllers, shows them moving live, and
gives them a one-minute checkup with a score. It can also give the sticks of a DualShock 4 or DualSense a new center, set the light of
PS4 and PS5 controllers, test the rumble of most brands, change how the triggers of a DualSense feel, and play the PC's sound through its haptics.

| Controller | Recognized | Live | Calibrate | Light and rumble |
|---|---|---|---|---|
| DualShock 4 | Yes | Yes, cable and Bluetooth | Stick center, by cable. Not tried on a real one yet | Yes |
| DualSense | Yes | Yes, cable and Bluetooth | Stick center, by cable, not the Edge. Trying, going back, saving and putting the original back work on a real one | Yes, triggers, and haptics by cable |
| Xbox, and others in Xbox mode | Yes | Yes | Not yet | Rumble, tried on an 8BitDo Ultimate 2. The light effect of the Ultimate 2 Bluetooth changes on its receiver, but not properly yet |
| Switch Pro Controller | Yes | Yes. Over Bluetooth, tried on an 8BitDo that acts like one | Not yet | Rumble, tried the same way |
| 8BitDo in D or Bluetooth mode | Yes | Yes. Not tried on a real one yet | Not yet | Rumble on the Ultimate 2. Not tried on a real one yet |
| Joy-Con, Switch 2 Pro Controller | Yes | Not yet | Not yet | Not yet |

Over Bluetooth, Sony controllers send a short report without battery or touchpad until a program asks
for more. Asking changes how the controller talks to other programs until it's turned off, and some older games
then stop seeing it. Fettle asks only while the low battery warning is on, or when you use the Lights and triggers page.

A Switch Pro Controller over Bluetooth sends exact sticks and the battery only when asked, and then some games don't
see it. Fettle asks only while the controller is on the screen, and puts it back after. If another program already asked,
such as Steam, Fettle leaves that as it is. The messages of Nintendo and 8BitDo controllers are described in
[dekuNukem's notes](https://github.com/dekuNukem/Nintendo_Switch_Reverse_Engineering) and
[SDL](https://github.com/libsdl-org/SDL) (zlib license).

The light messages of the 8BitDo Ultimate 2 are described in
[8bitdo-ultimate2-linux](https://github.com/MiguelSanzBr/8bitdo-ultimate2-linux) (MIT license). Fettle chooses one of its four
effects, and doesn't write to the settings saved in it.

## Going online

Fettle only goes online to look for a new version in this repository's releases, and to download one when you click. It sends
nothing about you or your controllers. It refuses a download that isn't signed with Fettle's key.

## Calibration

The Calibrate page is the only part that changes a controller. A new center is first a trial, which is lost
when the controller restarts. Before every trial the numbers in the controller are written to
`calibrations.json`, next to the settings. In a DualSense, the oldest of them can be put back later, also as a trial
first. In a DualShock 4 saving is permanent: no known command writes them back. A DualSense with software from 2020 or 2021 is refused, because calibrating isn't reliable there.

The commands were worked out by [the_al](https://blog.the.al) and
[dualshock-tools](https://github.com/dualshock-tools/dualshock-tools.github.io) (MIT).

## Light, triggers and haptics

By cable, a DualSense is also a sound device with four channels, and the last two move its haptic motors. Fettle
plays its effects there, and can pass on the low tones of whatever the PC is playing. That sound is never recorded.
It can't reach the haptics over Bluetooth.

A controller forgets these when it's turned off. Kept ones are in `profiles.json`, and Fettle sets them
each time that controller connects.

When a PS4 or PS5 controller has 10% battery left, its light flashes yellow and red until it charges, and it rumbles
three times, each weaker, again every five minutes. It's on by default, in Settings.

Closing the window can leave Fettle running as an icon by the clock only if something is kept, the PC's sound is being
felt, or a controller on Bluetooth may need that warning. Otherwise it closes completely.

Starting with Windows is off by default. It runs `Fettle.exe --quiet`, which shows only the icon by the clock,
or closes again if nothing is kept and the warning is off.

## Working on it

Needs Node, Rust and the Visual Studio C++ build tools.

```powershell
npm install
npm run tauri dev
npm test
npm run tauri build -- --no-bundle
```

To see what Windows gets from a connected controller, run this in `src-tauri`:

```powershell
cargo test real_controllers -- --ignored --nocapture
```

To read the calibration of a DualShock 4 or DualSense on a cable, without changing it:

```powershell
cargo test real_calibration_is_readable -- --ignored --nocapture
```

To measure rumble, haptics and triggers with the motion sensor of a DualSense on a cable (it also plays a low tone):

```powershell
cargo test real_dualsense_moves -- --ignored --nocapture
```

`npm run dev` alone opens the screens in a browser with a pretend controller, for example
`http://localhost:1430/?demo=ds4&theme=light&lang=pt`. The choices are in `src/lib/api.ts`.

## Where things are

- `src-tauri/src/hid.rs`, `xinput.rs`: finding and listening to controllers
- `src-tauri/src/report.rs`: turning their bytes into sticks, triggers and buttons
- `src-tauri/src/bench.rs`: which controllers are here, and sending one to the screen
- `src/lib/checkup.ts`: the five tests, the score and its limits. `src/lib/picture.ts`: the picture to share
- `src-tauri/src/calibrate.rs`: the messages that calibrate, with a pretend controller to test them.
  `trial.rs`: one trial at a time, for the screen. `src/lib/calibration.ts`: measuring before and after
- `src-tauri/src/lights.rs`: light, rumble and triggers. `haptics.rs`: effects and the PC's sound.
  `warning.rs`: the low battery warning. `shell.rs`: closing the window and the icon by the clock.
  `autostart.rs`: starting with Windows
- `src-tauri/src/store.rs`, `log.rs`: settings, past checkups, calibrations, profiles and log
- `src-tauri/src/backup.rs`: one file with all of that. Restoring never removes a calibration record.
  `problem.rs`: what goes along with a problem report. `updates.rs`, `src/lib/useUpdates.ts`: new versions
- `src/styles/tokens.css`: every color. `src/lib/strings.ts`: every phrase, in three languages

The version number lives in `package.json`.

## Patch notes

`website/changelog.json` is for the app and the website, in three languages. Finished work waits in `next`, and `npm version`
turns that into the release. Without patch notes it fails. How to release is in [RELEASING.md](RELEASING.md).

## License

[GPL-3.0](LICENSE). You can use, change and share Fettle. If you share a changed version, share its code under the same license.
