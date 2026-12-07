//! Light and trigger effects of the DualShock 4 and DualSense, and rumble for every brand. These are the
//! same messages games send: nothing is stored in the controller, and turning it off forgets them.
//!
//! The layouts are described in Linux's `hid-playstation.c`, and the trigger effects in Nielk1's
//! TriggerEffectGenerator (MIT).

use crate::{
    bench::{Bench, Controller, Motors, lock},
    haptics::{Effect, Haptics},
    hid::{self, HidInfo},
    identify::{self, Family},
    log,
    store::{Profile, Store},
    switch, xinput,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU8, Ordering},
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Light {
    /// Red, green, blue. All zero is off.
    pub color: [u8; 3],
    /// In percent.
    pub brightness: u8,
}

impl Light {
    fn mixed(self) -> [u8; 3] {
        self.color.map(|c| (u32::from(c) * u32::from(self.brightness.min(100)) / 100) as u8)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Feel {
    Normal,
    /// Pushes back from a point on.
    Firm,
    /// Resists, then gives way, like a real trigger.
    Click,
    /// Vibrates from a point on.
    Buzz,
}

/// How one trigger of a DualSense feels.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Trigger {
    pub feel: Feel,
    /// Where it begins, in tenths of the way down.
    pub start: u8,
    /// 1 to 8.
    pub strength: u8,
}

const BUZZ_HZ: u8 = 30;

impl Trigger {
    /// The controller divides the way down into ten zones, with three bits of force for each.
    fn effect(self) -> [u8; 11] {
        let force = self.strength.clamp(1, 8) - 1;
        let start = self.start.min(9);
        let mut e = [0u8; 11];
        let mut zones = |from: u8| {
            let (active, forces) = (from..10).fold((0u16, 0u32), |(a, f), i| (a | 1 << i, f | u32::from(force) << (3 * i)));
            e[1..3].copy_from_slice(&active.to_le_bytes());
            e[3..7].copy_from_slice(&forces.to_le_bytes());
        };
        match self.feel {
            Feel::Normal => e[0] = 0x05,
            Feel::Firm => {
                zones(start);
                e[0] = 0x21;
            }
            Feel::Click => {
                // The controller only takes a start from 2 to 7 and an end up to 8.
                let start = start.clamp(2, 7);
                let edges: u16 = 1 << start | 1 << (start + 2).min(8);
                e[0] = 0x25;
                e[1..3].copy_from_slice(&edges.to_le_bytes());
                e[3] = force;
            }
            Feel::Buzz => {
                zones(start);
                e[0] = 0x26;
                e[9] = BUZZ_HZ;
            }
        }
        e
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Change {
    /// A DualSense plays its own blue light after connecting, and ignores colors until that's ended.
    EndGreeting,
    Triggers { left: Trigger, right: Trigger },
    Light([u8; 3]),
    /// The heavy motor on the left and the light one on the right.
    Rumble { left: u8, right: u8 },
    /// Changes nothing. After a rumble, a DualSense ignores fine haptics until it gets a message without
    /// one. Over Bluetooth, any message makes these controllers send their full reports.
    Nothing,
}

/// Only the named part changes; the controller leaves the others as they are.
fn dualshock4(change: Change, bluetooth: bool) -> Vec<u8> {
    let mut body = [0u8; 10];
    match change {
        Change::Nothing => {}
        Change::EndGreeting | Change::Triggers { .. } => unreachable!("not in a DualShock 4"),
        Change::Rumble { left, right } => {
            body[0] = 0x01;
            (body[3], body[4]) = (right, left);
        }
        Change::Light(rgb) => {
            // Also end any blinking another program left on.
            body[0] = 0x02 | 0x04;
            body[5..8].copy_from_slice(&rgb);
        }
    }
    if !bluetooth {
        let mut m = vec![0x05];
        m.extend(body);
        m.resize(32, 0);
        return m;
    }
    let mut m = vec![0x11, 0xc0, 0];
    m.extend(body);
    sealed(m)
}

/// Over Bluetooth these controllers ignore messages without the right checksum.
fn sealed(mut m: Vec<u8>) -> Vec<u8> {
    m.resize(74, 0);
    let sum = crc32([0xa2].iter().chain(&m));
    m.extend(sum.to_le_bytes());
    m
}

fn dualsense(change: Change, bluetooth: bool, count: u8) -> Vec<u8> {
    let mut body = [0u8; 47];
    match change {
        Change::Rumble { left, right } => {
            // Its motors are made for sounds; these two ask it to act like older ones.
            body[0] = 0x01 | 0x02;
            (body[2], body[3]) = (right, left);
        }
        Change::Triggers { left, right } => {
            body[0] = 0x04 | 0x08;
            body[10..21].copy_from_slice(&right.effect());
            body[21..32].copy_from_slice(&left.effect());
        }
        Change::Nothing => {}
        Change::EndGreeting => {
            body[38] = 0x02;
            body[41] = 0x02;
        }
        Change::Light(rgb) => {
            body[1] = 0x04;
            body[44..47].copy_from_slice(&rgb);
        }
    }
    if !bluetooth {
        let mut m = vec![0x02];
        m.extend(body);
        return m;
    }
    let mut m = vec![0x31, count << 4, 0x10];
    m.extend(body);
    sealed(m)
}

fn crc32<'a>(bytes: impl IntoIterator<Item = &'a u8>) -> u32 {
    !bytes.into_iter().fold(!0u32, |crc, b| {
        (0..8).fold(crc ^ u32::from(*b), |c, _| if c & 1 == 1 { c >> 1 ^ 0xedb8_8320 } else { c >> 1 })
    })
}

fn send(device: &HidInfo, change: Change) -> Result<(), String> {
    static COUNT: AtomicU8 = AtomicU8::new(0);
    let message = match (family(device), change) {
        (Family::DualSense, _) => dualsense(change, device.bluetooth, COUNT.fetch_add(1, Ordering::Relaxed) & 15),
        (_, Change::Triggers { .. } | Change::EndGreeting) => return Err("this controller doesn't have that".into()),
        _ => dualshock4(change, device.bluetooth),
    };
    hid::write(device, &message)
}

fn family(device: &HidInfo) -> Family {
    identify::identify(device.vid, device.pid).family
}

/// End rumble mode, so the haptic channels are felt.
pub fn make_way(device: &HidInfo) -> Result<(), String> {
    send(device, Change::Nothing)
}

/// Over Bluetooth: the battery and touchpad too, not only the buttons and sticks.
pub fn ask_for_everything(device: &HidInfo) {
    if family(device) == Family::Ds4 {
        // Reading its motion calibration is the usual way to ask a DualShock 4.
        let _ = hid::open_for_features(device).map(|h| hid::get_feature(&h, device.feature_len, 0x02));
    }
    if let Err(e) = send(device, Change::Nothing) {
        log::write(&format!("couldn't ask for the battery: {e}"));
    }
}

/// Both motors, until `stop`.
pub fn shake(device: &HidInfo, strength: u8) -> Result<(), String> {
    TESTING.store(true, Ordering::Relaxed);
    send(device, Change::Rumble { left: strength, right: strength })
}

/// The ones whose greeting was ended since they connected.
#[derive(Default)]
pub struct Greeted(Mutex<HashSet<String>>);

/// The last light set in each controller, and the ones that show a low battery instead.
#[derive(Default)]
pub struct Lamps(Mutex<(HashMap<String, Light>, HashSet<String>)>);

/// Close to what Sony's controllers show by themselves.
const UNSET: Light = Light { color: [0, 0, 255], brightness: 25 };

fn send_light(app: &AppHandle, id: &str, device: &HidInfo, light: Light) -> Result<(), String> {
    let state = app.state::<Lamps>();
    let mut lamps = lock(&state.0);
    lamps.0.insert(id.into(), light);
    // It's shown once the battery charges.
    if lamps.1.contains(id) { Ok(()) } else { shine(app, id, device, light.mixed()) }
}

pub fn flash(app: &AppHandle, id: &str, device: &HidInfo, rgb: [u8; 3]) {
    let state = app.state::<Lamps>();
    let mut lamps = lock(&state.0);
    let new = lamps.1.insert(id.into());
    if let Err(e) = shine(app, id, device, rgb) {
        if new {
            log::write(&format!("couldn't show the low battery: {e}"));
        }
    }
}

pub fn end_flash(app: &AppHandle, id: &str, device: &HidInfo) {
    let state = app.state::<Lamps>();
    let mut lamps = lock(&state.0);
    lamps.1.remove(id);
    let light = lamps.0.get(id).copied().unwrap_or(UNSET);
    let _ = shine(app, id, device, light.mixed());
}

fn shine(app: &AppHandle, id: &str, device: &HidInfo, rgb: [u8; 3]) -> Result<(), String> {
    if family(device) == Family::DualSense {
        let state = app.state::<Greeted>();
        let mut greeted = lock(&state.0);
        if !greeted.contains(id) {
            send(device, Change::EndGreeting)?;
            thread::sleep(Duration::from_millis(50));
            greeted.insert(id.into());
        }
    }
    send(device, Change::Light(rgb))
}

fn explain(e: &str) -> String {
    log::write(&format!("light or rumble: {e}"));
    t!(
        "The controller didn't take it. Check that it's still connected, and close programs like DS4Windows.",
        "O controle não aceitou. Veja se ele ainda está conectado e feche programas como o DS4Windows.",
        "El mando no lo aceptó. Comprueba que siga conectado y cierra programas como DS4Windows."
    )
}

fn explain_haptics(e: &str) -> String {
    log::write(&format!("haptics: {e}"));
    t!(
        "The haptics didn't start. Check the cable, and that the controller isn't turned off in Windows' sound settings.",
        "A resposta tátil não iniciou. Veja o cabo e se o controle não está desativado nas configurações de som do Windows.",
        "La respuesta háptica no se inició. Revisa el cable y que el mando no esté desactivado en la configuración de sonido de Windows."
    )
}

async fn tell_haptics(app: AppHandle, work: impl FnOnce(&AppHandle) -> Result<(), String> + Send + 'static) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || work(&app).map_err(|e| explain_haptics(&e))).await.map_err(|e| e.to_string())?
}

async fn tell(app: AppHandle, work: impl FnOnce(&AppHandle) -> Result<(), String> + Send + 'static) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || work(&app).map_err(|e| explain(&e))).await.map_err(|e| e.to_string())?
}

fn device(app: &AppHandle, id: &str) -> Result<HidInfo, String> {
    app.state::<Bench>().lightable(id).ok_or_else(|| "no such controller".into())
}

#[tauri::command]
pub async fn set_light(app: AppHandle, id: String, light: Light) -> Result<(), String> {
    tell(app, move |app| send_light(app, &id, &device(app, &id)?, light)).await
}

#[tauri::command]
pub async fn set_triggers(app: AppHandle, id: String, left: Trigger, right: Trigger) -> Result<(), String> {
    tell(app, move |app| send(&device(app, &id)?, Change::Triggers { left, right })).await
}

fn on_cable(app: &AppHandle, id: &str) -> Result<HidInfo, String> {
    let device = device(app, id)?;
    if family(&device) == Family::DualSense && !device.bluetooth { Ok(device) } else { Err("haptics need a DualSense on a cable".into()) }
}

/// Play a short haptic effect. `strength` is in percent.
#[tauri::command]
pub async fn play_effect(app: AppHandle, id: String, effect: Effect, strength: u8) -> Result<(), String> {
    tell_haptics(app, move |app| app.state::<Haptics>().play(&id, &on_cable(app, &id)?, effect, strength)).await
}

/// Let the PC's sound be felt, this strongly in percent. `None` stops it.
#[tauri::command]
pub async fn feel_sound(app: AppHandle, id: String, strength: Option<u8>) -> Result<(), String> {
    tell_haptics(app, move |app| app.state::<Haptics>().sound(&id, &on_cable(app, &id)?, strength)).await
}

#[tauri::command]
pub fn felt_sound(id: String, haptics: State<Haptics>) -> Option<u8> {
    haptics.felt(&id)
}

/// What to set whenever this controller connects, if anything.
#[tauri::command]
pub fn kept_profile(unit: String, store: State<Mutex<Store>>) -> Option<Profile> {
    lock(&store).profiles.of(&unit)
}

/// One with nothing in it is forgotten.
#[tauri::command]
pub fn keep_profile(profile: Profile, store: State<Mutex<Store>>) -> Result<(), String> {
    lock(&store).keep_profile(profile)
}

/// A controller was just connected.
pub fn arrived(app: &AppHandle, controller: &Controller) {
    let (app, id, unit) = (app.clone(), controller.id.clone(), controller.unit.clone());
    lock(&app.state::<Greeted>().0).remove(&id);
    {
        let state = app.state::<Lamps>();
        let mut lamps = lock(&state.0);
        lamps.0.remove(&id);
        lamps.1.remove(&id);
    }
    thread::spawn(move || {
        // It sets a color of its own while it connects.
        thread::sleep(Duration::from_millis(700));
        let profile = lock(&app.state::<Mutex<Store>>()).profiles.of(&unit);
        let (Some(profile), Ok(device)) = (profile, device(&app, &id)) else { return };
        let light = profile.light.map_or(Ok(()), |l| send_light(&app, &id, &device, l));
        let triggers = profile.triggers.map_or(Ok(()), |[left, right]| send(&device, Change::Triggers { left, right }));
        if let Err(e) = light.and(triggers) {
            log::write(&format!("couldn't set what's kept for a controller: {e}"));
        }
        if profile.sound.is_none() || device.bluetooth {
            return;
        }
        // Windows takes a moment longer to set up its sound device.
        let mut result = Ok(());
        for _ in 0..8 {
            // It may have been unplugged, or changed on the screen, in the meantime.
            let kept = lock(&app.state::<Mutex<Store>>()).profiles.of(&unit).and_then(|p| p.sound);
            let (Some(strength), Ok(device)) = (kept, on_cable(&app, &id)) else { return };
            result = app.state::<Haptics>().sound(&id, &device, Some(strength));
            if result.is_ok() {
                return;
            }
            thread::sleep(Duration::from_secs(1));
        }
        log::write(&format!("couldn't let the PC's sound be felt: {result:?}"));
    });
}

/// The one that's rumbling, and which push of the button it was.
#[derive(Default)]
pub struct Rumbling(Mutex<(u64, Option<Motors>)>);

const RUMBLE_MS: u64 = 1000;
/// A Switch controller stops by itself unless it's told again this often.
const SWITCH_MS: u64 = 50;

impl Motors {
    fn run(&self, left: u8, right: u8) -> Result<(), String> {
        match self {
            Motors::Sony(d) => {
                send(d, Change::Rumble { left, right })?;
                TESTING.store(true, Ordering::Relaxed);
                Ok(())
            }
            Motors::Switch(d) => hid::write(d, &switch::rumble(left, right)),
            Motors::EightBitDo(d) => hid::write(d, &[0x05, left, right, 0, 0]),
            Motors::Xbox(slot) => xinput::rumble(*slot, left, right),
        }
    }

    fn stop(&self) {
        if let Motors::Sony(d) = self {
            stop(d);
        } else if self.run(0, 0).is_err() {
            thread::sleep(Duration::from_millis(50));
            let _ = self.run(0, 0);
        }
    }
}

/// Fettle's own rumble is going, so haptics shouldn't end it.
static TESTING: AtomicBool = AtomicBool::new(false);
pub fn testing_rumble() -> bool {
    TESTING.load(Ordering::Relaxed)
}

pub fn stop(device: &HidInfo) {
    TESTING.store(false, Ordering::Relaxed);
    let still = Change::Rumble { left: 0, right: 0 };
    // The motors keep going until told otherwise, so one lost message shouldn't leave them on.
    if send(device, still).is_err() {
        thread::sleep(Duration::from_millis(50));
        let _ = send(device, still);
    }
    if family(device) == Family::DualSense {
        let _ = make_way(device);
    }
}

/// Rumble for a second. The screen can't forget to stop it: that happens here.
#[tauri::command]
pub async fn rumble(app: AppHandle, id: String, left: u8, right: u8) -> Result<(), String> {
    tell(app, move |app| {
        let motors = app.state::<Bench>().motors(&id).ok_or("no such controller")?;
        let state = app.state::<Rumbling>();
        let mut now = lock(&state.0);
        if let Some(other) = now.1.take_if(|m| *m != motors) {
            other.stop();
        }
        let again = matches!(motors, Motors::Switch(_));
        if let Motors::Switch(d) = &motors {
            hid::write(d, &switch::allow_rumble())?;
        }
        motors.run(left, right)?;
        *now = (now.0 + 1, Some(motors));
        let (app, push) = (app.clone(), now.0);
        thread::spawn(move || {
            let state = app.state::<Rumbling>();
            let (times, pause) = if again { (RUMBLE_MS / SWITCH_MS, SWITCH_MS) } else { (1, RUMBLE_MS) };
            for time in 1..=times {
                thread::sleep(Duration::from_millis(pause));
                let mut now = lock(&state.0);
                if now.0 != push {
                    return;
                }
                if time == times {
                    if let Some(motors) = now.1.take() {
                        motors.stop();
                    }
                } else if let Some(motors) = &now.1 {
                    let _ = motors.run(left, right);
                }
            }
        });
        Ok(())
    })
    .await
}

/// Fettle is closing.
pub fn closing(app: &AppHandle) {
    let flashing: Vec<String> = lock(&app.state::<Lamps>().0).1.iter().cloned().collect();
    for id in flashing {
        if let Ok(device) = device(app, &id) {
            stop(&device);
            end_flash(app, &id, &device);
        }
    }
    if let Some(motors) = lock(&app.state::<Rumbling>().0).1.take() {
        motors.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksum_matches_the_standard_one() {
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
    }

    #[test]
    fn light_by_cable() {
        let m = dualshock4(Change::Light([1, 2, 3]), false);
        assert_eq!((m.len(), &m[..11]), (32, &[0x05, 0x06, 0, 0, 0, 0, 1, 2, 3, 0, 0][..]));
    }

    #[test]
    fn rumble_by_cable_leaves_the_light_alone() {
        let m = dualshock4(Change::Rumble { left: 200, right: 100 }, false);
        assert_eq!(&m[..9], &[0x05, 0x01, 0, 0, 100, 200, 0, 0, 0]);
    }

    #[test]
    fn bluetooth_has_the_same_body_and_a_checksum() {
        let m = dualshock4(Change::Light([1, 2, 3]), true);
        assert_eq!((m.len(), &m[..11]), (78, &[0x11, 0xc0, 0, 0x06, 0, 0, 0, 0, 1, 2, 3][..]));
        // A message followed by its own checksum always comes out at this number.
        assert_eq!(crc32([0xa2].iter().chain(&m)), 0x2144_df1c);
    }

    #[test]
    fn dualsense_messages() {
        let m = dualsense(Change::Light([1, 2, 3]), false, 0);
        assert_eq!((m.len(), m[0], m[1], m[2], &m[45..]), (48, 0x02, 0, 0x04, &[1, 2, 3][..]));
        let m = dualsense(Change::Rumble { left: 200, right: 100 }, false, 0);
        assert_eq!(&m[..5], &[0x02, 0x03, 0, 100, 200]);
        let m = dualsense(Change::Light([1, 2, 3]), true, 5);
        assert_eq!((m.len(), &m[..5], &m[47..50]), (78, &[0x31, 0x50, 0x10, 0, 0x04][..], &[1, 2, 3][..]));
        assert_eq!(crc32([0xa2].iter().chain(&m)), 0x2144_df1c);
    }

    #[test]
    fn each_trigger_gets_its_own_effect() {
        let normal = Trigger { feel: Feel::Normal, start: 0, strength: 1 };
        let firm = Trigger { feel: Feel::Firm, start: 8, strength: 8 };
        assert_eq!(firm.effect(), [0x21, 0, 0b11, 0, 0, 0, 0b0011_1111, 0, 0, 0, 0]);
        let click = Trigger { feel: Feel::Click, start: 3, strength: 4 };
        assert_eq!(click.effect()[..4], [0x25, 0b0010_1000, 0, 3]);
        let buzz = Trigger { feel: Feel::Buzz, start: 9, strength: 8 };
        assert_eq!(buzz.effect(), [0x26, 0, 0b10, 0, 0, 0, 0b0011_1000, 0, 0, BUZZ_HZ, 0]);
        let m = dualsense(Change::Triggers { left: click, right: normal }, false, 0);
        assert_eq!((m[1], m[11], m[22]), (0x0c, 0x05, 0x25));
    }

    #[test]
    fn a_click_stays_where_the_controller_allows_it() {
        for start in 0..=255 {
            let e = Trigger { feel: Feel::Click, start, strength: 255 }.effect();
            let edges = u16::from_le_bytes([e[1], e[2]]);
            assert!(edges.count_ones() == 2 && edges.trailing_zeros() >= 2 && edges < 1 << 9 && e[3] <= 7, "{start}");
        }
    }

    #[test]
    fn brightness_scales_the_color() {
        assert_eq!(Light { color: [255, 100, 0], brightness: 50 }.mixed(), [127, 50, 0]);
        assert_eq!(Light { color: [255, 100, 0], brightness: 250 }.mixed(), [255, 100, 0]);
    }

    /// Measures with the controller's own motion sensor whether each thing really moves it. Leave it lying
    /// on the table. Without a cable, the haptics are left out: `cargo test real_dualsense_moves -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_dualsense_moves() {
        let device = hid::paths()
            .iter()
            .filter_map(|p| hid::describe(p))
            .find(|i| i.gamepad && family(i) == Family::DualSense)
            .expect("no PS5 controller");
        // Over Bluetooth everything is one byte later, in a report with another number.
        let (number, late) = if device.bluetooth { (0x31, 1) } else { (0x01, 0) };
        println!("sound device number: {:?}", hid::container(&device));
        let mut listener = hid::Listener::open(&device).unwrap();
        let mut measure = |what: &str| {
            let (end, mut all) = (std::time::Instant::now() + Duration::from_millis(900), Vec::new());
            let mut status = (0, 0);
            while std::time::Instant::now() < end {
                if let Ok(Some(r)) = listener.next(100) {
                    if r[0] != number || r.len() < 60 {
                        continue;
                    }
                    let r = &r[late..];
                    all.push([22, 24, 26].map(|i| f64::from(i16::from_le_bytes([r[i], r[i + 1]]))));
                    status = (r[43], r[42]);
                }
            }
            let n = all.len() as f64;
            let shake: f64 = (0..3)
                .map(|c| {
                    let mean = all.iter().map(|a| a[c]).sum::<f64>() / n;
                    all.iter().map(|a| (a[c] - mean).powi(2)).sum::<f64>() / n
                })
                .sum::<f64>()
                .sqrt();
            println!("{what:28} shake {shake:7.1}   trigger status {:02x} {:02x}", status.0, status.1);
        };
        let firm = Trigger { feel: Feel::Firm, start: 0, strength: 8 };
        let normal = Trigger { feel: Feel::Normal, ..firm };
        let haptics = Haptics::default();
        measure("lying still");
        if device.bluetooth {
            send(&device, Change::Rumble { left: 160, right: 160 }).unwrap();
            thread::sleep(Duration::from_millis(100));
            measure("rumble");
            stop(&device);
            thread::sleep(Duration::from_millis(500));
            measure("after rumble");
            send(&device, Change::Triggers { left: firm, right: Trigger { feel: Feel::Click, start: 4, strength: 8 } }).unwrap();
            thread::sleep(Duration::from_millis(300));
            measure("left firm, right click");
            send(&device, Change::Triggers { left: normal, right: normal }).unwrap();
            thread::sleep(Duration::from_millis(300));
            measure("triggers normal");
            return;
        }
        for effect in [Effect::Heartbeat, Effect::Rain, Effect::Engine] {
            println!("{:?}", haptics.play("x", &device, effect, 100));
            thread::sleep(Duration::from_millis(900));
            measure(&format!("{effect:?}"));
            thread::sleep(Duration::from_millis(1700));
        }
        measure("still again");
        send(&device, Change::Rumble { left: 160, right: 160 }).unwrap();
        thread::sleep(Duration::from_millis(100));
        measure("rumble");
        make_way(&device).unwrap();
        thread::sleep(Duration::from_millis(100));
        measure("rumble, made way");
        stop(&device);
        thread::sleep(Duration::from_millis(500));
        measure("after rumble");
        println!("{:?}", haptics.play("x", &device, Effect::Engine, 100));
        thread::sleep(Duration::from_millis(900));
        measure("engine after rumble");
        thread::sleep(Duration::from_millis(1700));
        println!("{:?}", haptics.sound("x", &device, Some(100)));
        thread::sleep(Duration::from_millis(500));
        measure("PC's sound, silent");
        // A low tone out of the PC's speakers.
        let mut wav = Vec::new();
        let samples: Vec<u8> = (0..48_000 * 5 / 2)
            .flat_map(|i| (((i as f32 / 48_000.0 * 60.0 * std::f32::consts::TAU).sin() * 6000.0) as i16).to_le_bytes())
            .collect();
        wav.extend(b"RIFF");
        wav.extend((36 + samples.len() as u32).to_le_bytes());
        wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
        wav.extend(48_000u32.to_le_bytes());
        wav.extend(96_000u32.to_le_bytes());
        wav.extend(b"\x02\0\x10\0data");
        wav.extend((samples.len() as u32).to_le_bytes());
        wav.extend(samples);
        let file = std::env::temp_dir().join("fettle-tone.wav");
        std::fs::write(&file, wav).unwrap();
        let mut player = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", &format!("(New-Object Media.SoundPlayer '{}').PlaySync()", file.display())])
            .spawn()
            .unwrap();
        for _ in 0..4 {
            measure("PC's sound");
        }
        player.wait().unwrap();
        std::fs::remove_file(file).unwrap();
        println!("{:?}", haptics.sound("x", &device, None));
        thread::sleep(Duration::from_millis(500));
        measure("PC's sound off");
        println!("{:?}", send(&device, Change::Triggers { left: firm, right: Trigger { feel: Feel::Click, start: 4, strength: 8 } }));
        thread::sleep(Duration::from_millis(300));
        measure("left firm, right click");
        println!("{:?}", send(&device, Change::Triggers { left: normal, right: normal }));
        thread::sleep(Duration::from_millis(300));
        measure("triggers normal");
    }

    /// Goes red, green, blue, then rumbles left and right. With a PS4 or PS5 controller connected:
    /// `cargo test real_light_and_rumble -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_light_and_rumble() {
        let device = hid::paths()
            .iter()
            .filter_map(|p| hid::describe(p))
            .find(|i| i.gamepad && matches!(family(i), Family::Ds4 | Family::DualSense))
            .expect("no PS4 or PS5 controller");
        println!("bluetooth: {}, message length: {}", device.bluetooth, device.output_len);
        for rgb in [[255, 0, 0], [0, 255, 0], [0, 0, 255]] {
            println!("light {rgb:?}: {:?}", send(&device, Change::Light(rgb)));
            thread::sleep(Duration::from_millis(1200));
        }
        for (left, right) in [(160, 0), (0, 160)] {
            println!("rumble {left} {right}: {:?}", send(&device, Change::Rumble { left, right }));
            thread::sleep(Duration::from_millis(700));
            stop(&device);
            thread::sleep(Duration::from_millis(500));
        }
    }
}
