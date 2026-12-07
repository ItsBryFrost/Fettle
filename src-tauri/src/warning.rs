//! Low battery: the light goes back and forth between yellow and red until the controller charges, and it
//! rumbles three times, each weaker than the last.

use crate::{
    bench::{Battery, Bench, lock},
    hid::HidInfo,
    lights, log,
    store::Store,
};
use std::{
    collections::HashMap,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};

const FLASH: Duration = Duration::from_millis(500);
const YELLOW: [u8; 3] = [255, 170, 0];
const RED: [u8; 3] = [255, 0, 0];
/// Strength, how long, and the pause after it.
const RUMBLE: [(u8, u64, u64); 3] = [(230, 350, 200), (150, 300, 250), (90, 250, 0)];
const RUMBLE_AGAIN: Duration = Duration::from_secs(5 * 60);
const TRIAL: Duration = Duration::from_secs(4);

/// These controllers count in tenths, so 10% is noticed when the last tenth begins. One that has warned
/// goes on at the next tenth too, or it would start and stop around the edge.
fn is_low(warning: bool, battery: Option<Battery>) -> bool {
    match battery {
        Some(b) => !b.charging && b.percent <= if warning { 15 } else { 10 },
        None => warning,
    }
}

/// Someone wants to see what it's like, until then.
#[derive(Default)]
pub struct Trial(Mutex<Option<Instant>>);

#[tauri::command]
pub fn try_warning(trial: State<Trial>, bench: State<Bench>) -> Result<(), String> {
    if bench.batteries().is_empty() {
        return Err(t!("Connect a PS4 or PS5 controller to try it.", "Conecte um controle de PS4 ou PS5 para testar.", "Conecta un mando de PS4 o PS5 para probarlo."));
    }
    *lock(&trial.0) = Some(Instant::now() + TRIAL);
    Ok(())
}

pub fn is_on(app: &AppHandle) -> bool {
    lock(&app.state::<Mutex<Store>>()).settings.warn_battery
}

/// One controller, for as long as it's connected.
struct Pad {
    since: Instant,
    asked: u32,
    low: bool,
    /// It's flashing, because of the battery or for a trial.
    flashing: bool,
    red: bool,
    rumbled: Option<Instant>,
}

fn rumble(device: HidInfo) {
    thread::spawn(move || {
        for (strength, on, pause) in RUMBLE {
            let _ = lights::shake(&device, strength);
            thread::sleep(Duration::from_millis(on));
            lights::stop(&device);
            thread::sleep(Duration::from_millis(pause));
        }
    });
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let mut pads: HashMap<String, Pad> = HashMap::new();
        let mut last_trial = None;
        loop {
            let on = is_on(&app);
            let trial = lock(&app.state::<Trial>().0).filter(|until| Instant::now() < *until);
            let new_trial = trial.is_some() && trial != last_trial;
            last_trial = trial;
            let here = app.state::<Bench>().batteries();
            pads.retain(|id, _| here.iter().any(|(i, ..)| i == id));
            for (id, device, battery) in here {
                let pad = pads.entry(id.clone()).or_insert_with(|| Pad {
                    since: Instant::now(),
                    asked: 0,
                    low: false,
                    flashing: false,
                    red: false,
                    rumbled: None,
                });
                // Over Bluetooth they leave the battery out until a program sends them something.
                if on && device.bluetooth && battery.is_none() && pad.asked < 3 && pad.since.elapsed().as_secs() >= 3 * u64::from(pad.asked + 1) {
                    pad.asked += 1;
                    lights::ask_for_everything(&device);
                }
                let low = on && is_low(pad.low, battery);
                if low != pad.low {
                    log::write(if low { "low battery warning started" } else { "low battery warning ended" });
                }
                pad.low = low;
                if pad.low || trial.is_some() {
                    pad.flashing = true;
                    pad.red = !pad.red;
                    lights::flash(&app, &id, &device, if pad.red { RED } else { YELLOW });
                    if new_trial || (pad.low && pad.rumbled.is_none_or(|t| t.elapsed() > RUMBLE_AGAIN)) {
                        pad.rumbled = Some(Instant::now());
                        rumble(device);
                    }
                } else if std::mem::take(&mut pad.flashing) {
                    pad.rumbled = None;
                    lights::end_flash(&app, &id, &device);
                }
            }
            thread::sleep(FLASH);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warns_in_the_last_tenth_until_it_charges() {
        let at = |percent, charging| Some(Battery { percent, charging });
        assert!(is_low(false, at(5, false)));
        assert!(!is_low(false, at(15, false)));
        assert!(is_low(true, at(15, false)), "doesn't start and stop around the edge");
        assert!(!is_low(true, at(25, false)));
        assert!(!is_low(true, at(5, true)));
        assert!(!is_low(false, None));
        assert!(is_low(true, None), "a report without it isn't a charge");
    }

    #[test]
    fn each_rumble_is_weaker() {
        assert!(RUMBLE.windows(2).all(|w| w[0].0 > w[1].0));
    }
}
