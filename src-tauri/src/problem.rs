//! What goes along with a problem report. The user sees and can change all of it, and sends it themselves.

use crate::{
    autostart::machine_text,
    bench::{Bench, Controller},
    log,
};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

const ISSUES: &str = "https://github.com/ogabrielkrl/Fettle/issues/new?";

/// In English, like the log, because it's for the people who fix it.
#[tauri::command]
pub fn problem_details(bench: State<Bench>) -> String {
    let key = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion";
    let part = |name| machine_text(key, name).unwrap_or_else(|| "?".into());
    let windows = format!("{} ({})", part("DisplayVersion"), part("CurrentBuild"));
    details(&windows, &bench.controllers(), &log::recent_errors())
}

fn details(windows: &str, controllers: &[Controller], errors: &[String]) -> String {
    let mut lines = vec![format!("Fettle {}, Windows {windows}", env!("CARGO_PKG_VERSION"))];
    for c in controllers {
        let name = c.name.map_or_else(|| format!("{:?}", c.family), Into::into);
        lines.push(format!("Controller: {name}, {:?}, {:?}", c.connection, c.status));
    }
    if controllers.is_empty() {
        lines.push("No controller connected".into());
    }
    lines.extend(errors.iter().cloned());
    lines.join("\n")
}

/// Open the page where the user can send it, in their browser.
#[tauri::command]
pub fn open_report(url: String, app: AppHandle) -> Result<(), String> {
    if !url.starts_with(ISSUES) {
        return Err("not the page for reports".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| {
        log::write(&format!("couldn't open the browser: {e}"));
        t!("Windows couldn't open your browser.", "O Windows não conseguiu abrir o navegador.", "Windows no pudo abrir el navegador.")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_is_needed_and_nothing_that_identifies_a_controller() {
        use crate::{bench::*, identify::Family};
        let pad = Controller {
            id: "secret-id".into(),
            unit: "secret-unit".into(),
            family: Family::Ds4,
            name: Some("DualShock 4"),
            known: true,
            connection: Connection::Cable,
            status: Status::Live,
            rumbles: true,
        };
        let text = details("25H2 (1)", &[pad], &["12:00 oops".into()]);
        assert!(text.contains("Windows 25H2 (1)\nController: DualShock 4, Cable, Live\n12:00 oops"));
        assert!(!text.contains("secret"));
        assert!(details("x", &[], &[]).ends_with("No controller connected"));
    }
}
