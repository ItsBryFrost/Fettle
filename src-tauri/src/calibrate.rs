//! Centering the sticks of a DualShock 4 or DualSense, the only place in Fettle that changes a controller.
//!
//! The controller keeps its settings twice: in permanent memory, and in a working copy that it uses.
//! Normally changes only reach the working copy and are gone after a restart. That's the trial. Saving
//! lets the working copy through to the permanent one. A DualSense also takes chosen numbers, so its
//! original can be put back later. No such way is known for a DualShock 4: there only a trial can be undone.
//!
//! The commands were worked out by the_al and the dualshock-tools project (MIT):
//! <https://blog.the.al/2023/04/22/ds4-reverse-engineering-part-5.html>
//! <https://github.com/dualshock-tools/dualshock-tools.github.io>

use crate::hid::{self, HidInfo};
use std::time::{Duration, Instant};

#[derive(Debug, PartialEq)]
pub enum Error {
    /// The controller didn't take or answer a message.
    Lost(String),
    /// It answered, but not like one that can be calibrated. Often a copy.
    Refused(String),
    /// A DualSense whose own software is too old to be calibrated reliably.
    Old,
    /// It was asked to restart and didn't, or didn't come back.
    NoRestart,
    /// The original couldn't be saved on the PC, so nothing was started.
    NotRecorded(String),
    /// It was told to save, and then something went wrong. The change may be permanent.
    Unproven(String),
}
type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Model {
    Ds4,
    /// Not the Edge, whose sticks are separate parts with their own memory.
    DualSense,
}

/// A way to talk to one controller. The tests have a pretend one.
pub trait Link {
    fn model(&self) -> Model;
    /// `message[0]` is the report number.
    fn set(&mut self, message: &[u8]) -> Result<()>;
    /// The answer starts with the report number too.
    fn get(&mut self, report: u8) -> Result<Vec<u8>>;
    fn pause(&mut self, ms: u64);
    /// Restart the controller and wait until it's back. Only `Ok` if it was really gone in between.
    fn restart(&mut self) -> Result<()>;
}

/// Where the stick and trigger calibration is in a DualShock 4. The same memory holds Bluetooth keys elsewhere, so
/// nothing outside this part is ever read.
const CALIBRATION: std::ops::Range<u16> = 0x100..0x140;
/// 1: changes are only a trial. 0: changes are permanent.
const TRIAL_FLAG: u16 = 12;
pub const SAMPLES: u32 = 4;

/// The calibration part of the memory, as text.
pub type Memory = String;

/// Read two bytes of memory. The first number has to be 0xff: others change things.
fn read_word(link: &mut dyn Link, at: u16) -> Result<[u8; 2]> {
    assert!(at == TRIAL_FLAG || (CALIBRATION.contains(&at) && at % 2 == 0));
    let [high, low] = at.to_be_bytes();
    link.set(&[0x08, 0xff, high, low])?;
    let answer = link.get(0x11)?;
    match answer.get(..3) {
        Some([0x11, a, b]) => Ok([*a, *b]),
        _ => Err(Error::Refused("memory read".into())),
    }
}

/// Ask a DualSense something. Its answers repeat the question and say whether it worked.
fn ask(link: &mut dyn Link, question: [u8; 2]) -> Result<Vec<u8>> {
    const CENTERS_AND_RANGES: [u8; 2] = [12, 2];
    const TRIAL_MODE: [u8; 2] = [3, 3];
    assert!(question == CENTERS_AND_RANGES || question == TRIAL_MODE, "other numbers change things");
    link.set(&[0x80, question[0], question[1]])?;
    link.pause(100);
    let answer = link.get(0x81)?;
    match answer.get(..4) {
        // Some repeat the second number as a 4.
        Some([0x81, a, b, 2]) if *a == question[0] && (*b == question[1] || (question == CENTERS_AND_RANGES && *b == 4)) => {
            Ok(answer[4..].to_vec())
        }
        other => Err(Error::Refused(format!("question {question:?}: {other:02x?}"))),
    }
}

/// How many bytes a DualSense needs for the ends and the center of each stick: twelve numbers.
const STICKS: usize = 24;

fn read_once(link: &mut dyn Link) -> Result<Vec<u8>> {
    if link.model() == Model::DualSense {
        let answer = ask(link, [12, 2])?;
        return answer.get(..STICKS).map(<[u8]>::to_vec).ok_or_else(|| Error::Refused("short answer".into()));
    }
    let mut bytes = Vec::new();
    for at in CALIBRATION.step_by(2) {
        bytes.extend(read_word(link, at)?);
    }
    Ok(bytes)
}

/// Read twice: another program asking something at the same moment could mix up the answers.
pub fn read_memory(link: &mut dyn Link) -> Result<Memory> {
    for _ in 0..3 {
        let first = read_once(link)?;
        if first == read_once(link)? {
            // Copies tend to answer the same thing to every question.
            if first.chunks(2).all(|w| w == &first[..2]) {
                return Err(Error::Refused("empty memory".into()));
            }
            return Ok(first.iter().map(|b| format!("{b:02x}")).collect());
        }
    }
    Err(Error::Refused("memory keeps changing".into()))
}

/// Is it one that can be calibrated? Only asks questions.
pub fn check(link: &mut dyn Link) -> Result<Memory> {
    let number = if link.model() == Model::Ds4 { 0xa3 } else { 0x20 };
    let info = link.get(number)?;
    // The firmware's build date, like "Sep 21 2018".
    let date = info.get(1..12).filter(|d| info[0] == number && d.iter().all(|b| (0x20..0x7f).contains(b)));
    let date = date.ok_or_else(|| Error::Refused("firmware information".into()))?;
    match link.model() {
        Model::Ds4 => drop(link.get(0x81).map_err(|_| Error::Refused("address report".into()))?),
        Model::DualSense => {
            let year = std::str::from_utf8(&date[7..]).ok().and_then(|y| y.parse::<u64>().ok());
            match year {
                Some(2020 | 2021) => return Err(Error::Old),
                // One kind of copy says it was made in 2034.
                Some(y) if (2022..=this_year()).contains(&y) => {}
                _ => return Err(Error::Refused(format!("firmware from {year:?}"))),
            }
        }
    }
    trial_mode(link)?;
    read_memory(link)
}

/// One more than it really is, so that a PC with a slow clock on New Year's Eve doesn't refuse anyone.
fn this_year() -> u64 {
    let seconds = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    // A PC that lost its date altogether counts from when this was written.
    (1970 + seconds / 31_556_952).max(2026) + 1
}

/// Whether changes are only a trial right now.
fn trial_mode(link: &mut dyn Link) -> Result<bool> {
    let flag = match link.model() {
        Model::Ds4 => read_word(link, TRIAL_FLAG)?[0],
        Model::DualSense => *ask(link, [3, 3])?.first().ok_or_else(|| Error::Refused("short answer".into()))?,
    };
    match flag {
        1 => Ok(true),
        0 => Ok(false),
        other => Err(Error::Refused(format!("trial flag {other}"))),
    }
}

fn protect(link: &mut dyn Link) -> Result<()> {
    for _ in 0..3 {
        // Checked by reading it back, so a failed message only means another try.
        let sent = match link.model() {
            Model::Ds4 => link.set(&[0xa0, 10, 1, 0]),
            Model::DualSense => link.set(&[0x80, 3, 1]).and_then(|()| link.get(0x81).map(drop)),
        };
        link.pause(100);
        if sent.is_ok() && trial_mode(link) == Ok(true) {
            return Ok(());
        }
    }
    Err(Error::Refused("trial mode".into()))
}

const START: u8 = 1;
const STOP: u8 = 2;
const MEASURE: u8 = 3;

/// One step of centering the sticks, and the two answers that prove it worked.
fn center(link: &mut dyn Link, action: u8) -> Result<()> {
    if link.model() == Model::DualSense {
        link.set(&[0x82, action, 1, 1])?;
        link.pause(200);
        let state = link.get(0x83)?;
        let want = if action == STOP { 2 } else { 1 };
        return if state.get(..4) == Some(&[0x83, 1, 1, want]) {
            Ok(())
        } else {
            Err(Error::Refused(format!("calibration step {action}: {:02x?}", state.get(..4))))
        };
    }
    link.set(&[0x90, action, 1, 1])?;
    link.pause(200);
    let (state, result) = (link.get(0x91)?, link.get(0x92)?);
    let (want_state, want_result) = if action == STOP { (2, 1) } else { (1, 0xff) };
    if state.get(..4) == Some(&[0x91, 1, 1, want_state]) && result.get(..4) == Some(&[0x92, 1, 1, want_result]) {
        Ok(())
    } else {
        Err(Error::Refused(format!("calibration step {action}: {:02x?} {:02x?}", state.get(..4), result.get(..4))))
    }
}

/// Begin a trial. `record` has to have the original safely on the PC before anything is changed.
pub fn begin(link: &mut dyn Link, record: impl FnOnce(&Memory) -> std::result::Result<(), String>) -> Result<()> {
    let original = check(link)?;
    record(&original).map_err(Error::NotRecorded)?;
    if !trial_mode(link)? {
        protect(link)?;
    }
    center(link, START)
}

/// The sticks are lying still in the middle now.
pub fn sample(link: &mut dyn Link) -> Result<()> {
    center(link, MEASURE)
}

/// Use the new center, as a trial. Returns the memory with it.
pub fn finish(link: &mut dyn Link) -> Result<Memory> {
    if !trial_mode(link)? {
        return Err(Error::Refused("left trial mode".into()));
    }
    center(link, STOP)?;
    read_memory(link)
}

/// The twelve numbers of a DualSense from a record on the PC: four ends, the four across from them, then
/// the centers. `None` if they can't be right, for example because someone edited the file.
fn sticks_from(memory: &Memory) -> Option<[u8; STICKS]> {
    if memory.len() != 2 * STICKS || !memory.is_ascii() {
        return None;
    }
    let mut bytes = [0; STICKS];
    for (i, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&memory[2 * i..2 * i + 2], 16).ok()?;
    }
    let number = |i: usize| u16::from_le_bytes([bytes[2 * i], bytes[2 * i + 1]]);
    (0..4)
        .all(|i| {
            let (a, b, center) = (number(i), number(i + 4), number(i + 8));
            a.min(b) < center && center < a.max(b)
        })
        .then_some(bytes)
}

/// Can these numbers be put back into this controller?
pub fn restorable(model: Model, memory: &Memory) -> bool {
    model == Model::DualSense && sticks_from(memory).is_some()
}

/// Put recorded numbers into a DualSense, as a trial. `record` gets what's in it now, which is what going
/// back returns to.
pub fn restore(
    link: &mut dyn Link,
    wanted: &Memory,
    record: impl FnOnce(&Memory) -> std::result::Result<(), String>,
) -> Result<()> {
    if link.model() != Model::DualSense {
        return Err(Error::Refused("this model can't take chosen numbers".into()));
    }
    let bytes = sticks_from(wanted).ok_or_else(|| Error::Refused("the recorded numbers can't be right".into()))?;
    let now = check(link)?;
    record(&now).map_err(Error::NotRecorded)?;
    if !trial_mode(link)? {
        protect(link)?;
    }
    link.set(&[&[0x80, 12, 1], &bytes[..]].concat())?;
    link.pause(100);
    if read_memory(link)? == *wanted { Ok(()) } else { Err(Error::Refused("it didn't take the numbers".into())) }
}

/// Make the trial permanent, then restart to prove that it stayed. `trial` is what's being saved.
/// `Ok(false)`: the restart couldn't be made, so it's saved as far as can be seen.
pub fn keep(link: &mut dyn Link, trial: &Memory, committed: impl FnOnce()) -> Result<bool> {
    if read_memory(link)? != *trial {
        return Err(Error::Refused("the trial is gone".into()));
    }
    // From here it may be permanent, whatever goes wrong next.
    committed();
    let opened = match link.model() {
        Model::Ds4 => link.set(&[0xa0, 10, 2, 0x3e, 0x71, 0x7f, 0x89]),
        Model::DualSense => link.set(&[0x80, 3, 2, 101, 50, 64, 12]).and_then(|()| link.get(0x81).map(drop)),
    };
    link.pause(200);
    // Protect it again even if that failed: it may have arrived.
    let protected = protect(link);
    let proven = opened.and(protected).and_then(|()| link.restart()).and_then(|()| read_memory(link));
    match proven {
        Ok(now) if now == *trial => Ok(true),
        Ok(_) => Err(Error::Unproven("the saved calibration didn't stay".into())),
        Err(Error::NoRestart) => Ok(false),
        Err(e) => Err(Error::Unproven(format!("{e:?}"))),
    }
}

/// Drop the trial by restarting. `Ok(false)`: the controller came back, but kept the trial.
pub fn go_back(link: &mut dyn Link, original: &Memory) -> Result<bool> {
    link.restart()?;
    Ok(read_memory(link)? == *original)
}

// ---------- The real thing ----------

pub struct Usb {
    model: Model,
    info: HidInfo,
    address: u64,
    handle: Option<hid::Handle>,
}

impl Usb {
    pub fn open(info: HidInfo, model: Model) -> Result<Self> {
        assert!(!info.bluetooth, "calibration is for controllers on a cable");
        let address = hid::sony_address(&info, address_report(model)).ok_or_else(|| Error::Refused("no address".into()))?;
        let handle = hid::open_for_features(&info).map_err(|e| Error::Lost(e.message()))?;
        Ok(Self { model, info, address, handle: Some(handle) })
    }

    fn handle(&self) -> Result<&hid::Handle> {
        self.handle.as_ref().ok_or_else(|| Error::Lost("not connected".into()))
    }

    /// Ask for a restart without waiting, for when Fettle itself is closing.
    pub fn restart_and_leave(&mut self) {
        let _ = match self.model {
            Model::Ds4 => self.set(&[0xa0, 4, 1, 0]),
            Model::DualSense => self.set(&[0x80, 1, 1]),
        };
    }
}

fn address_report(model: Model) -> u8 {
    if model == Model::Ds4 { 0x12 } else { 0x09 }
}

impl Link for Usb {
    fn model(&self) -> Model {
        self.model
    }

    fn set(&mut self, message: &[u8]) -> Result<()> {
        hid::set_feature(self.handle()?, self.info.feature_len, message).map_err(Error::Lost)
    }

    fn get(&mut self, report: u8) -> Result<Vec<u8>> {
        hid::get_feature(self.handle()?, self.info.feature_len, report).map_err(Error::Lost)
    }

    fn pause(&mut self, ms: u64) {
        std::thread::sleep(Duration::from_millis(ms));
    }

    fn restart(&mut self) -> Result<()> {
        let here = |path: &str| hid::paths().iter().any(|p| p == path);
        if !here(&self.info.path) {
            // Unplugged isn't restarted: the battery keeps it on.
            return Err(Error::Lost("unplugged".into()));
        }
        // It's gone before it can answer, so an error here is normal. Leaving the list is what counts.
        self.restart_and_leave();
        self.handle = None;
        let wait = |limit: u64, done: &mut dyn FnMut() -> bool| {
            let start = Instant::now();
            while start.elapsed() < Duration::from_secs(limit) {
                if done() {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            false
        };
        if !wait(5, &mut || !here(&self.info.path)) {
            self.handle = hid::open_for_features(&self.info).ok();
            return Err(Error::NoRestart);
        }
        let back = wait(15, &mut || {
            here(&self.info.path)
                && hid::sony_address(&self.info, address_report(self.model)) == Some(self.address)
                && hid::open_for_features(&self.info).map(|h| self.handle = Some(h)).is_ok()
        });
        if back { Ok(()) } else { Err(Error::Lost("didn't come back".into())) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOTH: [Model; 2] = [Model::Ds4, Model::DualSense];

    /// A controller that only exists here, with the ways real ones are known to misbehave.
    struct Pretend {
        model: Model,
        date: &'static [u8; 11],
        /// What a DualSense says next.
        answer: Vec<u8>,
        working: Vec<u8>,
        permanent: Vec<u8>,
        at: usize,
        state: [u8; 3],
        result: [u8; 3],
        samples: u32,
        sent: Vec<Vec<u8>>,
        restarts: u32,
        /// Keeps trials even in trial mode, as one real controller did.
        sticky: bool,
        /// Answers every question, with nothing.
        copy: bool,
        never_restarts: bool,
        /// Stops answering after this many messages.
        dies_after: Option<usize>,
        refuses_to_finish: bool,
        ignores_numbers: bool,
    }

    impl Pretend {
        fn new(model: Model) -> Self {
            let mut memory: Vec<u8> = (0..0x800u32).map(|i| (i * 7 % 251) as u8).collect();
            memory[12] = 1;
            Self {
                model, date: b"Sep 21 2024", answer: vec![],
                permanent: memory.clone(), working: memory, at: 0, state: [0xff; 3], result: [0xff; 3], samples: 0,
                sent: vec![], restarts: 0, sticky: false, copy: false, never_restarts: false, dies_after: None,
                refuses_to_finish: false, ignores_numbers: false,
            }
        }
        /// Real ones keep them in different places, and a DualSense never says where.
        fn center(&self) -> std::ops::Range<usize> {
            if self.model == Model::Ds4 { 0x11a..0x122 } else { 0x110..0x118 }
        }
        fn saved_center(&self) -> &[u8] {
            &self.permanent[self.center()]
        }
        fn flush(&mut self) {
            if self.working[12] == 0 || self.sticky {
                self.permanent = self.working.clone();
            }
        }
        /// Messages other than questions.
        fn changes(&self) -> Vec<&[u8]> {
            self.sent.iter().map(|m| &m[..]).filter(|m| m[0] != 0x08 && !matches!(m, [0x80, 3, 3] | [0x80, 12, 2])).collect()
        }
    }

    impl Link for Pretend {
        fn model(&self) -> Model {
            self.model
        }
        fn set(&mut self, m: &[u8]) -> Result<()> {
            if self.dies_after.is_some_and(|n| self.sent.len() >= n) {
                return Err(Error::Lost("gone".into()));
            }
            self.sent.push(m.to_vec());
            if self.model == Model::DualSense {
                match m {
                    [0x80, 12, 2] => self.answer = [&[12, 2, 2], &self.working[0x100..0x118]].concat(),
                    [0x80, 3, 3] => self.answer = vec![3, 3, 2, self.working[12]],
                    [0x80, 3, 1] => {
                        self.working[12] = 1;
                        self.permanent[12] = 1;
                        self.answer = vec![3, 1, 2];
                    }
                    [0x80, 3, 2, 101, 50, 64, 12] => {
                        self.working[12] = 0;
                        self.flush();
                        self.answer = vec![3, 2, 2];
                    }
                    [0x80, 12, 1, ..] if self.ignores_numbers => {}
                    [0x80, 12, 1, numbers @ ..] => {
                        self.working[0x100..0x118].copy_from_slice(numbers);
                        self.flush();
                    }
                    [0x82, 1, 1, 1] => (self.state, self.samples) = ([1, 1, 1], 0),
                    [0x82, 3, 1, 1] => self.samples += 1,
                    [0x82, 2, 1, 1] if self.refuses_to_finish => {}
                    [0x82, 2, 1, 1] => {
                        self.state = [1, 1, 2];
                        let center = self.center();
                        self.working[center].fill(0xaa);
                        self.flush();
                    }
                    other => panic!("a message Fettle should never send to a DualSense: {other:02x?}"),
                }
                return Ok(());
            }
            match m {
                [0x08, 0xff, high, low] => self.at = usize::from(u16::from_be_bytes([*high, *low])),
                [0xa0, 10, 1, 0] => {
                    self.working[12] = 1;
                    self.permanent[12] = 1;
                }
                [0xa0, 10, 2, 0x3e, 0x71, 0x7f, 0x89] => {
                    self.working[12] = 0;
                    self.flush();
                }
                [0x90, 1, 1, 1] => (self.state, self.result, self.samples) = ([1, 1, 1], [1, 1, 0xff], 0),
                [0x90, 3, 1, 1] => self.samples += 1,
                [0x90, 2, 1, 1] if self.refuses_to_finish => {}
                [0x90, 2, 1, 1] => {
                    (self.state, self.result) = ([1, 1, 2], [1, 1, 1]);
                    self.working[0x11a..0x122].fill(0xaa);
                    self.working[0x100] |= 2;
                    self.flush();
                }
                other => panic!("a message Fettle should never send: {other:02x?}"),
            }
            Ok(())
        }
        fn get(&mut self, report: u8) -> Result<Vec<u8>> {
            let answer = |bytes: &[u8]| [&[report], bytes, &[0; 20]].concat();
            if self.model == Model::DualSense && !self.copy {
                return Ok(match report {
                    0x20 => answer(self.date),
                    0x81 => answer(&self.answer),
                    0x83 => answer(&self.state),
                    other => panic!("a question Fettle should never ask a DualSense: {other:02x}"),
                });
            }
            Ok(match report {
                _ if self.copy => vec![report; 64],
                0xa3 => answer(self.date),
                0x81 => answer(&[1, 2, 3, 4, 5, 6]),
                0x11 => answer(&self.working[self.at..self.at + 2]),
                0x91 => answer(&self.state),
                0x92 => answer(&self.result),
                other => panic!("a question Fettle should never ask: {other:02x}"),
            })
        }
        fn pause(&mut self, _: u64) {}
        fn restart(&mut self) -> Result<()> {
            if self.never_restarts {
                return Err(Error::NoRestart);
            }
            self.restarts += 1;
            self.working = self.permanent.clone();
            Ok(())
        }
    }

    fn trial(pad: &mut Pretend) -> (Memory, Memory) {
        let mut original = None;
        begin(pad, |m| {
            original = Some(m.clone());
            Ok(())
        })
        .unwrap();
        for _ in 0..SAMPLES {
            sample(pad).unwrap();
        }
        (original.unwrap(), finish(pad).unwrap())
    }

    #[test]
    fn checking_only_asks() {
        for model in BOTH {
            let mut pad = Pretend::new(model);
            let before = pad.working.clone();
            check(&mut pad).unwrap();
            assert!(pad.changes().is_empty());
            assert_eq!((&pad.working, &pad.permanent), (&before, &before));
        }
    }

    #[test]
    fn a_trial_leaves_the_permanent_memory_alone_and_can_be_dropped() {
        for model in BOTH {
            let mut pad = Pretend::new(model);
            let before = pad.permanent.clone();
            let (original, tried) = trial(&mut pad);
            assert_ne!(original, tried);
            assert_eq!((pad.samples, &pad.permanent), (SAMPLES, &before));
            assert_eq!(go_back(&mut pad, &original), Ok(true));
            assert_eq!(pad.working, before);
        }
    }

    #[test]
    fn a_controller_left_in_permanent_mode_is_protected_first() {
        for model in BOTH {
            let mut pad = Pretend::new(model);
            (pad.working[12], pad.permanent[12]) = (0, 0);
            let center = pad.saved_center().to_vec();
            let (original, _) = trial(&mut pad);
            assert_eq!(pad.changes()[0], if model == Model::Ds4 { &[0xa0, 10, 1, 0][..] } else { &[0x80, 3, 1] });
            assert_eq!(pad.saved_center(), center);
            assert_eq!(go_back(&mut pad, &original), Ok(true));
        }
    }

    #[test]
    fn saving_stays_after_a_restart_and_is_protected_again() {
        for model in BOTH {
            let mut pad = Pretend::new(model);
            let (_, tried) = trial(&mut pad);
            let mut committed = false;
            assert_eq!(keep(&mut pad, &tried, || committed = true), Ok(true));
            assert!(committed);
            assert_eq!((pad.saved_center(), pad.working[12], pad.restarts), (&[0xaa; 8][..], 1, 1));
        }
    }

    #[test]
    fn losing_it_right_after_saving_is_not_called_unchanged() {
        for model in BOTH {
            let mut pad = Pretend::new(model);
            let (_, tried) = trial(&mut pad);
            // Two readings of the memory, then the message that saves.
            let reading = if model == Model::Ds4 { CALIBRATION.len() / 2 } else { 1 };
            pad.dies_after = Some(pad.sent.len() + 2 * reading + 1);
            let mut committed = false;
            assert!(matches!(keep(&mut pad, &tried, || committed = true), Err(Error::Unproven(_))));
            assert!(committed);
            assert_eq!(pad.saved_center(), [0xaa; 8]);
        }
    }

    #[test]
    fn saying_so_when_it_cannot_be_proven() {
        for model in BOTH {
            let mut pad = Pretend::new(model);
            let (original, tried) = trial(&mut pad);
            pad.never_restarts = true;
            assert_eq!(go_back(&mut pad, &original), Err(Error::NoRestart));
            assert_eq!(keep(&mut pad, &tried, || ()), Ok(false));
            assert_eq!(pad.working[12], 1);
        }
    }

    #[test]
    fn a_controller_that_keeps_trials_is_noticed() {
        for model in BOTH {
            let mut pad = Pretend { sticky: true, ..Pretend::new(model) };
            let (original, _) = trial(&mut pad);
            assert_eq!(go_back(&mut pad, &original), Ok(false));
        }
    }

    #[test]
    fn copies_are_refused_before_any_change() {
        for model in BOTH {
            let mut pad = Pretend { copy: true, ..Pretend::new(model) };
            assert!(matches!(begin(&mut pad, |_| Ok(())), Err(Error::Refused(_))));
            assert!(pad.changes().is_empty());
        }
    }

    #[test]
    fn nothing_starts_unless_the_original_was_recorded() {
        for model in BOTH {
            let mut pad = Pretend::new(model);
            assert_eq!(begin(&mut pad, |_| Err("disk full".into())), Err(Error::NotRecorded("disk full".into())));
            assert!(pad.changes().is_empty());
        }
    }

    #[test]
    fn saving_needs_the_trial_to_still_be_there() {
        for model in BOTH {
            let mut pad = Pretend::new(model);
            let (_, tried) = trial(&mut pad);
            pad.restart().unwrap();
            let before = pad.permanent.clone();
            assert!(matches!(keep(&mut pad, &tried, || panic!("committed")), Err(Error::Refused(_))));
            assert_eq!(pad.permanent, before);
        }
    }

    /// Pull the cable after every possible message: the permanent memory never changes without a save.
    #[test]
    fn losing_the_controller_at_any_moment_of_a_trial_is_safe() {
        for model in BOTH {
            let messages = {
                let mut pad = Pretend::new(model);
                trial(&mut pad);
                pad.sent.len()
            };
            for n in 0..messages {
                let mut pad = Pretend { dies_after: Some(n), ..Pretend::new(model) };
                let before = pad.permanent.clone();
                let all = begin(&mut pad, |_| Ok(()))
                    .and_then(|()| (0..SAMPLES).try_for_each(|_| sample(&mut pad)))
                    .and_then(|()| finish(&mut pad));
                assert!(all.is_err(), "message {n}");
                assert_eq!(pad.permanent, before, "message {n}");
            }
        }
    }

    #[test]
    fn a_step_that_did_not_work_is_an_error() {
        for model in BOTH {
            let mut pad = Pretend { refuses_to_finish: true, ..Pretend::new(model) };
            begin(&mut pad, |_| Ok(())).unwrap();
            sample(&mut pad).unwrap();
            assert!(matches!(finish(&mut pad), Err(Error::Refused(_))));
        }
    }

    /// As read from a real one, and the same after a new center was saved.
    const ORIGINAL: &str = "eb01ce024302ac02330d980d9c0d5c0dab070708e607c007";
    const SAVED: &str = "eb01ce024302ac02330d980d9c0d5c0dae070d08f207bc07";

    fn with_saved_center() -> Pretend {
        let mut pad = Pretend::new(Model::DualSense);
        pad.permanent[0x100..0x118].copy_from_slice(&sticks_from(&SAVED.into()).unwrap());
        pad.working = pad.permanent.clone();
        pad
    }

    #[test]
    fn the_original_comes_back_as_a_trial_that_can_be_dropped_or_saved() {
        for save in [false, true] {
            let mut pad = with_saved_center();
            let before = pad.permanent.clone();
            let mut recorded = None;
            restore(&mut pad, &ORIGINAL.into(), |m| {
                recorded = Some(m.clone());
                Ok(())
            })
            .unwrap();
            assert_eq!((recorded.as_deref(), &pad.permanent), (Some(SAVED), &before));
            if save {
                assert_eq!(keep(&mut pad, &ORIGINAL.into(), || ()), Ok(true));
                assert_eq!(read_memory(&mut pad).as_deref(), Ok(ORIGINAL));
                assert_eq!(pad.working[12], 1);
            } else {
                assert_eq!(go_back(&mut pad, &recorded.unwrap()), Ok(true));
                assert_eq!(pad.working, before);
            }
        }
    }

    #[test]
    fn numbers_are_never_written_outside_a_trial() {
        let mut pad = with_saved_center();
        (pad.working[12], pad.permanent[12]) = (0, 0);
        restore(&mut pad, &ORIGINAL.into(), |_| Ok(())).unwrap();
        assert_eq!(pad.changes()[0], [0x80, 3, 1]);
        pad.restart().unwrap();
        assert_eq!(read_memory(&mut pad).as_deref(), Ok(SAVED));
    }

    #[test]
    fn numbers_that_cannot_be_right_are_refused_before_any_change() {
        let swapped_center = ORIGINAL.replace("ab07", "0100");
        for wrong in ["", "zz", &ORIGINAL[2..], &"00".repeat(24), &"é".repeat(24), &swapped_center] {
            let mut pad = with_saved_center();
            let result = restore(&mut pad, &wrong.to_string(), |_| panic!("recorded"));
            assert!(matches!(result, Err(Error::Refused(_))), "{wrong}");
            assert!(pad.sent.is_empty());
        }
        let mut ds4 = Pretend::new(Model::Ds4);
        assert!(restore(&mut ds4, &ORIGINAL.into(), |_| panic!("recorded")).is_err());
        assert!(ds4.sent.is_empty() && !restorable(Model::Ds4, &ORIGINAL.into()));
    }

    #[test]
    fn putting_the_original_back_is_safe_whatever_goes_wrong() {
        let mut pad = with_saved_center();
        assert_eq!(restore(&mut pad, &ORIGINAL.into(), |_| Err("disk full".into())), Err(Error::NotRecorded("disk full".into())));
        assert!(pad.changes().is_empty());

        let mut pad = Pretend { ignores_numbers: true, ..with_saved_center() };
        assert!(matches!(restore(&mut pad, &ORIGINAL.into(), |_| Ok(())), Err(Error::Refused(_))));

        let messages = {
            let mut pad = with_saved_center();
            restore(&mut pad, &ORIGINAL.into(), |_| Ok(())).unwrap();
            pad.sent.len()
        };
        for n in 0..messages {
            let mut pad = Pretend { dies_after: Some(n), ..with_saved_center() };
            let before = pad.permanent.clone();
            assert!(restore(&mut pad, &ORIGINAL.into(), |_| Ok(())).is_err(), "message {n}");
            assert_eq!(pad.permanent, before, "message {n}");
        }
    }

    #[test]
    fn old_and_impossible_dualsenses_are_refused_before_any_change() {
        let check_date = |date| {
            let mut pad = Pretend { date, ..Pretend::new(Model::DualSense) };
            let result = begin(&mut pad, |_| Ok(()));
            assert_eq!(pad.changes().is_empty(), result.is_err());
            result
        };
        assert_eq!(check_date(b"Jun 19 2021"), Err(Error::Old));
        assert!(matches!(check_date(b"Jan 29 2054"), Err(Error::Refused(_))));
        assert!(matches!(check_date(b"hello there"), Err(Error::Refused(_))));
        assert_eq!(check_date(b"Jul  4 2025"), Ok(()));
    }

    /// Only asks questions. With a DualShock 4 or DualSense on a cable:
    /// `cargo test real_calibration_is_readable -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_calibration_is_readable() {
        let info = hid::paths()
            .iter()
            .filter_map(|p| hid::describe(p))
            .find(|i| i.gamepad && !i.bluetooth && i.vid == 0x054c && matches!(i.pid, 0x05c4 | 0x09cc | 0x0ce6))
            .expect("no DualShock 4 or DualSense on a cable");
        let model = if info.pid == 0x0ce6 { Model::DualSense } else { Model::Ds4 };
        let mut link = Usb::open(info, model).unwrap();
        let about = if model == Model::Ds4 { 0xa3 } else { 0x20 };
        println!("firmware: {}", String::from_utf8_lossy(&link.get(about).unwrap()[1..0x20]).replace('\0', " "));
        println!("trial mode: {:?}", trial_mode(&mut link));
        println!("calibration: {:?}", check(&mut link));
    }
}
