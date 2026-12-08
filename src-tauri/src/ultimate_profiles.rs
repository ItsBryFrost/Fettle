//! The profiles of an 8BitDo Ultimate 2 Bluetooth: three in the controller, and any number kept on this PC.
//!
//! A profile is handled as the bytes of 8BitDo's own profile files, so both programs can open each other's. The
//! layout is described in `docs/8bitdo-ultimate-2-bluetooth.md`.

use crate::{
    bench::{HidWire, lock},
    log,
    store::{Shelved, Store, now},
    switch::Wire,
    ultimate::{
        ERASE_STEPS, IN_USE, KEEP, LIGHTS, READ_STEPS, SIZE, Say, WRITE_STEPS, XBOX, ask, choose_settings, is_ours, load_settings, quietly, read_name, read_settings,
        save_copy, talk, write_settings,
    },
};
use serde::{Deserialize, Serialize};
use std::{fs, sync::Mutex};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// How long a profile file is.
const FILE: usize = 0x2308;

/// A part of a profile: where it is in a file, where the first profile's is in the controller, and how long it is.
type Part = (usize, usize, usize);
const NAME: Part = (0x02, 0x14, 32);
const VIBRATION: Part = (0x24, 0x74, 12);
const STICKS: Part = (0x30, 0x98, 8);
const TRIGGERS: Part = (0x38, 0xb0, 8);
const SWITCHES: Part = (0x40, 0xc8, 8);
const BUTTONS: Part = (0x48, 0xe0, 92);
const OLD_MACROS: Part = (0xa4, 0x1f4, 392);
const MACROS: Part = (0x22c, 0x68c, 216);
const VIBRATION_RANGE: Part = (0x2274, 0x914, 8);
const MOTION: Part = (0x227c, 0x92c, 12);
const TRACING: Part = (0x2288, 0x950, 12);
const FIRE: Part = (0x2294, 0x974, 16);
const OWN: Part = (0x22a4, 0x9a4, 100);
const PARTS: [Part; 13] =
    [NAME, VIBRATION, STICKS, TRIGGERS, SWITCHES, BUTTONS, OLD_MACROS, MACROS, VIBRATION_RANGE, MOTION, TRACING, FIRE, OWN];

/// In a file, the steps of each of the four macros: how many, repeats, pause, and room for 200.
const STEPS: usize = 0x304;
const STEPS_LEN: usize = 12 + MOST_STEPS * STEP;
const STEP: usize = 10;
const MOST_STEPS: usize = 200;
/// Steps go in pieces of exactly this size, unlike the other settings. The controller doesn't answer to others.
const STEPS_PIECE: usize = 32;
/// How far apart macros are in the controller.
const MACRO_ROOM: usize = 4096;

/// What each button does unless it's changed: B, A, Y, X, L1, R1, L2, R2, L3, R3, View, Menu, Share, Home, up, down,
/// left, right, and the extra ones: right and left paddle, L4, R4.
const USUAL: [u32; 22] = [
    0x1000, 0x2000, 0x20, 0x10, 0x400, 0x800, 0x4000, 0x8000, 0x2, 0x4, 0x8, 0x1, 0x10000, 0x20000, 0x200, 0x100, 0x80, 0x40, 0, 0, 0, 0,
];

/// How a macro says which button starts it: the same numbers, and others for the extra buttons.
const STARTS: [u32; 22] = {
    let mut all = USUAL;
    all[18] = 0x400_0000;
    all[19] = 0x200_0000;
    all[20] = 0x20_0000;
    all[21] = 0x4000_0000;
    all
};
/// View, Menu, Share and Home can't start one.
const NO_START: std::ops::Range<usize> = 10..14;
/// Repeats without end.
const FOREVER: u32 = u32::MAX;
/// What each of the two can be at most, in a macro's timing.
const MOST_REPEATS: u32 = 999;
const MOST_PAUSE: u32 = 60_000;

/// Switches that a profile can have: each stick's X and Y the other way around, sticks swapped, triggers swapped,
/// D-pad and left stick swapped.
const KNOWN_SWITCHES: u32 = 0x1 | 0x2 | 0x4 | 0x8 | 0x10 | 0x80 | 0x100;

/// What can be changed in a profile. Its colors are changed on the lights page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Details {
    name: String,
    /// Left and right: from where they count, and where they're at their fullest. 0 to 128.
    sticks: [[u8; 2]; 2],
    /// The same, 0 to 255.
    triggers: [[u8; 2]; 2],
    /// Left and right, in percent.
    vibration: [u8; 2],
    switches: u32,
    /// What each button does, in the order of `USUAL`.
    buttons: [u32; 22],
    /// How many it has.
    #[serde(default)]
    macros: usize,
}

impl Details {
    fn sensible(&self) -> bool {
        let range = |[from, to]: [u8; 2], most: u8| from < to && to <= most;
        good_name(&self.name)
            && self.sticks.iter().all(|r| range(*r, 128))
            && self.triggers.iter().all(|r| range(*r, 255))
            && self.vibration.iter().all(|v| *v <= 100)
            && self.switches & !KNOWN_SWITCHES == 0
            && self.buttons.iter().all(|b| *b == 0 || USUAL.contains(b))
    }
}

/// Presses a row of buttons by itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Macro {
    name: String,
    /// The place in `USUAL` of the button that starts it. `None`: one that Fettle doesn't know.
    button: Option<usize>,
    /// `FOREVER`, or how many times.
    repeats: u32,
    /// Between repeats, in ms.
    pause: u32,
    /// How long in ms, and what's held meanwhile: buttons, triggers, left stick and right stick.
    steps: Vec<[u16; STEP / 2]>,
}

impl Macro {
    fn sensible(&self) -> bool {
        good_name(&self.name)
            && self.button.is_some_and(|b| b < STARTS.len() && !NO_START.contains(&b))
            && (self.repeats == FOREVER || (1..=MOST_REPEATS).contains(&self.repeats))
            && self.pause <= MOST_PAUSE
            && (1..=MOST_STEPS).contains(&self.steps.len())
            // Without a pause, it would start over without end and without time passing.
            && self.steps.iter().any(|s| s[0] > 0)
    }
}

fn good_name(name: &str) -> bool {
    !name.trim().is_empty() && name.encode_utf16().count() <= 16 && !name.chars().any(char::is_control)
}

#[derive(Debug, Clone, PartialEq)]
struct Profile(Vec<u8>);

impl Profile {
    /// As 8BitDo's program makes a new one.
    fn new(name: &str) -> Self {
        let mut p = Self(vec![0; FILE]);
        p.0[..2].copy_from_slice(&XBOX.to_le_bytes());
        for part in PARTS.into_iter().filter(|p| ![NAME, OLD_MACROS].contains(p)) {
            p.part_mut(part)[..4].copy_from_slice(&IN_USE);
        }
        p.set_name(name);
        p.part_mut(STICKS)[4..].copy_from_slice(&[17, 128, 17, 128]);
        p.part_mut(TRIGGERS)[4..].copy_from_slice(&[0, 255, 0, 255]);
        p.part_mut(VIBRATION)[4..].copy_from_slice(&[0, 0, 0x80, 0x3f, 0, 0, 0x80, 0x3f]);
        p.part_mut(VIBRATION_RANGE)[4..].copy_from_slice(&[1, 100, 1, 100]);
        p.set_buttons(&USUAL);
        p.part_mut(MOTION).copy_from_slice(&[0, 0, 0x19, 0x20, 0, 0, 0, 0, 0, 5, 40, 0]);
        p.part_mut(TRACING)[4..].copy_from_slice(&[0x32, 0, 0x26, 0, 0x50, 0x4e, 8, 0]);
        p.part_mut(FIRE)[4..].copy_from_slice(&[0, 0x62, 0xcc, 0, 0, 0, 0xcc, 0, 7, 0, 0, 0]);
        p.part_mut(OWN)[4..].copy_from_slice(&[0, 0x32, 0x7e, 0].repeat(LIGHTS));
        for m in 0..4 {
            p.part_mut(MACROS)[8 + 52 * m + 32] = XBOX as u8;
        }
        p
    }

    /// What's in a place of the controller without a profile.
    fn empty() -> Self {
        let mut p = Self::new("");
        for part in PARTS.into_iter().filter(|p| *p != NAME) {
            p.part_mut(part)[..4].fill(0);
        }
        p
    }

    /// A file. Other models and other modes have other lengths or numbers.
    fn from_file(bytes: &[u8]) -> Option<Self> {
        let p = Self(bytes.to_vec());
        let marked = |part: Part| [IN_USE, [0; 4], [0xff; 4]].iter().any(|m| p.part(part)[..4] == *m);
        let fits = bytes.len() == FILE
            && bytes[..2] == XBOX.to_le_bytes()
            && [VIBRATION, STICKS, TRIGGERS, SWITCHES, BUTTONS, MACROS].into_iter().all(marked)
            && (0..4).all(|m| p.count(m) <= MOST_STEPS && p.macro_steps(m) <= MOST_STEPS);
        (fits && p.details().sensible()).then_some(p)
    }

    fn part(&self, (at, _, len): Part) -> &[u8] {
        &self.0[at..at + len]
    }

    fn part_mut(&mut self, (at, _, len): Part) -> &mut [u8] {
        &mut self.0[at..at + len]
    }

    fn in_use(&self, part: Part) -> bool {
        self.part(part)[..4] == IN_USE
    }

    fn set_name(&mut self, name: &str) {
        let part = self.part_mut(NAME);
        part.fill(0);
        for (place, letter) in part.chunks_mut(2).zip(name.encode_utf16()) {
            place.copy_from_slice(&letter.to_be_bytes());
        }
    }

    fn set_buttons(&mut self, buttons: &[u32; 22]) {
        for (place, b) in self.part_mut(BUTTONS)[4..].chunks_mut(4).zip(buttons) {
            place.copy_from_slice(&b.to_le_bytes());
        }
    }

    /// The button of a macro. 0: there's no macro.
    fn macro_button(&self, m: usize) -> u32 {
        if self.in_use(MACROS) { number(&self.part(MACROS)[8 + 52 * m + 40..]) } else { 0 }
    }

    /// How many steps the macro says it has.
    fn macro_steps(&self, m: usize) -> usize {
        if self.macro_button(m) == 0 {
            return 0;
        }
        let at = 8 + 52 * m + 34;
        usize::from(u16::from_le_bytes([self.part(MACROS)[at], self.part(MACROS)[at + 1]]))
    }

    /// How many steps came along.
    fn count(&self, m: usize) -> usize {
        let at = STEPS + m * STEPS_LEN;
        usize::from(u16::from_le_bytes([self.0[at], self.0[at + 1]]))
    }

    fn steps(&self, m: usize) -> &[u8] {
        let at = STEPS + m * STEPS_LEN + 12;
        &self.0[at..at + self.count(m) * STEP]
    }

    fn set_steps(&mut self, m: usize, steps: &[u8]) {
        let timing: [u8; 8] = std::array::from_fn(|i| self.part(MACROS)[8 + 52 * m + 44 + i]);
        let all = &mut self.0[STEPS + m * STEPS_LEN..STEPS + (m + 1) * STEPS_LEN];
        all.fill(0);
        all[..2].copy_from_slice(&((steps.len() / STEP) as u16).to_le_bytes());
        all[4..12].copy_from_slice(&timing);
        all[12..12 + steps.len()].copy_from_slice(steps);
    }

    fn read_macro(&self, m: usize) -> Option<Macro> {
        let starts = self.macro_button(m);
        let one = &self.part(MACROS)[8 + 52 * m..][..52];
        (starts != 0).then(|| Macro {
            name: read_name(&one[..32]),
            button: STARTS.iter().position(|s| *s == starts),
            repeats: number(&one[44..]),
            pause: number(&one[48..]),
            steps: self.steps(m).chunks(STEP).map(|s| std::array::from_fn(|i| u16::from_le_bytes([s[2 * i], s[2 * i + 1]]))).collect(),
        })
    }

    /// As 8BitDo's program does it. The button that starts it goes back to what it usually does.
    fn set_macro(&mut self, m: usize, new: Option<&Macro>) {
        let part = self.part_mut(MACROS);
        if part[..4] != IN_USE {
            part.fill(0);
            part[..4].copy_from_slice(&IN_USE);
        }
        part[4..8].copy_from_slice(&4u32.to_le_bytes());
        let one = &mut part[8 + 52 * m..][..52];
        one.fill(0);
        one[32] = XBOX as u8;
        let mut steps = Vec::new();
        if let Some((new, button)) = new.and_then(|n| Some((n, n.button?))) {
            for (place, letter) in one[..32].chunks_mut(2).zip(new.name.trim().encode_utf16()) {
                place.copy_from_slice(&letter.to_be_bytes());
            }
            one[34..36].copy_from_slice(&(new.steps.len() as u16).to_le_bytes());
            one[36..38].copy_from_slice(&((m * MACRO_ROOM) as u16).to_le_bytes());
            one[40..44].copy_from_slice(&STARTS[button].to_le_bytes());
            one[44..48].copy_from_slice(&new.repeats.to_le_bytes());
            one[48..52].copy_from_slice(&new.pause.to_le_bytes());
            steps = new.steps.iter().flatten().flat_map(|n| n.to_le_bytes()).collect();
            let mut buttons = self.details().buttons;
            if buttons[button] != USUAL[button] {
                buttons[button] = USUAL[button];
                self.set_buttons(&buttons);
            }
        }
        self.set_steps(m, &steps);
    }

    /// Changes the macros that are different. `false`: one of them can't be used, or two start with the same button.
    fn change_macros(&mut self, new: &[Option<Macro>; 4]) -> bool {
        for (m, new) in new.iter().enumerate() {
            if self.read_macro(m) != *new {
                if new.as_ref().is_some_and(|n| !n.sensible()) {
                    return false;
                }
                self.set_macro(m, new.as_ref());
            }
        }
        let starts: Vec<u32> = (0..4).map(|m| self.macro_button(m)).filter(|b| *b != 0).collect();
        starts.iter().enumerate().all(|(i, b)| !starts[..i].contains(b))
    }

    /// A part that isn't in use shows what a new profile has.
    fn details(&self) -> Details {
        let new = Self::new("");
        let of = |part: Part| if self.in_use(part) { self.part(part) } else { new.part(part) };
        let ranges = |part: Part| [[of(part)[4], of(part)[5]], [of(part)[6], of(part)[7]]];
        let strength = |i: usize| (f32::from_bits(number(&of(VIBRATION)[4 + 4 * i..])) * 100.0).round().clamp(0.0, 100.0) as u8;
        Details {
            name: read_name(self.part(NAME)),
            sticks: ranges(STICKS),
            triggers: ranges(TRIGGERS),
            vibration: [strength(0), strength(1)],
            switches: number(&of(SWITCHES)[4..]) & KNOWN_SWITCHES,
            buttons: std::array::from_fn(|i| number(&of(BUTTONS)[4 + 4 * i..])),
            macros: (0..4).filter(|m| self.macro_button(*m) != 0).count(),
        }
    }

    /// Changes only what's different, so a part that wasn't in use stays that way.
    fn change(&mut self, new: &Details) {
        let old = self.details();
        if old.name != new.name {
            self.set_name(new.name.trim());
        }
        for (part, old, new) in [(STICKS, old.sticks, new.sticks), (TRIGGERS, old.triggers, new.triggers)] {
            if old != new {
                let part = self.part_mut(part);
                part[..4].copy_from_slice(&IN_USE);
                part[4..].copy_from_slice(new.as_flattened());
            }
        }
        if old.vibration != new.vibration {
            let part = self.part_mut(VIBRATION);
            part[..4].copy_from_slice(&IN_USE);
            for (place, v) in part[4..].chunks_mut(4).zip(new.vibration) {
                place.copy_from_slice(&(f32::from(v) / 100.0).to_le_bytes());
            }
        }
        if old.switches != new.switches {
            let others = if self.in_use(SWITCHES) { number(&self.part(SWITCHES)[4..]) & !KNOWN_SWITCHES } else { 0 };
            let part = self.part_mut(SWITCHES);
            part[..4].copy_from_slice(&IN_USE);
            part[4..].copy_from_slice(&(others | new.switches).to_le_bytes());
        }
        if old.buttons != new.buttons {
            self.part_mut(BUTTONS)[..4].copy_from_slice(&IN_USE);
            self.set_buttons(&new.buttons);
        }
    }

    /// Everything but the steps of its macros.
    fn from_settings(settings: &[u8], slot: usize) -> Option<Self> {
        if settings[4 * slot..4 * slot + 4] != IN_USE {
            return None;
        }
        let mut p = Self(vec![0; FILE]);
        p.0[..2].copy_from_slice(&XBOX.to_le_bytes());
        for part in PARTS {
            let at = part.1 + part.2 * slot;
            p.part_mut(part).copy_from_slice(&settings[at..at + part.2]);
        }
        Some(p)
    }
}

fn number(bytes: &[u8]) -> u32 {
    u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}

/// All settings of a controller that's ready for it, and which profile is in use.
fn open(wire: &mut impl Wire) -> Result<(Vec<u8>, u16), String> {
    if !is_ours(wire)? {
        return Err("not an Ultimate 2 Bluetooth".into());
    }
    let in_use = choose_settings(wire)?.ok_or("it doesn't show its settings")?;
    Ok((read_settings(wire, 0, SIZE)?, in_use))
}

fn which(slot: usize) -> u16 {
    XBOX << 8 | slot as u16
}

fn read_steps(wire: &mut impl Wire, slot: usize, m: usize, count: usize) -> Result<Vec<u8>, String> {
    let total = count * STEP;
    let mut all = Vec::with_capacity(total);
    while all.len() < total {
        let len = (total - all.len()).min(STEPS_PIECE);
        let say = Say { command: READ_STEPS, argument: which(slot), total, at: m * MACRO_ROOM + all.len(), len, data: &[] };
        all.extend(&ask(wire, &say)?[..len]);
    }
    Ok(all)
}

/// A profile in the controller, with the steps of its macros. `None`: that place is empty.
fn take(wire: &mut impl Wire, slot: usize) -> Result<Option<Profile>, String> {
    let Some(mut profile) = Profile::from_settings(&open(wire)?.0, slot) else { return Ok(None) };
    for m in 0..4 {
        let count = profile.macro_steps(m);
        if count > MOST_STEPS {
            return Err(format!("a macro with {count} steps"));
        }
        let steps = read_steps(wire, slot, m, count)?;
        profile.set_steps(m, &steps);
    }
    Ok(Some(profile))
}

/// Puts a profile in the controller, or empties that place. Nothing else in it changes, also not which one is in use.
/// `new_steps`: the macros whose steps aren't there yet.
fn put<W: Wire>(
    wire: &mut W,
    slot: usize,
    profile: Option<&Profile>,
    new_steps: [bool; 4],
    keep_copy: impl FnOnce(&mut W, &[u8]) -> Result<(), String>,
) -> Result<(), String> {
    let (before, _) = open(wire)?;
    let mut after = before.clone();
    after[4 * slot..4 * slot + 4].copy_from_slice(if profile.is_some() { &IN_USE } else { &[0; 4] });
    let empty = Profile::empty();
    let bytes = profile.unwrap_or(&empty);
    let mut places = vec![(4 * slot, 4)];
    for part in PARTS {
        let at = part.1 + part.2 * slot;
        after[at..at + part.2].copy_from_slice(bytes.part(part));
        places.push((at, part.2));
    }
    keep_copy(wire, &before)?;
    // As 8BitDo's program does it: the settings, then the message that makes the controller load them, then the steps.
    let steps = (0..4).filter(|m| new_steps[*m] && profile.is_some_and(|p| p.macro_steps(*m) > 0));
    let done = if after == before { Ok(()) } else { apply(wire, &before, &after, &places) }
        .and_then(|()| { steps }.try_for_each(|m| write_steps(wire, slot, m, bytes)));
    // A macro must not stay without its steps.
    if done.is_err() && after != before && let Err(e) = apply(wire, &after, &before, &places) {
        log::write(&format!("8BitDo profile: couldn't put the settings back: {e}"));
    }
    done
}

fn apply(wire: &mut impl Wire, before: &[u8], after: &[u8], places: &[(usize, usize)]) -> Result<(), String> {
    quietly(wire, |wire| {
        write_settings(wire, before, after, places)?;
        load_settings(wire)
    })
}

fn write_steps(wire: &mut impl Wire, slot: usize, m: usize, profile: &Profile) -> Result<(), String> {
    let (steps, argument, start) = (profile.steps(m), which(slot), m * MACRO_ROOM);
    let mut filled = steps.to_vec();
    filled.resize(steps.len().next_multiple_of(STEPS_PIECE), 0);
    // For these, 8BitDo's program counts the total from the first macro.
    let total = start + filled.len();
    quietly(wire, |wire| {
        ask(wire, &Say { command: ERASE_STEPS, argument, total: 0, at: start, len: MACRO_ROOM, data: &[] })?;
        for (i, data) in filled.chunks(STEPS_PIECE).enumerate() {
            ask(wire, &Say { command: WRITE_STEPS, argument, total, at: start + i * STEPS_PIECE, len: data.len(), data })?;
        }
        ask(wire, &Say::short(KEEP, 0x123))
    })?;
    if read_steps(wire, slot, m, profile.count(m))? == steps { Ok(()) } else { Err(format!("the steps of macro {m} didn't stay")) }
}

/// Puts a profile in the controller, with only the steps that aren't there yet, and says what was there before.
fn replace<W: Wire>(
    wire: &mut W,
    slot: usize,
    new: Option<&Profile>,
    keep_copy: impl FnOnce(&mut W, &[u8]) -> Result<(), String>,
) -> Result<Option<Profile>, String> {
    let before = take(wire, slot)?;
    let there = |m: usize| before.as_ref().zip(new).is_some_and(|(b, n)| b.macro_steps(m) > 0 && b.steps(m) == n.steps(m));
    put(wire, slot, new, std::array::from_fn(|m| !there(m)), keep_copy)?;
    Ok(before)
}

/// What to put back to undo a change from `before` to `after`. Colors that were picked since then stay.
/// `None`: something else changed since then too.
fn undone(before: Option<&Profile>, after: Option<&Profile>, now: Option<&Profile>) -> Option<Option<Profile>> {
    let (Some(after), Some(now)) = (after, now) else { return (after == now).then(|| before.cloned()) };
    let mut same = now.clone();
    let mut back = before.cloned();
    for part in [TRACING, FIRE, OWN] {
        same.part_mut(part).copy_from_slice(after.part(part));
        if let Some(back) = back.as_mut().filter(|_| now.part(part) != after.part(part)) {
            back.part_mut(part).copy_from_slice(now.part(part));
        }
    }
    (same == *after).then_some(back)
}

/// The room that a copy has for the steps of one macro.
const COPY_STEPS: usize = MOST_STEPS * STEP;

pub fn copy_name(at: u64) -> String {
    format!("8bitdo-before-{at}.bin")
}

/// All settings, and then the steps of every macro.
pub fn whole_copy(wire: &mut impl Wire, settings: &[u8]) -> Result<Vec<u8>, String> {
    let mut all = settings.to_vec();
    for slot in 0..3 {
        let profile = Profile::from_settings(settings, slot);
        for m in 0..4 {
            let count = profile.as_ref().map_or(0, |p| p.macro_steps(m));
            let mut steps = if count <= MOST_STEPS { read_steps(wire, slot, m, count)? } else { Vec::new() };
            steps.resize(COPY_STEPS, 0);
            all.extend(steps);
        }
    }
    Ok(all)
}

/// A profile from a copy. The first copies had no steps, so a profile comes back from those without its macros.
fn from_copy(copy: &[u8], slot: usize) -> Option<Profile> {
    let (settings, steps) = copy.split_at_checked(SIZE)?;
    let mut profile = Profile::from_settings(settings, slot)?;
    for m in 0..4 {
        let at = (4 * slot + m) * COPY_STEPS;
        match steps.get(at..at + profile.macro_steps(m) * STEP) {
            _ if profile.macro_button(m) == 0 => profile.set_steps(m, &[]),
            Some(steps) if (1..=COPY_STEPS).contains(&steps.len()) => profile.set_steps(m, steps),
            _ => profile.set_macro(m, None),
        }
    }
    Profile::from_file(&profile.0)
}

/// Where a profile is: in the controller (0 to 2), or on this PC.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Place {
    Slot(usize),
    Kept(String),
}

#[derive(Serialize)]
pub struct Kept {
    id: String,
    details: Details,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InController {
    /// `None`: none of the three.
    in_use: Option<u16>,
    slots: Vec<Option<Details>>,
}

#[derive(Serialize)]
pub struct All {
    /// `None`: this controller doesn't let Fettle see its profiles.
    controller: Option<InController>,
    kept: Vec<Kept>,
    undo: Option<Undo>,
}

fn to_text(p: &Profile) -> String {
    p.0.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_text(text: &str) -> Option<Profile> {
    let digits: Option<Vec<u8>> = text.chars().map(|c| c.to_digit(16).map(|d| d as u8)).collect();
    Profile::from_file(&digits?.chunks(2).map(|d| d[0] << 4 | d.get(1).copied().unwrap_or(0)).collect::<Vec<_>>())
}

fn shelf(app: &AppHandle) -> Vec<(String, Profile)> {
    let store = app.state::<Mutex<Store>>();
    let store = lock(&store);
    store.shelf.profiles.iter().filter_map(|s| Some((s.id.clone(), from_text(&s.data)?))).collect()
}

fn failed(e: String) -> String {
    log::write(&format!("8BitDo profile: {e}"));
    t!(
        "The controller didn't do this. Check that it's on and near its receiver, and close 8BitDo's own program. Then look at the profile and try again.",
        "O controle não fez isso. Veja se ele está ligado e perto do receptor, e feche o programa da 8BitDo. Depois confira o perfil e tente de novo.",
        "El mando no hizo esto. Comprueba que esté encendido y cerca de su receptor, y cierra el programa de 8BitDo. Luego revisa el perfil e inténtalo de nuevo."
    )
}

fn gone() -> String {
    t!("This profile isn't there anymore.", "Este perfil não está mais lá.", "Este perfil ya no está ahí.")
}

fn with_controller<T>(app: &AppHandle, id: &str, work: impl FnOnce(&mut HidWire, &mut bool) -> Result<T, String>) -> Result<T, String> {
    talk(app, id, work).and_then(|done| done.ok_or_else(|| "no such controller".into())).map_err(failed)
}

fn load(app: &AppHandle, id: &str, place: &Place) -> Result<Profile, String> {
    match place {
        Place::Slot(slot) if *slot < 3 => with_controller(app, id, |wire, _| take(wire, *slot))?.ok_or_else(gone),
        Place::Slot(_) => Err(gone()),
        Place::Kept(kept) => shelf(app).into_iter().find(|(id, _)| id == kept).map(|(_, p)| p).ok_or_else(gone),
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum What {
    Create,
    Change,
    Copy,
    Delete,
    Add,
}

/// The last change, as the page shows it.
#[derive(Debug, Clone, Serialize)]
pub struct Undo {
    number: u64,
    what: What,
    name: String,
}

enum Spot {
    Slot { id: String, slot: usize, before: Option<Profile>, after: Option<Profile> },
    Shelf { before: Vec<Shelved>, after: Vec<Shelved> },
}

/// Changes that can be undone, until Fettle closes.
static PAST: Mutex<Vec<(Undo, Spot)>> = Mutex::new(Vec::new());
const MOST_PAST: usize = 30;

fn remember(what: What, name: &str, spot: Spot) {
    let mut past = lock(&PAST);
    let number = past.last().map_or(1, |p| p.0.number + 1).max(now());
    past.push((Undo { number, what, name: name.into() }, spot));
    if past.len() > MOST_PAST {
        past.remove(0);
    }
}

fn change_shelf(app: &AppHandle, change: impl FnOnce(&mut Vec<Shelved>)) -> Result<Spot, String> {
    let store = app.state::<Mutex<Store>>();
    let mut store = lock(&store);
    let before = store.shelf.profiles.clone();
    store.change_shelf(change)?;
    Ok(Spot::Shelf { before, after: store.shelf.profiles.clone() })
}

fn shelve(all: &mut Vec<Shelved>, profile: &Profile) {
    let mut id = now();
    while all.iter().any(|s| s.id == id.to_string()) {
        id += 1;
    }
    all.push(Shelved { id: id.to_string(), data: to_text(profile) });
}

/// `to` is `None` for a new one on this PC.
fn save(app: &AppHandle, id: &str, to: Option<&Place>, profile: &Profile, what: What) -> Result<(), String> {
    let spot = match to {
        Some(Place::Slot(slot)) => write(app, id, *slot, Some(profile))?,
        Some(Place::Kept(kept)) => change_shelf(app, |all| all.iter_mut().filter(|s| s.id == *kept).for_each(|s| s.data = to_text(profile)))?,
        None => change_shelf(app, |all| shelve(all, profile))?,
    };
    remember(what, &profile.details().name, spot);
    Ok(())
}

fn write(app: &AppHandle, id: &str, slot: usize, profile: Option<&Profile>) -> Result<Spot, String> {
    if slot > 2 {
        return Err(gone());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let before = with_controller(app, id, |wire, copied| replace(wire, slot, profile, |wire, all| save_copy(&dir, wire, all, copied)))?;
    Ok(Spot::Slot { id: id.into(), slot, before, after: profile.cloned() })
}

async fn away<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pad_profiles(app: AppHandle, id: String) -> Result<All, String> {
    away(move || {
        let read = talk(&app, &id, |wire, _| {
            if !is_ours(wire)? {
                return Ok(None);
            }
            let (settings, in_use) = open(wire)?;
            let slots = (0..3).map(|s| Profile::from_settings(&settings, s).map(|p| p.details())).collect();
            Ok(Some(InController { in_use: Some(in_use).filter(|n| *n < 3), slots }))
        });
        let controller = read.unwrap_or_else(|e| {
            log::write(&format!("8BitDo profiles: {e}"));
            None
        });
        let kept = shelf(&app).into_iter().map(|(id, p)| Kept { id, details: p.details() }).collect();
        let undo = lock(&PAST).last().filter(|(_, spot)| !matches!(spot, Spot::Slot { id: other, .. } if *other != id)).map(|(undo, _)| undo.clone());
        Ok(All { controller: controller.flatten(), kept, undo })
    })
    .await
}

/// Asked often, because the controller's own button changes it.
#[tauri::command]
pub async fn pad_profile_in_use(app: AppHandle, id: String) -> Result<Option<u16>, String> {
    away(move || {
        let now = talk(&app, &id, |wire, _| if is_ours(wire)? { choose_settings(wire) } else { Ok(None) })?;
        now.flatten().map(|n| Some(n).filter(|n| *n < 3)).ok_or_else(|| "no answer".into())
    })
    .await
}

#[tauri::command]
pub async fn create_pad_profile(app: AppHandle, id: String, to: Option<Place>, name: String) -> Result<(), String> {
    away(move || {
        if !good_name(&name) {
            return Err("a name that can't be used".into());
        }
        save(&app, &id, to.as_ref(), &Profile::new(name.trim()), What::Create)
    })
    .await
}

#[tauri::command]
pub async fn change_pad_profile(app: AppHandle, id: String, at: Place, details: Details, macros: Option<[Option<Macro>; 4]>) -> Result<(), String> {
    away(move || {
        if !details.sensible() {
            return Err("settings that can't be used".into());
        }
        let mut profile = load(&app, &id, &at)?;
        profile.change(&details);
        if macros.is_some_and(|new| !profile.change_macros(&new)) {
            return Err("a macro that can't be used".into());
        }
        save(&app, &id, Some(&at), &profile, What::Change)
    })
    .await
}

#[tauri::command]
pub async fn copy_pad_profile(app: AppHandle, id: String, from: Place, to: Option<Place>) -> Result<(), String> {
    away(move || save(&app, &id, to.as_ref(), &load(&app, &id, &from)?, What::Copy)).await
}

#[tauri::command]
pub async fn delete_pad_profile(app: AppHandle, id: String, at: Place) -> Result<(), String> {
    away(move || {
        let (spot, name) = match at {
            Place::Slot(slot) => {
                let spot = write(&app, &id, slot, None)?;
                let Spot::Slot { before: Some(before), .. } = &spot else { return Ok(()) };
                let name = before.details().name;
                (spot, name)
            }
            Place::Kept(kept) => {
                let name = load(&app, &id, &Place::Kept(kept.clone()))?.details().name;
                (change_shelf(&app, |all| all.retain(|s| s.id != kept))?, name)
            }
        };
        remember(What::Delete, &name, spot);
        Ok(())
    })
    .await
}

/// The macros of a profile. Reading them takes a moment, so it's only done to change them.
#[tauri::command]
pub async fn pad_macros(app: AppHandle, id: String, at: Place) -> Result<[Option<Macro>; 4], String> {
    away(move || {
        let profile = load(&app, &id, &at)?;
        Ok(std::array::from_fn(|m| profile.read_macro(m)))
    })
    .await
}

/// Undoes the last change, if that's still the one the page showed.
#[tauri::command]
pub async fn undo_pad_profile(app: AppHandle, number: u64) -> Result<(), String> {
    away(move || {
        let too_late = || {
            t!(
                "This can't be undone anymore, because something changed since then.",
                "Não dá mais para desfazer, porque algo mudou desde então.",
                "Ya no se puede deshacer, porque algo cambió desde entonces."
            )
        };
        let (undo, spot) = lock(&PAST).pop_if(|p| p.0.number == number).ok_or_else(too_late)?;
        // The controller may only be off. Then it can be tried again.
        let keep = |e: String, spot: Spot| {
            lock(&PAST).push((undo, spot));
            Err(e)
        };
        match &spot {
            Spot::Shelf { before, after } => {
                let store = app.state::<Mutex<Store>>();
                let mut store = lock(&store);
                if store.shelf.profiles != *after {
                    return Err(too_late());
                }
                store.change_shelf(|all| all.clone_from(before)).or_else(|e| keep(e, spot))
            }
            Spot::Slot { id, slot, before, after } => {
                let now = match with_controller(&app, id, |wire, _| take(wire, *slot)) {
                    Ok(now) => now,
                    Err(e) => return keep(e, spot),
                };
                let back = undone(before.as_ref(), after.as_ref(), now.as_ref()).ok_or_else(too_late)?;
                write(&app, id, *slot, back.as_ref()).map(|_| ()).or_else(|e| keep(e, spot))
            }
        }
    })
    .await
}

/// How the controller was before Fettle changed it.
#[derive(Serialize)]
pub struct PastCopy {
    /// Milliseconds since 1970.
    at: u64,
    slots: Vec<Option<Details>>,
}

const COPIES_SHOWN: usize = 20;

/// Newest first.
#[tauri::command]
pub async fn pad_copies(app: AppHandle) -> Result<Vec<PastCopy>, String> {
    away(move || {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let files = fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten();
        let mut all: Vec<u64> = files
            .filter_map(|f| f.file_name().to_str()?.strip_prefix("8bitdo-before-")?.strip_suffix(".bin")?.parse().ok())
            .collect();
        all.sort_unstable_by(|a, b| b.cmp(a));
        let read = |at: u64| {
            let copy = fs::read(dir.join(copy_name(at))).ok()?;
            Some(PastCopy { at, slots: (0..3).map(|s| from_copy(&copy, s).map(|p| p.details())).collect() })
        };
        Ok(all.into_iter().filter_map(read).filter(|c| c.slots.iter().any(Option::is_some)).take(COPIES_SHOWN).collect())
    })
    .await
}

/// Adds a profile from a copy to the ones on this PC, so nothing is replaced.
#[tauri::command]
pub async fn bring_back_pad_profile(app: AppHandle, at: u64, slot: usize) -> Result<(), String> {
    away(move || {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let copy = fs::read(dir.join(copy_name(at))).map_err(|_| gone())?;
        let profile = if slot < 3 { from_copy(&copy, slot) } else { None };
        save(&app, "", None, &profile.ok_or_else(gone)?, What::Add)
    })
    .await
}

/// Ask where to put it. `false`: the user changed their mind.
#[tauri::command]
pub async fn export_pad_profile(window: WebviewWindow, id: String, from: Place) -> Result<bool, String> {
    away(move || {
        let profile = load(window.app_handle(), &id, &from)?;
        let name: String = profile.details().name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '-' } else { c }).collect();
        let dialog = window.dialog().file().set_parent(&window).set_file_name(format!("{name}.ini")).add_filter("8BitDo", &["ini"]);
        let Some(path) = dialog.blocking_save_file() else { return Ok(false) };
        let written = path.into_path().map_err(|e| e.to_string()).and_then(|p| fs::write(p, &profile.0).map_err(|e| e.to_string()));
        written.map(|()| true).map_err(|e| {
            log::write(&format!("couldn't export a profile: {e}"));
            t!(
                "The profile couldn't be saved there. Try another folder.",
                "Não foi possível salvar o perfil ali. Tente outra pasta.",
                "No se pudo guardar el perfil ahí. Prueba otra carpeta."
            )
        })
    })
    .await
}

/// Adds profile files to the ones on this PC, and says how many. `None`: the user changed their mind.
#[tauri::command]
pub async fn import_pad_profile(window: WebviewWindow) -> Result<Option<usize>, String> {
    away(move || {
        let dialog = window.dialog().file().set_parent(&window).add_filter("8BitDo", &["ini"]);
        let Some(paths) = dialog.blocking_pick_files() else { return Ok(None) };
        let mut found = Vec::new();
        for path in paths {
            let bytes = path.into_path().map_err(|e| e.to_string()).and_then(|p| {
                // Nothing that's much larger is a profile.
                let small = fs::metadata(&p).map_err(|e| e.to_string())?.len() == FILE as u64;
                if small { fs::read(p).map_err(|e| e.to_string()) } else { Err("another length".into()) }
            });
            let profile = bytes.and_then(|b| Profile::from_file(&b).ok_or_else(|| "another kind of file".into())).map_err(|e| {
                log::write(&format!("couldn't import a profile: {e}"));
                t!(
                    "One of the files isn't a Windows profile of an Ultimate 2 Bluetooth, or it's damaged. Nothing was added.",
                    "Um dos arquivos não é um perfil de Windows do Ultimate 2 Bluetooth, ou está danificado. Nada foi adicionado.",
                    "Uno de los archivos no es un perfil de Windows del Ultimate 2 Bluetooth, o está dañado. No se añadió nada."
                )
            })?;
            found.push(profile);
        }
        if let Some(first) = found.first() {
            let spot = change_shelf(window.app_handle(), |all| found.iter().for_each(|p| shelve(all, p)))?;
            remember(What::Add, &first.details().name, spot);
        }
        Ok(Some(found.len()))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ultimate::{CHOOSE, WRITE, tests::Pretend};

    fn pad() -> Pretend {
        let mut pad = Pretend::new(0x6011);
        pad.settings[0x12] = 1;
        put(&mut pad, 0, Some(&full("One")), [true; 4], |_, _| Ok(())).unwrap();
        pad
    }

    /// With something in every part, and two macros.
    fn full(name: &str) -> Profile {
        let mut p = Profile::new(name);
        for (i, part) in PARTS.into_iter().enumerate().skip(6) {
            p.part_mut(part)[4..].fill(0x40 + i as u8);
        }
        for (m, steps) in [(0, 0u16), (1, 3), (2, 200), (3, 0)] {
            let at = 8 + 52 * m;
            let part = p.part_mut(MACROS);
            part[..4].copy_from_slice(&IN_USE);
            part[at + 34..at + 36].copy_from_slice(&steps.to_le_bytes());
            part[at + 40..at + 44].copy_from_slice(&if steps > 0 { [0, 0x10, 0, 0] } else { [0; 4] });
            let data: Vec<u8> = (0..usize::from(steps) * STEP).map(|i| (i % 251) as u8).collect();
            p.set_steps(m, &data);
        }
        p
    }

    #[test]
    fn a_profile_survives_the_trip_through_the_controller() {
        for slot in 0..3 {
            let mut pad = pad();
            let before = pad.settings.clone();
            let mut copy = vec![];
            let steps = pad.steps.clone();
            put(&mut pad, slot, Some(&full("Two")), [true; 4], |_, c| { copy = c.to_vec(); Ok(()) }).unwrap();
            assert_eq!(copy, before);
            assert_eq!(take(&mut pad, slot).unwrap().unwrap(), full("Two"));
            let mine = |b: usize| (4 * slot..4 * slot + 4).contains(&b) || PARTS.iter().any(|p| (p.1 + p.2 * slot..p.1 + p.2 * (slot + 1)).contains(&b));
            assert!((0..SIZE).all(|b| mine(b) || pad.settings[b] == before[b]), "nothing else changes");
            let room = slot * 4 * MACRO_ROOM..(slot + 1) * 4 * MACRO_ROOM;
            assert!((0..steps.len()).all(|b| room.contains(&b) || pad.steps[b] == steps[b]));
        }
    }

    #[test]
    fn parts_fill_the_settings_without_overlap() {
        let mut seen = [false; SIZE];
        let all = PARTS.iter().flat_map(|p| p.1..p.1 + 3 * p.2).chain(0..0x14);
        for b in all {
            assert!(!std::mem::replace(&mut seen[b], true), "{b:#x} twice");
        }
        assert!(seen.iter().all(|s| *s));
        assert_eq!((MACROS.0 + MACROS.2, STEPS + 4 * STEPS_LEN, OWN.0 + OWN.2), (STEPS, VIBRATION_RANGE.0, FILE));
    }

    #[test]
    fn deleting_empties_only_that_place() {
        let mut pad = pad();
        put(&mut pad, 1, Some(&full("Two")), [true; 4], |_, _| Ok(())).unwrap();
        put(&mut pad, 0, None, [false; 4], |_, _| Ok(())).unwrap();
        assert_eq!(take(&mut pad, 0), Ok(None));
        assert_eq!(take(&mut pad, 1), Ok(Some(full("Two"))));
        assert_eq!(pad.settings[0x12], 1, "the one in use stays the same");
    }

    #[test]
    fn a_change_writes_only_what_changed() {
        let mut pad = pad();
        let mut p = take(&mut pad, 0).unwrap().unwrap();
        let mut new = p.details();
        new.sticks[1] = [5, 120];
        new.vibration = [40, 0];
        new.switches = 0x110;
        new.buttons[18] = 0x2000;
        new.name = "Çor 2".into();
        let before = pad.settings.clone();
        p.change(&new);
        assert_eq!(p.details(), new);
        pad.stubborn = false;
        put(&mut pad, 0, Some(&p), [false; 4], |_, _| Ok(())).unwrap();
        let written = take(&mut pad, 0).unwrap().unwrap();
        assert_eq!((written.details(), &written), (new, &p));
        for part in [TRIGGERS, OLD_MACROS, MACROS, VIBRATION_RANGE, MOTION, TRACING, FIRE, OWN] {
            assert_eq!(pad.settings[part.1..part.1 + part.2], before[part.1..part.1 + part.2]);
        }
        let writes = (pad.count(WRITE), pad.count(KEEP), pad.count(ERASE_STEPS));
        put(&mut pad, 0, Some(&p), [false; 4], |_, _| Ok(())).unwrap();
        assert_eq!((pad.count(WRITE), pad.count(KEEP), pad.count(ERASE_STEPS)), writes, "the same again writes nothing");
    }

    fn jump(button: usize) -> Macro {
        let steps = vec![[50, 0x2000, 0, 0x7f7f, 0x007f], [30, 0x4000, 0, 0x7f7f, 0x7f7f], [0, 0, 0, 0x7f7f, 0x7f7f]];
        Macro { name: "Jump é".into(), button: Some(button), repeats: 2, pause: 30, steps }
    }

    #[test]
    fn macros_are_written_as_8bitdo_does() {
        let mut p = Profile::new("A");
        let mut d = p.details();
        d.buttons[19] = 0x2000;
        p.change(&d);
        let new = [None, Some(jump(19)), None, None];
        assert!(p.change_macros(&new));
        assert_eq!(p.details().buttons[19], 0, "the button only starts the macro");
        let part = p.part(MACROS);
        assert_eq!(part[..8], [IN_USE[0], IN_USE[1], IN_USE[2], IN_USE[3], 4, 0, 0, 0]);
        assert_eq!(part[60..64], [0, b'J', 0, b'u']);
        assert_eq!(part[92..112], [3, 0, 3, 0, 0, 0x10, 0, 0, 0, 0, 0, 2, 2, 0, 0, 0, 30, 0, 0, 0]);
        assert_eq!(p.steps(1)[..10], [50, 0, 0, 0x20, 0, 0, 0x7f, 0x7f, 0x7f, 0]);

        let mut pad = pad();
        pad.heard.clear();
        replace(&mut pad, 1, Some(&p), |_, _| Ok(())).unwrap();
        let last = |c| pad.heard.iter().rposition(|h| *h == c).unwrap();
        assert!(last(WRITE) < last(CHOOSE) && last(CHOOSE) < last(ERASE_STEPS), "settings, load them, steps");
        let back = take(&mut pad, 1).unwrap().unwrap();
        assert_eq!((std::array::from_fn(|m| back.read_macro(m)), &back), (new, &p));
        assert!(Profile::from_file(&back.0).is_some());
        assert!(!pad.quiet, "what's pressed comes through again");

        let mut bad = self::pad();
        bad.stubborn = true;
        assert!(replace(&mut bad, 1, Some(&p), |_, _| Ok(())).is_err());
        assert!(!bad.quiet, "also when it fails");
        let mut gone = self::pad();
        gone.deaf_to_steps = true;
        let before = gone.settings.clone();
        assert!(replace(&mut gone, 1, Some(&p), |_, _| Ok(())).unwrap_err().contains("0x103"));
        assert!(!gone.quiet, "also without an answer");
        assert!(gone.settings == before, "no macro without its steps");

        let erased = pad.count(ERASE_STEPS);
        let mut two = p.clone();
        assert!(two.change_macros(&[Some(jump(0)), Some(Macro { repeats: FOREVER, ..jump(19) }), None, None]));
        assert_eq!(replace(&mut pad, 1, Some(&two), |_, _| Ok(())), Ok(Some(p)));
        assert_eq!(pad.count(ERASE_STEPS), erased + 1, "steps that are there already aren't written again");
        assert_eq!(take(&mut pad, 1), Ok(Some(two.clone())));

        assert!(two.change_macros(&[const { None }; 4]));
        assert_eq!((two.details().macros, two.count(1)), (0, 0));
    }

    #[test]
    fn refuses_macros_that_make_no_sense() {
        let no = |m: Macro| assert!(!Profile::new("A").change_macros(&[Some(m), None, None, None]));
        no(Macro { button: None, ..jump(0) });
        no(jump(11));
        no(jump(22));
        no(Macro { repeats: 0, ..jump(0) });
        no(Macro { steps: vec![], ..jump(0) });
        no(Macro { steps: vec![[0, 0x2000, 0, 0x7f7f, 0x7f7f]], ..jump(0) });
        no(Macro { steps: vec![[1; 5]; 201], ..jump(0) });
        no(Macro { name: " ".into(), ..jump(0) });
        assert!(!Profile::new("A").change_macros(&[Some(jump(0)), None, Some(jump(0)), None]), "two on one button");
    }

    #[test]
    fn undo_puts_back_what_was_there() {
        let mut pad = pad();
        let after = Profile::new("Two");
        let before = replace(&mut pad, 0, Some(&after), |_, _| Ok(())).unwrap();
        assert_eq!(before, Some(full("One")));
        let back = undone(before.as_ref(), Some(&after), take(&mut pad, 0).unwrap().as_ref()).unwrap();
        replace(&mut pad, 0, back.as_ref(), |_, _| Ok(())).unwrap();
        assert_eq!(take(&mut pad, 0), Ok(Some(full("One"))));

        let deleted = replace(&mut pad, 0, None, |_, _| Ok(())).unwrap();
        assert_eq!(undone(deleted.as_ref(), None, None), Some(Some(full("One"))));
        assert_eq!(undone(deleted.as_ref(), None, Some(&after)), None, "another one is there now");
        assert_eq!(undone(None, Some(&after), Some(&full("Two"))), None);

        let mut colored = after.clone();
        colored.part_mut(FIRE)[5] = 99;
        let back = undone(deleted.as_ref(), Some(&after), Some(&colored)).unwrap().unwrap();
        assert_eq!((back.part(FIRE), back.part(OWN)), (colored.part(FIRE), full("One").part(OWN)), "new colors stay");
    }

    #[test]
    fn profiles_come_back_from_a_copy() {
        let mut pad = pad();
        let mut two = Profile::new("Two");
        assert!(two.change_macros(&[None, None, None, Some(jump(4))]));
        let mut copy = vec![];
        put(&mut pad, 2, Some(&two), [true; 4], |_, _| Ok(())).unwrap();
        put(&mut pad, 0, None, [false; 4], |wire, all| whole_copy(wire, all).map(|c| copy = c)).unwrap();
        assert_eq!((from_copy(&copy, 0), from_copy(&copy, 1), from_copy(&copy, 2)), (Some(full("One")), None, Some(two)));
        let old = from_copy(&copy[..SIZE], 2).unwrap().details();
        assert_eq!((old.name.as_str(), old.macros), ("Two", 0), "the first copies have no steps");
        assert_eq!(from_copy(&copy[..9], 0), None);
    }

    #[test]
    fn other_switches_stay() {
        let mut p = Profile::new("A");
        p.part_mut(SWITCHES)[4..].copy_from_slice(&0x8001u32.to_le_bytes());
        let mut d = p.details();
        assert_eq!(d.switches, 1);
        d.switches = 0x80;
        p.change(&d);
        assert_eq!(number(&p.part(SWITCHES)[4..]), 0x8080);
    }

    #[test]
    fn says_so_when_it_did_not_work() {
        let mut pad = pad();
        let writes = pad.count(WRITE);
        assert!(put(&mut pad, 1, Some(&full("Two")), [true; 4], |_, _| Err("disk full".into())).is_err());
        assert_eq!(pad.count(WRITE), writes);
        pad.stubborn = true;
        assert!(put(&mut pad, 1, Some(&Profile::new("Two")), [false; 4], |_, _| Ok(())).is_err());
        assert!(put(&mut Pretend::new(0x6012), 1, None, [false; 4], |_, _| Ok(())).is_err(), "another model");
    }

    #[test]
    fn files_are_checked() {
        let good = Profile::new("A");
        assert_eq!(from_text(&to_text(&good)), Some(good.clone()));
        assert!(good.details().sensible());
        assert!(Profile::from_file(&full("B").0).is_some());
        assert!(Profile::from_file(&[]).is_none() && Profile::from_file(&good.0[1..]).is_none() && from_text("xyz").is_none());
        for (at, value) in [(0, 0), (STICKS.0 + 4, 200), (BUTTONS.0 + 4, 3), (TRIGGERS.0, 7), (NAME.0 + 1, 0), (STEPS + 1, 9)] {
            let mut bad = good.0.clone();
            bad[at] = value;
            assert!(Profile::from_file(&bad).is_none(), "{at:#x}");
        }
    }

    #[test]
    fn names() {
        assert!(good_name("1234567890123456") && good_name("Corrida é 2"));
        assert!(!good_name("12345678901234567") && !good_name("  ") && !good_name("a\nb"));
        assert_eq!(Profile::new("1234567890123456").details().name, "1234567890123456");
    }

    /// Compares with files that 8BitDo's program made: `PROFILES=<folder> cargo test real_files -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_files() {
        for file in fs::read_dir(std::env::var("PROFILES").unwrap()).unwrap().flatten() {
            let bytes = fs::read(file.path()).unwrap();
            let p = Profile::from_file(&bytes);
            println!("{:?}: {:#?}", file.file_name(), p.as_ref().map(Profile::details));
            if let Some(p) = p {
                let new = Profile::new(&p.details().name);
                println!("differs from a new one at {:x?}", (0..FILE).filter(|b| p.0[*b] != new.0[*b]).collect::<Vec<_>>());
            }
        }
    }

    /// Says what a real one has, without changing it: `cargo test real_profiles -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_profiles() {
        let Some(info) = crate::ultimate::find() else { return println!("no Ultimate 2 that can be asked") };
        let wire = &mut HidWire::open(&info).unwrap();
        println!("in use: {:?}", open(wire).map(|(_, n)| n));
        for slot in 0..3 {
            println!("{:?}", take(wire, slot).map(|p| p.map(|p| (p.details(), Profile::from_file(&p.0).is_some()))));
            for m in 0..4 {
                println!("  steps of macro {m}: {:02x?}", read_steps(wire, slot, m, 5));
            }
        }
    }
}
