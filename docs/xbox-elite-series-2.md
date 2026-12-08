# How the Xbox Elite Series 2 sends its paddles and stores its profiles

Profiles: from [xbelite2-configurator](https://github.com/jamesboehmer/xbelite2-configurator) (MIT license), whose notes come from
recordings of Microsoft's Xbox Accessories app. The way through Windows' driver was found with a real controller.

**Seen on a real controller (045E:0B00, software 5.23.6.0, on a cable):** the paddles, reading all pages, and writing the buttons of a profile that
wasn't in use. Putting the old pages back gave exactly what was there before. Bluetooth and the Xbox wireless adapter weren't tried.
`cargo test real_elite_is_readable -- --ignored --nocapture` in `src-tauri` shows what a real one has, without changing it.
`real_elite_takes_new_buttons` changes a paddle and puts it back.

## Through Windows

The driver for Xbox controllers is open to every program as `\\.\XboxGIP`. Control code `40001CD0` makes it introduce the controllers again.
What's read from it starts with 20 bytes: the controller (8), the message (at 8), flags (at 9) and the length (at 12). Then comes the data.

| Message | Data |
| --- | --- |
| `02` | The controller introduces itself: maker at 8, model at 10 |
| `20` | What's pressed. With 47 bytes of data, byte 14 has the paddles: 1 upper right, 2 lower right, 4 upper left, 8 lower left |
| `0c` | The paddles with other software versions, also at 14. Not seen on a real one |
| `e0` | From Windows: 1 when the program comes to the front, 0 when it goes behind. What's pressed only came while in front |

A paddle also presses the button it's set to. The usual Xbox interface only has that button.

Settings are message `4d`, which needs an answer, so it goes through control code `40001CCC`: the same 20 bytes, then the controller and
the length again, then the data.

## Settings

| Send | Answer | |
| --- | --- | --- |
| `02` page length | `02` status page length data | Read. Status `80`: this profile is in use |
| `01` page length data | `01` status page | Write |
| `03` | `03` status page | Before writing, and after it to keep everything |
| `07 00` | 2 bytes | Use what was written |

For profile n, from 0 to 2, the pages are `20` + 2n for the buttons (56 bytes) and one more for the stick curves (43 bytes). Six pages later are the
same two for while a shift button is held. They're written in the order +0, +6, +1, +7.

| Byte of the buttons page | |
| --- | --- |
| 0 | `10` from the factory, `11` after a program wrote it |
| 1 to 4 | Paddles: upper right, lower right, upper left, lower left |
| 5 to 16 | A, B, X, Y, up, down, left, right, LB, RB, left stick click, right stick click |
| 45 to 48 | `ff` for the white light, then red, green, blue |

What a button does: 0 nothing, 4 A, 5 B, 6 X, 7 Y, 8 up, 9 down, 10 left, 11 right, 12 LB, 13 RB, 14 left stick click, 15 right stick click.
1 makes it the shift button, on both pages, as seen in a recording of xbelite2. Setting a button to a trigger isn't known yet. Fettle doesn't change a profile
with a shift button, a keyboard key or a number that isn't in this list.

A busy controller answers a read with only `02 81`. Asking again helps.

## Keyboard keys, not finished

A recording in [xbelite2](https://github.com/lemonxah/xbelite2) has Microsoft's app setting a trigger to the F key. Only two bytes of the buttons page
differ from the factory: 18 is `09`, the USB keyboard number of F, and 55 is `80`. The page for the shift button stays the same.

So 17 and 18 look like the two triggers, and 55 has a mark that the number is a key and not a button (as a button, 9 is down). **Guesses:** the mark is one bit for each
button, and 19 to 27 hold Ctrl, Shift, Alt and Win, half a byte for each of the 18 buttons. Which bits belong to the paddles isn't known.
