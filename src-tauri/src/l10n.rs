//! The few words Fettle says from the Rust side (tray menu, error messages), in the
//! language picked in Settings, or Windows' display language until one is picked.

use std::sync::atomic::{AtomicU8, Ordering};

const EN: u8 = 0;
const PT: u8 = 1;
const ES: u8 = 2;

static CURRENT: AtomicU8 = AtomicU8::new(EN);

/// Tests that switch the language take this, so they don't trip over each other.
#[cfg(test)]
pub static TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Use the saved language ("en", "pt", "es"), or follow Windows when there is none.
pub fn set(code: Option<&str>) {
    let lang = match code {
        Some("pt") => PT,
        Some("es") => ES,
        Some("en") => EN,
        _ => system(),
    };
    CURRENT.store(lang, Ordering::Relaxed);
}

pub fn current() -> u8 {
    CURRENT.load(Ordering::Relaxed)
}

pub fn is_pt() -> bool {
    current() == PT
}

pub fn is_es() -> bool {
    current() == ES
}

fn system() -> u8 {
    // The primary language of Windows' display language: 0x16 Portuguese, 0x0A Spanish.
    let id = unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() };
    match id & 0x3ff {
        0x16 => PT,
        0x0a => ES,
        _ => EN,
    }
}

/// `t!("Hello {name}", "Olá {name}", "Hola {name}")`: the phrase in the current language,
/// formatted like `format!` (names in braces are taken from the surrounding scope).
#[macro_export]
macro_rules! t {
    ($en:tt, $pt:tt, $es:tt) => {
        if $crate::l10n::is_pt() {
            format!($pt)
        } else if $crate::l10n::is_es() {
            format!($es)
        } else {
            format!($en)
        }
    };
}

#[cfg(test)]
mod tests {
    #[test]
    fn picks_the_saved_language() {
        let _guard = super::TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let name = "OBS";
        super::set(Some("pt"));
        assert_eq!(t!("Open {name}", "Abrir {name}", "Abrir {name}"), "Abrir OBS");
        super::set(Some("es"));
        assert_eq!(t!("Quit", "Sair", "Salir"), "Salir");
        super::set(Some("en"));
        assert_eq!(t!("Quit", "Sair", "Salir"), "Quit");
    }
}
