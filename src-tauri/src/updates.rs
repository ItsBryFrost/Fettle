//! New versions come from Fettle's releases on GitHub, and only when the user clicks.
//!
//! Every release is signed with a key that isn't in this repository. A download that doesn't match the public key in
//! `tauri.conf.json` is refused.

use crate::{bench::lock, log, trial};
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};
use tauri_plugin_window_state::AppHandleExt;

/// What the last check found.
#[derive(Default)]
pub struct Found(Mutex<Option<Update>>);

/// This is the first start after an update.
pub struct Updated(pub bool);

#[derive(Serialize)]
pub struct NewVersion {
    version: String,
    /// The patch notes of the last releases, as in `website/changelog.json`.
    releases: Value,
}

async fn newest(app: &AppHandle) -> Result<Option<Update>, Error> {
    let exiting = app.clone();
    app.updater_builder()
        .timeout(Duration::from_secs(30))
        // The installer starts right after this, and nothing else runs when Fettle closes this way.
        .on_before_exit(move || {
            let _ = exiting.save_window_state(crate::WINDOW_STATE);
            crate::let_go(&exiting);
            exiting.cleanup_before_exit();
        })
        .build()?
        .check()
        .await
}

fn offline(e: &Error) -> bool {
    matches!(e, Error::Reqwest(e) if e.is_connect() || e.is_timeout())
}

#[tauri::command]
pub async fn check_update(app: AppHandle, found: State<'_, Found>) -> Result<Option<NewVersion>, String> {
    if crate::PULSE {
        return Ok(None); // it would be the normal Fettle
    }
    let update = newest(&app).await.map_err(|e| {
        if offline(&e) {
            return t!(
                "Fettle couldn't reach GitHub. Check your connection, then try again.",
                "O Fettle não conseguiu acessar o GitHub. Verifique sua conexão e tente de novo.",
                "Fettle no pudo conectarse a GitHub. Comprueba tu conexión e inténtalo de nuevo."
            );
        }
        log::write(&format!("couldn't look for a new version: {e}"));
        t!(
            "Fettle couldn't look for a new version. Try again later.",
            "O Fettle não conseguiu procurar uma nova versão. Tente mais tarde.",
            "Fettle no pudo buscar una nueva versión. Inténtalo más tarde."
        )
    })?;
    let new = update.as_ref().map(|u| NewVersion { version: u.version.clone(), releases: u.raw_json["releases"].clone() });
    *lock(&found.0) = update;
    Ok(new)
}

fn not_now(app: &AppHandle) -> Result<(), String> {
    if trial::busy(app) {
        return Err(t!(
            "Finish or stop the calibration first, then update.",
            "Termine ou pare a calibração primeiro e depois atualize.",
            "Termina o detén la calibración primero y luego actualiza."
        ));
    }
    Ok(())
}

/// Download the newest version, check its signature and start its installer, which closes and reopens Fettle.
#[tauri::command]
pub async fn install_update(app: AppHandle, found: State<'_, Found>) -> Result<(), String> {
    if crate::PULSE {
        return Err("Fettle Pulse has no updates".into());
    }
    not_now(&app)?;
    // Another one may have come out since the last check.
    let newest = newest(&app).await.ok().flatten();
    let earlier = lock(&found.0).clone();
    let failed = |e: String| {
        log::write(&format!("couldn't update: {e}"));
        t!(
            "The update didn't work, and you still have the version you had. Check your connection, then try again.",
            "A atualização não funcionou, e você continua com a versão que tinha. Verifique sua conexão e tente de novo.",
            "La actualización no funcionó y sigues con la versión que tenías. Comprueba tu conexión e inténtalo de nuevo."
        )
    };
    let update = newest.or(earlier).ok_or_else(|| failed("no version was found".into()))?;

    let (mut have, mut told) = (0u64, 0);
    let progress = |bytes: usize, all: Option<u64>| {
        have += bytes as u64;
        let percent = all.filter(|a| *a > 0).map_or(0, |a| (have * 100 / a).min(100));
        if percent != told {
            told = percent;
            let _ = app.emit("update-progress", percent);
        }
    };
    // This also checks the signature.
    let installer = update.download(progress, || {}).await.map_err(|e| failed(e.to_string()))?;
    not_now(&app)?;
    let dir = crate::place::data(&app).map_err(|e| failed(e.to_string()))?;
    log::write(&format!("updating to {}", update.version));
    if let Err(e) = fs::write(note(&dir), &update.version) {
        log::write(&format!("couldn't note the update: {e}"));
    }
    // On success this doesn't come back.
    update.install(installer).map_err(|e| {
        let _ = fs::remove_file(note(&dir));
        failed(e.to_string())
    })
}

/// Left for the new version, so it can say that it's there.
fn note(dir: &Path) -> PathBuf {
    dir.join("updating.txt")
}

/// Whether an update to this version just finished. Only true once.
pub fn finished(dir: &Path, version: &str) -> bool {
    let Ok(to) = fs::read_to_string(note(dir)) else { return false };
    let _ = fs::remove_file(note(dir));
    if to != version {
        log::write(&format!("the update to {to} didn't finish"));
    }
    to == version
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_update_is_announced_once() {
        let dir = std::env::temp_dir().join(format!("fettle-updates-{}", crate::store::now()));
        fs::create_dir_all(&dir).unwrap();
        assert!(!finished(&dir, "1.0.0"), "a first start isn't an update");
        fs::write(note(&dir), "1.0.0").unwrap();
        assert!(finished(&dir, "1.0.0"));
        assert!(!finished(&dir, "1.0.0"));
        fs::write(note(&dir), "1.0.1").unwrap();
        assert!(!finished(&dir, "1.0.0"), "it never got installed");
        assert!(!note(&dir).exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
