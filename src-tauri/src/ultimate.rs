//! The light effect of an 8BitDo Ultimate 2 Bluetooth, through its receiver.
//!
//! Its ring has four effects, the same ones its Star button goes through. Choosing one is a single command that
//! doesn't touch the settings saved in it. The messages are described in MiguelSanzBr's 8bitdo-ultimate2-linux and
//! VexFlint's 8bitdo-ultimate-v2-linux-conversion (both MIT), for the Ultimate 2 Wireless. 8BitDo's own program
//! sends the same ones to this model.

use crate::{
    bench::{Bench, HidWire, lock},
    hid::{self, HidInfo},
    identify, log,
    switch::Wire,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

/// Asks which model it is.
const WHO: u16 = 0x0100;
const READ_EFFECT: u16 = 0x41;
const SET_EFFECT: u16 = 0x40;

/// In Xbox mode every Ultimate 2 has this number, also its receiver.
const XBOX_MODE: u16 = 0x310b;
/// What the Bluetooth model answers to `WHO`, itself and through its receiver.
const MODELS: [u16; 2] = [0x600f, 0x6011];

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RingEffect {
    /// Lights up where the sticks point.
    Tracing = 2,
    Fire = 3,
    Rainbow = 4,
    Off = 5,
}

impl RingEffect {
    fn from_number(n: u8) -> Option<Self> {
        [Self::Tracing, Self::Fire, Self::Rainbow, Self::Off].into_iter().find(|e| *e as u8 == n)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Say {
    Who,
    ReadEffect,
    SetEffect(RingEffect),
}

impl Say {
    fn command(self) -> u16 {
        match self {
            Self::Who => WHO,
            Self::ReadEffect => READ_EFFECT,
            Self::SetEffect(_) => SET_EFFECT,
        }
    }

    fn message(self) -> Vec<u8> {
        let mut m = vec![0x81, 0x04];
        m.extend(self.command().to_le_bytes());
        if self != Self::Who {
            let value = if let Self::SetEffect(e) = self { e as u16 } else { 0 };
            m.extend(value.to_le_bytes());
            // No data, and the checksum of no data.
            m.extend([0, 0, 0xff, 0xff]);
        }
        m.resize(64, 0);
        m
    }
}

/// What an answer to this command says, or `None` if it answers something else.
fn answer(r: &[u8], command: u16) -> Option<&[u8]> {
    (r.len() >= 24 && r[..4] == [2, 4, 4, 0] && r[4..6] == command.to_le_bytes()).then(|| &r[18..])
}

/// Asking twice does no harm, so a lost answer is asked for again.
fn ask(wire: &mut impl Wire, say: Say) -> Result<Vec<u8>, String> {
    for _ in 0..3 {
        wire.send(&say.message())?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(300) {
            let report = wire.next(100)?;
            if let Some(data) = report.as_deref().and_then(|r| answer(r, say.command())) {
                return Ok(data.to_vec());
            }
        }
    }
    Err(format!("no answer to {:#x}", say.command()))
}

/// `false`: another model, which gets no other message.
fn is_ours(wire: &mut impl Wire) -> Result<bool, String> {
    let who = ask(wire, Say::Who)?;
    Ok(MODELS.contains(&u16::from_le_bytes([who[4], who[5]])))
}

fn read(wire: &mut impl Wire) -> Result<Option<RingEffect>, String> {
    if !is_ours(wire)? {
        return Ok(None);
    }
    Ok(RingEffect::from_number(ask(wire, Say::ReadEffect)?[0]))
}

fn set(wire: &mut impl Wire, effect: RingEffect) -> Result<(), String> {
    if !is_ours(wire)? {
        return Err("not an Ultimate 2 Bluetooth".into());
    }
    ask(wire, Say::SetEffect(effect))?;
    let now = ask(wire, Say::ReadEffect)?[0];
    if now == effect as u8 { Ok(()) } else { Err(format!("asked for {effect:?}, and it has {now}")) }
}

/// The part of it that takes messages. With two of them, there's no telling which is which.
fn find() -> Option<HidInfo> {
    let part = format!("vid_{:04x}&pid_{XBOX_MODE:04x}", identify::EIGHT_BIT_DO);
    let mut all = hid::paths()
        .into_iter()
        .filter(|p| p.to_lowercase().contains(&part))
        .filter_map(|p| hid::describe(&p))
        .filter(|i| i.report_len == 64 && i.output_len == 64);
    all.next().filter(|_| all.next().is_none())
}

/// One conversation at a time.
static TALKING: Mutex<()> = Mutex::new(());

fn talk<T>(app: &AppHandle, id: &str, work: impl FnOnce(&mut HidWire) -> Result<T, String>) -> Result<Option<T>, String> {
    let _turn = lock(&TALKING);
    if !app.state::<Bench>().in_xbox_mode(id, identify::EIGHT_BIT_DO, XBOX_MODE) {
        return Ok(None);
    }
    let Some(info) = find() else { return Ok(None) };
    work(&mut HidWire::open(&info)?).map(Some)
}

/// The effect it has now. `None`: Fettle can't set this one's.
#[tauri::command]
pub async fn ring_effect(app: AppHandle, id: String) -> Option<RingEffect> {
    let work = move || {
        talk(&app, &id, read).unwrap_or_else(|e| {
            log::write(&format!("ring light: {e}"));
            None
        })
    };
    tauri::async_runtime::spawn_blocking(work).await.ok().flatten().flatten()
}

#[tauri::command]
pub async fn set_ring_effect(app: AppHandle, id: String, effect: RingEffect) -> Result<(), String> {
    let work = move || {
        talk(&app, &id, |wire| set(wire, effect)).and_then(|done| done.ok_or_else(|| "no such controller".into())).map_err(|e| {
            log::write(&format!("ring light: {e}"));
            t!(
                "The controller didn't change its light. Check that it's on, and close 8BitDo's own program.",
                "O controle não mudou a luz. Veja se ele está ligado e feche o programa da 8BitDo.",
                "El mando no cambió su luz. Comprueba que esté encendido y cierra el programa de 8BitDo."
            )
        })
    };
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Pretend {
        model: u16,
        effect: u8,
        stubborn: bool,
        lose: usize,
        heard: Vec<u16>,
        waiting: Vec<Vec<u8>>,
    }

    impl Pretend {
        fn new(model: u16) -> Self {
            Self { model, effect: 5, stubborn: false, lose: 0, heard: vec![], waiting: vec![] }
        }
    }

    impl Wire for Pretend {
        fn send(&mut self, m: &[u8]) -> Result<(), String> {
            assert_eq!((m.len(), &m[..2]), (64, &[0x81, 4][..]), "only the channel for settings");
            let command = u16::from_le_bytes([m[2], m[3]]);
            self.heard.push(command);
            let mut r = vec![0u8; 64];
            r[..4].copy_from_slice(&[2, 4, 4, 0]);
            r[4..6].copy_from_slice(&m[2..4]);
            match command {
                WHO => r[22..24].copy_from_slice(&self.model.to_le_bytes()),
                READ_EFFECT => r[18] = self.effect,
                SET_EFFECT if !self.stubborn => self.effect = m[4],
                SET_EFFECT => {}
                _ => panic!("a message Fettle must not send"),
            }
            if self.lose > 0 {
                self.lose -= 1;
            } else {
                // Other reports come in between.
                self.waiting = vec![r, vec![1; 64]];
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
        assert_eq!(Say::Who.message()[..5], [0x81, 4, 0, 1, 0]);
        assert_eq!(Say::SetEffect(RingEffect::Fire).message()[..12], [0x81, 4, 0x40, 0, 3, 0, 0, 0, 0xff, 0xff, 0, 0]);
        assert_eq!(Say::ReadEffect.message()[..12], [0x81, 4, 0x41, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0]);
    }

    #[test]
    fn sets_and_checks_each_effect() {
        for effect in [RingEffect::Tracing, RingEffect::Fire, RingEffect::Rainbow, RingEffect::Off] {
            let mut pad = Pretend::new(0x6011);
            pad.lose = 1;
            set(&mut pad, effect).unwrap();
            assert_eq!(read(&mut pad), Ok(Some(effect)));
        }
        let mut pad = Pretend::new(0x6011);
        pad.stubborn = true;
        assert!(set(&mut pad, RingEffect::Fire).is_err());
    }

    #[test]
    fn other_models_are_only_asked_who_they_are() {
        let mut pad = Pretend::new(0x6012);
        assert_eq!(read(&mut pad), Ok(None));
        assert!(set(&mut pad, RingEffect::Fire).is_err());
        assert_eq!(pad.heard, [WHO, WHO]);
    }

    #[test]
    fn silence_is_an_error_and_an_unknown_effect_is_not() {
        let mut pad = Pretend::new(0x6011);
        pad.effect = 9;
        assert_eq!(read(&mut pad), Ok(None));
        pad.lose = 99;
        assert!(read(&mut pad).is_err());
    }

    /// Says which effect a real one has, without changing it. On its receiver, not over Bluetooth:
    /// `cargo test real_ring_effect -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_ring_effect() {
        match find() {
            Some(info) => println!("{:?}", read(&mut HidWire::open(&info).unwrap())),
            None => println!("no Ultimate 2 that can be asked"),
        }
    }
}
