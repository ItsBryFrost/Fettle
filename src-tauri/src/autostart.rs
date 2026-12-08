//! Starting with Windows, off unless the user turns it on. It's an entry in this user's own list of
//! programs to start, the one Task Manager shows.

use crate::log;
use windows::{
    Win32::{Foundation::ERROR_FILE_NOT_FOUND, Foundation::WIN32_ERROR, System::Registry::*},
    core::HSTRING,
};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Where Windows notes that someone turned an entry off in Task Manager.
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const NAME: &str = "Fettle";

/// Started by Windows and not by a person: no window.
pub const QUIET: &str = "--quiet";

fn command() -> Option<String> {
    Some(format!("\"{}\" {QUIET}", std::env::current_exe().ok()?.display()))
}

fn read(root: HKEY, key: &str, name: &str, kind: REG_ROUTINE_FLAGS) -> Option<Vec<u8>> {
    let (key, name) = (HSTRING::from(key), HSTRING::from(name));
    let mut bytes = vec![0u8; 4096];
    let mut size = bytes.len() as u32;
    unsafe { RegGetValueW(root, &key, &name, kind, None, Some(bytes.as_mut_ptr().cast()), Some(&mut size)) }
        .is_ok()
        .then(|| {
            bytes.truncate(size as usize);
            bytes
        })
}

fn read_text(key: &str, name: &str) -> Option<String> {
    text_in(HKEY_CURRENT_USER, key, name)
}

/// Something Windows says about itself.
pub fn machine_text(key: &str, name: &str) -> Option<String> {
    text_in(HKEY_LOCAL_MACHINE, key, name)
}

fn text_in(root: HKEY, key: &str, name: &str) -> Option<String> {
    let bytes = read(root, key, name, RRF_RT_REG_SZ)?;
    let wide: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).take_while(|c| *c != 0).collect();
    String::from_utf16(&wide).ok()
}

fn write_text(key: &str, name: &str, text: &str) -> Result<(), WIN32_ERROR> {
    let (key, name) = (HSTRING::from(key), HSTRING::from(name));
    let wide: Vec<u16> = text.encode_utf16().chain([0]).collect();
    let size = (wide.len() * 2) as u32;
    match unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &key, &name, REG_SZ.0, Some(wide.as_ptr().cast()), size) } {
        e if e.is_ok() => Ok(()),
        e => Err(e),
    }
}

fn remove(key: &str, name: &str) -> Result<(), WIN32_ERROR> {
    let (key, name) = (HSTRING::from(key), HSTRING::from(name));
    match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &key, &name) } {
        e if e.is_ok() || e == ERROR_FILE_NOT_FOUND => Ok(()),
        e => Err(e),
    }
}

/// An odd first number means it was turned off in Task Manager.
fn turned_off(approved: Option<&[u8]>) -> bool {
    approved.and_then(|b| b.first()).is_some_and(|b| b & 1 == 1)
}

fn is_on(name: &str) -> bool {
    read_text(RUN, name).is_some() && !turned_off(read(HKEY_CURRENT_USER, APPROVED, name, RRF_RT_REG_BINARY).as_deref())
}

fn set(name: &str, command: Option<&str>) -> Result<(), WIN32_ERROR> {
    // Turning it on here is a newer choice than turning it off in Task Manager.
    remove(APPROVED, name)?;
    match command {
        Some(command) => write_text(RUN, name, command),
        None => remove(RUN, name),
    }
}

#[tauri::command]
pub fn starts_with_windows() -> bool {
    is_on(NAME)
}

#[tauri::command]
pub fn set_starts_with_windows(on: bool) -> Result<(), String> {
    if crate::PULSE {
        return Err(failed("not for Fettle Pulse")); // the entry belongs to the normal Fettle
    }
    let command = if on { command() } else { None };
    if on && command.is_none() {
        return Err(failed("no path"));
    }
    set(NAME, command.as_deref()).map_err(|e| failed(&format!("{e:?}")))
}

fn failed(why: &str) -> String {
    log::write(&format!("couldn't change starting with Windows: {why}"));
    t!(
        "Windows didn't accept the change. Try again, or use Task Manager, under Startup apps.",
        "O Windows não aceitou a mudança. Tente de novo ou use o Gerenciador de Tarefas, em Aplicativos de inicialização.",
        "Windows no aceptó el cambio. Inténtalo de nuevo o usa el Administrador de tareas, en Aplicaciones de arranque."
    )
}

/// Fettle may have been moved since it was turned on.
pub fn follow_move() {
    if let (false, Some(saved), Some(now)) = (cfg!(debug_assertions), read_text(RUN, NAME), command()) {
        if saved != now && write_text(RUN, NAME, &now).is_err() {
            log::write("couldn't update the path for starting with Windows");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turns_on_and_off_without_leaving_anything() {
        let name = "Fettle test entry";
        assert!(!is_on(name));
        let command = r#""C:\Some Folder\ação\Fettle.exe" --quiet"#;
        set(name, Some(command)).unwrap();
        assert!(is_on(name));
        assert_eq!(read_text(RUN, name).as_deref(), Some(command));
        set(name, None).unwrap();
        assert!(!is_on(name));
        assert_eq!(read_text(RUN, name), None);
        set(name, None).unwrap();
    }

    #[test]
    fn notices_task_manager() {
        assert!(turned_off(Some(&[3, 0, 0, 0])));
        assert!(!turned_off(Some(&[2, 0, 0, 0])));
        assert!(!turned_off(None));
    }
}
