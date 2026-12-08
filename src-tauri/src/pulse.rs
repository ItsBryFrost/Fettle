//! The recorder of Fettle Pulse, the edition for testers. The normal Fettle is built without this file.
//!
//! It writes what happens inside this program to a file on this PC, and only after the tester agreed to the terms in
//! `src/lib/terms.ts`. It never sends anything: the tester looks at a recording, saves it and sends it themselves.
//! What's recorded has to stay within what those terms say. Change both together, and raise `TERMS`.
//!
//! A recording has one line of JSON for each thing that happened: `t` is ms since it started, `k` the kind, `l` is
//! "warning" or "error" for those, and `d` what's known about it. Exported, the same lines are compressed with gzip.

use crate::{
    autostart::machine_text,
    bench::{Bench, Controller, Frame, lock},
    hid::{self, HidInfo},
    log, place,
    store::now,
};
use flate2::{Compression, write::GzEncoder};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    fs::{self, File},
    io::{self, BufRead, BufReader, BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use windows::Win32::{
    Foundation::FILETIME,
    System::{ProcessStatus::*, SystemInformation::GetLocalTime, Threading::*},
};

/// The same number as in `src/lib/terms.ts`. With another one, everybody is asked again.
const TERMS: u32 = 2;
const FORMAT: u32 = 1;

/// Movements are written at most this often. A button is always written at once.
const INPUT_EVERY: Duration = Duration::from_millis(50);
/// After this, movements are left out so a forgotten window doesn't fill the disk. The rest goes on up to twice as much.
const INPUT_UNTIL: u64 = 64 * 1024 * 1024;
const RECENT: usize = 60;
const LONGEST_TEXT: usize = 4000;
const LONGEST_LIST: usize = 1000;

static RECORDING: Mutex<Option<Recording>> = Mutex::new(None);

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Counts {
    events: u64,
    inputs: u64,
    warnings: u64,
    errors: u64,
    marks: u64,
}

/// Both sticks, both triggers.
type Axes = [f32; 6];

struct Recording {
    name: String,
    start: Instant,
    out: BufWriter<File>,
    bytes: u64,
    counts: Counts,
    recent: VecDeque<Value>,
    /// Fettle's own codes for controllers come from their address. Here they become "pad 1", "pad 2".
    pads: HashMap<String, String>,
    watched: String,
    last: Option<(Instant, Axes, u32)>,
    /// Came too soon after the last one. Written a moment later, so the place where a stick stops is never missing.
    waiting: Option<(u128, Axes, u32)>,
    full: bool,
}

impl Recording {
    fn create(dir: &Path, name: String) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let out = BufWriter::new(File::create_new(file(dir, &name))?);
        Ok(Self {
            name,
            start: Instant::now(),
            out,
            bytes: 0,
            counts: Counts::default(),
            recent: VecDeque::new(),
            pads: HashMap::new(),
            watched: String::new(),
            last: None,
            waiting: None,
            full: false,
        })
    }

    fn line(&mut self, line: &Value) {
        if self.bytes > INPUT_UNTIL * 2 {
            return;
        }
        let text = line.to_string();
        if writeln!(self.out, "{text}").is_ok() {
            self.bytes += text.len() as u64 + 1;
        }
    }

    fn note(&mut self, kind: &str, level: Level, mut data: Value) {
        self.clean(&mut data);
        let mut line = json!({ "t": self.start.elapsed().as_millis() as u64, "k": kind, "d": data });
        self.counts.events += 1;
        match level {
            Level::Info => {}
            Level::Warning => self.counts.warnings += 1,
            Level::Error => self.counts.errors += 1,
        }
        if level != Level::Info {
            line["l"] = json!(level);
        }
        if kind == "mark" {
            self.counts.marks += 1;
        }
        self.line(&line);
        // These may be the last thing it gets to write.
        if level != Level::Info || kind == "mark" {
            let _ = self.out.flush();
        }
        if kind != "state" {
            if self.recent.len() == RECENT {
                self.recent.pop_front();
            }
            self.recent.push_back(line);
        }
    }

    /// Nothing that identifies a person or one particular controller, and nothing endless.
    fn clean(&mut self, value: &mut Value) {
        match value {
            Value::String(text) => {
                if text.len() == 16 && text.bytes().all(|b| b.is_ascii_hexdigit()) {
                    *text = self.pad(text);
                } else {
                    *text = log::hide_user(text, std::env::var("USERPROFILE").ok().as_deref());
                    if let Some((end, _)) = text.char_indices().nth(LONGEST_TEXT) {
                        text.truncate(end);
                        text.push('…');
                    }
                }
            }
            Value::Array(list) if list.len() > LONGEST_LIST => *value = json!(format!("{} items", list.len())),
            Value::Array(list) => list.iter_mut().for_each(|v| self.clean(v)),
            Value::Object(map) => map.values_mut().for_each(|v| self.clean(v)),
            _ => {}
        }
    }

    fn pad(&mut self, id: &str) -> String {
        let next = self.pads.len() + 1;
        self.pads.entry(id.to_string()).or_insert_with(|| format!("pad {next}")).clone()
    }

    fn input(&mut self, id: &str, axes: Axes, buttons: u32) {
        if self.watched != id {
            self.settle(true);
            self.watched = id.to_string();
            self.last = None;
            self.note("watching", Level::Info, json!({ "id": id }));
        }
        let axes = axes.map(|v| (v * 1000.0).round() / 1000.0);
        let at = self.start.elapsed().as_millis();
        match self.last {
            Some((_, a, b)) if (a, b) == (axes, buttons) => self.waiting = None,
            Some((when, _, b)) if b == buttons && when.elapsed() < INPUT_EVERY => self.waiting = Some((at, axes, buttons)),
            _ => {
                self.waiting = None;
                self.write_input(at, axes, buttons);
            }
        }
    }

    fn settle(&mut self, now: bool) {
        if now || self.last.is_none_or(|(when, ..)| when.elapsed() >= INPUT_EVERY) {
            if let Some((at, axes, buttons)) = self.waiting.take() {
                self.write_input(at, axes, buttons);
            }
        }
    }

    fn write_input(&mut self, at: u128, axes: Axes, buttons: u32) {
        self.last = Some((Instant::now(), axes, buttons));
        if self.full {
            return;
        }
        if self.bytes > INPUT_UNTIL {
            self.full = true;
            return self.note("full", Level::Warning, json!({ "bytes": self.bytes }));
        }
        self.counts.inputs += 1;
        // Rounded again as f64, or 0.1 would be written as 0.10000000149011612.
        let d: Vec<Value> = axes.iter().map(|v| json!((f64::from(*v) * 1000.0).round() / 1000.0)).chain([json!(buttons)]).collect();
        self.line(&json!({ "t": at as u64, "k": "in", "d": d }));
    }

    fn end(mut self, why: &str) -> String {
        self.settle(true);
        let counts = json!(self.counts);
        self.note("end", Level::Info, json!({ "why": why, "counts": counts }));
        let _ = self.out.flush();
        self.name
    }
}

fn file(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.jsonl"))
}

/// Something happened. Does nothing unless a recording is running.
pub fn note(kind: &str, level: Level, data: Value) {
    if let Some(r) = lock(&RECORDING).as_mut() {
        r.note(kind, level, data);
    }
}

pub fn input(frame: &Frame) {
    if let Some(r) = lock(&RECORDING).as_mut() {
        let s = &frame.state;
        r.input(&frame.id, [s.left[0], s.left[1], s.right[0], s.right[1], s.l2, s.r2], s.buttons | frame.pressed);
    }
}

/// From the log. Comings and goings have their own, better notes.
pub fn logged(text: &str) {
    if log::is_normal(text) {
        return;
    }
    let level = if text.starts_with("screen") || text.starts_with("unexpected error") { Level::Error } else { Level::Warning };
    note("log", level, json!({ "text": text }));
}

/// A controller came or changed. `devices` is how Windows lists everything that looks like one, to find out why
/// one isn't recognized: only maker and product numbers, never serial numbers.
pub fn controller(c: &Controller, numbers: Option<(u16, u16)>, devices: &[&HidInfo]) {
    let hex = |(vid, pid): (u16, u16)| format!("{vid:04x}:{pid:04x}");
    let devices: Vec<Value> = devices
        .iter()
        .map(|i| {
            json!({
                "numbers": hex((i.vid, i.pid)), "real": i.real.map(hex),
                "behind": hid::chain(&i.path).into_iter().map(hex).collect::<Vec<_>>(),
                "version": hid::version(&i.path).map(|v| format!("{v:04x}")),
                "xinput": i.xinput, "bluetooth": i.bluetooth, "receiver": i.receiver,
                "reports": [i.report_len, i.output_len, i.feature_len],
            })
        })
        .collect();
    note("controller", Level::Info, json!({ "controller": c, "numbers": numbers.map(hex), "devices": devices }));
}

// ---------- Agreement and sessions ----------

#[derive(Serialize, Deserialize, Clone)]
struct Agreement {
    version: u32,
    /// Milliseconds since 1970.
    at: u64,
    language: String,
    app: String,
}

fn agreement(data: &Path) -> Option<Agreement> {
    let text = fs::read_to_string(data.join("agreement.json")).ok()?;
    serde_json::from_str::<Agreement>(&text).ok().filter(|a| a.version == TERMS)
}

fn disk(e: impl std::fmt::Display) -> String {
    log::write(&format!("pulse: {e}"));
    t!(
        "Pulse couldn't use its folder. Check that the disk isn't full and that the folder can be written to.",
        "O Pulse não conseguiu usar a pasta dele. Veja se o disco não está cheio e se dá para gravar na pasta.",
        "Pulse no pudo usar su carpeta. Comprueba que el disco no esté lleno y que se pueda escribir en la carpeta."
    )
}

fn begin(app: &AppHandle) -> Result<(), String> {
    let data = place::data(app).map_err(disk)?;
    let Some(agreed) = agreement(&data) else { return Err("the terms weren't accepted".into()) };
    if lock(&RECORDING).is_some() {
        return Ok(());
    }
    let t = unsafe { GetLocalTime() };
    let name = format!("{:04}-{:02}-{:02} {:02}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
    let mut new = Recording::create(&data.join("sessions"), name).map_err(disk)?;
    let windows = |name| machine_text(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion", name);
    let processor = machine_text(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString");
    new.note(
        "start",
        Level::Info,
        json!({
            "format": FORMAT, "at": now(), "app": env!("CARGO_PKG_VERSION"), "commit": option_env!("FETTLE_COMMIT"),
            "windows": [windows("DisplayVersion"), windows("CurrentBuild")], "processor": processor, "threads": threads(),
            "webview": tauri::webview_version().ok(), "agreed": agreed,
        }),
    );
    // Those that are already here.
    for c in app.state::<Bench>().controllers() {
        new.note("controller", Level::Info, json!({ "controller": c }));
    }
    *lock(&RECORDING) = Some(new);
    Ok(())
}

fn finish(why: &str) -> Option<String> {
    crate::study::stop();
    let recording = lock(&RECORDING).take();
    recording.map(|r| r.end(why))
}

pub fn closing() {
    finish("closed");
}

/// Records from the start if someone agreed earlier. `false`: nothing may start yet.
pub fn start(app: &AppHandle) -> bool {
    let agreed = place::data(app).is_ok_and(|d| agreement(&d).is_some());
    if agreed {
        // What went wrong is in the log, and the screen shows that it isn't recording.
        let _ = begin(app);
    }
    let handle = app.clone();
    thread::spawn(move || {
        let (mut before, mut since, mut ticks) = (processor_time(), Instant::now(), 0u32);
        loop {
            thread::sleep(Duration::from_millis(100));
            ticks = ticks.wrapping_add(1);
            if let Some(r) = lock(&RECORDING).as_mut() {
                r.settle(false);
                if ticks % 10 == 0 {
                    let _ = r.out.flush();
                }
            }
            if ticks % 100 == 0 {
                let time = processor_time();
                let cpu = time.saturating_sub(before) as f64 / 1e7 / since.elapsed().as_secs_f64() / threads() as f64 * 100.0;
                (before, since) = (time, Instant::now());
                let rate = handle.state::<Bench>().watched_rate();
                note("state", Level::Info, json!({ "cpu": (cpu * 10.0).round() / 10.0, "memory": memory(), "rate": rate }));
            }
        }
    });
    agreed
}

fn threads() -> usize {
    thread::available_parallelism().map_or(1, |n| n.get())
}

/// In units of 100 ns, of this program only.
fn processor_time() -> u64 {
    let [mut made, mut ended, mut kernel, mut user] = [FILETIME::default(); 4];
    let number = |t: FILETIME| u64::from(t.dwHighDateTime) << 32 | u64::from(t.dwLowDateTime);
    match unsafe { GetProcessTimes(GetCurrentProcess(), &mut made, &mut ended, &mut kernel, &mut user) } {
        Ok(()) => number(kernel) + number(user),
        Err(_) => 0,
    }
}

/// In MB, without the part of Windows that draws the window.
fn memory() -> Option<usize> {
    let mut counters = PROCESS_MEMORY_COUNTERS::default();
    let size = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, size) }.as_bool().then_some(counters.WorkingSetSize >> 20)
}

#[derive(Serialize)]
pub struct Now {
    name: String,
    ms: u64,
    counts: Counts,
    /// Oldest first.
    recent: Vec<Value>,
}

#[derive(Serialize)]
pub struct State {
    agreed: bool,
    recording: Option<Now>,
}

#[tauri::command]
pub fn pulse_state(app: AppHandle) -> State {
    let agreed = place::data(&app).is_ok_and(|d| agreement(&d).is_some());
    let recording = lock(&RECORDING).as_ref().map(|r| Now {
        name: r.name.clone(),
        ms: r.start.elapsed().as_millis() as u64,
        counts: r.counts.clone(),
        recent: r.recent.iter().cloned().collect(),
    });
    State { agreed, recording }
}

/// Controllers are only looked for once someone agreed, and only once.
#[derive(Default)]
pub struct Running(AtomicBool);

pub fn run(app: &AppHandle) {
    if !app.state::<Running>().0.swap(true, Ordering::Relaxed) {
        crate::look_for_controllers(app);
    }
}

#[tauri::command]
pub fn pulse_agree(version: u32, language: String, app: AppHandle) -> Result<(), String> {
    if version != TERMS {
        return Err("other terms".into());
    }
    let data = place::data(&app).map_err(disk)?;
    let language = language.chars().take(5).collect();
    let agreed = Agreement { version, at: now(), language, app: env!("CARGO_PKG_VERSION").into() };
    let text = serde_json::to_string_pretty(&agreed).map_err(disk)?;
    fs::create_dir_all(&data).and_then(|()| fs::write(data.join("agreement.json"), text)).map_err(disk)?;
    begin(&app)?;
    run(&app);
    Ok(())
}

/// Not agreeing closes it. So does changing one's mind later, which also deletes the recordings on this PC.
#[tauri::command]
pub fn pulse_leave(app: AppHandle) -> Result<(), String> {
    finish("left");
    let data = place::data(&app).map_err(disk)?;
    let gone = [fs::remove_dir_all(data.join("sessions")), fs::remove_dir_all(data.join("reports")), fs::remove_file(data.join("agreement.json"))];
    for result in gone {
        match result {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(disk(e)),
            _ => {}
        }
    }
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub fn pulse_note(kind: String, level: Level, data: Value) {
    // Only what the screen can know.
    if ["page", "click", "change", "command", "message", "window", "freeze", "mark"].contains(&kind.as_str()) {
        note(&kind, level, data);
    }
}

#[tauri::command]
pub fn pulse_begin(app: AppHandle) -> Result<(), String> {
    begin(&app)
}

/// The name of the recording that ended.
#[tauri::command]
pub fn pulse_end() -> Option<String> {
    finish("ended")
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Session {
    name: String,
    ms: u64,
    counts: Counts,
    /// It has no end: Pulse or the PC stopped in the middle.
    cut: bool,
    bytes: u64,
    /// What's known about each that was connected, without its state.
    controllers: Vec<Value>,
    /// The file to send. `None`: it couldn't be written.
    report: Option<PathBuf>,
}

/// `each` gets every line that isn't a movement.
fn read(path: &Path, mut each: impl FnMut(Value)) -> io::Result<Session> {
    let name = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let mut s = Session { name, ms: 0, counts: Counts::default(), cut: true, bytes: fs::metadata(path)?.len(), controllers: Vec::new(), report: None };
    for line in BufReader::new(File::open(path)?).split(b'\n') {
        // The last one may be half written.
        let Ok(line) = serde_json::from_slice::<Value>(&line?) else { continue };
        s.ms = line["t"].as_u64().unwrap_or(0).max(s.ms);
        if line["k"] == "in" {
            s.counts.inputs += 1;
            continue;
        }
        s.counts.events += 1;
        s.counts.warnings += u64::from(line["l"] == "warning");
        s.counts.errors += u64::from(line["l"] == "error");
        s.counts.marks += u64::from(line["k"] == "mark");
        s.cut &= line["k"] != "end";
        let who = match line["k"].as_str() {
            Some("controller") => json!({ "name": line["d"]["controller"]["name"], "family": line["d"]["controller"]["family"] }),
            // One that Fettle doesn't know, as Windows calls it.
            Some("study") if line["d"]["name"].is_string() => json!({ "name": line["d"]["name"], "family": null }),
            _ => Value::Null,
        };
        if !who.is_null() && !s.controllers.contains(&who) {
            s.controllers.push(who);
        }
        each(line);
    }
    Ok(s)
}

/// Newest first, without the one that's running.
fn ended(app: &AppHandle) -> Result<Vec<PathBuf>, String> {
    let dir = place::data(app).map_err(disk)?.join("sessions");
    let running = lock(&RECORDING).as_ref().map(|r| file(&dir, &r.name));
    let Ok(files) = fs::read_dir(&dir) else { return Ok(Vec::new()) };
    let ours = |p: &PathBuf| p.extension().is_some_and(|e| e == "jsonl") && Some(p) != running.as_ref();
    let mut all: Vec<PathBuf> = files.flatten().map(|f| f.path()).filter(ours).collect();
    all.sort_by(|a, b| b.cmp(a));
    Ok(all)
}

/// Names come from the screen, so they're only compared, never used as a path.
fn find(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    ended(app)?.into_iter().find(|p| p.file_stem().is_some_and(|n| n == name)).ok_or_else(|| disk("no such recording"))
}

#[tauri::command(async)]
pub fn pulse_sessions(app: AppHandle) -> Result<Vec<Session>, String> {
    Ok(ended(&app)?.iter().filter_map(|p| read(p, |_| ()).ok().map(|s| Session { report: report(p), ..s })).collect())
}

#[derive(Serialize)]
pub struct Opened {
    session: Session,
    events: Vec<Value>,
}

/// Everything that's in it, except the single movements.
#[tauri::command(async)]
pub fn pulse_open(name: String, app: AppHandle) -> Result<Opened, String> {
    let mut events = Vec::new();
    let from = find(&app, &name)?;
    let session = read(&from, |line| events.push(line)).map_err(disk)?;
    Ok(Opened { session: Session { report: report(&from), ..session }, events })
}

fn pack(from: &Path, to: &Path) -> io::Result<()> {
    let mut out = GzEncoder::new(File::create(to)?, Compression::default());
    io::copy(&mut File::open(from)?, &mut out)?;
    out.finish()?.sync_all()
}

/// Always in the same folder, so nobody has to remember where they put it: "reports", beside "sessions".
fn report_path(from: &Path) -> Option<PathBuf> {
    let name = from.file_stem()?.to_string_lossy();
    Some(from.parent()?.parent()?.join("reports").join(format!("FettlePulse {name}.fettletrace")))
}

/// The file to send. Written the first time it's asked for: a recording that ended doesn't change anymore.
fn report(from: &Path) -> Option<PathBuf> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = lock(&ONE);
    let to = report_path(from)?;
    if to.is_file() {
        return Some(to);
    }
    let half = to.with_extension("tmp");
    let written = fs::create_dir_all(to.parent()?).and_then(|()| pack(from, &half)).and_then(|()| fs::rename(&half, &to));
    if let Err(e) = written {
        log::write(&format!("pulse: couldn't write a report: {e}"));
        let _ = fs::remove_file(half);
        return None;
    }
    Some(to)
}

/// Opens the folder with the report selected.
#[tauri::command(async)]
pub fn pulse_show(name: String, app: AppHandle) -> Result<(), String> {
    let to = report(&find(&app, &name)?).ok_or_else(|| disk("no report"))?;
    app.opener().reveal_item_in_dir(to).map_err(|e| {
        log::write(&format!("pulse: couldn't open the folder: {e}"));
        t!("Windows couldn't open the folder.", "O Windows não conseguiu abrir a pasta.", "Windows no pudo abrir la carpeta.")
    })
}

/// Where testers send their reports, in their browser.
#[tauri::command]
pub fn pulse_discord(app: AppHandle) -> Result<(), String> {
    app.opener().open_url("https://discord.gg/ySFtmwKxXp", None::<&str>).map_err(|e| {
        log::write(&format!("couldn't open the browser: {e}"));
        t!("Windows couldn't open your browser.", "O Windows não conseguiu abrir o navegador.", "Windows no pudo abrir el navegador.")
    })
}

#[tauri::command]
pub fn pulse_delete(name: String, app: AppHandle) -> Result<(), String> {
    let from = find(&app, &name)?;
    if let Some(Err(e)) = report_path(&from).map(fs::remove_file)
        && e.kind() != io::ErrorKind::NotFound
    {
        return Err(disk(e));
    }
    fs::remove_file(from).map_err(disk)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("fettle-pulse-{name}-{}", now()))
    }

    #[test]
    fn records_and_reads_back() {
        let dir = folder("read");
        let mut r = Recording::create(&dir, "a".into()).unwrap();
        r.note("page", Level::Info, json!({ "page": "bench" }));
        r.note("command", Level::Error, json!({ "error": "no" }));
        r.note("log", Level::Warning, json!({ "text": "hm" }));
        r.note("mark", Level::Info, json!({ "text": "here \"l\":\"error\"" }));
        r.input("0123456789abcdef", [0.1, 0.0, 0.0, 0.0, 0.0, 1.0], 1);
        assert_eq!(r.end("ended"), "a");
        let mut kinds = Vec::new();
        let s = read(&file(&dir, "a"), |l| kinds.push(l["k"].as_str().unwrap().to_string())).unwrap();
        assert_eq!(kinds, ["page", "command", "log", "mark", "watching", "end"]);
        assert_eq!(s.counts, Counts { events: 6, inputs: 1, warnings: 1, errors: 1, marks: 1 });
        assert!(!s.cut);

        let to = dir.join("a.fettletrace");
        pack(&file(&dir, "a"), &to).unwrap();
        let text = io::read_to_string(flate2::read::GzDecoder::new(File::open(to).unwrap())).unwrap();
        assert_eq!(text, fs::read_to_string(file(&dir, "a")).unwrap());
        assert!(text.contains("[0.1,0.0,0.0,0.0,0.0,1.0,1]"), "{text}");
        assert!(!text.contains("0123456789abcdef"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_report_is_always_in_the_same_place_and_names_the_controllers() {
        let data = folder("report");
        let dir = data.join("sessions");
        let mut r = Recording::create(&dir, "e".into()).unwrap();
        for battery in [90, 80] {
            r.note("controller", Level::Info, json!({ "controller": { "name": "Acme X1", "family": "xbox", "battery": battery } }));
        }
        r.note("study", Level::Info, json!({ "name": "Wireless Gamepad" }));
        r.end("ended");
        let from = file(&dir, "e");
        let names: Vec<Value> = read(&from, |_| ()).unwrap().controllers.iter().map(|c| c["name"].clone()).collect();
        assert_eq!(names, ["Acme X1", "Wireless Gamepad"]);

        let to = data.join("reports").join("FettlePulse e.fettletrace");
        assert_eq!(report(&from), Some(to.clone()));
        fs::remove_file(&to).unwrap();
        assert_eq!(report(&from), Some(to.clone()), "deleted by hand, so it's made again");
        let text = io::read_to_string(flate2::read::GzDecoder::new(File::open(to).unwrap())).unwrap();
        assert_eq!(text, fs::read_to_string(from).unwrap());
        assert_eq!(fs::read_dir(data.join("reports")).unwrap().count(), 1);
        fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn one_that_was_cut_off_can_still_be_read() {
        let dir = folder("cut");
        fs::create_dir_all(&dir).unwrap();
        fs::write(file(&dir, "b"), b"{\"d\":{},\"k\":\"start\",\"t\":0}\n{\"d\":{},\"k\":\"pa\xc3").unwrap();
        let s = read(&file(&dir, "b"), |_| ()).unwrap();
        assert_eq!((s.counts.events, s.cut), (1, true));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_out_what_identifies_someone() {
        let dir = folder("clean");
        let mut r = Recording::create(&dir, "c".into()).unwrap();
        let home = std::env::var("USERPROFILE").unwrap();
        let mut v = json!({
            "id": "0123456789abcdef", "unit": "fedcba9876543210", "again": ["0123456789abcdef"],
            "path": format!("{home}\\x"), "png": vec![1; 5000], "long": "é".repeat(9000),
        });
        r.clean(&mut v);
        // Whichever came first is pad 1, but the same one is always the same.
        assert_eq!(v["id"], v["again"][0]);
        assert_ne!(v["id"], v["unit"]);
        assert!(v["id"].as_str().unwrap().starts_with("pad "));
        assert_eq!(v["path"], "%USERPROFILE%\\x");
        assert_eq!(v["png"], "5000 items");
        assert_eq!(v["long"].as_str().unwrap().chars().count(), LONGEST_TEXT + 1);
        drop(r);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn never_misses_a_button_or_where_a_stick_stops() {
        let dir = folder("input");
        let mut r = Recording::create(&dir, "d".into()).unwrap();
        let at = |x: f32| [x, 0.0, 0.0, 0.0, 0.0, 0.0];
        for i in 0..100 {
            r.input("p", at(i as f32 / 100.0), 0);
        }
        r.input("p", at(0.99), 4);
        r.input("p", at(0.02), 4);
        thread::sleep(INPUT_EVERY);
        r.settle(false);
        r.input("p", at(0.02), 4);
        r.end("ended");
        let text = fs::read_to_string(file(&dir, "d")).unwrap();
        let inputs: Vec<Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).filter(|l: &Value| l["k"] == "in").collect();
        assert!(inputs.len() < 10, "{}", inputs.len());
        assert!(inputs.iter().any(|l| l["d"][0] == 0.99 && l["d"][6] == 4));
        assert_eq!(inputs.last().unwrap()["d"][0], 0.02);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_screen_asks_about_the_same_terms() {
        let text = fs::read_to_string("../src/lib/terms.ts").unwrap();
        assert!(text.contains(&format!("export const TERMS_VERSION = {TERMS};")));
    }
}
