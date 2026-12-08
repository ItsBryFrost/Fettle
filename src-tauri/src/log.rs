//! A small log on this PC only. When it fills up, it replaces the previous one and starts again.
//! Never write controller addresses, serial numbers or device paths here.

use std::{
    fs,
    io::Write,
    path::PathBuf,
    sync::{Mutex, OnceLock},
};
use windows::Win32::System::SystemInformation::GetLocalTime;

const MAX_BYTES: u64 = 256 * 1024;
static DIR: OnceLock<PathBuf> = OnceLock::new();
static LOCK: Mutex<()> = Mutex::new(());

pub fn start(dir: PathBuf) {
    let _ = fs::create_dir_all(&dir);
    let _ = DIR.set(dir);
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        write(&format!("unexpected error: {info}"));
        previous(info);
    }));
}

pub fn folder() -> Option<&'static PathBuf> {
    DIR.get()
}

pub fn write(text: &str) {
    let Some(dir) = DIR.get() else { return };
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let file = dir.join("fettle.log");
    if fs::metadata(&file).is_ok_and(|m| m.len() > MAX_BYTES) {
        let _ = fs::rename(&file, dir.join("fettle.old.log"));
    }
    let t = unsafe { GetLocalTime() };
    let line = hide_user(text, std::env::var("USERPROFILE").ok().as_deref()).replace(['\r', '\n'], " ");
    #[cfg(feature = "pulse")]
    crate::pulse::logged(&line);
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(
            f,
            "{:04}-{:02}-{:02} {:02}:{:02}:{:02} {line}",
            t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond
        );
    }
}

/// The last few things that went wrong, oldest first.
pub fn recent_errors() -> Vec<String> {
    let Some(dir) = DIR.get() else { return Vec::new() };
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    errors_in(&fs::read_to_string(dir.join("fettle.log")).unwrap_or_default())
}

const RECENT: usize = 8;
const LONGEST: usize = 200;

/// Not something that went wrong.
pub fn is_normal(text: &str) -> bool {
    let normal = ["controller: ", "controller left: ", "Fettle ", "low battery warning ", "restored a backup", "updating to ", "started by Windows"];
    normal.iter().any(|n| text.starts_with(n))
}

/// Without comings and goings, and only once when the same thing happened several times in a row.
fn errors_in(log: &str) -> Vec<String> {
    let mut found: Vec<&str> = Vec::new();
    for line in log.lines().rev() {
        // After the date and time.
        let Some(text) = line.get(20..) else { continue };
        if is_normal(text) || found.last().is_some_and(|l| l.get(20..) == Some(text)) {
            continue;
        }
        found.push(line);
        if found.len() == RECENT {
            break;
        }
    }
    found.iter().rev().map(|l| l.chars().take(LONGEST).collect()).collect()
}

/// The user's folder carries their name, so it's written as `%USERPROFILE%`.
pub fn hide_user(text: &str, home: Option<&str>) -> String {
    match home {
        Some(home) if !home.is_empty() => text
            .replace(home, "%USERPROFILE%")
            .replace(&home.replace('\\', "/"), "%USERPROFILE%")
            .replace(&home.replace('\\', "\\\\"), "%USERPROFILE%"),
        _ => text.to_string(),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn recent_errors_are_only_errors() {
        let log = "2026-12-07 01:00:00 Fettle 0.1.0 started\n2026-12-07 01:00:01 a\n2026-12-07 01:00:02 controller: x\n\
                   2026-12-07 01:00:03 b\n2026-12-07 01:00:04 b\nshort\n";
        assert_eq!(super::errors_in(log), ["2026-12-07 01:00:01 a", "2026-12-07 01:00:04 b"]);
        let many: String = (10..40).map(|i| format!("2026-12-07 01:00:{i} {}\n", format!("é{i}").repeat(100))).collect();
        let last = super::errors_in(&many);
        assert_eq!((last.len(), last[7].chars().count()), (super::RECENT, super::LONGEST));
        assert!(last[7].contains("39"));
    }

    #[test]
    fn hides_the_user_folder() {
        let home = Some(r"C:\Users\Ana");
        assert_eq!(super::hide_user(r"at C:\Users\Ana\x.json", home), r"at %USERPROFILE%\x.json");
        assert_eq!(super::hide_user("at C:/Users/Ana/x.json", home), "at %USERPROFILE%/x.json");
    }
}
