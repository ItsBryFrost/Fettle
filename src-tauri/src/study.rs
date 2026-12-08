//! Learning a controller that Fettle doesn't support yet. Only in Fettle Pulse, and only when the tester starts it.
//!
//! It finds the controller by what's new after plugging it in, or by choosing it from the list. Then it writes down what
//! Windows knows about it, and what it sends while the tester presses one thing at a time. It only listens, and only to that
//! controller: keyboards and mice are never opened. Everything goes into the recording of `pulse.rs`.

use crate::{
    bench::{Bench, lock},
    hid::{self, HidInfo, Listener},
    pulse::{Level, note},
    xinput,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::State;

/// A step keeps this many messages that differ.
const SAMPLES: usize = 120;

static BEFORE: Mutex<Option<(HashSet<String>, HashSet<String>)>> = Mutex::new(None);
static STUDY: Mutex<Option<Study>> = Mutex::new(None);

/// How far apart two positions are. The upper half of a number around zero goes from 00 to ff, which is one step.
fn apart(a: u8, b: u8) -> u8 {
    a.wrapping_sub(b).min(b.wrapping_sub(a))
}

#[derive(Default, Clone)]
struct Byte {
    start: u8,
    /// The furthest from where it was when the step began.
    furthest: u8,
    /// Bits that changed with nobody touching it, like a counter. They say nothing.
    restless: u8,
    /// Went far on its own. Otherwise it only trembled, like a stick, and `restless` doesn't matter.
    wild: bool,
    seen: HashSet<u8>,
    away: bool,
    back: bool,
}

impl Byte {
    fn rest(&mut self, v: u8) {
        self.seen.insert(v);
        self.restless |= v ^ self.start;
        self.wild |= apart(v, self.start) > 8;
    }

    fn moved(&self, v: u8) -> bool {
        if self.wild {
            (v ^ self.start) & !self.restless != 0
        } else if self.restless != 0 || self.seen.len() > 4 {
            apart(v, self.start) >= if self.away { 20 } else { 32 }
        } else {
            v != self.start
        }
    }

    fn step(&mut self, v: u8) {
        self.seen.insert(v);
        if apart(v, self.start) > apart(self.furthest, self.start) {
            self.furthest = v;
        }
        let moved = self.moved(v);
        self.back |= self.away && !moved;
        self.away |= moved;
    }

    fn begin(&mut self, v: u8) {
        (self.start, self.furthest, self.away, self.back) = (v, v, false, false);
    }
}

/// Messages of one kind from one place.
#[derive(Default)]
struct Kind {
    bytes: Vec<Byte>,
    last: Vec<u8>,
    count: u32,
}

/// Where the messages came from, and the number of the message.
type From = (String, u8);

struct Study {
    step: String,
    since: Instant,
    kinds: BTreeMap<From, Kind>,
    samples: Vec<(u64, From, Vec<u8>)>,
    stop: Arc<AtomicBool>,
}

impl Study {
    fn new(stop: Arc<AtomicBool>) -> Self {
        Self { step: String::new(), since: Instant::now(), kinds: BTreeMap::new(), samples: Vec::new(), stop }
    }

    fn begin(&mut self, step: String) {
        self.step = step;
        self.since = Instant::now();
        self.samples.clear();
        for kind in self.kinds.values_mut() {
            kind.count = 0;
            for (byte, v) in kind.bytes.iter_mut().zip(&kind.last) {
                byte.begin(*v);
            }
        }
    }

    fn hear(&mut self, from: &str, message: &[u8]) {
        let Some(&number) = message.first() else { return };
        let resting = self.step == "rest";
        let key = (from.to_string(), number);
        let kind = self.kinds.entry(key.clone()).or_default();
        kind.count += 1;
        // A new kind that comes only with a button still starts where it is.
        for v in message.iter().skip(kind.bytes.len()) {
            let mut byte = Byte::default();
            byte.begin(*v);
            byte.seen.insert(*v);
            kind.bytes.push(byte);
        }
        for (byte, v) in kind.bytes.iter_mut().zip(message) {
            if resting { byte.rest(*v) } else { byte.step(*v) }
        }
        let told = |(i, v): (usize, &u8)| {
            let calm = kind.bytes.get(i).map_or(0xff, |b| if b.wild { !b.restless } else { 0xff });
            kind.last.get(i).is_none_or(|l| (l ^ v) & calm != 0)
        };
        if self.samples.len() < SAMPLES && message.iter().enumerate().any(told) {
            self.samples.push((self.since.elapsed().as_millis() as u64, key, message.to_vec()));
        }
        kind.last = message.to_vec();
    }

    fn progress(&self) -> Progress {
        let all = || self.kinds.values().flat_map(|k| &k.bytes);
        Progress { messages: self.kinds.values().map(|k| k.count).sum(), felt: all().any(|b| b.away), released: all().any(|b| b.back) }
    }

    /// What moved, and the messages themselves in case this got it wrong.
    fn report(&self, outcome: &str) -> Value {
        let seconds = self.since.elapsed().as_secs_f64().max(0.001);
        let mut moved = Vec::new();
        for ((from, number), kind) in &self.kinds {
            for (i, b) in kind.bytes.iter().enumerate().filter(|(_, b)| b.away) {
                moved.push(json!({ "from": from, "message": number, "byte": i, "start": b.start, "to": b.furthest, "bits": b.start ^ b.furthest, "back": b.back }));
            }
        }
        let sources: Vec<Value> = self
            .kinds
            .iter()
            .map(|((from, number), k)| {
                let restless: Vec<usize> = k.bytes.iter().enumerate().filter(|(_, b)| b.wild).map(|(i, _)| i).collect();
                json!({ "from": from, "message": number, "length": k.bytes.len(), "perSecond": (f64::from(k.count) / seconds).round(), "restless": restless })
            })
            .collect();
        let samples: Vec<Value> = self.samples.iter().map(|(at, (from, _), m)| json!([at, from, hex(m)])).collect();
        json!({ "step": self.step, "outcome": outcome, "moved": moved, "sources": sources, "samples": samples })
    }
}

impl Drop for Study {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// With spaces, so a message can't look like one of Fettle's codes, which `pulse.rs` replaces.
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ")
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Progress {
    messages: u32,
    /// Something moved.
    felt: bool,
    /// And went back.
    released: bool,
}

#[derive(Serialize)]
pub struct Found {
    /// What it calls itself, or what Windows calls it.
    name: Option<String>,
    /// How many parts Fettle can listen to. With none, there's nothing to press for.
    listening: usize,
    devices: usize,
}

/// Remember what's connected, so the controller can be told from the rest once it's plugged in.
#[tauri::command(async)]
pub fn study_look() {
    stop();
    *lock(&BEFORE) = Some((hid::present(), hid::paths().into_iter().collect()));
}

/// What came since then. `None`: nothing yet.
#[tauri::command(async)]
pub fn study_found() -> Option<Found> {
    let (nodes, paths) = lock(&BEFORE).clone()?;
    let new = || -> HashSet<String> { hid::present().difference(&nodes).cloned().collect() };
    let mut came = new();
    if came.is_empty() {
        return None;
    }
    // Windows adds its parts one after the other, and the first time it also looks for a driver.
    for _ in 0..8 {
        thread::sleep(Duration::from_millis(700));
        let now = new();
        if now == came {
            break;
        }
        came = now;
    }
    *lock(&BEFORE) = None;
    let hids: Vec<HidInfo> = hid::paths().into_iter().filter(|p| !paths.contains(p)).filter_map(|p| hid::describe(&p)).collect();
    Some(open("plugged", came, hids))
}

/// One that's on the bench already.
#[tauri::command(async)]
pub fn study_choose(id: String, bench: State<Bench>) -> Option<Found> {
    stop();
    let all: Vec<HidInfo> = hid::paths().iter().filter_map(|p| hid::describe(p)).collect();
    let hids: Vec<HidInfo> = match bench.device(&id)? {
        Some(device) => {
            let same = hid::container(&device);
            all.into_iter().filter(|i| i.path == device.path || (same.is_some() && hid::container(i) == same)).collect()
        }
        // Windows doesn't say which of the Xbox ones it is.
        None => all.into_iter().filter(|i| i.gamepad && i.xinput).collect(),
    };
    let containers: Vec<_> = hids.iter().filter_map(hid::container).collect();
    let nodes = hid::present().into_iter().filter(|n| hid::node_container(n).is_some_and(|c| containers.contains(&c))).collect();
    Some(open("chosen", nodes, hids))
}

/// Keyboards and mice are left out even when a controller has one inside.
fn may_listen(page: u16, usage: u16) -> bool {
    page >= 0xff00 || (page == 1 && matches!(usage, 4 | 5 | 8))
}

fn open(how: &str, nodes: HashSet<String>, hids: Vec<HidInfo>) -> Found {
    let stop = Arc::new(AtomicBool::new(false));
    let study = Study::new(stop.clone());
    *lock(&STUDY) = Some(study);

    let (mut listening, mut name, mut parts) = (0, None, Vec::new());
    for (i, info) in hids.iter().enumerate() {
        let Some(anatomy) = hid::anatomy(&info.path) else { continue };
        let from = format!("hid {i}");
        let mut opened = None;
        if may_listen(anatomy.page, anatomy.usage) {
            match Listener::open(info) {
                Ok(listener) => {
                    listening += 1;
                    listen(from.clone(), listener, stop.clone());
                }
                Err(e) => opened = Some(e.message()),
            }
        }
        name = name.or_else(|| anatomy.product.clone());
        parts.push(json!({
            "from": from, "numbers": format!("{:04x}:{:04x}", info.vid, info.pid), "version": hid::version(&info.path).map(|v| format!("{v:04x}")),
            "bluetooth": info.bluetooth, "xinput": info.xinput, "reports": [info.report_len, info.output_len, info.feature_len],
            "refused": opened, "anatomy": anatomy,
        }));
    }
    let slots: Vec<u32> = (0..4).filter(|&slot| xinput::read(slot).is_some()).collect();
    for &slot in &slots {
        listening += 1;
        poll(slot, stop.clone());
    }
    let nodes: Vec<Value> = nodes.iter().map(|n| hid::node_details(n)).collect();
    let described = |key: &str| nodes.iter().find_map(|n| n[key].as_str().map(str::to_string));
    let name = name.or_else(|| described("calls itself")).or_else(|| described("description"));
    let xbox: Vec<Value> =
        slots.iter().map(|&s| json!({ "slot": s, "numbers": xinput::numbers(s).map(|(v, p)| format!("{v:04x}:{p:04x}")) })).collect();
    let found = Found { name, listening, devices: nodes.len() };
    note("study", Level::Info, json!({ "found": how, "name": found.name, "nodes": nodes, "hid": parts, "xbox": xbox }));
    found
}

fn hear(stop: &AtomicBool, from: &str, message: &[u8]) {
    if let Some(study) = lock(&STUDY).as_mut() {
        // Not one that ended while this was reading.
        if !stop.load(Ordering::Relaxed) {
            study.hear(from, message);
        }
    }
}

fn listen(from: String, mut listener: Listener, stop: Arc<AtomicBool>) {
    thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            match listener.next(250) {
                Ok(Some(message)) => hear(&stop, &from, message),
                Ok(None) => {}
                Err(_) => break,
            }
        }
    });
}

/// Through Windows' Xbox interface, as a message with a zero in front: buttons, triggers, sticks.
fn poll(slot: u32, stop: Arc<AtomicBool>) {
    thread::spawn(move || {
        let from = format!("xbox {slot}");
        let mut last = None;
        while !stop.load(Ordering::Relaxed) {
            let Some(now) = xinput::raw(slot) else { break };
            if last != Some(now) {
                hear(&stop, &from, &now);
                last = Some(now);
            }
            thread::sleep(Duration::from_millis(4));
        }
    });
}

/// The next thing to press. "rest" is the first: nobody touches it.
#[tauri::command]
pub fn study_step(step: String) {
    if let Some(study) = lock(&STUDY).as_mut() {
        study.begin(step.chars().take(80).collect());
    }
}

#[tauri::command]
pub fn study_progress() -> Option<Progress> {
    lock(&STUDY).as_ref().map(Study::progress)
}

/// `outcome` is "done", "absent" (it has no such button) or "silent" (pressing it did nothing).
#[tauri::command]
pub fn study_done(outcome: String) {
    let report = lock(&STUDY).as_ref().map(|s| s.report(&outcome));
    if let Some(report) = report {
        note("study", Level::Info, report);
    }
}

/// What the tester told about it.
#[tauri::command]
pub fn study_about(answers: Value) {
    note("study", Level::Info, json!({ "answers": answers }));
}

#[tauri::command]
pub fn study_stop() {
    stop();
}

pub fn stop() {
    *lock(&BEFORE) = None;
    *lock(&STUDY) = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn study() -> Study {
        Study::new(Arc::default())
    }

    /// Report 1: a counter in the upper bits with a button below, a trembling stick, and buttons.
    fn message(n: u8, home: u8, stick: u8, buttons: u8) -> [u8; 4] {
        [1, (n << 2) | home, stick, buttons]
    }

    #[test]
    fn finds_what_moved_among_what_always_moves() {
        let mut s = study();
        s.begin("rest".into());
        for n in 0..200u8 {
            s.hear("hid 0", &message(n, 0, 127 + n % 3, 8));
        }
        let mut press = |step: &str, home, stick, buttons| {
            s.begin(step.into());
            for n in 0..20u8 {
                s.hear("hid 0", &message(n, 0, 128, 8));
            }
            assert_eq!((s.progress().felt, s.progress().released), (false, false), "{step}: nothing yet");
            for n in 20..40u8 {
                s.hear("hid 0", &message(n, home, stick, buttons));
            }
            assert_eq!((s.progress().felt, s.progress().released), (true, false), "{step}: held");
            for n in 40..60u8 {
                s.hear("hid 0", &message(n, 0, 127, 8));
            }
            assert!(s.progress().released, "{step}");
            let report = s.report("done");
            assert_eq!(report["moved"].as_array().unwrap().len(), 1, "{step}: {report}");
            (report["moved"][0]["byte"].clone(), report["moved"][0]["to"].clone())
        };
        assert_eq!(press("south", 0, 128, 0x18), (json!(3), json!(0x18)));
        assert_eq!(press("left stick right", 0, 255, 8), (json!(2), json!(255)));
        assert_eq!(press("home", 1, 128, 8).0, json!(1));
    }

    #[test]
    fn a_step_starts_where_the_last_one_ended() {
        let mut s = study();
        s.begin("rest".into());
        s.hear("xbox 0", &[0, 5]);
        s.begin("switch".into());
        s.hear("xbox 0", &[0, 6]);
        assert!(s.progress().felt);
        s.begin("next".into());
        assert_eq!(s.progress(), Progress { messages: 0, felt: false, released: false });
        assert!(s.report("done")["samples"].as_array().unwrap().is_empty());
    }

    #[test]
    fn never_listens_to_a_keyboard_or_mouse() {
        assert!(may_listen(1, 5) && may_listen(1, 4) && may_listen(0xffa0, 1));
        assert!(!may_listen(1, 6) && !may_listen(1, 2) && !may_listen(1, 7) && !may_listen(12, 1));
    }

    /// What a real controller looks like: `cargo test --features pulse real_study -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_study() {
        for path in hid::paths() {
            if let Some(a) = hid::anatomy(&path).filter(|a| may_listen(a.page, a.usage)) {
                println!("{}", serde_json::to_string_pretty(&a).unwrap());
            }
        }
        let pads: Vec<HidInfo> = hid::paths().iter().filter_map(|p| hid::describe(p)).filter(|i| i.gamepad).collect();
        for container in pads.iter().filter_map(hid::container) {
            for node in hid::present().iter().filter(|n| hid::node_container(n) == Some(container)) {
                println!("{}", hid::node_details(node));
            }
        }
    }
}
