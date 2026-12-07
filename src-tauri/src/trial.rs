//! Calibration as the Calibrate page sees it: one trial at a time, each step in order, and a record of
//! the original on the PC before anything changes.

use crate::{
    bench::{Bench, lock},
    calibrate::{self, Error, Link, Memory, SAMPLES, Usb},
    log,
    store::{Outcome, Store},
};
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

/// A controller that's in the middle of finding its new center.
struct Centering {
    unit: String,
    link: Usb,
    samples: u32,
}

/// Locked for a whole step, so two never reach a controller at once.
#[derive(Default)]
pub struct Trial(Mutex<Option<Centering>>);

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Readiness {
    Ready,
    /// It doesn't answer like one that can be calibrated.
    Refused,
    /// Its own software has to be updated first.
    Old,
    /// A trial is in it, waiting to be saved or dropped.
    Pending,
    /// A trial was cut off before its end.
    Unfinished,
}

fn connect(app: &AppHandle, unit: &str) -> Result<Usb, Error> {
    let (info, model) = app.state::<Bench>().calibratable(unit).ok_or_else(|| Error::Lost("not on a cable".into()))?;
    Usb::open(info, model)
}

/// What to tell the user. The details go to the log.
fn explain(e: &Error) -> String {
    log::write(&format!("calibration: {e:?}"));
    match e {
        Error::Lost(_) => t!(
            "The controller stopped answering. Check the cable, then look again.",
            "O controle parou de responder. Confira o cabo e verifique de novo.",
            "El mando dejó de responder. Revisa el cable y vuelve a comprobar."
        ),
        Error::Refused(_) | Error::Old => t!(
            "The controller didn't answer the way an original one should, so Fettle stopped.",
            "O controle não respondeu como um original deveria, então o Fettle parou.",
            "El mando no respondió como debería uno original, así que Fettle se detuvo."
        ),
        Error::NoRestart => t!(
            "The controller didn't restart by itself. Unplug it, hold the PS button for 10 seconds until its light goes off, plug it in and look again.",
            "O controle não reiniciou sozinho. Tire o cabo, segure o botão PS por 10 segundos até a luz apagar, conecte e verifique de novo.",
            "El mando no se reinició solo. Desconéctalo, mantén el botón PS 10 segundos hasta que se apague la luz, conéctalo y vuelve a comprobar."
        ),
        Error::NotRecorded(message) => message.clone(),
        Error::Unproven(_) => t!(
            "The controller was told to save, but Fettle couldn't confirm it. The new center may be permanent. A checkup shows how the sticks are now.",
            "O controle recebeu a ordem de salvar, mas o Fettle não conseguiu confirmar. O novo centro pode ser permanente. Um checkup mostra como os analógicos estão agora.",
            "El mando recibió la orden de guardar, pero Fettle no pudo confirmarlo. El nuevo centro puede ser permanente. Un chequeo muestra cómo están los sticks ahora."
        ),
    }
}

/// Run a step away from the window, which would freeze otherwise.
async fn step<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&AppHandle, &mut Option<Centering>) -> Result<T, Error> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trial = app.state::<Trial>();
        let mut centering = lock(&trial.0);
        work(&app, &mut centering).map_err(|e| explain(&e))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn store(app: &AppHandle) -> tauri::State<'_, Mutex<Store>> {
    app.state::<Mutex<Store>>()
}

/// Can this controller be calibrated, and is there something left from last time? Only asks questions.
#[tauri::command]
pub async fn calibration_check(app: AppHandle, unit: String) -> Result<Readiness, String> {
    step(app, move |app, centering| {
        // Only asked when nobody is centering any more. Its record stays open, which gives the answer.
        drop(centering.take_if(|c| c.unit == unit));
        let now = match connect(app, &unit).and_then(|mut link| calibrate::check(&mut link)) {
            Ok(now) => now,
            Err(Error::Refused(why)) => {
                log::write(&format!("calibration isn't possible: {why}"));
                return Ok(Readiness::Refused);
            }
            Err(Error::Old) => return Ok(Readiness::Old),
            Err(e) => return Err(e),
        };
        let state = store(app);
        let mut store = lock(&state);
        let Some(last) = store.open_trial(&unit) else { return Ok(Readiness::Ready) };
        Ok(match last.trial {
            Some(trial) if trial == now => Readiness::Pending,
            // It restarted by itself, for example by going to sleep, and the trial is gone.
            // Without a finished trial that can't be told: the numbers only change at the end.
            Some(_) if last.original == now => {
                // If this can't be saved, the same question is simply answered again next time.
                let _ = store.close_trial(&unit, Outcome::Dropped);
                Readiness::Ready
            }
            _ => Readiness::Unfinished,
        })
    })
    .await
}

/// When the original numbers were written down, if this controller has others now and can take them back.
/// Only asks questions.
#[tauri::command]
pub async fn calibration_original(app: AppHandle, unit: String) -> Result<Option<u64>, String> {
    step(app, move |app, _| {
        let Some(first) = lock(&store(app)).first_calibration(&unit) else { return Ok(None) };
        let mut link = connect(app, &unit)?;
        if !calibrate::restorable(link.model(), &first.original) {
            return Ok(None);
        }
        Ok((calibrate::read_memory(&mut link)? != first.original).then_some(first.at))
    })
    .await
}

/// Put those numbers back, as a trial that's then saved or dropped like any other.
#[tauri::command]
pub async fn calibration_restore(app: AppHandle, unit: String) -> Result<(), String> {
    step(app, move |app, centering| {
        if centering.is_some() || lock(&store(app)).open_trial(&unit).is_some() {
            return Err(Error::Refused("a trial is already open".into()));
        }
        let first = lock(&store(app)).first_calibration(&unit);
        let original = first.ok_or_else(|| Error::Refused("no original is recorded".into()))?.original;
        let mut link = connect(app, &unit)?;
        let done = calibrate::restore(&mut link, &original, |now| lock(&store(app)).begin_trial(&unit, now.clone()))
            .and_then(|()| lock(&store(app)).tried(&unit, original).map_err(Error::NotRecorded));
        if done.is_err() {
            // Does nothing if it failed before anything was recorded, and so before anything was changed.
            abandon(app, &unit, link);
        }
        done
    })
    .await
}

#[tauri::command]
pub async fn calibration_begin(app: AppHandle, unit: String) -> Result<(), String> {
    step(app, move |app, centering| {
        // One that was unplugged halfway. Its record stays open for when it's back.
        if let Some(mut other) = centering.take() {
            other.link.restart_and_leave();
        }
        if lock(&store(app)).open_trial(&unit).is_some() {
            return Err(Error::Refused("a trial is already open".into()));
        }
        let mut link = connect(app, &unit)?;
        let begun = calibrate::begin(&mut link, |original| {
            lock(&store(app)).begin_trial(&unit, original.clone())
        });
        if let Err(e) = begun {
            if !matches!(e, Error::NotRecorded(_)) {
                abandon(app, &unit, link);
            }
            return Err(e);
        }
        *centering = Some(Centering { unit, link, samples: 0 });
        Ok(())
    })
    .await
}

/// After something went wrong before the end: restart it, which drops everything.
fn abandon(app: &AppHandle, unit: &str, mut link: Usb) {
    let state = store(app);
    let Some(original) = lock(&state).open_trial(unit).map(|t| t.original) else { return };
    match calibrate::go_back(&mut link, &original) {
        Ok(true) => {
            let _ = lock(&state).close_trial(unit, Outcome::Dropped);
        }
        // Left open: the next check sees what's in the controller and asks the user.
        other => log::write(&format!("calibration: dropping an unfinished trial: {other:?}")),
    }
}

#[tauri::command]
pub async fn calibration_sample(app: AppHandle, unit: String) -> Result<(), String> {
    step(app, move |app, centering| {
        let Some(mut c) = centering.take_if(|c| c.unit == unit) else {
            return Err(Error::Refused("no trial is running".into()));
        };
        match calibrate::sample(&mut c.link) {
            Ok(()) => {
                c.samples += 1;
                *centering = Some(c);
                Ok(())
            }
            Err(e) => {
                abandon(app, &unit, c.link);
                Err(e)
            }
        }
    })
    .await
}

#[tauri::command]
pub async fn calibration_finish(app: AppHandle, unit: String) -> Result<(), String> {
    step(app, move |app, centering| {
        let Some(mut c) = centering.take_if(|c| c.unit == unit && c.samples >= SAMPLES) else {
            return Err(Error::Refused("the trial isn't ready to finish".into()));
        };
        let done = calibrate::finish(&mut c.link)
            .and_then(|trial: Memory| lock(&store(app)).tried(&unit, trial).map_err(Error::NotRecorded));
        if done.is_err() {
            abandon(app, &unit, c.link);
        }
        done
    })
    .await
}

/// Save the trial in the controller. `true`: it restarted and the new calibration was still there.
#[tauri::command]
pub async fn calibration_keep(app: AppHandle, unit: String) -> Result<bool, String> {
    step(app, move |app, _| {
        let trial = lock(&store(app)).open_trial(&unit).and_then(|t| t.trial);
        let trial = trial.ok_or_else(|| Error::Refused("nothing to save".into()))?;
        let mut link = connect(app, &unit)?;
        calibrate::keep(&mut link, &trial, || {
            let _ = lock(&store(app)).close_trial(&unit, Outcome::Saved);
        })
    })
    .await
}

/// Drop the trial. `false`: the controller restarted but kept it, so it's permanent after all.
#[tauri::command]
pub async fn calibration_back(app: AppHandle, unit: String) -> Result<bool, String> {
    step(app, move |app, centering| {
        let Some(open) = lock(&store(app)).open_trial(&unit) else { return Ok(true) };
        // A new connection: the old one is dead if the cable was out in between.
        drop(centering.take_if(|c| c.unit == unit));
        let mut link = connect(app, &unit)?;
        let restored = calibrate::go_back(&mut link, &open.original)?;
        let outcome = if restored { Outcome::Dropped } else { Outcome::Stuck };
        lock(&store(app)).close_trial(&unit, outcome).map_err(Error::NotRecorded)?;
        Ok(restored)
    })
    .await
}

/// Fettle is closing: don't leave a controller in the middle of finding its center.
/// A controller has a trial in it, or is being asked something.
pub fn busy(app: &AppHandle) -> bool {
    app.state::<Trial>().0.try_lock().map_or(true, |centering| centering.is_some())
}

pub fn closing(app: &AppHandle) {
    if let Ok(mut centering) = app.state::<Trial>().0.try_lock() {
        if let Some(mut c) = centering.take() {
            c.link.restart_and_leave();
        }
    }
}
