//! Keeps track of the controllers on the bench and sends the watched one to the screen.

use crate::{
    calibrate::Model,
    elite,
    hid::{self, HidInfo, Listener},
    identify::{self, Family},
    lights, log,
    report::{self, PadState, button::PADDLES_FROM},
    switch::{self, Wire},
    xinput,
};
pub use crate::report::Battery;
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Connection {
    Cable,
    Bluetooth,
    Wireless,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Live,
    /// Recognized, but this version can't read its movements.
    Recognized,
    /// Windows or another program won't let us listen.
    Blocked,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Controller {
    /// Made from the device address without containing it: that can include the Bluetooth address.
    pub id: String,
    /// The same for one controller however it's connected, where that can be known. Past checkups use it.
    pub unit: String,
    pub family: Family,
    pub name: Option<&'static str>,
    /// `false`: a brand Fettle doesn't know, maybe in Xbox mode.
    pub known: bool,
    pub connection: Connection,
    pub status: Status,
    /// Fettle can make it rumble.
    pub rumbles: bool,
}

/// What makes a controller rumble.
#[derive(Debug, Clone, PartialEq)]
pub enum Motors {
    Sony(HidInfo),
    Switch(HidInfo),
    EightBitDo(HidInfo),
    /// Its place among Windows' four Xbox controllers.
    Xbox(u32),
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub id: String,
    #[serde(flatten)]
    pub state: PadState,
    /// Every stick position since the last frame, so fast circles aren't drawn with gaps.
    pub left_trail: Vec<[f32; 2]>,
    pub right_trail: Vec<[f32; 2]>,
    /// Every button that was down since the last frame, so a quick tap isn't missed.
    pub pressed: u32,
    /// Reports per second, where we hear each one.
    pub rate: Option<u32>,
}

#[derive(Default)]
struct Live {
    frame: Frame,
    /// Something was read at least once. Until then there's no position to show.
    heard: bool,
    fresh: bool,
}

const MAX_TRAIL: usize = 64;

impl Live {
    fn push(&mut self, state: PadState) {
        for (trail, point) in [(&mut self.frame.left_trail, state.left), (&mut self.frame.right_trail, state.right)] {
            if trail.last() != Some(&point) {
                if trail.len() == MAX_TRAIL {
                    trail.remove(0); // nobody is looking; keep the newest
                }
                trail.push(point);
            }
        }
        self.frame.pressed |= state.buttons;
        self.frame.state = state;
        self.heard = true;
        self.fresh = true;
    }

    fn take(&mut self) -> Option<Frame> {
        if !self.heard || !std::mem::take(&mut self.fresh) {
            return None;
        }
        let frame = self.frame.clone();
        self.frame.pressed = self.frame.state.buttons;
        self.frame.left_trail.clear();
        self.frame.right_trail.clear();
        Some(frame)
    }
}

struct Pad {
    info: Controller,
    /// For an Xbox controller, only once its real number is known.
    device: Option<HidInfo>,
    motors: Option<Motors>,
    live: Arc<Mutex<Live>>,
    /// Set by us to end the listening thread, or by the thread when the controller is gone.
    done: Arc<AtomicBool>,
    /// It's on the screen right now.
    looked_at: Arc<AtomicBool>,
    /// It's the Elite Series 2 that `elite` hears.
    paddles: Arc<AtomicBool>,
    /// `arrivals` has named it.
    greeted: bool,
}

impl Pad {
    fn new(id: String, unit: String, family: Family, name: Option<&'static str>, connection: Connection, status: Status) -> Self {
        let live = Live { frame: Frame { id: id.clone(), ..Default::default() }, ..Default::default() };
        Self {
            info: Controller { id, unit, family, name, known: family != Family::Other, connection, status, rumbles: false },
            device: None,
            motors: None,
            live: Arc::new(Mutex::new(live)),
            done: Arc::default(),
            looked_at: Arc::default(),
            paddles: Arc::default(),
            greeted: false,
        }
    }
}

impl Pad {
    fn with_motors(mut self, motors: Option<Motors>) -> Self {
        self.info.rumbles = motors.is_some();
        self.motors = motors;
        self
    }
}

impl Drop for Pad {
    fn drop(&mut self) {
        self.done.store(true, Ordering::Relaxed);
    }
}

#[derive(Default)]
pub struct Bench {
    pads: Mutex<Vec<Pad>>,
    watched: Mutex<Option<String>>,
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Bench {
    pub fn controllers(&self) -> Vec<Controller> {
        lock(&self.pads).iter().map(|p| p.info.clone()).collect()
    }

    /// A DualShock 4 or DualSense on a cable: the kinds Fettle can calibrate so far.
    pub fn calibratable(&self, unit: &str) -> Option<(HidInfo, Model)> {
        lock(&self.pads).iter().filter(|p| p.info.unit == unit && p.info.connection == Connection::Cable).find_map(|p| {
            let device = p.device.clone()?;
            let model = match p.info.family {
                Family::Ds4 => Model::Ds4,
                Family::DualSense if device.pid == identify::DUALSENSE => Model::DualSense,
                _ => return None,
            };
            Some((device, model))
        })
    }

    /// One whose light and rumble Fettle can set, and its triggers if it has that kind.
    pub fn lightable(&self, id: &str) -> Option<HidInfo> {
        lock(&self.pads)
            .iter()
            .find(|p| p.info.id == id && matches!(p.info.family, Family::Ds4 | Family::DualSense) && p.info.status == Status::Live)
            .and_then(|p| p.device.clone())
    }

    pub fn motors(&self, id: &str) -> Option<Motors> {
        lock(&self.pads).iter().find(|p| p.info.id == id && p.info.status == Status::Live)?.motors.clone()
    }

    /// The only one like it that's connected as an Xbox controller.
    pub fn in_xbox_mode(&self, id: &str, vid: u16, pid: u16) -> bool {
        let pads = lock(&self.pads);
        let mut same = pads.iter().filter(|p| matches!(p.motors, Some(Motors::Xbox(slot)) if xinput::numbers(slot) == Some((vid, pid))));
        same.next().is_some_and(|p| p.info.id == id) && same.next().is_none()
    }

    /// The only Elite Series 2 on a cable.
    pub fn only_elite(&self, id: &str) -> bool {
        lock(&self.pads).iter().any(|p| p.info.id == id && p.paddles.load(Ordering::Relaxed))
    }

    /// Tell each controller whether someone can see it.
    fn look(&self, visible: bool) {
        let watched = lock(&self.watched).clone();
        for pad in lock(&self.pads).iter() {
            pad.looked_at.store(visible && Some(&pad.info.id) == watched.as_ref(), Ordering::Relaxed);
        }
    }

    /// Fettle is closing: let Nintendo controllers go back to how they were.
    pub fn closing(&self) {
        *lock(&self.watched) = None;
        self.look(false);
        let start = Instant::now();
        while AWAKE.load(Ordering::Relaxed) > 0 && start.elapsed() < Duration::from_millis(800) {
            thread::sleep(Duration::from_millis(10));
        }
    }

    /// Every controller whose light Fettle can set, and its battery where that's known.
    pub fn batteries(&self) -> Vec<(String, HidInfo, Option<Battery>)> {
        lock(&self.pads)
            .iter()
            .filter(|p| matches!(p.info.family, Family::Ds4 | Family::DualSense) && p.info.status == Status::Live)
            .filter_map(|p| Some((p.info.id.clone(), p.device.clone()?, lock(&p.live).frame.state.battery)))
            .collect()
    }

    /// One of those is running on its battery.
    pub fn any_on_battery(&self) -> bool {
        self.batteries().iter().any(|(_, device, _)| device.bluetooth)
    }

    /// The controllers that came since the last time. Also one that left and came back so fast that the
    /// list looks the same.
    fn arrivals(&self) -> Vec<Controller> {
        lock(&self.pads)
            .iter_mut()
            .filter_map(|p| {
                let new = p.info.status == Status::Live && !p.greeted;
                p.greeted |= new;
                new.then(|| p.info.clone())
            })
            .collect()
    }

    pub fn watch(&self, id: Option<String>) {
        if let Some(pad) = lock(&self.pads).iter().find(|p| Some(&p.info.id) == id.as_ref()) {
            let mut live = lock(&pad.live);
            live.frame.left_trail.clear();
            live.frame.right_trail.clear();
            live.frame.pressed = live.frame.state.buttons;
            live.fresh = true; // show where it is now, even if it's lying still
        }
        *lock(&self.watched) = id;
    }

    fn frame(&self) -> Option<Frame> {
        let watched = lock(&self.watched).clone()?;
        let live = lock(&self.pads).iter().find(|p| p.info.id == watched)?.live.clone();
        let frame = lock(&live).take();
        frame
    }

    /// The device behind it. `Some(None)`: it's here, but only as one of Windows' Xbox controllers.
    #[cfg(feature = "pulse")]
    pub fn device(&self, id: &str) -> Option<Option<HidInfo>> {
        lock(&self.pads).iter().find(|p| p.info.id == id).map(|p| p.device.clone())
    }

    /// How often the one on the screen reports, where that's known.
    #[cfg(feature = "pulse")]
    pub fn watched_rate(&self) -> Option<u32> {
        let watched = lock(&self.watched).clone()?;
        let live = lock(&self.pads).iter().find(|p| p.info.id == watched)?.live.clone();
        let rate = lock(&live).frame.rate;
        rate
    }

    /// Look for controllers that came or went. Returns whether the list changed.
    fn scan(&self, known: &mut HashMap<String, HidInfo>) -> bool {
        let present: HashSet<String> = hid::paths().into_iter().collect();
        known.retain(|path, _| present.contains(path));
        for path in present {
            if !known.contains_key(&path) {
                if let Some(info) = hid::describe(&path) {
                    known.insert(path, info);
                }
            }
        }
        let slots: Vec<(String, u32, u16, u16)> = (0..4)
            .filter(|&slot| xinput::read(slot).is_some())
            .map(|slot| {
                let (vid, pid) = xinput::numbers(slot).unwrap_or((identify::MICROSOFT, 0));
                (id(&format!("xinput {slot} {vid:04x} {pid:04x}")), slot, vid, pid)
            })
            .filter(|&(_, _, vid, _)| vid != identify::VALVE)
            .collect();
        let hids: Vec<(String, &HidInfo)> = known
            .values()
            .filter(|i| i.gamepad && !i.xinput && i.vid != identify::VALVE)
            .map(|i| (id(&i.path), i))
            .collect();

        let mut pads = lock(&self.pads);
        let before: Vec<Controller> = pads.iter().map(|p| p.info.clone()).collect();
        pads.retain(|p| {
            !p.done.load(Ordering::Relaxed)
                && p.device.as_ref().is_none_or(|d| known.contains_key(&d.path))
                && p.info.status != Status::Blocked // dropped here so it's tried again below
                && (hids.iter().any(|h| h.0 == p.info.id) || slots.iter().any(|s| s.0 == p.info.id))
        });
        for (id, info) in hids {
            if !pads.iter().any(|p| p.info.id == id) {
                pads.push(add_hid(id, info));
            }
        }
        for (id, slot, vid, pid) in slots {
            if !pads.iter().any(|p| p.info.id == id) {
                let same = |i: &&HidInfo| i.xinput && (i.vid, i.pid) == (vid, pid);
                // Windows calls a controller on a receiver wired.
                let connection = if known.values().filter(same).any(|i| i.bluetooth) {
                    Connection::Bluetooth
                } else if xinput::wired(slot) && !known.values().filter(same).any(|i| i.receiver) {
                    Connection::Cable
                } else {
                    Connection::Wireless
                };
                pads.push(add_xinput(id.clone(), slot, vid, pid, connection));
            }
            if (vid, pid) == (identify::MICROSOFT, identify::ANY_XBOX) {
                name_xbox(&mut pads, &id, known);
            }
        }
        find_paddles(&pads);
        // The same order every time, so a retried controller doesn't look like a change.
        pads.sort_by(|a, b| a.info.id.cmp(&b.info.id));
        let after: Vec<Controller> = pads.iter().map(|p| p.info.clone()).collect();
        for c in after.iter().filter(|c| !before.contains(c)) {
            log::write(&format!("controller: {:?} {:?} {:?} {:?}", c.family, c.name, c.connection, c.status));
            #[cfg(feature = "pulse")]
            {
                let numbers = pads.iter().find(|p| p.info.id == c.id).and_then(|p| match p.motors {
                    Some(Motors::Xbox(slot)) => xinput::numbers(slot),
                    _ => p.device.as_ref().map(|d| (d.vid, d.pid)),
                });
                crate::pulse::controller(c, numbers, &known.values().filter(|i| i.gamepad).collect::<Vec<_>>());
            }
        }
        for c in before.iter().filter(|c| !after.contains(c)) {
            log::write(&format!("controller left: {:?} {:?}", c.family, c.name));
            #[cfg(feature = "pulse")]
            crate::pulse::note("left", crate::pulse::Level::Info, serde_json::json!({ "controller": c }));
        }
        before != after
    }
}

/// Windows doesn't say which of its places belongs to which device. So this waits until those left are all the same model.
fn name_xbox(pads: &mut [Pad], id: &str, known: &HashMap<String, HidInfo>) {
    let mut left = known.values().filter(|i| {
        i.gamepad && i.xinput && i.pid == identify::ANY_XBOX && !pads.iter().any(|p| p.device.as_ref() == Some(*i))
    });
    let Some(device) = left.next() else { return };
    let Some((vid, pid)) = device.real.filter(|_| left.all(|i| i.real == device.real)) else { return };
    if let Some(pad) = pads.iter_mut().find(|p| p.info.id == id && p.device.is_none()) {
        let model = identify::identify(vid, pid);
        pad.info.family = model.family;
        pad.info.name = model.name;
        pad.info.unit = xinput_unit(vid, pid);
        // It's right behind the USB port. Windows says it's on its battery.
        pad.info.connection = Connection::Cable;
        pad.device = Some(device.clone());
    }
}

/// With two of them, there's no telling whose paddles are pressed.
fn find_paddles(pads: &[Pad]) {
    let is_elite = |p: &Pad| p.device.as_ref().is_some_and(|d| d.xinput && d.real == Some((identify::MICROSOFT, elite::PID)));
    let count = pads.iter().filter(|p| is_elite(p)).count();
    if count > 0 {
        elite::listen();
    }
    for pad in pads {
        pad.paddles.store(count == 1 && is_elite(pad), Ordering::Relaxed);
    }
}

/// Windows doesn't say which one it is, so controllers of the same model share their past checkups.
fn xinput_unit(vid: u16, pid: u16) -> String {
    id(&format!("xinput {vid:04x} {pid:04x}"))
}

/// FNV-1a: the same controller on the same connection gets the same id every time.
fn id(address: &str) -> String {
    let hash = address.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3));
    format!("{hash:016x}")
}

type Parse = fn(&[u8], bool) -> Option<PadState>;

fn add_hid(id: String, info: &HidInfo) -> Pad {
    let model = identify::identify(info.vid, info.pid);
    let connection = if info.bluetooth {
        Connection::Bluetooth
    } else if info.receiver || (info.vid, info.pid) == (identify::SONY, 0x0ba0) {
        Connection::Wireless // Sony's USB adapter for the DualShock 4
    } else {
        Connection::Cable
    };
    // The report that holds the address: 0x12 in a DualShock 4, 0x09 in a DualSense.
    let address = match model.family {
        Family::Ds4 => hid::sony_address(info, 0x12),
        Family::DualSense => hid::sony_address(info, 0x09),
        _ if info.bluetooth => hid::sony_address(info, 0),
        _ => None,
    };
    let maker = if info.vid == identify::SONY { "sony" } else { "other" };
    let unit = address.map_or_else(|| id.clone(), |a| self::id(&format!("{maker} {a:012x}")));
    let pretends = model.family == Family::Switch && address.is_some_and(|a| a >> 24 == identify::EIGHT_BIT_DO_ADDRESS);
    let name = if pretends { Some("8BitDo (Switch)") } else { model.name };
    let mut pad = Pad::new(id, unit, model.family, name, connection, Status::Recognized);
    pad.device = Some(info.clone());
    let parse: Parse = match model.family {
        Family::Ds4 => report::dualshock4,
        Family::DualSense => report::dualsense,
        Family::EightBitDo => match info.pid {
            0x301c | 0x301d => report::ultimate_2c,
            0x202f | 0x301b | 0x6000 | 0x6001 | 0x6003 | 0x6006 | 0x6009 | 0x6100 | 0x6101 => report::eight_bit_do,
            identify::ULTIMATE_2 | identify::ULTIMATE_2_AIR => report::eight_bit_do,
            _ => return pad,
        },
        Family::Switch if info.pid == identify::SWITCH_PRO => return add_switch(pad, info),
        _ => return pad,
    };
    pad.info.status = match Listener::open(info) {
        Ok(listener) => {
            let (live, done, bluetooth) = (pad.live.clone(), pad.done.clone(), info.bluetooth);
            thread::spawn(move || listen(listener, parse, bluetooth, &live, &done));
            Status::Live
        }
        Err(_) => Status::Blocked,
    };
    pad.with_motors(match model.family {
        Family::EightBitDo => {
            // With its first software it had shorter reports, and didn't rumble in this mode.
            let can = matches!(info.pid, identify::ULTIMATE_2 | identify::ULTIMATE_2_AIR) && info.report_len >= 34;
            can.then(|| Motors::EightBitDo(info.clone()))
        }
        _ => Some(Motors::Sony(info.clone())),
    })
}

fn add_switch(mut pad: Pad, info: &HidInfo) -> Pad {
    pad.info.status = match Listener::open(info) {
        Ok(listener) => {
            let (live, done, looked_at) = (pad.live.clone(), pad.done.clone(), pad.looked_at.clone());
            let wire = HidWire { listener, info: info.clone() };
            thread::spawn(move || {
                if let Err(e) = listen_to_switch(wire, &live, &done, &looked_at) {
                    log::write(&format!("a Nintendo controller stopped: {e}"));
                }
                done.store(true, Ordering::Relaxed);
            });
            Status::Live
        }
        Err(_) => Status::Blocked,
    };
    pad.with_motors(Some(Motors::Switch(info.clone())))
}

pub struct HidWire {
    listener: Listener,
    info: HidInfo,
}

impl HidWire {
    pub fn open(info: &HidInfo) -> Result<Self, String> {
        Ok(Self { listener: Listener::open(info).map_err(|e| e.message())?, info: info.clone() })
    }
}

impl Wire for HidWire {
    fn send(&mut self, message: &[u8]) -> Result<(), String> {
        hid::write(&self.info, message)
    }
    fn next(&mut self, timeout_ms: u32) -> Result<Option<Vec<u8>>, String> {
        self.listener.next(timeout_ms).map(|r| r.map(<[u8]>::to_vec)).map_err(|e| e.message())
    }
}

/// How many Nintendo controllers Fettle is talking with. It waits for them before it closes.
static AWAKE: AtomicUsize = AtomicUsize::new(0);
struct Awake;
impl Awake {
    fn new() -> Self {
        AWAKE.fetch_add(1, Ordering::Relaxed);
        Self
    }
}
impl Drop for Awake {
    fn drop(&mut self) {
        AWAKE.fetch_sub(1, Ordering::Relaxed);
    }
}

/// Full reports come many times a second, so this long without one means it stopped.
const QUIET: Duration = Duration::from_secs(2);

fn listen_to_switch(mut wire: HidWire, live: &Mutex<Live>, done: &AtomicBool, looked_at: &AtomicBool) -> Result<(), String> {
    let bluetooth = wire.info.bluetooth;
    let mut asked = false;
    while !done.load(Ordering::Relaxed) {
        if !looked_at.load(Ordering::Relaxed) {
            // Also notices when it's unplugged.
            wire.next(100)?;
            continue;
        }
        let _awake = Awake::new();
        let Some((before, sticks)) = switch::wake(&mut wire, bluetooth, &mut asked)? else {
            log::write("a Nintendo controller didn't answer, so Fettle asks again");
            wire.next(1000)?;
            continue;
        };
        let (mut counter, mut last) = (Counter::default(), Instant::now());
        while looked_at.load(Ordering::Relaxed) && !done.load(Ordering::Relaxed) {
            let state = wire.next(100)?.and_then(|r| switch::read(&r, &sticks));
            if state.is_some() {
                last = Instant::now();
            } else if last.elapsed() > QUIET {
                break;
            }
            counter.heard(live, state);
        }
        if last.elapsed() > QUIET {
            log::write("a Nintendo controller went quiet, so Fettle asks again");
            continue;
        }
        // By cable there's no other mode to go back to.
        if bluetooth && before == switch::Before::Short {
            asked = !switch::rest(&mut wire)?;
        }
    }
    Ok(())
}

/// Reports per second.
struct Counter {
    since: Instant,
    count: u32,
}

impl Default for Counter {
    fn default() -> Self {
        Self { since: Instant::now(), count: 0 }
    }
}

impl Counter {
    fn heard(&mut self, live: &Mutex<Live>, state: Option<PadState>) {
        if let Some(state) = state {
            self.count += 1;
            lock(live).push(state);
        }
        let elapsed = self.since.elapsed();
        if elapsed >= Duration::from_secs(1) {
            let mut live = lock(live);
            live.frame.rate = Some((f64::from(self.count) / elapsed.as_secs_f64()).round() as u32);
            live.fresh = true;
            *self = Self::default();
        }
    }
}

fn listen(mut listener: Listener, parse: Parse, bluetooth: bool, live: &Mutex<Live>, done: &AtomicBool) {
    let mut counter = Counter::default();
    while !done.load(Ordering::Relaxed) {
        match listener.next(250) {
            Ok(bytes) => counter.heard(live, bytes.and_then(|b| parse(b, bluetooth))),
            Err(_) => break,
        }
    }
    done.store(true, Ordering::Relaxed);
}

fn add_xinput(id: String, slot: u32, vid: u16, pid: u16, connection: Connection) -> Pad {
    let model = identify::identify(vid, pid);
    // A brand we don't know, in Xbox mode, still has the Xbox layout.
    let family = if model.family == Family::Other { Family::Xbox } else { model.family };
    let mut pad = Pad::new(id, xinput_unit(vid, pid), family, model.name, connection, Status::Live);
    pad.info.known = model.family != Family::Other;
    let (live, done, paddles) = (pad.live.clone(), pad.done.clone(), pad.paddles.clone());
    thread::spawn(move || {
        while !done.load(Ordering::Relaxed) {
            let Some(mut state) = xinput::read(slot) else { break };
            if paddles.load(Ordering::Relaxed) {
                state.buttons |= elite::paddles() << PADDLES_FROM;
            }
            {
                let mut live = lock(&live);
                if !live.heard || live.frame.state != state {
                    live.push(state);
                }
            }
            thread::sleep(Duration::from_millis(4));
        }
        done.store(true, Ordering::Relaxed);
    });
    pad.with_motors(Some(Motors::Xbox(slot)))
}

/// Start looking for controllers, and sending the watched one to the window while it's visible.
pub fn start(app: &AppHandle) {
    let handle = app.clone();
    thread::spawn(move || {
        let mut known = HashMap::new();
        loop {
            let bench = handle.state::<Bench>();
            if bench.scan(&mut known) {
                let _ = handle.emit("controllers", bench.controllers());
            }
            for controller in bench.arrivals() {
                lights::arrived(&handle, &controller);
            }
            thread::sleep(Duration::from_secs(1));
        }
    });
    let handle = app.clone();
    thread::spawn(move || {
        let (mut seen, mut checked) = (false, None::<Instant>);
        loop {
            if checked.is_none_or(|t| t.elapsed() > Duration::from_millis(250)) {
                seen = handle
                    .get_webview_window("main")
                    .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
                handle.state::<Bench>().look(seen);
                checked = Some(Instant::now());
            }
            if !seen {
                thread::sleep(Duration::from_millis(250));
                continue;
            }
            if let Some(frame) = handle.state::<Bench>().frame() {
                #[cfg(feature = "pulse")]
                crate::pulse::input(&frame);
                let _ = handle.emit("frame", frame);
            }
            thread::sleep(Duration::from_millis(15));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_stable_and_hide_the_address() {
        let a = id(r"\\?\hid#vid_054c&pid_09cc#001122334455");
        assert_eq!(a, id(r"\\?\hid#vid_054c&pid_09cc#001122334455"));
        assert_ne!(a, id(r"\\?\hid#vid_054c&pid_09cc#001122334456"));
        assert!(!a.contains("001122334455"));
    }

    #[test]
    fn frames_carry_every_position_once() {
        let mut live = Live::default();
        live.fresh = true;
        assert!(live.take().is_none(), "nothing heard yet");
        for x in [0.0, 0.5, 0.5, 1.0] {
            live.push(PadState { left: [x, 0.0], ..Default::default() });
        }
        assert_eq!(live.take().unwrap().left_trail, vec![[0.0, 0.0], [0.5, 0.0], [1.0, 0.0]]);
        assert!(live.take().is_none());
    }

    #[test]
    fn quick_taps_are_not_missed() {
        let mut live = Live::default();
        for buttons in [0, 4, 0] {
            live.push(PadState { buttons, ..Default::default() });
        }
        let frame = live.take().unwrap();
        assert_eq!((frame.state.buttons, frame.pressed), (0, 4));
        live.push(PadState::default());
        assert_eq!(live.take().unwrap().pressed, 0);
    }

    #[test]
    fn names_xbox_controllers_only_when_sure() {
        let device = |path: &str, vid, pid| HidInfo {
            path: path.into(),
            vid: identify::MICROSOFT,
            pid: identify::ANY_XBOX,
            gamepad: true,
            report_len: 16,
            feature_len: 0,
            output_len: 0,
            bluetooth: false,
            xinput: true,
            receiver: false,
            real: Some((vid, pid)),
        };
        let pad = |id: &str| Pad::new(id.into(), String::new(), Family::Xbox, None, Connection::Wireless, Status::Live);
        let elite = device("a", identify::MICROSOFT, 0x0b00);
        let mut known = HashMap::from([("a".into(), elite.clone()), ("b".into(), device("b", identify::MICROSOFT, 0x0b12))]);
        let mut pads = vec![pad("1"), pad("2")];
        name_xbox(&mut pads, "1", &known);
        assert_eq!(pads[0].info.name, None, "it could be either");

        let other = known.remove("b").unwrap();
        name_xbox(&mut pads, "1", &known);
        assert_eq!((pads[0].info.name, &pads[0].info.connection), (Some("Xbox Elite Series 2"), &Connection::Cable));
        known.insert("b".into(), other);
        name_xbox(&mut pads, "1", &known);
        name_xbox(&mut pads, "2", &known);
        assert_eq!(pads.iter().map(|p| p.info.name).collect::<Vec<_>>(), [Some("Xbox Elite Series 2"), Some("Xbox Series X|S")]);

        let known = HashMap::from([("c".into(), device("c", identify::EIGHT_BIT_DO, identify::ULTIMATE_C_XBOX))]);
        let mut pads = vec![pad("1")];
        name_xbox(&mut pads, "1", &known);
        assert_eq!((pads[0].info.family, pads[0].info.name), (Family::EightBitDo, Some("8BitDo Ultimate C for Xbox")));
    }

    /// Which reports a Switch controller sends, without asking it anything: 30 is full, 3f is short. Nintendo's
    /// own only sends short ones when something moves: `cargo test real_switch_mode -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_switch_mode() {
        let info = hid::paths().iter().filter_map(|p| hid::describe(p)).find(|i| i.gamepad && i.vid == identify::NINTENDO);
        let mut listener = Listener::open(&info.expect("no Switch controller")).unwrap();
        let (start, mut heard) = (Instant::now(), HashMap::new());
        while start.elapsed() < Duration::from_secs(3) {
            if let Ok(Some(r)) = listener.next(100) {
                *heard.entry(format!("{:02x}", r[0])).or_insert(0) += 1;
            }
        }
        println!("reports in 3 seconds: {heard:?}");
    }

    /// With a real controller: `cargo test real_controllers -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_controllers() {
        let bench = Bench::default();
        let mut known = HashMap::new();
        bench.scan(&mut known);
        println!("{:#?}", bench.controllers());
        for _ in 0..4 {
            thread::sleep(Duration::from_millis(800));
            for pad in lock(&bench.pads).iter() {
                let frame = lock(&pad.live).take();
                println!("{:?}: {:?}", pad.info.name, frame.map(|f| (f.rate, f.state)));
            }
        }
    }
}
