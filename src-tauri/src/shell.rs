//! Closing the window. Fettle normally closes completely. Only when something in a controller depends on it
//! can it stay by the clock instead, and then only if the user wants that.

use crate::{
    bench::{Bench, lock},
    haptics::Haptics,
    log,
    store::Store,
};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
};
use tauri::{
    AppHandle, CloseRequestApi, Emitter, Manager,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const TRAY: &str = "fettle";

/// The question is on the screen. Closing again without answering closes for real, so a broken screen
/// can't keep Fettle open.
#[derive(Default)]
pub struct Asked(AtomicBool);

/// Windows started it and nobody has opened the window yet.
#[derive(Default)]
pub struct Quiet(AtomicBool);

pub fn started_quietly(app: &AppHandle) -> bool {
    app.state::<Quiet>().0.load(Ordering::Relaxed)
}

/// Only the icon by the clock. Without one there'd be no way in, so then the window opens as usual.
pub fn start_quietly(app: &AppHandle) {
    match add_tray(app) {
        Ok(()) => app.state::<Quiet>().0.store(true, Ordering::Relaxed),
        Err(e) => log::write(&format!("couldn't add the icon by the clock: {e}")),
    }
}

#[derive(Debug, PartialEq)]
enum Closing {
    Quit,
    Stay,
    Ask,
}

fn decide(needed: bool, choice: &str, asked: bool) -> Closing {
    match choice {
        _ if !needed || asked => Closing::Quit,
        "stay" => Closing::Stay,
        "quit" => Closing::Quit,
        _ => Closing::Ask,
    }
}

pub fn close_requested(app: &AppHandle, api: &CloseRequestApi) {
    let closing = {
        let state = app.state::<Mutex<Store>>();
        let store = lock(&state);
        let needed = !crate::PULSE
            && (store.profiles.need_fettle()
                || app.state::<Haptics>().busy()
                || (store.settings.warn_battery && app.state::<Bench>().any_on_battery()));
        decide(needed, &store.settings.on_close, app.state::<Asked>().0.load(Ordering::Relaxed))
    };
    match closing {
        Closing::Quit => {}
        Closing::Stay => {
            if hide(app) {
                api.prevent_close();
            }
        }
        Closing::Ask => {
            app.state::<Asked>().0.store(true, Ordering::Relaxed);
            api.prevent_close();
            let _ = app.emit("closing", ());
        }
    }
}

/// The answer to the question: "stay", "quit", or "cancel" to leave the window open.
#[tauri::command]
pub fn answer_closing(app: AppHandle, answer: String) {
    app.state::<Asked>().0.store(false, Ordering::Relaxed);
    if answer == "quit" || (answer == "stay" && !hide(&app)) {
        app.exit(0);
    }
}

/// Put the window away and an icon by the clock. `false`: there's no icon, so there'd be no way back.
fn hide(app: &AppHandle) -> bool {
    if let Err(e) = add_tray(app) {
        log::write(&format!("couldn't add the icon by the clock: {e}"));
        return false;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    // So a page that was using a controller lets go of it.
    let _ = app.emit("hidden", ());
    true
}

/// Made new each time, so it's in the current language.
fn add_tray(app: &AppHandle) -> tauri::Result<()> {
    app.remove_tray_by_id(TRAY);
    let open = MenuItem::with_id(app, "open", t!("Open Fettle", "Abrir o Fettle", "Abrir Fettle"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", t!("Quit", "Sair", "Salir"), true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("Fettle")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app).map(|_| ())
}

pub fn show(app: &AppHandle) {
    app.state::<Quiet>().0.store(false, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_visible(false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closes_completely_unless_it_is_needed() {
        for choice in ["ask", "stay", "quit"] {
            assert_eq!(decide(false, choice, false), Closing::Quit);
        }
        assert_eq!(decide(true, "ask", false), Closing::Ask);
        assert_eq!(decide(true, "stay", false), Closing::Stay);
        assert_eq!(decide(true, "quit", false), Closing::Quit);
        assert_eq!(decide(true, "ask", true), Closing::Quit, "asked already and never answered");
    }
}
