//! The lights of an 8BitDo Ultimate 2 Bluetooth, through its receiver.
//!
//! Its rings have four effects, the same ones its Star button goes through. The colors of each effect belong to the
//! profile in use, inside the controller. The messages and the settings are described in
//! `docs/8bitdo-ultimate-2-bluetooth.md`. MiguelSanzBr's 8bitdo-ultimate2-linux and VexFlint's
//! 8bitdo-ultimate-v2-linux-conversion (both MIT) describe them for the Ultimate 2 Wireless.

use crate::{
    bench::{Bench, HidWire, lock},
    hid::{self, HidInfo},
    identify, log,
    store::now,
    switch::Wire,
    ultimate_profiles::{copy_name, whole_copy},
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

pub const WRITE: u16 = 0x01;
pub const READ: u16 = 0x02;
/// Keeps what was written when the controller turns off.
pub const KEEP: u16 = 0x06;
/// Whose settings to work on. Until then, it shows empty ones.
pub const CHOOSE: u16 = 0x14;
/// Whether it sends what's pressed: 0 stops that, 1 starts it again. 8BitDo's program doesn't wait for an answer.
const REPORTS: u16 = 0x07;
const SET_EFFECT: u16 = 0x40;
const READ_EFFECT: u16 = 0x41;
/// Asks which model it is.
pub const WHO: u16 = 0x0100;
pub const READ_STEPS: u16 = 0x0102;
pub const WRITE_STEPS: u16 = 0x0103;
pub const ERASE_STEPS: u16 = 0x0104;

/// In Xbox mode every Ultimate 2 has this number, also its receiver.
const XBOX_MODE: u16 = 0x310b;
/// What the Bluetooth model answers to `WHO`, itself and through its receiver.
const MODELS: [u16; 2] = [0x600f, 0x6011];

/// All of its settings, for its three profiles.
pub const SIZE: usize = 0xad0;
/// The most that fits in a message.
pub const PIECE: usize = 45;
/// The settings it uses on a PC.
pub const XBOX: u16 = 3;
/// A part that's in use starts with this.
pub const IN_USE: [u8; 4] = [0x11, 0x09, 0x20, 0x20];

pub const LIGHTS: usize = 24;
/// Where the colors of each effect are, and how long they are in each profile.
const TRACING: (usize, usize) = (0x950, 12);
const FIRE: (usize, usize) = (0x974, 16);
const OWN: (usize, usize) = (0x9a4, 4 + 4 * LIGHTS);

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RingEffect {
    /// Lights up where the sticks point.
    Tracing = 2,
    Fire = 3,
    /// One color for each light.
    Own = 4,
    Off = 5,
}

impl RingEffect {
    fn from_number(n: u8) -> Option<Self> {
        [Self::Tracing, Self::Fire, Self::Own, Self::Off].into_iter().find(|e| *e as u8 == n)
    }
}

type Color = [u8; 3];

/// The colors of one effect.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase", tag = "effect")]
pub enum RingColors {
    Tracing { color: Color, background: Color },
    /// `speed` is 1 to 15.
    Fire { color: Color, background: Color, speed: u8 },
    /// Both rings, clockwise from the top.
    Own { colors: Vec<Color> },
}

impl RingColors {
    fn place(&self) -> (usize, usize) {
        match self {
            Self::Tracing { .. } => TRACING,
            Self::Fire { .. } => FIRE,
            Self::Own { .. } => OWN,
        }
    }

    /// Puts them in their part of the settings, and leaves the rest of it as it is.
    fn put(&self, part: &mut [u8]) {
        part[..4].copy_from_slice(&IN_USE);
        let mut color = |i: usize, [r, g, b]: Color| part[4 + 4 * i..8 + 4 * i].copy_from_slice(&[b, g, r, 0]);
        match self {
            Self::Tracing { color: c, background } => {
                color(0, *c);
                color(1, *background);
            }
            Self::Fire { color: c, background, speed } => {
                color(0, *c);
                color(1, *background);
                part[12] = *speed;
            }
            Self::Own { colors } => colors.iter().enumerate().for_each(|(i, c)| color(i, *c)),
        }
    }

    fn sensible(&self) -> bool {
        match self {
            Self::Tracing { .. } => true,
            Self::Fire { speed, .. } => (1..=15).contains(speed),
            Self::Own { colors } => colors.len() == LIGHTS,
        }
    }
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Ring {
    effect: RingEffect,
    /// `None`: it doesn't show its settings, so only the effect can be set.
    profile: Option<RingProfile>,
}

/// The profile it's using.
#[derive(Debug, PartialEq, Serialize)]
pub struct RingProfile {
    /// 0 to 2.
    index: u16,
    name: String,
    /// Of each effect that has colors.
    colors: Vec<RingColors>,
}

/// CRC-16, as in Modbus.
pub fn checksum(data: &[u8]) -> u16 {
    data.iter().fold(0xffff, |sum, byte| {
        (0..8).fold(sum ^ u16::from(*byte), |s, _| if s & 1 == 1 { (s >> 1) ^ 0xa001 } else { s >> 1 })
    })
}

pub struct Say<'a> {
    pub command: u16,
    pub argument: u16,
    /// How long the whole is, where in it, and how much of it.
    pub total: usize,
    pub at: usize,
    pub len: usize,
    pub data: &'a [u8],
}

impl Say<'_> {
    pub fn short(command: u16, argument: u16) -> Self {
        Say { command, argument, total: 0, at: 0, len: 0, data: &[] }
    }

    fn message(&self) -> Vec<u8> {
        let mut m = vec![0x81, 0x04];
        m.extend(self.command.to_le_bytes());
        m.extend(self.argument.to_le_bytes());
        if ![WHO, KEEP].contains(&self.command) {
            m.extend((self.len as u16).to_le_bytes());
            m.extend(if [ERASE_STEPS, REPORTS].contains(&self.command) { [0; 2] } else { checksum(self.data).to_le_bytes() });
            m.extend((self.total as u32).to_le_bytes());
            m.extend((self.at as u32).to_le_bytes());
            m.extend(self.data);
        }
        m.resize(64, 0);
        m
    }

    /// What this answer says, or `None` if it answers something else.
    fn answer<'r>(&self, r: &'r [u8]) -> Option<&'r [u8]> {
        let ours = r.len() >= 64 && r[..4] == [2, 4, 4, 0] && r[4..6] == self.command.to_le_bytes();
        // 8BitDo's own program may be reading another piece at the same time.
        let piece = ![READ, READ_STEPS].contains(&self.command) || (r[14..18] == (self.at as u32).to_le_bytes() && r[6..8] == (self.len as u16).to_le_bytes());
        (ours && piece).then(|| &r[18..])
    }
}

/// Each message can be sent twice without harm, so a lost answer is asked for again.
pub fn ask(wire: &mut impl Wire, say: &Say) -> Result<Vec<u8>, String> {
    // Erasing takes a while, and asking again would start it over. 8BitDo's program waits as long.
    let (tries, wait) = match say.command {
        ERASE_STEPS => (1, 3000),
        WRITE_STEPS => (10, 300),
        _ => (3, 300),
    };
    for _ in 0..tries {
        wire.send(&say.message())?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(wait) {
            let report = wire.next(100)?;
            if let Some(data) = report.as_deref().and_then(|r| say.answer(r)) {
                return Ok(data.to_vec());
            }
        }
    }
    Err(format!("no answer to {:#x}", say.command))
}

/// Makes it load the settings that were written. It may not answer to that, and 8BitDo's program goes on without an answer.
pub fn load_settings(wire: &mut impl Wire) -> Result<(), String> {
    wire.send(&Say::short(CHOOSE, XBOX).message())?;
    let mut last = Ok(vec![]);
    for _ in 0..5 {
        last = read_settings(wire, 0x10, 4);
        if last.as_ref().is_ok_and(|now| now[..2] == XBOX.to_le_bytes()) {
            return Ok(());
        }
    }
    last.and(Err("it doesn't show its settings".into()))
}

/// Does something while the controller doesn't send what's pressed. It sends it again afterward, also when that failed.
pub fn quietly<W: Wire, T>(wire: &mut W, act: impl FnOnce(&mut W) -> Result<T, String>) -> Result<T, String> {
    let pause = Duration::from_millis(30);
    let done = wire.send(&Say::short(REPORTS, 0).message()).and_then(|()| act(wire));
    std::thread::sleep(pause);
    let again = wire.send(&Say::short(REPORTS, 1).message());
    std::thread::sleep(pause);
    let done = done?;
    again.map(|()| done)
}

/// `false`: another model, which gets no other message.
pub fn is_ours(wire: &mut impl Wire) -> Result<bool, String> {
    let who = ask(wire, &Say::short(WHO, 0))?;
    Ok(MODELS.contains(&u16::from_le_bytes([who[4], who[5]])))
}

pub fn read_settings(wire: &mut impl Wire, at: usize, len: usize) -> Result<Vec<u8>, String> {
    let mut all = Vec::with_capacity(len);
    while all.len() < len {
        let piece = (len - all.len()).min(PIECE);
        let data = ask(wire, &Say { command: READ, argument: 0, total: SIZE, at: at + all.len(), len: piece, data: &[] })?;
        all.extend(&data[..piece]);
    }
    Ok(all)
}

/// Makes it show the settings it uses on a PC, as 8BitDo's program does when it opens, and says which profile is in use.
/// 3 or more: none of the three.
pub fn choose_settings(wire: &mut impl Wire) -> Result<Option<u16>, String> {
    let mut now = read_settings(wire, 0x10, 4)?;
    if now[..2] != XBOX.to_le_bytes() {
        ask(wire, &Say::short(CHOOSE, XBOX))?;
        now = read_settings(wire, 0x10, 4)?;
    }
    Ok((now[..2] == XBOX.to_le_bytes()).then_some(u16::from_le_bytes([now[2], now[3]])))
}

pub fn read_name(bytes: &[u8]) -> String {
    let letters: Vec<u16> = bytes.chunks(2).map(|c| u16::from_be_bytes([c[0], c[1]])).take_while(|c| ![0, 0xffff].contains(c)).collect();
    String::from_utf16_lossy(&letters)
}

fn read_profile(wire: &mut impl Wire, index: u16) -> Result<RingProfile, String> {
    let mut part = |(at, len): (usize, usize)| read_settings(wire, at + len * usize::from(index), len);
    let name = read_name(&part((0x14, 32))?);
    let (tracing, fire, own) = (part(TRACING)?, part(FIRE)?, part(OWN)?);
    let color = |part: &[u8], i: usize| if part[..4] == IN_USE { [part[6 + 4 * i], part[5 + 4 * i], part[4 + 4 * i]] } else { [0; 3] };
    Ok(RingProfile {
        index,
        name,
        colors: vec![
            RingColors::Tracing { color: color(&tracing, 0), background: color(&tracing, 1) },
            RingColors::Fire { color: color(&fire, 0), background: color(&fire, 1), speed: fire[12].clamp(1, 15) },
            RingColors::Own { colors: (0..LIGHTS).map(|i| color(&own, i)).collect() },
        ],
    })
}

fn read(wire: &mut impl Wire) -> Result<Option<Ring>, String> {
    if !is_ours(wire)? {
        return Ok(None);
    }
    let Some(effect) = RingEffect::from_number(ask(wire, &Say::short(READ_EFFECT, 0))?[0]) else { return Ok(None) };
    let profile = match choose_settings(wire)?.filter(|p| *p < 3) {
        Some(index) => Some(read_profile(wire, index)?),
        None => None,
    };
    Ok(Some(Ring { effect, profile }))
}

fn set_effect(wire: &mut impl Wire, effect: RingEffect) -> Result<(), String> {
    if !is_ours(wire)? {
        return Err("not an Ultimate 2 Bluetooth".into());
    }
    // So that it shows this profile's colors.
    choose_settings(wire)?;
    ask(wire, &Say::short(SET_EFFECT, effect as u16))?;
    let now = ask(wire, &Say::short(READ_EFFECT, 0))?[0];
    if now == effect as u8 { Ok(()) } else { Err(format!("asked for {effect:?}, and it has {now}")) }
}

/// Writes the parts that differ, and checks that they stayed.
pub fn write_settings(wire: &mut impl Wire, before: &[u8], after: &[u8], parts: &[(usize, usize)]) -> Result<(), String> {
    let different: Vec<_> = parts.iter().map(|&(at, len)| at..at + len).filter(|p| before[p.clone()] != after[p.clone()]).collect();
    for part in &different {
        for (i, data) in after[part.clone()].chunks(PIECE).enumerate() {
            ask(wire, &Say { command: WRITE, argument: 0, total: SIZE, at: part.start + i * PIECE, len: data.len(), data })?;
        }
    }
    ask(wire, &Say::short(KEEP, 0x123))?;
    for part in different {
        if read_settings(wire, part.start, part.len())? != after[part.clone()] {
            return Err(format!("what was written at {:#x} didn't stay", part.start));
        }
    }
    Ok(())
}

/// Writes only these colors. `keep_copy` gets all settings before that, and nothing is written if it fails.
fn set_colors<W: Wire>(
    wire: &mut W,
    profile: u16,
    colors: &RingColors,
    keep_copy: impl FnOnce(&mut W, &[u8]) -> Result<(), String>,
) -> Result<(), String> {
    if profile > 2 || !colors.sensible() {
        return Err("colors that don't exist".into());
    }
    if !is_ours(wire)? {
        return Err("not an Ultimate 2 Bluetooth".into());
    }
    choose_settings(wire)?.ok_or("it doesn't show its settings")?;
    let before = read_settings(wire, 0, SIZE)?;
    let (start, len) = colors.place();
    let start = start + len * usize::from(profile);
    let mut after = before.clone();
    colors.put(&mut after[start..start + len]);
    if after == before {
        return Ok(());
    }
    keep_copy(wire, &before)?;
    write_settings(wire, &before, &after, &[(start, len)])
}

/// The part of it that takes messages. With two of them, there's no telling which is which.
pub fn find() -> Option<HidInfo> {
    let part = format!("vid_{:04x}&pid_{XBOX_MODE:04x}", identify::EIGHT_BIT_DO);
    let mut all = hid::paths()
        .into_iter()
        .filter(|p| p.to_lowercase().contains(&part))
        .filter_map(|p| hid::describe(&p))
        .filter(|i| i.report_len == 64 && i.output_len == 64);
    all.next().filter(|_| all.next().is_none())
}

/// One conversation at a time. Remembers if a copy of the settings was kept since Fettle started.
static TALKING: Mutex<bool> = Mutex::new(false);

pub fn talk<T>(app: &AppHandle, id: &str, work: impl FnOnce(&mut HidWire, &mut bool) -> Result<T, String>) -> Result<Option<T>, String> {
    let mut copied = lock(&TALKING);
    if !app.state::<Bench>().in_xbox_mode(id, identify::EIGHT_BIT_DO, XBOX_MODE) {
        return Ok(None);
    }
    let Some(info) = find() else { return Ok(None) };
    work(&mut HidWire::open(&info)?, &mut copied).map(Some)
}

/// With the steps of its macros. The Profiles page can bring back profiles from these.
pub fn save_copy(dir: &Path, wire: &mut impl Wire, settings: &[u8], copied: &mut bool) -> Result<(), String> {
    if !*copied {
        let all = whole_copy(wire, settings)?;
        fs::write(dir.join(copy_name(now())), all).map_err(|e| format!("couldn't keep a copy: {e}"))?;
        *copied = true;
    }
    Ok(())
}

/// What its lights are set to. `None`: Fettle can't set this one's.
#[tauri::command]
pub async fn ring(app: AppHandle, id: String) -> Option<Ring> {
    let work = move || {
        talk(&app, &id, |wire, _| read(wire)).unwrap_or_else(|e| {
            log::write(&format!("ring light: {e}"));
            None
        })
    };
    tauri::async_runtime::spawn_blocking(work).await.ok().flatten().flatten()
}

fn change(app: &AppHandle, id: &str, work: impl FnOnce(&mut HidWire, &mut bool) -> Result<(), String>) -> Result<(), String> {
    talk(app, id, work).and_then(|done| done.ok_or_else(|| "no such controller".into())).map_err(|e| {
        log::write(&format!("ring light: {e}"));
        t!(
            "The controller didn't change its light. Check that it's on, and close 8BitDo's own program.",
            "O controle não mudou a luz. Veja se ele está ligado e feche o programa da 8BitDo.",
            "El mando no cambió su luz. Comprueba que esté encendido y cierra el programa de 8BitDo."
        )
    })
}

#[tauri::command]
pub async fn set_ring_effect(app: AppHandle, id: String, effect: RingEffect) -> Result<(), String> {
    let work = move || change(&app, &id, |wire, _| set_effect(wire, effect));
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_ring_colors(app: AppHandle, id: String, profile: u16, colors: RingColors) -> Result<(), String> {
    let work = move || {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        change(&app, &id, |wire, copied| set_colors(wire, profile, &colors, |wire, before| save_copy(&dir, wire, before, copied)))
    };
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub struct Pretend {
        model: u16,
        effect: u8,
        pub settings: Vec<u8>,
        /// The steps of its macros, four for each profile.
        pub steps: Vec<u8>,
        chosen: bool,
        /// It doesn't send what's pressed.
        pub quiet: bool,
        /// It doesn't answer when steps are written.
        pub deaf_to_steps: bool,
        pub stubborn: bool,
        lose: usize,
        pub heard: Vec<u16>,
        waiting: Vec<Vec<u8>>,
    }

    impl Pretend {
        pub fn new(model: u16) -> Self {
            let mut settings = vec![0; SIZE];
            settings[0x10..0x14].copy_from_slice(&[3, 0, 2, 0]);
            settings[0x54..0x5a].copy_from_slice(&[0, b'P', 0, b'S', 0, 0]);
            // The third profile, as read from a real one.
            settings[0x968..0x974].copy_from_slice(&[0x11, 9, 0x20, 0x20, 0x32, 0, 0x26, 0, 0x50, 0x4e, 8, 0]);
            settings[0x994..0x9a4].copy_from_slice(&[0x11, 9, 0x20, 0x20, 0, 0x62, 0xcc, 0, 0, 0, 0xcc, 0, 6, 0, 0, 0]);
            Self { model, effect: 5, settings, steps: vec![0xff; 12 * 4096], chosen: false, quiet: false, deaf_to_steps: false, stubborn: false, lose: 0, heard: vec![], waiting: vec![] }
        }

        pub fn count(&self, command: u16) -> usize {
            self.heard.iter().filter(|c| **c == command).count()
        }
    }

    impl Wire for Pretend {
        fn send(&mut self, m: &[u8]) -> Result<(), String> {
            assert_eq!((m.len(), &m[..2]), (64, &[0x81, 4][..]), "only the channel for settings");
            let command = u16::from_le_bytes([m[2], m[3]]);
            let (len, at) = (usize::from(m[6]), usize::from(u16::from_le_bytes([m[14], m[15]])));
            self.heard.push(command);
            if command == WRITE_STEPS && self.deaf_to_steps {
                return Ok(());
            }
            let mut r = vec![0u8; 64];
            r[..4].copy_from_slice(&[2, 4, 4, 0]);
            r[4..6].copy_from_slice(&m[2..4]);
            r[6..8].copy_from_slice(&m[6..8]);
            r[14..18].copy_from_slice(&m[14..18]);
            match command {
                WHO => r[22..24].copy_from_slice(&self.model.to_le_bytes()),
                READ if self.chosen => r[18..18 + len].copy_from_slice(&self.settings[at..at + len]),
                READ if at == 0x10 => r[18..22].copy_from_slice(&[0, 0, 6, 0]),
                READ => r[18..18 + len].fill(0xff),
                // A real one didn't answer when it was chosen already.
                CHOOSE if self.chosen => return Ok(()),
                CHOOSE => self.chosen = m[4] == 3,
                WRITE => {
                    assert!(self.chosen);
                    assert_eq!(m[8..10], checksum(&m[18..18 + len]).to_le_bytes());
                    if !self.stubborn {
                        self.settings[at..at + len].copy_from_slice(&m[18..18 + len]);
                    }
                }
                REPORTS => {
                    assert!(m[4] < 2 && m[5..].iter().all(|b| *b == 0));
                    self.quiet = m[4] == 0;
                    return Ok(());
                }
                READ_STEPS | WRITE_STEPS | ERASE_STEPS => {
                    assert!(command == READ_STEPS || self.quiet);
                    assert!(self.chosen && m[5] == 3 && m[4] < 3);
                    let (start, total) = (at / 4096 * 4096, usize::from(u16::from_le_bytes([m[10], m[11]])));
                    match command {
                        READ_STEPS => assert!(len <= 32),
                        WRITE_STEPS => assert!(len == 32 && at % 32 == 0 && total % 32 == 0 && (at + len..=start + 4096).contains(&total)),
                        _ => {}
                    }
                    let at = usize::from(m[4]) * 4 * 4096 + at;
                    match command {
                        READ_STEPS => r[18..18 + len].copy_from_slice(&self.steps[at..at + len]),
                        ERASE_STEPS => {
                            assert_eq!(m[6..14], [0, 0x10, 0, 0, 0, 0, 0, 0]);
                            self.steps[at..at + 4096].fill(0xff);
                        }
                        _ => {
                            assert_eq!(m[8..10], checksum(&m[18..18 + len]).to_le_bytes());
                            assert!(self.steps[at..at + len].iter().all(|b| *b == 0xff), "erased first");
                            if !self.stubborn {
                                self.steps[at..at + len].copy_from_slice(&m[18..18 + len]);
                            }
                        }
                    }
                }
                KEEP => assert_eq!(m[4..6], [0x23, 1]),
                READ_EFFECT => r[18] = self.effect,
                SET_EFFECT if !self.stubborn => self.effect = m[4],
                SET_EFFECT => {}
                _ => panic!("a message Fettle must not send"),
            }
            if self.lose > 0 {
                self.lose -= 1;
            } else {
                // Other reports come in between, also another piece that 8BitDo's program asked for.
                let mut other = r.clone();
                other[4..8].copy_from_slice(&[2, 0, 45, 0]);
                other[14..].fill(0x77);
                self.waiting = vec![r, other, vec![1; 64]];
            }
            Ok(())
        }
        fn next(&mut self, timeout_ms: u32) -> Result<Option<Vec<u8>>, String> {
            if self.waiting.is_empty() {
                std::thread::sleep(Duration::from_millis(timeout_ms.into()));
            }
            Ok(self.waiting.pop())
        }
    }

    #[test]
    fn messages_match_8bitdos_program() {
        assert_eq!(Say::short(WHO, 0).message()[..10], [0x81, 4, 0, 1, 0, 0, 0, 0, 0, 0]);
        assert_eq!(Say::short(KEEP, 0x123).message()[..10], [0x81, 4, 6, 0, 0x23, 1, 0, 0, 0, 0]);
        assert_eq!(Say::short(SET_EFFECT, 3).message()[..12], [0x81, 4, 0x40, 0, 3, 0, 0, 0, 0xff, 0xff, 0, 0]);
        assert_eq!(Say::short(READ_EFFECT, 0).message()[..12], [0x81, 4, 0x41, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0]);
        let write = Say { command: WRITE, argument: 0, total: SIZE, at: 0x974, len: 9, data: b"123456789" }.message();
        assert_eq!(write[..18], [0x81, 4, 1, 0, 0, 0, 9, 0, 0x37, 0x4b, 0xd0, 0xa, 0, 0, 0x74, 9, 0, 0]);
    }

    #[test]
    fn sets_and_checks_each_effect() {
        for effect in [RingEffect::Tracing, RingEffect::Fire, RingEffect::Own, RingEffect::Off] {
            let mut pad = Pretend::new(0x6011);
            pad.lose = 1;
            set_effect(&mut pad, effect).unwrap();
            assert_eq!(read(&mut pad).unwrap().unwrap().effect, effect);
            assert_eq!((pad.count(WRITE), pad.count(KEEP)), (0, 0));
        }
        let mut pad = Pretend::new(0x6011);
        pad.stubborn = true;
        assert!(set_effect(&mut pad, RingEffect::Fire).is_err());
    }

    #[test]
    fn reads_the_profile_in_use() {
        let profile = read(&mut Pretend::new(0x6011)).unwrap().unwrap().profile.unwrap();
        assert_eq!((profile.index, profile.name.as_str()), (2, "PS"));
        assert_eq!(profile.colors[0], RingColors::Tracing { color: [0x26, 0, 0x32], background: [8, 0x4e, 0x50] });
        assert_eq!(profile.colors[1], RingColors::Fire { color: [0xcc, 0x62, 0], background: [0xcc, 0, 0], speed: 6 });
        assert_eq!(profile.colors[2], RingColors::Own { colors: vec![[0; 3]; 24] });
    }

    #[test]
    fn writes_only_the_colors_and_keeps_a_copy_first() {
        let all = (0..24).map(|i| [i, 100 + i, 200 + i]).collect();
        let choices = [
            RingColors::Tracing { color: [1, 2, 3], background: [4, 5, 6] },
            RingColors::Fire { color: [1, 2, 3], background: [4, 5, 6], speed: 15 },
            RingColors::Own { colors: all },
        ];
        for profile in 0..3 {
            for (i, colors) in choices.iter().enumerate() {
                let mut pad = Pretend::new(0x6011);
                pad.settings.iter_mut().skip(0x9a4).for_each(|b| *b = 0xaa);
                pad.settings[0x12] = profile as u8;
                let before = pad.settings.clone();
                let mut copy = vec![];
                set_colors(&mut pad, profile, colors, |_, c| { copy = c.to_vec(); Ok(()) }).unwrap();
                assert_eq!(copy, before);
                assert_eq!(read(&mut pad).unwrap().unwrap().profile.unwrap().colors[i], *colors);
                let (at, len) = colors.place();
                let part = at + len * usize::from(profile)..at + len * usize::from(profile + 1);
                assert!((0..SIZE).all(|b| part.contains(&b) || pad.settings[b] == before[b]), "nothing else changes");
                assert_eq!(pad.count(KEEP), 1);
                // The same again writes nothing.
                set_colors(&mut pad, profile, colors, |_, _| panic!()).unwrap();
                assert_eq!(pad.count(KEEP), 1);
            }
        }
    }

    #[test]
    fn writes_nothing_it_should_not() {
        let fire = |speed| RingColors::Fire { color: [1; 3], background: [2; 3], speed };
        let mut pad = Pretend::new(0x6011);
        assert!(set_colors(&mut pad, 2, &fire(7), |_, _| Err("disk full".into())).is_err());
        assert!(set_colors(&mut pad, 3, &fire(7), |_, _| Ok(())).is_err());
        assert!(set_colors(&mut pad, 2, &fire(0), |_, _| Ok(())).is_err());
        assert!(set_colors(&mut pad, 2, &RingColors::Own { colors: vec![[0; 3]; 23] }, |_, _| Ok(())).is_err());
        assert_eq!(pad.count(WRITE), 0);
        pad.stubborn = true;
        assert!(set_colors(&mut pad, 2, &fire(7), |_, _| Ok(())).is_err(), "it says so if the colors didn't stay");
    }

    #[test]
    fn other_models_are_only_asked_who_they_are() {
        let mut pad = Pretend::new(0x6012);
        assert_eq!(read(&mut pad), Ok(None));
        assert!(set_effect(&mut pad, RingEffect::Fire).is_err());
        assert!(set_colors(&mut pad, 0, &RingColors::Tracing { color: [1; 3], background: [0; 3] }, |_, _| Ok(())).is_err());
        assert_eq!(pad.heard, [WHO, WHO, WHO]);
    }

    #[test]
    fn silence_is_an_error_and_an_unknown_effect_is_not() {
        let mut pad = Pretend::new(0x6011);
        pad.effect = 9;
        assert_eq!(read(&mut pad), Ok(None));
        pad.lose = 99;
        assert!(read(&mut pad).is_err());
    }

    /// Says what a real one has, without changing it. On its receiver, not over Bluetooth:
    /// `cargo test real_ring -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_ring() {
        let Some(info) = find() else { return println!("no Ultimate 2 that can be asked") };
        let wire = &mut HidWire::open(&info).unwrap();
        println!("{:#?}", read(wire));
        for (i, row) in read_settings(wire, 0, SIZE).unwrap().chunks(16).enumerate() {
            println!("{:03x}  {row:02x?}", i * 16);
        }
    }
}
