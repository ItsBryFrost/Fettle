# Fettle

Checks, calibrates and tunes game controllers on Windows. By Rubber Duck Studio.

**Get it:** from [Releases](https://github.com/ogabrielkrl/Fettle/releases), for Windows 10 and 11. Windows may warn about it, because Fettle has no paid certificate:
click **More info**, then **Run anyway**.

**What it does:** it recognizes controllers, shows them moving live, and
gives them a one-minute checkup with a score. It can also give the sticks of a DualShock 4 or DualSense a new center, set the light of
PS4 and PS5 controllers, test the rumble of most brands, change how the triggers of a DualSense feel, play the PC's sound through its haptics,
change the lights and profiles of an 8BitDo Ultimate 2 Bluetooth, and choose what the paddles and buttons of an Xbox Elite Series 2 do.

| Controller | Recognized | Live | Calibrate | Light and rumble |
|---|---|---|---|---|
| DualShock 4 | Yes | Yes, cable and Bluetooth | Stick center, by cable. Not tried on a real one yet | Yes |
| DualSense | Yes | Yes, cable and Bluetooth | Stick center, by cable, not the Edge. Trying, going back, saving and putting the original back work on a real one | Yes, triggers, and haptics by cable |
| Xbox, and others in Xbox mode | Yes | Yes | Not yet | Rumble, tried on an 8BitDo Ultimate 2. The lights of the Ultimate 2 Bluetooth, on its receiver |
| 8BitDo Ultimate C for Xbox | Yes. Not tried on a real one yet | Yes | Its own calibration, with Fettle as a guide. Not tried on a real one yet | Rumble |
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
[8bitdo-ultimate2-linux](https://github.com/MiguelSanzBr/8bitdo-ultimate2-linux) (MIT license), and its settings in
[docs](docs/8bitdo-ultimate-2-bluetooth.md). Fettle writes only what you change. Before the first change it keeps a copy of all
its settings in `%APPDATA%\app.fettle.desktop`.

The same controller has room for three profiles. On its receiver, the Profiles page creates, changes, copies and deletes them, and keeps more
on the PC. Files are the same as those of 8BitDo's own program. Macros can be recorded from the controller or made step by
step. Changes can be undone until Fettle closes, and safety copies of the controller's profiles can be brought back later. Profiles,
macros and undo work on a real controller.

An Xbox Elite Series 2 on a cable shows its four paddles live, and the Profiles page chooses what they and the other buttons do in
each of its three profiles. Only one can be connected at a time for this. Before the first change, Fettle keeps a copy of all its profiles in the same folder.
The messages come from [xbelite2-configurator](https://github.com/jamesboehmer/xbelite2-configurator) (MIT license) and are described in
[docs](docs/xbox-elite-series-2.md). Reading and writing were tried on a real one.

## Going online

Fettle only goes online to look for a new version in this repository's releases, and to download one when you click. It sends
nothing about you or your controllers. It refuses a download that isn't signed with Fettle's key.

## Calibration

The Calibrate page is the only part that changes how the sticks are measured. A new center is first a trial, which is lost
when the controller restarts. Before every trial the numbers in the controller are written to
`calibrations.json`, next to the settings. In a DualSense, the oldest of them can be put back later, also as a trial
first. In a DualShock 4 saving is permanent: no known command writes them back. A DualSense with software from 2020 or 2021 is refused, because calibrating isn't reliable there.

An 8BitDo Ultimate C for Xbox calibrates itself when LB, RB, View and Menu are held for 8 seconds. Fettle sends it nothing: it explains the
steps and measures the triggers before and after. [8BitDo's page](https://support.8bitdo.com/faq/ultimate-c-wired-controller-xbox.html) only
mentions the sticks. Pulling the triggers too comes from [the Ultimate 3E](https://support.8bitdo.com/faq/ultimate-3e-controller-xbox.html),
which has the same buttons for it, so it may not help here.

The PS4 and PS5 commands were worked out by [the_al](https://blog.the.al) and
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

## The 3D controllers

Each controller is shown as a 3D model that can be turned around: DualShock 4, DualSense, Xbox, Xbox Elite, Switch Pro, 8BitDo, and one
for all others. Without 3D graphics on the PC, a drawing takes its place. The models were made by others and shared under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Who made them and what was changed is in [CREDITS.md](public/models/CREDITS.md).

## Fettle Pulse

A portable edition for testers, from the same code. It records what happens inside it, so problems can be found and new controllers
added. The normal Fettle is built without the recorder.

- On the first start it asks to agree to [its terms](src/lib/terms.ts). Before that it records nothing and doesn't look for controllers.
- It writes only to `FettlePulse Data`, next to the program, or in `%LOCALAPPDATA%` when it runs from a temporary folder or can't write there. It never goes online.
- In the Lab, testers see what's being recorded. Reports lists every recording with its date, its controllers and its `.fettletrace` file, which is always in `FettlePulse Data\reports`. Testers send that file themselves, with `/pulse report` on Discord.
- "Teach a controller" is for one Fettle doesn't support. It writes down what Windows knows about it, asks what it is, and then which message each
  button sends. It only listens, never to keyboards or mice. Teaching hasn't been tried on a real controller yet.

```powershell
npm run pulse
npm run pulse:build
npm run trace -- "report.fettletrace"
```

The first runs it while working on it. The second makes the zip to hand out, in `src-tauri/target/pulse`. Commit and push first, because each report
names the code it came from. The zip isn't put on GitHub: testers get it on Discord, from the studio's bot. The third shows what's in a report: the problems with what led to them, and what was taught. `--all` shows every event.

When what's recorded changes, change the terms too, and raise `TERMS_VERSION` in `terms.ts` and `TERMS` in `pulse.rs`, so everybody is asked again.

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
  `trial.rs`: one trial at a time, for the screen. `src/lib/calibration.ts`: measuring before and after.
  `src/components/OwnCalibration.tsx`: the guide for a controller that calibrates itself
- `src-tauri/src/lights.rs`: light, rumble and triggers. `haptics.rs`: effects and the PC's sound.
  `warning.rs`: the low battery warning. `shell.rs`: closing the window and the icon by the clock.
  `autostart.rs`: starting with Windows
- `src-tauri/src/store.rs`, `log.rs`: settings, past checkups, calibrations, profiles and log
- `src-tauri/src/backup.rs`: one file with all of that. Restoring never removes a calibration record.
  `problem.rs`: what goes along with a problem report. `updates.rs`, `src/lib/useUpdates.ts`: new versions
- `src/lib/models.ts`: which 3D model a controller gets. `src/lib/stage.ts`: drawing and moving it.
  `scripts/models.mjs`: making `public/models` from the makers' files
- `src/styles/tokens.css`: every color. `src/lib/strings.ts`: every phrase, in three languages

The version number lives in `package.json`.

## Website

`website/` is https://ogabrielkrl.github.io/Fettle/. It uses the app's 3D models and drawing code. `npm run website` opens it at
http://localhost:1440/Fettle/, and `npm run website:build` builds it into `website/dist`. GitHub puts it online when it changes
on `main` and when a release is published, always with the newest published version.

- `index.html`: the page, in English. `words.ts`: the other languages and what each controller can do
- `main.ts`: the bench, with the visitor's own controller through the browser, and everything else that moves
- `pictures/`: the app and the controllers. `share.png`: what shows when someone shares the link

## Patch notes

`website/changelog.json` is for the app and the website, in three languages. Finished work waits in `next`, and `npm version`
turns that into the release. Without patch notes it fails. How to release is in [RELEASING.md](RELEASING.md).

## License

[GPL-3.0](LICENSE). You can use, change and share Fettle. If you share a changed version, share its code under the same license.
The 3D models have [their own license](public/models/CREDITS.md), and so do the [libraries inside](THIRD-PARTY.txt).
