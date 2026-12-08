//! Where Fettle keeps its files. Normally that's Windows' folder for app data. Fettle Pulse is portable, so it keeps
//! everything in a folder next to the program, and deleting both leaves nothing behind.

use std::path::PathBuf;
use tauri::AppHandle;

#[cfg(not(feature = "pulse"))]
pub fn data(app: &AppHandle) -> tauri::Result<PathBuf> {
    tauri::Manager::path(app).app_data_dir()
}

#[cfg(not(feature = "pulse"))]
pub fn logs(app: &AppHandle) -> tauri::Result<PathBuf> {
    tauri::Manager::path(app).app_log_dir()
}

#[cfg(feature = "pulse")]
pub use portable::{data, logs, open_window};

#[cfg(feature = "pulse")]
mod portable {
    use super::*;
    use std::{fs, path::Path, sync::OnceLock};

    const FOLDER: &str = "FettlePulse Data";
    static DATA: OnceLock<PathBuf> = OnceLock::new();

    /// The part of Windows that draws the window wants a folder too. So Tauri doesn't open it by itself: see "create" in
    /// `tauri.pulse.conf.json`.
    pub fn open_window(app: &AppHandle) -> tauri::Result<()> {
        for window in &app.config().app.windows {
            tauri::WebviewWindowBuilder::from_config(app, window)?.data_directory(data(app)?.join("window")).build()?;
        }
        Ok(())
    }

    fn choose() -> PathBuf {
        let beside = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf));
        let temp = std::env::temp_dir();
        let local = std::env::var("LOCALAPPDATA").map_or_else(|_| temp.clone(), PathBuf::from);
        pick(beside, &temp, &local)
    }

    /// Opened straight from a zip it runs in a temporary folder, which Windows empties. Some folders can't be written to.
    fn pick(beside: Option<PathBuf>, temp: &Path, local: &Path) -> PathBuf {
        beside
            .filter(|dir| !dir.starts_with(temp))
            .map(|dir| dir.join(FOLDER))
            .filter(|dir| writable(dir))
            .unwrap_or_else(|| local.join(FOLDER))
    }

    fn writable(dir: &Path) -> bool {
        let probe = dir.join("can-write.tmp");
        fs::create_dir_all(dir).and_then(|()| fs::write(&probe, "")).and_then(|()| fs::remove_file(&probe)).is_ok()
    }

    pub fn data(_: &AppHandle) -> tauri::Result<PathBuf> {
        Ok(DATA.get_or_init(choose).clone())
    }

    pub fn logs(app: &AppHandle) -> tauri::Result<PathBuf> {
        Ok(data(app)?.join("logs"))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn stays_next_to_the_program_unless_that_would_be_lost() {
            let root = std::env::temp_dir().join(format!("fettle-place-{}", crate::store::now()));
            let (stick, temp, local) = (root.join("usb stick"), root.join("temp"), root.join("local"));
            fs::create_dir_all(&stick).unwrap();
            assert_eq!(pick(Some(stick.clone()), &temp, &local), stick.join(FOLDER));
            assert_eq!(pick(Some(temp.join("from a zip")), &temp, &local), local.join(FOLDER));
            assert_eq!(pick(None, &temp, &local), local.join(FOLDER));
            fs::remove_dir_all(root).unwrap();
        }
    }
}
