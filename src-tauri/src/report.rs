//! Turns the bytes a controller sends into stick positions, triggers and buttons.

use serde::Serialize;

/// Buttons by position, the same bit for every brand. `src/lib/pad.ts` has the same list.
pub mod button {
    pub const SOUTH: u32 = 1; // Cross, A
    pub const EAST: u32 = 1 << 1; // Circle, B
    pub const WEST: u32 = 1 << 2; // Square, X
    pub const NORTH: u32 = 1 << 3; // Triangle, Y
    pub const UP: u32 = 1 << 4;
    pub const DOWN: u32 = 1 << 5;
    pub const LEFT: u32 = 1 << 6;
    pub const RIGHT: u32 = 1 << 7;
    pub const L1: u32 = 1 << 8;
    pub const R1: u32 = 1 << 9;
    pub const L3: u32 = 1 << 10;
    pub const R3: u32 = 1 << 11;
    pub const SELECT: u32 = 1 << 12; // Share, Create, View
    pub const START: u32 = 1 << 13; // Options, Menu
    pub const HOME: u32 = 1 << 14;
    pub const TOUCHPAD: u32 = 1 << 15;
    pub const MUTE: u32 = 1 << 16;
    /// The first of four on the back: upper right, lower right, upper left, lower left.
    pub const PADDLES_FROM: u32 = 17;
}
use button::*;

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct Battery {
    pub percent: u8,
    pub charging: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct PadState {
    /// Right and down are positive, -1 to 1.
    pub left: [f32; 2],
    pub right: [f32; 2],
    /// 0 to 1.
    pub l2: f32,
    pub r2: f32,
    pub buttons: u32,
    pub battery: Option<Battery>,
    /// Fingers on the touchpad, 0 to 1 from its top left corner.
    pub touches: Vec<[f32; 2]>,
}

/// 128 is the middle of 0..=255.
fn axis(v: u8) -> f32 {
    let d = f32::from(v) - 128.0;
    if d < 0.0 { d / 128.0 } else { d / 127.0 }
}

fn trigger(v: u8) -> f32 {
    f32::from(v) / 255.0
}

/// Eight directions, clockwise from the top. Anything else is none.
fn directions(hat: u8) -> u32 {
    match hat {
        0 => UP,
        1 => UP | RIGHT,
        2 => RIGHT,
        3 => RIGHT | DOWN,
        4 => DOWN,
        5 => DOWN | LEFT,
        6 => LEFT,
        7 => LEFT | UP,
        _ => 0,
    }
}

fn sony_buttons(b: &[u8]) -> u32 {
    let mut out = directions(b[0] & 0x0f);
    let bits = [
        (0, 0x10, WEST),
        (0, 0x20, SOUTH),
        (0, 0x40, EAST),
        (0, 0x80, NORTH),
        (1, 0x01, L1),
        (1, 0x02, R1),
        (1, 0x10, SELECT),
        (1, 0x20, START),
        (1, 0x40, L3),
        (1, 0x80, R3),
        (2, 0x01, HOME),
        (2, 0x02, TOUCHPAD),
    ];
    for (byte, mask, button) in bits {
        if b[byte] & mask != 0 {
            out |= button;
        }
    }
    out
}

fn touches(points: &[u8], height: f32) -> Vec<[f32; 2]> {
    points
        .chunks_exact(4)
        .filter(|p| p[0] & 0x80 == 0)
        .map(|p| {
            let x = u16::from(p[1]) | (u16::from(p[2] & 0x0f) << 8);
            let y = u16::from(p[2] >> 4) | (u16::from(p[3]) << 4);
            [(f32::from(x) / 1919.0).min(1.0), (f32::from(y) / (height - 1.0)).min(1.0)]
        })
        .collect()
}

/// Sticks, buttons, triggers: the start of every DualShock 4 report, and the whole of the short
/// one that both Sony controllers send over Bluetooth until a program asks for more.
fn sony_short(d: &[u8]) -> Option<PadState> {
    let d = d.get(..9)?;
    Some(PadState {
        left: [axis(d[0]), axis(d[1])],
        right: [axis(d[2]), axis(d[3])],
        buttons: sony_buttons(&d[4..7]),
        l2: trigger(d[7]),
        r2: trigger(d[8]),
        ..Default::default()
    })
}

pub fn dualshock4(report: &[u8], bluetooth: bool) -> Option<PadState> {
    let d = match (report.first()?, bluetooth) {
        (0x01, true) => return sony_short(&report[1..]),
        (0x01, false) => &report[1..],
        (0x11, true) => report.get(3..)?,
        _ => return None,
    };
    let mut state = sony_short(d)?;
    let status = *d.get(29)?;
    let (level, cable) = (status & 0x0f, status & 0x10 != 0);
    // By cable, 10 is "almost full" and 11 is "full". Above that the controller reports a fault.
    state.battery = (level <= 11).then(|| Battery {
        percent: if level < 10 { level * 10 + 5 } else { 100 },
        charging: cable && level < 11,
    });
    // A count, then packets of a time byte and two fingers. The first packet is enough to draw.
    if *d.get(32)? > 0 {
        state.touches = touches(d.get(34..42)?, 942.0);
    }
    Some(state)
}

pub fn dualsense(report: &[u8], bluetooth: bool) -> Option<PadState> {
    let d = match (report.first()?, bluetooth) {
        (0x01, true) => return sony_short(&report[1..]),
        (0x01, false) => &report[1..],
        (0x31, true) => report.get(2..)?,
        _ => return None,
    };
    let d = d.get(..53)?;
    let mut buttons = sony_buttons(&d[7..10]);
    if d[9] & 0x04 != 0 {
        buttons |= MUTE;
    }
    let (level, power) = (d[52] & 0x0f, d[52] >> 4);
    Some(PadState {
        left: [axis(d[0]), axis(d[1])],
        right: [axis(d[2]), axis(d[3])],
        l2: trigger(d[4]),
        r2: trigger(d[5]),
        buttons,
        battery: match power {
            0 | 1 => Some(Battery { percent: (level * 10 + 5).min(100), charging: power == 1 }),
            2 => Some(Battery { percent: 100, charging: false }),
            _ => None, // too hot, too cold or a fault: the level can't be trusted
        },
        touches: touches(&d[32..40], 1080.0),
    })
}

/// 8BitDo controllers outside Xbox mode, as described in SDL (zlib license).
pub fn eight_bit_do(r: &[u8], _: bool) -> Option<PadState> {
    if !matches!(r.first()?, 1 | 3 | 4) {
        return None;
    }
    let d = r.get(..10)?;
    // Newer software sends more, with the battery in it.
    let battery = r.get(14).filter(|_| r.len() >= 34).map(|b| (b & 0x7f, b & 0x80 != 0));
    Some(eight_bit_do_state([d[2], d[3], d[4], d[5]], d[1], [d[7], d[6]], [d[8], d[9]], battery))
}

/// The Ultimate 2C by cable or its receiver has the same in another order.
pub fn ultimate_2c(r: &[u8], _: bool) -> Option<PadState> {
    let d = r.get(..10)?;
    Some(eight_bit_do_state([d[4], d[5], d[6], d[7]], d[3], [d[9], d[8]], [d[1], d[2]], None))
}

fn eight_bit_do_state(sticks: [u8; 4], hat: u8, triggers: [u8; 2], b: [u8; 2], battery: Option<(u8, bool)>) -> PadState {
    // Here 127 is the middle.
    let axis = |v: u8| (f32::from(v) - 127.0) / if v < 127 { 127.0 } else { 128.0 };
    let bits = [
        (0, 0x01, SOUTH),
        (0, 0x02, EAST),
        (0, 0x08, WEST),
        (0, 0x10, NORTH),
        (0, 0x40, L1),
        (0, 0x80, R1),
        (1, 0x04, SELECT),
        (1, 0x08, START),
        (1, 0x10, HOME),
        (1, 0x20, L3),
        (1, 0x40, R3),
    ];
    PadState {
        left: [axis(sticks[0]), axis(sticks[1])],
        right: [axis(sticks[2]), axis(sticks[3])],
        l2: trigger(triggers[0]),
        r2: trigger(triggers[1]),
        buttons: bits.iter().filter(|(byte, mask, _)| b[*byte] & mask != 0).fold(directions(hat), |all, (_, _, b)| all | b),
        // Zero can also mean that it isn't sent.
        battery: battery
            .filter(|(level, _)| (1..=100).contains(level))
            .map(|(percent, charging)| Battery { percent, charging: charging && percent < 100 }),
        touches: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A DualShock 4 at rest, as sent by cable, starting at the left stick.
    fn ds4_body() -> Vec<u8> {
        let mut d = vec![0u8; 75];
        d[..4].fill(128);
        d[4] = 8; // no direction pressed
        d[29] = 0x08;
        d[34] = 0x80;
        d[38] = 0x80;
        d
    }

    fn with_header(header: &[u8], d: &[u8]) -> Vec<u8> {
        [header, d].concat()
    }

    #[test]
    fn ds4_at_rest_is_centered() {
        let s = dualshock4(&with_header(&[0x01], &ds4_body()), false).unwrap();
        assert_eq!((s.left, s.right, s.l2, s.buttons), ([0.0; 2], [0.0; 2], 0.0, 0));
        assert_eq!(s.battery, Some(Battery { percent: 85, charging: false }));
        assert!(s.touches.is_empty());
    }

    #[test]
    fn ds4_reads_the_same_by_cable_and_full_bluetooth() {
        let mut d = ds4_body();
        d[..9].copy_from_slice(&[0, 255, 200, 30, 0x20 | 1, 0x81, 0x03, 255, 51]);
        d[29] = 0x1b;
        d[32] = 1;
        d[34..38].copy_from_slice(&[5, 0x7f, 0xd7, 0x3a]); // x 1919, y 941
        let cable = dualshock4(&with_header(&[0x01], &d), false).unwrap();
        let air = dualshock4(&with_header(&[0x11, 0xc0, 0], &d), true).unwrap();
        assert_eq!(cable, air);
        assert_eq!(cable.left, [-1.0, 1.0]);
        assert_eq!(cable.buttons, SOUTH | UP | RIGHT | L1 | R3 | HOME | TOUCHPAD);
        assert_eq!((cable.l2, cable.r2), (1.0, 0.2));
        assert_eq!(cable.battery, Some(Battery { percent: 100, charging: false }));
        assert_eq!(cable.touches, vec![[1.0, 1.0]]);
    }

    #[test]
    fn short_bluetooth_report_has_no_battery() {
        // Windows can pad the short report to the longest one, so the rest must be ignored.
        let mut r = vec![0u8; 547];
        r[..10].copy_from_slice(&[0x01, 128, 128, 128, 255, 8, 0, 0, 0, 0]);
        for read in [dualshock4, dualsense] {
            let s = read(&r, true).unwrap();
            assert_eq!(s.right, [0.0, 1.0]);
            assert_eq!(s.battery, None);
        }
    }

    #[test]
    fn dualsense_by_cable_and_bluetooth() {
        let mut d = vec![0u8; 63];
        d[..4].fill(128);
        (d[4], d[7], d[9], d[52]) = (255, 0x80 | 8, 0x04, 0x17);
        (d[32], d[36]) = (0x80, 0x80);
        let cable = dualsense(&with_header(&[0x01], &d), false).unwrap();
        assert_eq!(cable, dualsense(&with_header(&[0x31, 0], &d), true).unwrap());
        assert_eq!((cable.l2, cable.buttons), (1.0, NORTH | MUTE));
        assert_eq!(cable.battery, Some(Battery { percent: 75, charging: true }));
    }

    #[test]
    fn eight_bit_do_both_orders() {
        let mut r = vec![0u8; 34];
        r[..10].copy_from_slice(&[1, 2, 127, 0, 255, 127, 255, 51, 0x01 | 0x40, 0x08 | 0x20]);
        r[14] = 0x80 | 60;
        let s = eight_bit_do(&r, true).unwrap();
        assert_eq!((s.left, s.right, s.l2, s.r2), ([0.0, -1.0], [1.0, 0.0], 0.2, 1.0));
        assert_eq!(s.buttons, SOUTH | L1 | START | L3 | RIGHT);
        assert_eq!(s.battery, Some(Battery { percent: 60, charging: true }));
        let c = ultimate_2c(&[1, 0x41, 0x28, 2, 127, 0, 255, 127, 255, 51], false).unwrap();
        assert_eq!(c, PadState { battery: None, ..s });
        r[14] = 0;
        assert_eq!(eight_bit_do(&r, true).unwrap().battery, None);
        assert_eq!(eight_bit_do(&r[..12], true).unwrap().battery, None);
        assert_eq!(eight_bit_do(&r[..9], true), None);
        assert_eq!(eight_bit_do(&[9; 34], true), None);
    }

    #[test]
    fn cut_or_unknown_reports_are_ignored() {
        for n in 0..30 {
            let mut r = vec![0u8; n];
            if n > 0 {
                r[0] = 1;
            }
            assert_eq!(dualshock4(&r, false), None, "{n} bytes");
            assert_eq!(dualsense(&r, false), None, "{n} bytes");
        }
        assert_eq!(dualshock4(&[0x05; 64], false), None);
        assert_eq!(dualshock4(&[], true), None);
        assert_eq!(dualshock4(&[1, 2], true), None);
    }
}
