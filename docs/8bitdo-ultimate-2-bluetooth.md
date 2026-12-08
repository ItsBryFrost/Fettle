# How the 8BitDo Ultimate 2 Bluetooth stores its settings

Read from 8BitDo's Ultimate Software V2 1.38 for Windows, so that Fettle can work with the same controller.

**Seen on a real controller, through its receiver:** asking the model, reading and setting the light effect, choosing the settings (0x14),
reading all of them, and writing colors and profiles. Names, sticks, triggers, buttons and colors are where this says. Over Bluetooth it acts like a Nintendo
controller, and neither Fettle nor 8BitDo's program can reach its settings.
**Only read in the program, and tried on a pretend controller:** macros. `cargo test real_ring -- --ignored
--nocapture` in `src-tauri` shows what a real one has, without changing it. `real_profiles` does the same for its profiles.

## Messages

64 bytes each way. Numbers are little-endian.

| Byte | To the controller | Answer |
| --- | --- | --- |
| 0 | `81 04` | `02 04` |
| 2 | command, u16 | `04 00` |
| 4 | argument, u16 | command, u16 |
| 6 | length of the data, u16 | length of the data, u16 |
| 8 | checksum of the data, u16 (CRC-16, 0xA001, starts at 0xFFFF) | |
| 10 | total size, u32 | the same |
| 14 | position, u32 | the same |
| 18 | data, at most 45 bytes | data |

| Command | What it does |
| --- | --- |
| 0x01 | writes a piece of the settings |
| 0x02 | reads a piece of the settings |
| 0x06, argument 0x123 | keeps what was written. Sent after every write |
| 0x07 | normal reports: argument 0 before settings are read or written, 1 after writing. The lights page sends 0 |
| 0x14 | chooses whose settings to work on: 0 Switch, 1 (`GAMEPAD_J`), 2 Mac, 3 Xbox (Windows), 4 (`EXTEND`) |
| 0x40, 0x41 | sets and reads the light effect |
| 0x100 | asks the model |
| 0x102, 0x103, 0x104 | reads, writes, erases the steps of a macro. Argument: mode × 256 + profile |

8BitDo's program always sends 0x07 and 0x14 before it reads the settings. 0x01, 0x02 and 0x06 don't say which mode they mean.

## Settings

0xAD0 bytes, with three profiles (n = 0 to 2). Each part starts with a mark: 0x20200911 means it's in use. Otherwise the program shows
defaults, and the controller probably uses its own.

| Position | Part |
| --- | --- |
| 0x000 | three marks, one per profile |
| 0x00C | checksum, u32 |
| 0x010 | mode, u16, and at 0x012 the profile in use, u16 |
| 0x014 + 32n | name, 16 letters of UTF-16, big-endian |
| 0x074 + 12n | vibration: mark, left and right as floats, in steps of 0.2 from 0 to 1 |
| 0x098 + 8n | sticks: mark, left start and end, right start and end. 0 to 128 |
| 0x0B0 + 8n | triggers: mark, left start and end, right start and end. 0 to 255 |
| 0x0C8 + 8n | switches: mark, bits (below) |
| 0x0E0 + 92n | buttons: mark, 22 × u32 |
| 0x1F4 + 392n | older macros. Not used by this model's pages |
| 0x68C + 216n | macros: mark, count, 4 × 52 bytes: name (32), mode, flag, steps u16, position u16, button u32, repeats u32, pause in ms u32 |
| 0x914 + 8n | vibration range in Xbox mode: mark, left start and end, right start and end. 1 to 100 |
| 0x92C + 12n | motion: mark, button u32, when, sensitivity, dead zone, what it moves. No page for this model changes it |
| 0x950 + 12n | tracing light: mark, color, background |
| 0x974 + 16n | fire ring light: mark, color, background, speed (1 to 15, 7 by default) |
| 0x9A4 + 100n | own colors: mark, 24 colors |

A color is 0x00RRGGBB. Colors 0 to 11 are one ring and 12 to 23 the other, 30 degrees apart, clockwise from the top.

The light effects are 2 tracing, 3 fire ring, 4 own colors, 5 off. **The effect is separate from its colors**, which belong to the
profile. Effect 4 isn't a rainbow: it shows the 24 colors.

Switches: 0x1 and 0x2 invert the left stick's X and Y, 0x4 and 0x8 the right one's, 0x10 swaps the sticks, 0x80 swaps the triggers,
0x100 swaps the D-pad and the left stick, 0x8000 turns on the vibration range. The program knows other bits, for other models.

### Buttons

Places: 0 B, 1 A, 2 Y, 3 X (in modes 0 and 1: A, B, X, Y), 4 L1, 5 R1, 6 L2, 7 R2, 8 L3, 9 R3, 10 Select, 11 Start, 12 Menu
(mode 0: Screenshot), 13 Home, 14 up, 15 down, 16 left, 17 right, 18 right paddle, 19 left paddle, 20 L4, 21 R4. The last four
are empty by default. The program shows them from behind, with the right ones on the left.

What a place can hold: Start 0x1, L3 0x2, R3 0x4, Select 0x8, X 0x10, Y 0x20, right 0x40, left 0x80, down 0x100, up 0x200, L1 0x400,
R1 0x800, B 0x1000, A 0x2000, L2 0x4000, R2 0x8000, Menu 0x10000, Home 0x20000, Screenshot 0x400000.

### Macros

Four per profile. Macro m is at m × 4096. The program writes the settings first, then sends 0x14
with the mode once, without needing an answer, and then writes the steps. The program erases a macro before writing it, and stops at 200
steps. A macro saved in this order by Fettle played on a real controller, once its profile was turned on with the profile button. With
profile 6 (none of the three) in use, it did nothing. One saved in the other order and without 0x14 didn't play, but it isn't known
whether its profile was really on.

It sends 0x07 with 0 first and with 1 at the end, and doesn't wait for an answer to those. It erases once and waits about 3 seconds for the
answer. It writes pieces of exactly 32 bytes, fills the last one up, gives m × 4096 plus the filled length as the total, and then sends 0x06.
A real controller didn't answer to pieces of 45 bytes, sent without 0x07.

A step is 10 bytes, five u16: ms, buttons, triggers, left stick, right stick. It's everything that's held, for that long. The last one
normally lets go of everything, with 0 ms.

- **Buttons** have the same numbers as in the button list.
- **Triggers:** L2 and R2 as buttons, and 0 here. The program can also write 0xFF00 for L2 and 0x00FF for R2 here, without the buttons. That
  depends on the mode of the older model's settings, which only that model fills in. Fettle reads both and writes the first,
  which worked for R2 on a real controller.
- **Sticks:** X in the low byte, Y in the high one, 0x7F7F in the middle. 0x007F is up and 0x7FFF is right. The program only writes the
  middle and eight directions.

In the settings:

- The count is 4 as soon as there's one macro. Mode is 3, and the position is m × 4096.
- The button that starts it has its number from the button list, or 0x4000000 (right paddle), 0x2000000 (left paddle), 0x200000 (L4) or
  0x40000000 (R4). 0 means there's no macro. The program sets that button back to what it usually does.
- Once is 1 repeat with no pause. Without end is 0xFFFFFFFF repeats. On a real controller, pressing the button that
  started it stops it.

## Profile files

8BitDo's program keeps each profile in an `.ini` file, which isn't text: 0x2308 bytes, with the same parts as in the controller, marks
included. Fettle keeps, exports and imports the same bytes. The positions are constants in `src-tauri/src/ultimate_profiles.rs`.

| Position | Part |
| --- | --- |
| 0x0000 | mode, u16. 3 for this one |
| 0x0002 | name, 32 bytes |
| 0x0024 | vibration, 12 |
| 0x0030 | sticks, 8 |
| 0x0038 | triggers, 8 |
| 0x0040 | switches, 8 |
| 0x0048 | buttons, 92 |
| 0x00A4 | older macros, 392 |
| 0x022C | macros, 216 |
| 0x0304 + 2012m | steps of macro m: how many (u16, then 2 empty bytes), repeats u32, pause u32, room for 200 steps |
| 0x2274 | vibration range, 8 |
| 0x227C | motion, 12 |
| 0x2288 | tracing light, 12 |
| 0x2294 | fire ring light, 16 |
| 0x22A4 | own colors, 100 |

## Safety copies

Before the first change after it opens, Fettle saves `8bitdo-before-<time>.bin` in its data folder: all settings (0xAD0 bytes), then 2000
bytes for the steps of each of the 12 macros. The first copies had only the settings, so profiles come back from those without macros.

## Not known yet

- How the checksum at 0x00C is made. The program writes single parts without changing it, and a controller that works had one that
  doesn't match its settings.
- When saving turns the profile off. On a real controller, the profile in use was 2 before a save that stopped after 0x14, and 6 after it.
  It stayed on when another place was saved and undone.
- Whether writing 0x012 changes the profile in use. Neither program does.
- How long 0x14 lasts. Until it's sent, all settings read as 0xFF, with mode 0 and profile 6. Once sent, it still counts for the next
  program that asks.
