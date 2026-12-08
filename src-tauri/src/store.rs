//! What Fettle remembers: settings, past checkups, calibrations and a profile per controller, each in a JSON file in the app data folder.

use crate::{
    backup::Backup,
    lights::{Light, Trigger},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

/// A saved file with its own format number.
pub trait Saved: Serialize + DeserializeOwned + Default {
    const FILE: &'static str;
    const VERSION: u64;
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub schema_version: u64,
    /// "system", "light" or "dark".
    pub theme: String,
    /// "en", "pt" or "es". `None` follows Windows' display language.
    pub language: Option<String>,
    /// "ask", "stay" or "quit": what closing the window does while a controller needs Fettle.
    pub on_close: String,
    /// Flash and rumble when a controller's battery is low.
    pub warn_battery: bool,
}

impl Saved for Settings {
    const FILE: &'static str = "settings.json";
    const VERSION: u64 = 1;
}

impl Default for Settings {
    fn default() -> Self {
        Self { schema_version: Self::VERSION, theme: "system".into(), language: None, on_close: "ask".into(), warn_battery: true }
    }
}

impl Settings {
    /// Anything this version doesn't know becomes the default.
    pub fn sensible(mut self) -> Self {
        let default = Self::default();
        if !["system", "light", "dark"].contains(&self.theme.as_str()) {
            self.theme = default.theme;
        }
        if !["ask", "stay", "quit"].contains(&self.on_close.as_str()) {
            self.on_close = default.on_close;
        }
        self.language = self.language.filter(|l| ["en", "pt", "es"].contains(&l.as_str()));
        self
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Checkup {
    /// Which controller, as in `Controller::unit`.
    pub unit: String,
    /// Milliseconds since 1970.
    pub at: u64,
    /// The measurements, as `src/lib/checkup.ts` made them. It also turns them into a score.
    pub result: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Checkups {
    pub schema_version: u64,
    pub checkups: Vec<Checkup>,
}

impl Saved for Checkups {
    const FILE: &'static str = "checkups.json";
    const VERSION: u64 = 1;
}

impl Default for Checkups {
    fn default() -> Self {
        Self { schema_version: Self::VERSION, checkups: Vec::new() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    /// Saved in the controller.
    Saved,
    /// The controller went back to its original.
    Dropped,
    /// It was to go back, but the controller kept it.
    Stuck,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Calibration {
    pub unit: String,
    pub at: u64,
    /// The controller's calibration memory before and during the trial.
    pub original: String,
    pub trial: Option<String>,
    /// `None` while the trial is still open.
    pub outcome: Option<Outcome>,
}

/// Never shortened: these are the only copies of the originals.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Calibrations {
    pub schema_version: u64,
    pub calibrations: Vec<Calibration>,
}

impl Saved for Calibrations {
    const FILE: &'static str = "calibrations.json";
    const VERSION: u64 = 1;
}

impl Default for Calibrations {
    fn default() -> Self {
        Self { schema_version: Self::VERSION, calibrations: Vec::new() }
    }
}

/// What Fettle sets in a controller each time it connects.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Profile {
    pub unit: String,
    #[serde(default)]
    pub light: Option<Light>,
    /// Left and right.
    #[serde(default)]
    pub triggers: Option<[Trigger; 2]>,
    /// How strongly the PC's sound is felt, in percent.
    #[serde(default)]
    pub sound: Option<u8>,
}

/// A profile of an 8BitDo controller that's kept on this PC. See `ultimate_profiles.rs`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Shelved {
    pub id: String,
    /// The same bytes as in 8BitDo's own files, as hexadecimal text.
    pub data: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shelf {
    pub schema_version: u64,
    pub profiles: Vec<Shelved>,
}

impl Saved for Shelf {
    const FILE: &'static str = "8bitdo-profiles.json";
    const VERSION: u64 = 1;
}

impl Default for Shelf {
    fn default() -> Self {
        Self { schema_version: Self::VERSION, profiles: Vec::new() }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Profiles {
    pub schema_version: u64,
    pub profiles: Vec<Profile>,
}

impl Saved for Profiles {
    const FILE: &'static str = "profiles.json";
    const VERSION: u64 = 1;
}

impl Default for Profiles {
    fn default() -> Self {
        Self { schema_version: Self::VERSION, profiles: Vec::new() }
    }
}

impl Profiles {
    pub fn of(&self, unit: &str) -> Option<Profile> {
        self.profiles.iter().find(|p| p.unit == unit).cloned()
    }

    /// Something only works while Fettle is running.
    pub fn need_fettle(&self) -> bool {
        !self.profiles.is_empty()
    }
}

const KEPT_PER_CONTROLLER: usize = 50;

impl Checkups {
    pub fn of(&self, unit: &str) -> Vec<Checkup> {
        self.checkups.iter().filter(|c| c.unit == unit).cloned().collect()
    }

    /// Oldest first. The very first one is always kept: it's what a controller was like originally.
    fn add(&mut self, checkup: Checkup) {
        let unit = checkup.unit.clone();
        self.checkups.push(checkup);
        let places: Vec<usize> = (0..self.checkups.len()).filter(|&i| self.checkups[i].unit == unit).collect();
        if places.len() > KEPT_PER_CONTROLLER {
            self.checkups.remove(places[1]);
        }
    }
}

pub struct Store {
    dir: PathBuf,
    pub settings: Settings,
    pub checkups: Checkups,
    pub calibrations: Calibrations,
    pub profiles: Profiles,
    pub shelf: Shelf,
    /// A saved file couldn't be used; it was kept under another name and defaults are in place.
    pub recovered: bool,
}

impl Store {
    pub fn open(dir: PathBuf) -> Self {
        if let Err(e) = fs::create_dir_all(&dir) {
            crate::log::write(&format!("couldn't create the data folder: {e}"));
        }
        let (settings, a) = load(&dir);
        let (checkups, b) = load(&dir);
        let (calibrations, c) = load(&dir);
        let (profiles, d) = load(&dir);
        let (shelf, e) = load(&dir);
        Self { dir, settings, checkups, calibrations, profiles, shelf, recovered: a || b || c || d || e }
    }

    pub fn save_settings(&self) -> Result<(), String> {
        save(&self.dir, &self.settings).map_err(|e| {
            crate::log::write(&format!("couldn't save settings: {e}"));
            t!(
                "Your settings couldn't be saved. Check that the disk isn't full, then try again.",
                "Não foi possível salvar suas configurações. Veja se o disco não está cheio e tente de novo.",
                "No se pudo guardar tu configuración. Comprueba que el disco no esté lleno e inténtalo de nuevo."
            )
        })
    }

    pub fn keep_profile(&mut self, profile: Profile) -> Result<(), String> {
        let mut next = self.profiles.clone();
        next.profiles.retain(|p| p.unit != profile.unit);
        if profile.light.is_some() || profile.triggers.is_some() || profile.sound.is_some() {
            next.profiles.push(profile);
        }
        save(&self.dir, &next).map_err(not_saved)?;
        self.profiles = next;
        Ok(())
    }

    pub fn change_shelf(&mut self, change: impl FnOnce(&mut Vec<Shelved>)) -> Result<(), String> {
        let mut next = self.shelf.clone();
        change(&mut next.profiles);
        save(&self.dir, &next).map_err(not_saved)?;
        self.shelf = next;
        Ok(())
    }

    pub fn open_trial(&self, unit: &str) -> Option<Calibration> {
        self.calibrations.calibrations.iter().rfind(|c| c.unit == unit && c.outcome.is_none()).cloned()
    }

    /// The oldest record of this controller: how it was before Fettle ever changed it.
    pub fn first_calibration(&self, unit: &str) -> Option<Calibration> {
        self.calibrations.calibrations.iter().find(|c| c.unit == unit).cloned()
    }

    pub fn begin_trial(&mut self, unit: &str, original: String) -> Result<(), String> {
        self.change_calibrations(|list| {
            list.push(Calibration { unit: unit.into(), at: now(), original, trial: None, outcome: None });
        })
    }

    pub fn tried(&mut self, unit: &str, trial: String) -> Result<(), String> {
        self.change_open(unit, |c| c.trial = Some(trial))
    }

    pub fn close_trial(&mut self, unit: &str, outcome: Outcome) -> Result<(), String> {
        self.change_open(unit, |c| c.outcome = Some(outcome))
    }

    fn change_open(&mut self, unit: &str, change: impl FnOnce(&mut Calibration)) -> Result<(), String> {
        self.change_calibrations(|list| {
            if let Some(c) = list.iter_mut().rfind(|c| c.unit == unit && c.outcome.is_none()) {
                change(c);
            }
        })
    }

    fn change_calibrations(&mut self, change: impl FnOnce(&mut Vec<Calibration>)) -> Result<(), String> {
        let mut next = self.calibrations.clone();
        change(&mut next.calibrations);
        save(&self.dir, &next).map_err(|e| {
            crate::log::write(&format!("couldn't save a calibration record: {e}"));
            t!(
                "Fettle couldn't write its calibration record on this PC, so it stopped. Check that the disk isn't full.",
                "O Fettle não conseguiu gravar o registro de calibração neste PC, então parou. Veja se o disco não está cheio.",
                "Fettle no pudo guardar el registro de calibración en este PC, así que se detuvo. Comprueba que el disco no esté lleno."
            )
        })?;
        self.calibrations = next;
        #[cfg(feature = "pulse")]
        crate::pulse::note("calibration", crate::pulse::Level::Info, serde_json::json!(self.calibrations.calibrations.last()));
        Ok(())
    }

    pub fn add_checkup(&mut self, unit: String, result: Value) -> Result<(), String> {
        let mut next = self.checkups.clone();
        next.add(Checkup { unit, at: now(), result });
        save(&self.dir, &next).map_err(|e| {
            crate::log::write(&format!("couldn't save a checkup: {e}"));
            t!(
                "This checkup couldn't be saved, so it can't be compared later. Check that the disk isn't full.",
                "Não foi possível salvar este checkup, então ele não poderá ser comparado depois. Veja se o disco não está cheio.",
                "No se pudo guardar este chequeo, así que no podrá compararse después. Comprueba que el disco no esté lleno."
            )
        })?;
        self.checkups = next;
        Ok(())
    }
}

impl Store {
    /// Put a backup back. Checkups and calibration records are added to the ones here, and what's here wins when
    /// both have one. Settings and profiles come from the backup. `before` is a backup of how it was.
    pub fn restore(&mut self, backup: Backup, before: &[u8]) -> Result<(), String> {
        let mut calibrations = self.calibrations.clone();
        let here: HashSet<(String, u64)> = calibrations.calibrations.iter().map(|c| (c.unit.clone(), c.at)).collect();
        for mut c in backup.calibrations.calibrations {
            if !here.contains(&(c.unit.clone(), c.at)) {
                // A trial ends when the controller restarts, so one from a backup is over.
                c.outcome.get_or_insert(Outcome::Dropped);
                calibrations.calibrations.push(c);
            }
        }
        calibrations.calibrations.sort_by_key(|c| c.at);

        let mut all = self.checkups.checkups.clone();
        let here: HashSet<(String, u64)> = all.iter().map(|c| (c.unit.clone(), c.at)).collect();
        all.extend(backup.checkups.checkups.into_iter().filter(|c| !here.contains(&(c.unit.clone(), c.at))));
        all.sort_by_key(|c| c.at);
        let mut checkups = Checkups::default();
        all.into_iter().for_each(|c| checkups.add(c));

        let mut profiles = self.profiles.clone();
        profiles.profiles.retain(|p| backup.profiles.profiles.iter().all(|b| b.unit != p.unit));
        profiles.profiles.extend(backup.profiles.profiles);

        let mut shelf = self.shelf.clone();
        shelf.profiles.retain(|p| backup.shelf.profiles.iter().all(|b| b.id != p.id));
        shelf.profiles.extend(backup.shelf.profiles);

        let failed = |e: std::io::Error| {
            crate::log::write(&format!("couldn't restore a backup: {e}"));
            t!(
                "The backup couldn't be restored completely. Check that the disk isn't full, then try again.",
                "Não foi possível restaurar o backup por completo. Veja se o disco não está cheio e tente de novo.",
                "No se pudo restaurar la copia por completo. Comprueba que el disco no esté lleno e inténtalo de nuevo."
            )
        };
        // If one of these fails, the ones before it are still right, and trying again does no harm.
        fs::write(self.dir.join(format!("before-restore-{}.json", now())), before).map_err(failed)?;
        save(&self.dir, &calibrations).map_err(failed)?;
        self.calibrations = calibrations;
        save(&self.dir, &checkups).map_err(failed)?;
        self.checkups = checkups;
        save(&self.dir, &profiles).map_err(failed)?;
        self.profiles = profiles;
        save(&self.dir, &shelf).map_err(failed)?;
        self.shelf = shelf;
        save(&self.dir, &backup.settings).map_err(failed)?;
        self.settings = backup.settings;
        Ok(())
    }
}

fn not_saved(e: std::io::Error) -> String {
    crate::log::write(&format!("couldn't save a profile: {e}"));
    t!(
        "This couldn't be saved on this PC. Check that the disk isn't full, then try again.",
        "Não foi possível salvar isso neste PC. Veja se o disco não está cheio e tente de novo.",
        "No se pudo guardar esto en este PC. Comprueba que el disco no esté lleno e inténtalo de nuevo."
    )
}

/// The saved file, or defaults. `true` means there was one and it couldn't be used.
fn load<T: Saved>(dir: &Path) -> (T, bool) {
    let file = dir.join(T::FILE);
    let bytes = match fs::read(&file) {
        Ok(bytes) => bytes,
        Err(_) => return (T::default(), false),
    };
    match parse(&bytes) {
        Ok(value) => (value, false),
        Err(e) => {
            // Moved, not copied, so the next start doesn't find it broken again.
            let aside = T::FILE.replace(".json", &format!(".broken-{}.json", now()));
            let kept = fs::rename(&file, dir.join(aside)).is_ok();
            crate::log::write(&format!("{} unreadable ({e}); kept aside: {kept}", T::FILE));
            (T::default(), true)
        }
    }
}

fn parse<T: Saved>(bytes: &[u8]) -> Result<T, String> {
    parse_value(serde_json::from_slice(bytes).map_err(|e| e.to_string())?)
}

pub fn parse_value<T: Saved>(value: Value) -> Result<T, String> {
    let version = value.get("schemaVersion").and_then(Value::as_u64).ok_or("no format version")?;
    if version > T::VERSION {
        return Err(format!("format {version} is newer than this app"));
    }
    // Older formats are upgraded here, one step at a time, once there are any.
    serde_json::from_value(value).map_err(|e| e.to_string())
}

/// Write to a temporary file, then swap it in, so a crash can't leave half a file.
fn save<T: Saved>(dir: &Path, value: &T) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = dir.join(format!("{}.tmp", T::FILE));
    let mut f = fs::File::create(&tmp)?;
    f.write_all(&serde_json::to_vec_pretty(value)?)?;
    f.sync_all()?;
    drop(f);
    fs::rename(&tmp, dir.join(T::FILE))
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fettle-test-{name}-{}", now()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn saves_and_loads() {
        let dir = folder("roundtrip");
        let mut store = Store::open(dir.clone());
        assert!(!store.recovered);
        store.settings.theme = "light".into();
        store.settings.language = Some("pt".into());
        store.save_settings().unwrap();
        store.save_settings().unwrap(); // replacing an existing file works too
        store.add_checkup("a".into(), serde_json::json!({ "l2": 1 })).unwrap();
        let again = Store::open(dir.clone());
        assert_eq!(again.settings, store.settings);
        assert_eq!(again.checkups, store.checkups);
        assert!(!again.recovered);
        assert!(!dir.join("settings.json.tmp").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_files_it_cannot_use() {
        for (name, text) in [("broken", "{ \"theme\": "), ("newer", r#"{"schemaVersion":99,"theme":"dark"}"#)] {
            for file in [Settings::FILE, Checkups::FILE, Calibrations::FILE, Profiles::FILE] {
                let dir = folder(&format!("{name}-{file}"));
                fs::write(dir.join(file), text).unwrap();
                let store = Store::open(dir.clone());
                assert!(store.recovered);
                assert_eq!(store.settings, Settings::default());
                let aside: Vec<_> = fs::read_dir(&dir)
                    .unwrap()
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.file_name().unwrap().to_string_lossy().contains(".broken-"))
                    .collect();
                assert_eq!(aside.len(), 1);
                assert_eq!(fs::read_to_string(&aside[0]).unwrap(), text);
                assert!(!Store::open(dir.clone()).recovered, "said only once");
                fs::remove_dir_all(dir).unwrap();
            }
        }
    }

    #[test]
    fn missing_fields_get_defaults() {
        assert_eq!(parse::<Settings>(br#"{"schemaVersion":1}"#).unwrap(), Settings::default());
    }

    #[test]
    fn fettle_is_only_needed_while_something_is_kept() {
        let dir = folder("light");
        let light = |n| Some(Light { color: [n, 2, 3], brightness: 40 });
        let profile = |light| Profile { unit: "a".into(), light, triggers: None, sound: None };
        let mut store = Store::open(dir.clone());
        assert!(!store.profiles.need_fettle());
        store.keep_profile(profile(light(9))).unwrap();
        store.keep_profile(profile(light(1))).unwrap();
        let mut again = Store::open(dir.clone());
        assert_eq!((again.profiles.of("a"), again.profiles.of("b")), (Some(profile(light(1))), None));
        assert!(again.profiles.need_fettle());
        again.keep_profile(profile(None)).unwrap();
        assert!(!Store::open(dir.clone()).profiles.need_fettle());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_trial_is_remembered_until_it_is_closed() {
        let dir = folder("trial");
        let mut store = Store::open(dir.clone());
        store.begin_trial("a", "original".into()).unwrap();
        store.tried("a", "new".into()).unwrap();
        let mut again = Store::open(dir.clone());
        let open = again.open_trial("a").unwrap();
        assert_eq!((open.original.as_str(), open.trial.as_deref()), ("original", Some("new")));
        assert!(again.open_trial("b").is_none());
        again.begin_trial("a", "later".into()).unwrap();
        assert_eq!(again.first_calibration("a").unwrap().original, "original");
        assert!(again.first_calibration("b").is_none());
        again.close_trial("a", Outcome::Dropped).unwrap();
        again.close_trial("a", Outcome::Dropped).unwrap();
        assert!(again.open_trial("a").is_none());
        assert_eq!(Store::open(dir.clone()).calibrations.calibrations.len(), 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_trial_is_not_remembered_if_it_could_not_be_written() {
        let dir = folder("no-disk");
        let mut store = Store::open(dir.clone());
        fs::remove_dir_all(dir).unwrap();
        assert!(store.begin_trial("a", "original".into()).is_err());
        assert!(store.open_trial("a").is_none());
    }

    #[test]
    fn old_checkups_make_room_but_the_first_stays() {
        let mut list = Checkups::default();
        let make = |unit: &str, at| Checkup { unit: unit.into(), at, result: Value::Null };
        list.add(make("other", 0));
        for at in 0..60 {
            list.add(make("a", at));
        }
        let kept: Vec<u64> = list.of("a").iter().map(|c| c.at).collect();
        assert_eq!(kept.len(), KEPT_PER_CONTROLLER);
        assert_eq!((kept[0], kept[1], kept[49]), (0, 11, 59));
        assert_eq!(list.of("other").len(), 1);
    }
}
