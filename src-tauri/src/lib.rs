#[macro_use]
mod l10n;
mod autostart;
mod backup;
mod bench;
mod calibrate;
mod elite;
mod haptics;
mod hid;
mod identify;
mod lights;
mod log;
mod place;
mod problem;
#[cfg(feature = "pulse")]
mod pulse;
mod report;
mod shell;
mod store;
#[cfg(feature = "pulse")]
mod study;
mod switch;
mod trial;
mod ultimate;
mod ultimate_profiles;
mod updates;
mod warning;
mod xinput;

use bench::{Bench, Controller, lock};
use serde::Serialize;
use std::sync::Mutex;
use store::{Checkup, Settings, Store};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

#[derive(Serialize)]
struct Start {
    settings: Settings,
    /// The old settings couldn't be read, and a copy was kept.
    recovered: bool,
    /// An update just finished.
    updated: bool,
}

#[tauri::command]
fn load_settings(store: State<Mutex<Store>>, updated: State<updates::Updated>) -> Start {
    let store = lock(&store);
    Start { settings: store.settings.clone(), recovered: store.recovered, updated: updated.0 }
}

#[tauri::command]
fn save_settings(
    theme: String,
    language: Option<String>,
    on_close: String,
    warn_battery: bool,
    store: State<Mutex<Store>>,
) -> Result<(), String> {
    let mut store = lock(&store);
    l10n::set(language.as_deref());
    store.settings.theme = theme;
    store.settings.language = language;
    store.settings.on_close = on_close;
    store.settings.warn_battery = warn_battery;
    store.save_settings()
}

/// Past checkups of one controller, oldest first.
#[tauri::command]
fn past_checkups(unit: String, store: State<Mutex<Store>>) -> Vec<Checkup> {
    lock(&store).checkups.of(&unit)
}

#[tauri::command]
fn add_checkup(unit: String, result: serde_json::Value, store: State<Mutex<Store>>) -> Result<(), String> {
    lock(&store).add_checkup(unit, result)
}

/// Ask where to put a picture and write it there. `false`: the user changed their mind.
#[tauri::command]
async fn save_picture(name: String, png: Vec<u8>, window: tauri::WebviewWindow) -> Result<bool, String> {
    if !png.starts_with(b"\x89PNG") {
        return Err("not a picture".into());
    }
    let name: String = name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '-' } else { c }).collect();
    let Some(path) = window.dialog().file().set_parent(&window).set_file_name(name).add_filter("PNG", &["png"]).blocking_save_file()
    else {
        return Ok(false);
    };
    path.into_path().map_err(|e| e.to_string()).and_then(|p| std::fs::write(p, png).map_err(|e| e.to_string())).map(|()| true).map_err(
        |e| {
            log::write(&format!("couldn't save a picture: {e}"));
            t!(
                "The picture couldn't be saved there. Try another folder.",
                "Não foi possível salvar a imagem ali. Tente outra pasta.",
                "No se pudo guardar la imagen ahí. Prueba otra carpeta."
            )
        },
    )
}

#[tauri::command]
fn controllers(bench: State<Bench>) -> Vec<Controller> {
    bench.controllers()
}

#[tauri::command]
fn watch(id: Option<String>, bench: State<Bench>) {
    bench.watch(id);
}

/// The screen has drawn itself, so the window can appear without a blank flash.
#[tauri::command]
fn ui_ready(app: AppHandle) {
    if !shell::started_quietly(&app) {
        shell::show(&app);
    }
}

#[tauri::command]
fn log_error(text: String) {
    log::write(&format!("screen: {}", text.chars().take(2000).collect::<String>()));
}

#[tauri::command]
fn open_log_folder(app: AppHandle) -> Result<(), String> {
    let folder = log::folder().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default();
    app.opener().open_path(folder, None::<&str>).map_err(|e| {
        log::write(&format!("couldn't open the log folder: {e}"));
        t!(
            "Windows couldn't open the log folder.",
            "O Windows não conseguiu abrir a pasta de registros.",
            "Windows no pudo abrir la carpeta de registros."
        )
    })
}

#[tauri::command]
fn open_bluetooth_settings(app: AppHandle) -> Result<(), String> {
    app.opener().open_url("ms-settings:bluetooth", None::<&str>).map_err(|e| {
        log::write(&format!("couldn't open Bluetooth settings: {e}"));
        t!(
            "Windows couldn't open its Bluetooth settings. Open them from the Start menu.",
            "O Windows não conseguiu abrir as configurações de Bluetooth. Abra pelo menu Iniciar.",
            "Windows no pudo abrir la configuración de Bluetooth. Ábrela desde el menú Inicio."
        )
    })
}

/// The portable edition for testers. It leaves nothing on the PC outside its own folder: it doesn't start with Windows,
/// stay by the clock or install updates.
const PULSE: bool = cfg!(feature = "pulse");

const WINDOW_STATE: StateFlags = StateFlags::SIZE.union(StateFlags::POSITION).union(StateFlags::MAXIMIZED);

/// Fettle is about to close. Controllers get back what was only for now.
fn let_go(app: &AppHandle) {
    trial::closing(app);
    lights::closing(app);
    app.state::<Bench>().closing();
}

fn look_for_controllers(app: &AppHandle) {
    bench::start(app);
    warning::start(app);
}

pub fn run() {
    let builder = tauri::Builder::default()
        // First, so a second start only brings the running copy to the front.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            // Windows starting a second copy isn't a person asking for the window.
            if !args.iter().any(|a| a == autostart::QUIET) {
                shell::show(app);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Bench::default())
        .manage(updates::Found::default())
        .manage(backup::Opened::default())
        .manage(trial::Trial::default())
        .manage(lights::Rumbling::default())
        .manage(lights::Greeted::default())
        .manage(lights::Lamps::default())
        .manage(warning::Trial::default())
        .manage(haptics::Haptics::default())
        .manage(shell::Asked::default())
        .manage(shell::Quiet::default());
    // It keeps the window's place in Windows' folder for app data.
    #[cfg(not(feature = "pulse"))]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::new().with_state_flags(WINDOW_STATE).build());
    #[cfg(feature = "pulse")]
    let builder = builder.manage(pulse::Running::default());
    builder
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                shell::close_requested(window.app_handle(), api);
            }
        })
        .setup(|app| {
            log::start(place::logs(app.handle())?);
            log::write(&format!("Fettle {} started", env!("CARGO_PKG_VERSION")));
            let dir = place::data(app.handle())?;
            let updated = updates::finished(&dir, env!("CARGO_PKG_VERSION"));
            app.manage(updates::Updated(updated));
            let store = Store::open(dir);
            l10n::set(store.settings.language.as_deref());
            let needed = store.profiles.need_fettle() || store.settings.warn_battery;
            app.manage(Mutex::new(store));
            #[cfg(feature = "pulse")]
            place::open_window(app.handle())?;
            if !PULSE {
                autostart::follow_move();
            }
            // After an update it starts the way it did before, but then someone is waiting for the window.
            if !PULSE && !updated && std::env::args().any(|a| a == autostart::QUIET) {
                if !needed {
                    log::write("started by Windows with nothing to do, so it closed");
                    std::process::exit(0);
                }
                shell::start_quietly(app.handle());
            }
            #[cfg(feature = "pulse")]
            if pulse::start(app.handle()) {
                pulse::run(app.handle());
            }
            #[cfg(not(feature = "pulse"))]
            look_for_controllers(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            past_checkups,
            add_checkup,
            save_picture,
            backup::back_up,
            backup::open_backup,
            backup::restore_backup,
            backup::forget_backup,
            problem::problem_details,
            problem::open_report,
            updates::check_update,
            updates::install_update,
            trial::calibration_check,
            trial::calibration_original,
            trial::calibration_restore,
            trial::calibration_begin,
            trial::calibration_sample,
            trial::calibration_finish,
            trial::calibration_keep,
            trial::calibration_back,
            lights::set_light,
            lights::set_triggers,
            lights::kept_profile,
            lights::keep_profile,
            lights::rumble,
            lights::play_effect,
            lights::feel_sound,
            lights::felt_sound,
            ultimate::ring,
            ultimate::set_ring_effect,
            ultimate::set_ring_colors,
            ultimate_profiles::pad_profiles,
            ultimate_profiles::pad_profile_in_use,
            ultimate_profiles::create_pad_profile,
            ultimate_profiles::change_pad_profile,
            ultimate_profiles::copy_pad_profile,
            ultimate_profiles::delete_pad_profile,
            ultimate_profiles::export_pad_profile,
            ultimate_profiles::import_pad_profile,
            ultimate_profiles::pad_macros,
            ultimate_profiles::undo_pad_profile,
            ultimate_profiles::pad_copies,
            ultimate_profiles::bring_back_pad_profile,
            elite::elite_profiles,
            elite::set_elite_buttons,
            warning::try_warning,
            shell::answer_closing,
            autostart::starts_with_windows,
            autostart::set_starts_with_windows,
            controllers,
            watch,
            ui_ready,
            log_error,
            open_log_folder,
            open_bluetooth_settings,
            #[cfg(feature = "pulse")]
            pulse::pulse_state,
            #[cfg(feature = "pulse")]
            pulse::pulse_agree,
            #[cfg(feature = "pulse")]
            pulse::pulse_leave,
            #[cfg(feature = "pulse")]
            pulse::pulse_note,
            #[cfg(feature = "pulse")]
            pulse::pulse_begin,
            #[cfg(feature = "pulse")]
            pulse::pulse_end,
            #[cfg(feature = "pulse")]
            pulse::pulse_sessions,
            #[cfg(feature = "pulse")]
            pulse::pulse_open,
            #[cfg(feature = "pulse")]
            pulse::pulse_export,
            #[cfg(feature = "pulse")]
            pulse::pulse_delete,
            #[cfg(feature = "pulse")]
            pulse::pulse_discord,
            #[cfg(feature = "pulse")]
            study::study_look,
            #[cfg(feature = "pulse")]
            study::study_found,
            #[cfg(feature = "pulse")]
            study::study_choose,
            #[cfg(feature = "pulse")]
            study::study_step,
            #[cfg(feature = "pulse")]
            study::study_progress,
            #[cfg(feature = "pulse")]
            study::study_done,
            #[cfg(feature = "pulse")]
            study::study_about,
            #[cfg(feature = "pulse")]
            study::study_stop,
        ])
        .build(tauri::generate_context!())
        .expect("error while starting Fettle")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                let_go(app);
                #[cfg(feature = "pulse")]
                pulse::closing();
            }
        });
}
