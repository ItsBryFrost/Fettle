//! Everything Fettle remembers in one file, to keep safe or take to another PC.
//!
//! Restoring never removes a calibration record from this PC: it may be the only copy of a controller's original
//! numbers. Checkups are added too, up to the usual number for each controller.

use crate::{
    bench::{Bench, lock},
    lights, log,
    store::{Calibrations, Checkups, Profiles, Settings, Shelf, Store, now, parse_value},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::HashSet, fs, sync::Mutex};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const FORMAT: &str = "fettle-backup";
const VERSION: u64 = 1;

pub struct Backup {
    pub at: u64,
    pub settings: Settings,
    pub checkups: Checkups,
    pub calibrations: Calibrations,
    pub profiles: Profiles,
    pub shelf: Shelf,
}

/// One that was opened and waits for the user's yes.
#[derive(Default)]
pub struct Opened(Mutex<Option<Backup>>);

/// What the question about it says.
#[derive(Serialize)]
pub struct Summary {
    at: u64,
    checkups: usize,
    controllers: usize,
}

impl Backup {
    fn summary(&self) -> Summary {
        let units = self.checkups.checkups.iter().map(|c| &c.unit);
        let units = units.chain(self.calibrations.calibrations.iter().map(|c| &c.unit));
        let units: HashSet<&String> = units.chain(self.profiles.profiles.iter().map(|p| &p.unit)).collect();
        Summary { at: self.at, checkups: self.checkups.checkups.len(), controllers: units.len() }
    }
}

fn write(store: &Store) -> Value {
    json!({
        "format": FORMAT,
        "version": VERSION,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "at": now(),
        "settings": store.settings,
        "checkups": store.checkups,
        "calibrations": store.calibrations,
        "profiles": store.profiles,
        "shelf": store.shelf,
    })
}

fn read(bytes: &[u8]) -> Result<Backup, String> {
    let not_ours = |why: String| {
        log::write(&format!("couldn't open a backup: {why}"));
        t!(
            "This isn't a Fettle backup, or it's damaged. Nothing was changed.",
            "Este não é um backup do Fettle, ou está danificado. Nada foi alterado.",
            "Esta no es una copia de seguridad de Fettle, o está dañada. No se cambió nada."
        )
    };
    let mut file: Value = serde_json::from_slice(bytes).map_err(|e| not_ours(e.to_string()))?;
    if file["format"] != FORMAT {
        return Err(not_ours("another kind of file".into()));
    }
    if file["version"].as_u64().is_none_or(|v| v > VERSION) {
        return Err(t!(
            "This backup comes from a newer Fettle. Update Fettle, then try again.",
            "Este backup vem de um Fettle mais novo. Atualize o Fettle e tente de novo.",
            "Esta copia viene de un Fettle más nuevo. Actualiza Fettle e inténtalo de nuevo."
        ));
    }
    Ok(Backup {
        at: file["at"].as_u64().unwrap_or(0),
        settings: parse_value::<Settings>(file["settings"].take()).map_err(not_ours)?.sensible(),
        checkups: parse_value(file["checkups"].take()).map_err(not_ours)?,
        calibrations: parse_value(file["calibrations"].take()).map_err(not_ours)?,
        profiles: parse_value(file["profiles"].take()).map_err(not_ours)?,
        // Backups from before there was one don't have it.
        shelf: if file["shelf"].is_null() { Shelf::default() } else { parse_value(file["shelf"].take()).map_err(not_ours)? },
    })
}

async fn away<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

/// Ask where to put it. `false`: the user changed their mind.
#[tauri::command]
pub async fn back_up(name: String, window: WebviewWindow) -> Result<bool, String> {
    away(move || {
        let dialog = window.dialog().file().set_parent(&window).set_file_name(name).add_filter("Fettle", &["json"]);
        let Some(path) = dialog.blocking_save_file() else { return Ok(false) };
        let text = write(&lock(&window.state::<Mutex<Store>>()));
        let written = path.into_path().map_err(|e| e.to_string()).and_then(|p| {
            fs::write(p, serde_json::to_vec_pretty(&text).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        });
        written.map(|()| true).map_err(|e| {
            log::write(&format!("couldn't write a backup: {e}"));
            t!(
                "The backup couldn't be saved there. Try another folder.",
                "Não foi possível salvar o backup ali. Tente outra pasta.",
                "No se pudo guardar la copia ahí. Prueba otra carpeta."
            )
        })
    })
    .await
}

/// Ask which one, and look inside without changing anything. `None`: the user changed their mind.
#[tauri::command]
pub async fn open_backup(window: WebviewWindow) -> Result<Option<Summary>, String> {
    away(move || {
        let dialog = window.dialog().file().set_parent(&window).add_filter("Fettle", &["json"]);
        let Some(path) = dialog.blocking_pick_file() else { return Ok(None) };
        let bytes = path.into_path().map_err(|e| e.to_string()).and_then(|p| fs::read(p).map_err(|e| e.to_string())).map_err(|e| {
            log::write(&format!("couldn't read a backup: {e}"));
            t!("The file couldn't be opened.", "Não foi possível abrir o arquivo.", "No se pudo abrir el archivo.")
        })?;
        let backup = read(&bytes)?;
        let summary = backup.summary();
        *lock(&window.state::<Opened>().0) = Some(backup);
        Ok(Some(summary))
    })
    .await
}

/// Restore the one that was opened. Returns its settings.
#[tauri::command]
pub async fn restore_backup(app: AppHandle) -> Result<Settings, String> {
    away(move || {
        let backup = lock(&app.state::<Opened>().0).take().ok_or("no backup is open")?;
        let settings = {
            let state = app.state::<Mutex<Store>>();
            let mut store = lock(&state);
            let before = serde_json::to_vec_pretty(&write(&store)).map_err(|e| e.to_string())?;
            store.restore(backup, &before)?;
            store.settings.clone()
        };
        crate::l10n::set(settings.language.as_deref());
        log::write("restored a backup");
        // Set what's kept in the ones that are already here.
        for controller in app.state::<Bench>().controllers() {
            if lock(&app.state::<Mutex<Store>>()).profiles.of(&controller.unit).is_some() {
                lights::arrived(&app, &controller);
            }
        }
        Ok(settings)
    })
    .await
}

/// The user said no.
#[tauri::command]
pub fn forget_backup(opened: State<Opened>) {
    *lock(&opened.0) = None;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        lights::Light,
        store::{Outcome, Profile, Shelved},
    };

    fn folder(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("fettle-backup-{name}-{}", now()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn profile(unit: &str, red: u8) -> Profile {
        Profile { unit: unit.into(), light: Some(Light { color: [red, 0, 0], brightness: 50 }), triggers: None, sound: None }
    }

    fn bytes(store: &Store) -> Vec<u8> {
        serde_json::to_vec(&write(store)).unwrap()
    }

    #[test]
    fn everything_comes_back_on_an_empty_pc() {
        let (a, b) = (folder("from"), folder("to"));
        let mut old = Store::open(a.clone());
        old.settings.theme = "light".into();
        old.add_checkup("pad".into(), json!({ "l2": 1 })).unwrap();
        old.begin_trial("pad", "original".into()).unwrap();
        old.close_trial("pad", Outcome::Saved).unwrap();
        old.keep_profile(profile("pad", 1)).unwrap();
        old.change_shelf(|s| s.push(Shelved { id: "1".into(), data: "03".into() })).unwrap();
        let backup = read(&bytes(&old)).unwrap();
        let s = backup.summary();
        assert_eq!((s.checkups, s.controllers), (1, 1));
        Store::open(b.clone()).restore(backup, b"before").unwrap();
        let new = Store::open(b.clone());
        assert_eq!((&new.settings, &new.checkups), (&old.settings, &old.checkups));
        assert_eq!((&new.calibrations, &new.profiles, &new.shelf), (&old.calibrations, &old.profiles, &old.shelf));
        let kept = fs::read_dir(&b).unwrap().flatten().find(|e| e.file_name().to_string_lossy().starts_with("before-restore-"));
        assert_eq!(fs::read(kept.unwrap().path()).unwrap(), b"before");
        fs::remove_dir_all(a).unwrap();
        fs::remove_dir_all(b).unwrap();
    }

    #[test]
    fn restoring_never_loses_a_record() {
        let dir = folder("merge");
        let mut store = Store::open(dir.clone());
        store.begin_trial("pad", "first".into()).unwrap();
        store.keep_profile(profile("pad", 1)).unwrap();
        let backup = bytes(&store); // its trial is still open in there
        store.close_trial("pad", Outcome::Saved).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        store.begin_trial("pad", "second".into()).unwrap();
        store.add_checkup("pad".into(), json!(2)).unwrap();
        store.keep_profile(profile("pad", 9)).unwrap();
        store.keep_profile(profile("other", 5)).unwrap();
        let (calibrations, checkups) = (store.calibrations.clone(), store.checkups.clone());
        for _ in 0..2 {
            store.restore(read(&backup).unwrap(), b"").unwrap();
            assert_eq!((&store.calibrations, &store.checkups), (&calibrations, &checkups), "what's here is newer");
        }
        assert_eq!((store.profiles.of("pad"), store.profiles.of("other")), (Some(profile("pad", 1)), Some(profile("other", 5))));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_trial_from_a_backup_is_not_still_running() {
        let (a, b) = (folder("open-from"), folder("open-to"));
        let mut old = Store::open(a.clone());
        old.begin_trial("pad", "original".into()).unwrap();
        let mut new = Store::open(b.clone());
        std::thread::sleep(std::time::Duration::from_millis(5));
        new.begin_trial("pad", "later".into()).unwrap();
        new.close_trial("pad", Outcome::Saved).unwrap();
        new.restore(read(&bytes(&old)).unwrap(), b"").unwrap();
        assert!(new.open_trial("pad").is_none());
        assert_eq!(new.first_calibration("pad").unwrap().original, "original", "the oldest one is the original");
        fs::remove_dir_all(a).unwrap();
        fs::remove_dir_all(b).unwrap();
    }

    #[test]
    fn other_files_are_refused() {
        let dir = folder("refuse");
        let good = write(&Store::open(dir.clone()));
        assert!(read(&serde_json::to_vec(&good).unwrap()).is_ok());
        assert!(read(b"not json").is_err());
        assert!(read(b"[]").is_err());
        assert!(read(br#"{"schemaVersion":1}"#).is_err());
        for (part, value) in [("format", json!("loadout-backup")), ("version", json!(2)), ("calibrations", json!({})), ("checkups", Value::Null)] {
            let mut bad = good.clone();
            bad[part] = value;
            assert!(read(&serde_json::to_vec(&bad).unwrap()).is_err(), "{part}");
        }
        let mut odd = good.clone();
        odd["settings"]["theme"] = json!("pink");
        odd["settings"]["language"] = json!("xx");
        assert_eq!(read(&serde_json::to_vec(&odd).unwrap()).unwrap().settings, Settings::default());
        fs::remove_dir_all(dir).unwrap();
    }
}
