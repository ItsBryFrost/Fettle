//! The Switch Pro Controller, and others that act like one.
//!
//! By cable it says nothing until it's greeted. Over Bluetooth it starts with short reports, without the
//! battery or the exact sticks. Fettle asks for the full ones only while someone is looking at it, because
//! games that read it through Windows don't understand those. Nothing is stored in the controller.
//!
//! The messages are described in dekuNukem's Nintendo_Switch_Reverse_Engineering and in SDL (zlib license).

use crate::report::{Battery, PadState, button::*};
use std::sync::atomic::{AtomicU8, Ordering};

const FULL: u8 = 0x30;
/// Full, with room for the infrared camera of a Joy-Con.
const FULL_TOO: u8 = 0x31;
const SHORT: u8 = 0x3f;
const ANSWER: u8 = 0x21;

const SET_MODE: u8 = 0x03;
const READ_MEMORY: u8 = 0x10;
const ALLOW_RUMBLE: u8 = 0x48;

/// Where the stick numbers are in its memory, and how many bytes.
const OWNER_STICKS: (u32, u8) = (0x8010, 22);
const FACTORY_STICKS: (u32, u8) = (0x603d, 18);

#[derive(Debug, Clone, Copy, PartialEq)]
struct Axis {
    center: u16,
    below: u16,
    above: u16,
}

const USUAL: Axis = Axis { center: 2048, below: 1434, above: 1434 };

/// What each stick sends at its center and edges, as the factory or the owner's Switch measured it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sticks([[Axis; 2]; 2]);

impl Default for Sticks {
    fn default() -> Self {
        Self([[USUAL; 2]; 2])
    }
}

/// Two numbers of 12 bits in three bytes.
fn pair(b: &[u8]) -> [u16; 2] {
    [u16::from(b[0]) | u16::from(b[1] & 0x0f) << 8, u16::from(b[1] >> 4) | u16::from(b[2]) << 4]
}

impl Sticks {
    /// The two sticks keep the same three pairs in another order.
    fn set(&mut self, stick: usize, bytes: &[u8]) {
        let [a, b, c] = [pair(bytes), pair(&bytes[3..]), pair(&bytes[6..])];
        let (center, below, above) = if stick == 0 { (b, c, a) } else { (a, b, c) };
        // Memory that was never written is all ones, and copies can have zeros.
        let or = |n: u16, usual: u16| if n == 0 || n == 0xfff { usual } else { n };
        for i in 0..2 {
            self.0[stick][i] = Axis {
                center: or(center[i], USUAL.center),
                below: or(below[i], USUAL.below),
                above: or(above[i], USUAL.above),
            };
        }
    }

    fn place(&self, stick: usize, bytes: &[u8]) -> [f32; 2] {
        let raw = pair(bytes);
        let at = |i: usize| {
            let axis = self.0[stick][i];
            let off = f32::from(raw[i]) - f32::from(axis.center);
            (off / f32::from(if off < 0.0 { axis.below } else { axis.above })).clamp(-1.0, 1.0)
        };
        // It counts up as positive; Fettle counts down.
        [at(0), 0.0 - at(1)]
    }
}

/// A full report, or an answer, which starts the same way.
pub fn read(r: &[u8], sticks: &Sticks) -> Option<PadState> {
    if !matches!(*r.first()?, FULL | FULL_TOO | ANSWER) {
        return None;
    }
    let r = r.get(..12)?;
    let bits = [
        (3, 0x01, WEST),
        (3, 0x02, NORTH),
        (3, 0x04, SOUTH),
        (3, 0x08, EAST),
        (3, 0x40, R1),
        (4, 0x01, SELECT),
        (4, 0x02, START),
        (4, 0x04, R3),
        (4, 0x08, L3),
        (4, 0x10, HOME),
        (5, 0x01, DOWN),
        (5, 0x02, UP),
        (5, 0x04, RIGHT),
        (5, 0x08, LEFT),
        (5, 0x40, L1),
    ];
    // ZL and ZR are buttons: all the way or not at all.
    let pulled = |byte: usize| if r[byte] & 0x80 != 0 { 1.0 } else { 0.0 };
    // Five levels, from empty to full.
    let level = (r[2] >> 5).min(4);
    Some(PadState {
        left: sticks.place(0, &r[6..]),
        right: sticks.place(1, &r[9..]),
        l2: pulled(5),
        r2: pulled(3),
        buttons: bits.iter().filter(|(byte, mask, _)| r[*byte] & mask != 0).fold(0, |all, (_, _, b)| all | b),
        battery: Some(Battery { percent: level * 25, charging: r[2] & 0x10 != 0 && level < 4 }),
        touches: Vec::new(),
    })
}

const STILL: [u8; 4] = [0x00, 0x01, 0x40, 0x40];

fn count() -> u8 {
    static COUNT: AtomicU8 = AtomicU8::new(0);
    COUNT.fetch_add(1, Ordering::Relaxed) & 15
}

fn command(id: u8, data: &[u8]) -> Vec<u8> {
    let mut m = vec![0x01, count()];
    m.extend(STILL);
    m.extend(STILL);
    m.push(id);
    m.extend(data);
    m.resize(49, 0);
    m
}

/// Has to come once before it rumbles.
pub fn allow_rumble() -> Vec<u8> {
    command(ALLOW_RUMBLE, &[1])
}

/// One motor in each grip. They stop by themselves soon after, so this is sent again and again.
pub fn rumble(left: u8, right: u8) -> Vec<u8> {
    let side = |strength: u8| {
        if strength == 0 {
            return STILL;
        }
        // Strength goes in steps that each feel about equally bigger, from 0 to 100.
        let s = (f32::from(strength) / 255.0).max(0.12);
        let step = if s > 0.23 { (s * 8.7).log2() * 32.0 } else { (s * 17.0).log2() * 16.0 };
        let step = step.round().clamp(0.0, 100.0) as u8;
        [0x74, step * 2, 0x3d | (step & 1) << 7, 0x40 + step / 2]
    };
    let mut m = vec![0x10, count()];
    m.extend(side(left));
    m.extend(side(right));
    m.resize(49, 0);
    m
}

/// The way to a controller, or to a pretend one in the tests.
pub trait Wire {
    fn send(&mut self, message: &[u8]) -> Result<(), String>;
    /// The next report, or `None` if nothing came in time. An error means it's gone.
    fn next(&mut self, timeout_ms: u32) -> Result<Option<Vec<u8>>, String>;
}

/// How it was left by whoever used it before.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Before {
    /// Nobody asked it for full reports, so it goes back when we're done.
    Short,
    /// Another program, such as Steam, already did. Then its mode isn't ours to change.
    Full,
}

/// Ask again a few times: over Bluetooth, messages get lost.
fn ask(wire: &mut impl Wire, message: impl Fn() -> Vec<u8>, is_answer: impl Fn(&[u8]) -> bool) -> Result<Option<Vec<u8>>, String> {
    for _ in 0..3 {
        wire.send(&message())?;
        // Other reports keep coming in between.
        for _ in 0..20 {
            match wire.next(100)? {
                Some(r) if is_answer(&r) => return Ok(Some(r)),
                Some(_) => {}
                None => break,
            }
        }
    }
    Ok(None)
}

fn tell(wire: &mut impl Wire, id: u8, data: &[u8]) -> Result<Option<Vec<u8>>, String> {
    ask(wire, || command(id, data), |r| r.len() > 14 && r[0] == ANSWER && r[14] == id)
}

/// By cable only.
fn greet(wire: &mut impl Wire, id: u8) -> Result<bool, String> {
    Ok(ask(wire, || vec![0x80, id], |r| r.starts_with(&[0x81, id]))?.is_some())
}

fn memory(wire: &mut impl Wire, (address, length): (u32, u8)) -> Result<Option<Vec<u8>>, String> {
    let mut place = address.to_le_bytes().to_vec();
    place.push(length);
    let end = 20 + usize::from(length);
    let answer = ask(wire, || command(READ_MEMORY, &place), |r| {
        r.len() >= end && r[0] == ANSWER && r[14] == READ_MEMORY && r[15..20] == place[..]
    })?;
    Ok(answer.map(|r| r[20..end].to_vec()))
}

/// The owner's numbers count where there are some, as on a Switch.
fn sticks(wire: &mut impl Wire) -> Result<Sticks, String> {
    let mut out = Sticks::default();
    let factory = memory(wire, FACTORY_STICKS)?;
    let owner = memory(wire, OWNER_STICKS)?;
    for stick in 0..2 {
        let own = owner.as_ref().map(|o| &o[stick * 11..][..11]).filter(|o| o[..2] == [0xb2, 0xa1]);
        if let Some(bytes) = own.map(|o| &o[2..]).or(factory.as_ref().map(|f| &f[stick * 9..][..9])) {
            out.set(stick, bytes);
        }
    }
    Ok(out)
}

/// Ask for full reports. `None` if it doesn't answer. `asked` remembers that Fettle did, also when the answer
/// got lost: full reports that come later are then no sign of another program.
pub fn wake(wire: &mut impl Wire, bluetooth: bool, asked: &mut bool) -> Result<Option<(Before, Sticks)>, String> {
    let (mut before, mut full) = (Before::Short, false);
    // Full reports come all the time, so a short wait shows whether someone already asked.
    for _ in 0..5 {
        if wire.next(50)?.is_some_and(|r| matches!(r.first(), Some(&(FULL | FULL_TOO)))) {
            before = if *asked { Before::Short } else { Before::Full };
            full = true;
            break;
        }
    }
    if !full {
        if !bluetooth {
            if !greet(wire, 2)? {
                return Ok(None);
            }
            // Faster. Some 8BitDo controllers don't answer this, and work anyway.
            greet(wire, 3)?;
            greet(wire, 2)?;
            // Keep talking by cable. This one has no answer.
            wire.send(&[0x80, 4])?;
        }
        *asked = true;
        if tell(wire, SET_MODE, &[FULL])?.is_none() {
            return Ok(None);
        }
    }
    Ok(Some((before, sticks(wire)?)))
}

/// Back to short reports, for other programs. `false` if it doesn't answer.
pub fn rest(wire: &mut impl Wire) -> Result<bool, String> {
    Ok(tell(wire, SET_MODE, &[SHORT])?.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    /// 12-bit numbers the way the controller packs them.
    fn pack(a: u16, b: u16) -> [u8; 3] {
        [a as u8, (a >> 8) as u8 | (b << 4) as u8, (b >> 4) as u8]
    }

    /// Acts like a Pro Controller.
    #[derive(Default)]
    struct Pretend {
        bluetooth: bool,
        greeted: bool,
        mode: u8,
        owner: Option<[u8; 22]>,
        /// How many messages get lost first.
        deaf: usize,
        gone_after: Option<usize>,
        sent: Vec<Vec<u8>>,
        out: VecDeque<Vec<u8>>,
    }

    fn factory() -> Vec<u8> {
        [pack(1400, 1410), pack(2000, 2100), pack(1500, 1510), pack(2010, 2110), pack(1520, 1530), pack(1420, 1430)].concat()
    }

    /// Both sticks at their factory center, with a full battery.
    fn state(kind: u8) -> Vec<u8> {
        let mut r = vec![0u8; 49];
        (r[0], r[2]) = (kind, 0x80);
        r[6..9].copy_from_slice(&pack(2000, 2100));
        r[9..12].copy_from_slice(&pack(2010, 2110));
        r
    }

    impl Wire for Pretend {
        fn send(&mut self, m: &[u8]) -> Result<(), String> {
            if self.gone_after == Some(self.sent.len()) {
                return Err("gone".into());
            }
            self.sent.push(m.to_vec());
            if self.deaf > 0 {
                self.deaf -= 1;
                return Ok(());
            }
            if m[0] == 0x80 {
                self.greeted = true;
                if m[1] != 4 {
                    self.out.push_back(vec![0x81, m[1]]);
                }
            } else if m[0] == 0x01 && (self.bluetooth || self.greeted) {
                let mut r = state(ANSWER);
                r[14] = m[10];
                if m[10] == SET_MODE {
                    self.mode = m[11];
                }
                if m[10] == READ_MEMORY {
                    r[15..20].copy_from_slice(&m[11..16]);
                    let data = if m[11] == 0x3d { factory() } else { self.owner.unwrap_or([0xff; 22]).to_vec() };
                    r[20..20 + data.len()].copy_from_slice(&data);
                }
                self.out.push_back(r);
            }
            Ok(())
        }

        fn next(&mut self, _: u32) -> Result<Option<Vec<u8>>, String> {
            Ok(self.out.pop_front().or_else(|| (self.mode == FULL).then(|| state(FULL))))
        }
    }

    fn air() -> Pretend {
        Pretend { bluetooth: true, mode: SHORT, ..Default::default() }
    }

    #[test]
    fn wakes_by_cable_and_bluetooth_and_is_centered() {
        for mut pad in [Pretend::default(), air()] {
            let bluetooth = pad.bluetooth;
            let (before, sticks) = wake(&mut pad, bluetooth, &mut false).unwrap().unwrap();
            assert_eq!((before, pad.mode), (Before::Short, FULL));
            let s = read(&state(FULL), &sticks).unwrap();
            assert_eq!((s.left, s.right), ([0.0; 2], [0.0; 2]));
            assert_eq!(pad.sent.iter().any(|m| m[0] == 0x80), !bluetooth);
            rest(&mut pad).unwrap();
            assert_eq!(pad.mode, SHORT);
        }
    }

    #[test]
    fn leaves_the_mode_of_another_program_alone() {
        let mut pad = Pretend { mode: FULL, ..air() };
        assert_eq!(wake(&mut pad, true, &mut false).unwrap().unwrap().0, Before::Full);
        assert!(pad.sent.iter().all(|m| m[10] == READ_MEMORY));
    }

    /// Its answers got lost, but it did what Fettle asked.
    #[test]
    fn knows_its_own_request_later() {
        let (mut pad, mut asked) = (Pretend { deaf: 99, ..air() }, false);
        assert!(wake(&mut pad, true, &mut asked).unwrap().is_none());
        (pad.deaf, pad.mode) = (0, FULL);
        assert_eq!(wake(&mut pad, true, &mut asked).unwrap().unwrap().0, Before::Short);
    }

    #[test]
    fn asks_again_and_gives_up() {
        assert!(wake(&mut Pretend { deaf: 2, ..air() }, true, &mut false).unwrap().is_some());
        assert!(wake(&mut Pretend { deaf: 99, ..air() }, true, &mut false).unwrap().is_none());
        assert!(wake(&mut Pretend { deaf: 99, ..Default::default() }, false, &mut false).unwrap().is_none());
    }

    #[test]
    fn ends_when_it_is_unplugged_at_any_moment() {
        let mut whole = Pretend::default();
        wake(&mut whole, false, &mut false).unwrap();
        for n in 0..whole.sent.len() {
            assert!(wake(&mut Pretend { gone_after: Some(n), ..Default::default() }, false, &mut false).is_err(), "{n}");
        }
    }

    /// Everything Fettle sends, so nothing that writes to its memory can slip in.
    #[test]
    fn only_sends_harmless_messages() {
        for mut pad in [Pretend::default(), air()] {
            let bluetooth = pad.bluetooth;
            wake(&mut pad, bluetooth, &mut false).unwrap();
            rest(&mut pad).unwrap();
            pad.sent.push(allow_rumble());
            for m in pad.sent {
                match m[0] {
                    0x80 => assert!(matches!(m[1], 2..=4)),
                    0x01 => assert!(matches!(m[10], SET_MODE | READ_MEMORY | ALLOW_RUMBLE)),
                    other => panic!("{other:02x}"),
                }
            }
        }
    }

    #[test]
    fn the_owners_calibration_counts() {
        let mut owner = [0xff; 22];
        owner[..2].copy_from_slice(&[0xb2, 0xa1]);
        owner[2..11].copy_from_slice(&[pack(1000, 1000), pack(1900, 1900), pack(1000, 1000)].concat());
        let mut pad = Pretend { owner: Some(owner), ..air() };
        let (_, sticks) = wake(&mut pad, true, &mut false).unwrap().unwrap();
        assert_eq!(sticks.0[0][0], Axis { center: 1900, below: 1000, above: 1000 });
        assert_eq!(sticks.0[1], [Axis { center: 2010, below: 1520, above: 1420 }, Axis { center: 2110, below: 1530, above: 1430 }]);
    }

    #[test]
    fn empty_memory_gives_the_usual_numbers() {
        for byte in [0, 0xff] {
            let mut sticks = Sticks::default();
            sticks.set(0, &[byte; 9]);
            sticks.set(1, &[byte; 9]);
            assert_eq!(sticks, Sticks::default());
        }
    }

    #[test]
    fn reads_directions_buttons_and_battery() {
        let mut r = state(FULL);
        (r[2], r[3], r[4], r[5]) = (0x50, 0x08 | 0x80, 0x01 | 0x10, 0x02 | 0x40);
        r[6..9].copy_from_slice(&pack(0, 4095)); // left and up
        let s = read(&r, &Sticks::default()).unwrap();
        assert_eq!((s.left, s.l2, s.r2), ([-1.0, -1.0], 0.0, 1.0));
        assert_eq!(s.buttons, EAST | SELECT | HOME | UP | L1);
        assert_eq!(s.battery, Some(Battery { percent: 50, charging: true }));
        assert_eq!(read(&state(SHORT), &Sticks::default()), None);
        for n in 0..12 {
            assert_eq!(read(&r[..n], &Sticks::default()), None);
        }
    }

    /// Compared with the published table.
    #[test]
    fn rumble_has_the_known_strengths() {
        let m = rumble(255, 0);
        assert_eq!((m[0], &m[2..10]), (0x10, &[0x74, 0xc8, 0x3d, 0x72, 0x00, 0x01, 0x40, 0x40][..]));
        assert_eq!(rumble(0, 0)[2..10], [STILL, STILL].concat());
        let mut last = 0;
        for s in 1..=255 {
            let m = rumble(s, s);
            assert!(m[3] >= last && m[3] <= 0xc8 && m[5] <= 0x72, "{s}");
            last = m[3];
        }
    }
}
