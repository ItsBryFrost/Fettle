//! The fine haptics of a DualSense. By cable it's also a sound device with four channels: two for its
//! speaker, which Fettle leaves silent, and two that move the left and right haptic motors.
//!
//! Fettle plays short effects there, and can pass on the low tones of whatever the PC is playing. That
//! sound is only used in the moment: nothing is recorded or kept.

use crate::{
    bench::lock,
    hid::{self, HidInfo},
    lights, log,
};
use serde::Deserialize;
use std::{
    collections::{HashMap, VecDeque},
    f32::consts::TAU,
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
use windows::{
    Win32::{
        Foundation::PROPERTYKEY,
        Media::Audio::*,
        System::{Com::*, Variant::VT_CLSID},
    },
    core::GUID,
};

const RATE: u32 = 48_000;
type Sample = [f32; 2];

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effect {
    Heartbeat,
    Rain,
    Engine,
}

impl Effect {
    /// About three seconds, left and right, between -1 and 1.
    fn samples(self) -> Vec<Sample> {
        let n = RATE as usize * 3;
        let at = |i: usize| i as f32 / RATE as f32;
        match self {
            Self::Heartbeat => (0..n)
                .map(|i| {
                    let beat = at(i) % 1.0;
                    let thump = |from: f32, power: f32| {
                        let t = beat - from;
                        if t < 0.0 { 0.0 } else { (TAU * 55.0 * t).sin() * (-t * 22.0).exp() * power }
                    };
                    let v = thump(0.0, 1.0) + thump(0.28, 0.7);
                    [v, v * 0.6]
                })
                .collect(),
            Self::Rain => {
                let mut out = vec![[0.0f32; 2]; n];
                // Any row of numbers without a pattern one could feel.
                let mut seed = 0x2545_f491u32;
                let mut random = || {
                    seed ^= seed << 13;
                    seed ^= seed >> 17;
                    seed ^= seed << 5;
                    seed as f32 / u32::MAX as f32
                };
                let mut drop_at = 0.0;
                while drop_at < 2.9 {
                    let (side, power, tone) = (usize::from(random() > 0.5), 0.3 + 0.7 * random(), 130.0 + 120.0 * random());
                    let first = (drop_at * RATE as f32) as usize;
                    for j in 0..(RATE as usize / 25).min(n - first) {
                        let t = at(j);
                        out[first + j][side] += (TAU * tone * t).sin() * (-t * 160.0).exp() * power;
                    }
                    drop_at += 0.012 + 0.06 * random();
                }
                for s in &mut out {
                    *s = s.map(|v| v.clamp(-1.0, 1.0));
                }
                out
            }
            Self::Engine => {
                let mut turn = 0.0f32;
                (0..n)
                    .map(|i| {
                        let t = at(i) / 3.0;
                        let speed = (t * std::f32::consts::PI).sin();
                        turn = (turn + (38.0 + 62.0 * speed) / RATE as f32).fract();
                        let shape = |x: f32| ((TAU * x).sin() + 0.4 * (TAU * 2.0 * x).sin()) / 1.4;
                        let loud = (t * 20.0).min((1.0 - t) * 10.0).min(1.0) * (0.45 + 0.55 * speed);
                        [shape(turn) * loud, shape((turn + 0.5).fract()) * loud]
                    })
                    .collect()
            }
        }
    }
}

/// Lets only the low tones through: the ones a hand feels.
#[derive(Clone, Copy, Default)]
struct LowPass([f32; 4]);

impl LowPass {
    fn next(&mut self, input: f32) -> f32 {
        // Four simple steps at about 150 Hz each.
        let k = 1.0 - (-TAU * 150.0 / RATE as f32).exp();
        self.0.iter_mut().fold(input, |v, s| {
            *s += k * (v - *s);
            *s
        })
    }
}

/// The PC's sound, made ready for the motors.
#[derive(Default)]
struct Feel {
    filters: [LowPass; 2],
    waiting: VecDeque<Sample>,
    /// For sound at another speed than ours.
    place: f32,
    last: Sample,
}

/// More than this and one would notice the haptics trailing behind the sound.
const MOST_WAITING: usize = RATE as usize * 40 / 1000;

impl Feel {
    fn push(&mut self, sound: Sample, rate: u32) {
        let step = rate as f32 / RATE as f32;
        while self.place < 1.0 {
            let p = self.place;
            let mixed = [0, 1].map(|c| self.last[c] + (sound[c] - self.last[c]) * p);
            // Music is mixed quietly in the low tones, so they're raised, and loud ones are rounded off.
            self.waiting.push_back([0, 1].map(|c| (self.filters[c].next(mixed[c]) * 3.0).tanh()));
            self.place += step;
        }
        self.place -= 1.0;
        self.last = sound;
        if self.waiting.len() > MOST_WAITING * 2 {
            self.waiting.drain(..self.waiting.len() - MOST_WAITING);
        }
    }
}

/// What one controller should be playing.
#[derive(Default)]
struct Wanted {
    /// Pass on the PC's sound this strongly.
    sound: Option<f32>,
    effect: Vec<Sample>,
    at: usize,
    strength: f32,
    /// The thread that plays has ended, or is about to.
    over: bool,
}

impl Wanted {
    fn next(&mut self, feel: &mut Feel) -> Sample {
        let sound = feel.waiting.pop_front().unwrap_or_default();
        let effect = self.effect.get(self.at).copied().unwrap_or_default();
        self.at += 1;
        [0, 1].map(|c| (sound[c] * self.sound.unwrap_or(0.0) + effect[c] * self.strength).clamp(-1.0, 1.0))
    }

    fn idle(&self) -> bool {
        self.sound.is_none() && self.at >= self.effect.len()
    }
}

#[derive(Default)]
pub struct Haptics(Mutex<HashMap<String, Arc<Mutex<Wanted>>>>);

impl Haptics {
    pub fn play(&self, id: &str, device: &HidInfo, effect: Effect, percent: u8) -> Result<(), String> {
        self.change(id, device, |w| {
            (w.effect, w.at, w.strength) = (effect.samples(), 0, f32::from(percent.min(100)) / 100.0);
        })
    }

    /// `None` stops it.
    pub fn sound(&self, id: &str, device: &HidInfo, percent: Option<u8>) -> Result<(), String> {
        self.change(id, device, |w| w.sound = percent.map(|p| f32::from(p.min(100)) / 100.0))
    }

    /// How strongly the PC's sound is being passed on, in percent.
    pub fn felt(&self, id: &str) -> Option<u8> {
        let all = lock(&self.0);
        let w = lock(all.get(id)?);
        w.sound.filter(|_| !w.over).map(|s| (s * 100.0).round() as u8)
    }

    /// Something is passing on the PC's sound, which ends when Fettle does.
    pub fn busy(&self) -> bool {
        lock(&self.0).values().any(|w| {
            let w = lock(w);
            !w.over && w.sound.is_some()
        })
    }

    fn change(&self, id: &str, device: &HidInfo, change: impl FnOnce(&mut Wanted)) -> Result<(), String> {
        lights::make_way(device)?;
        let mut all = lock(&self.0);
        if let Some(running) = all.get(id) {
            let mut wanted = lock(running);
            if !wanted.over {
                change(&mut wanted);
                return Ok(());
            }
        }
        let mut wanted = Wanted::default();
        change(&mut wanted);
        if wanted.idle() {
            all.remove(id);
            return Ok(());
        }
        let container = hid::container(device).ok_or("Windows doesn't say which device it is")?;
        let wanted = Arc::new(Mutex::new(wanted));
        let device = device.clone();
        all.insert(id.into(), wanted.clone());
        let (tell, opened) = mpsc::channel();
        thread::spawn(move || {
            let result = run(&device, container, &wanted, &tell);
            lock(&wanted).over = true;
            if let Err(e) = result {
                // If it's still waiting for an answer this is it. Otherwise the controller was unplugged.
                if let Err(unheard) = tell.send(Err(e.message())) {
                    log::write(&format!("haptics ended: {:?}", unheard.0));
                }
            }
        });
        opened.recv_timeout(Duration::from_secs(5)).unwrap_or_else(|_| Err("the sound device didn't answer".into()))
    }
}

const CONTAINER: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0x8c7ed206_3f8a_4827_b3ab_ae9e1faefc6c), pid: 2 };

fn failed(why: &str) -> windows::core::Error {
    windows::core::Error::new(windows::Win32::Foundation::E_FAIL, why)
}

/// The sound device that's part of the same thing on the desk.
unsafe fn speaker_of(devices: &IMMDeviceEnumerator, container: GUID) -> windows::core::Result<IMMDevice> {
    unsafe {
        let list = devices.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        for i in 0..list.GetCount()? {
            let device = list.Item(i)?;
            let value = device.OpenPropertyStore(STGM_READ)?.GetValue(&CONTAINER)?;
            let inner = &value.Anonymous.Anonymous;
            if inner.vt == VT_CLSID && !inner.Anonymous.puuid.is_null() && *inner.Anonymous.puuid == container {
                return Ok(device);
            }
        }
    }
    Err(failed("no sound device belongs to this controller"))
}

struct Format {
    channels: usize,
    rate: u32,
}

/// Open it the way Windows mixes sound for it, which is always in numbers from -1 to 1.
unsafe fn open(device: &IMMDevice, flags: u32) -> windows::core::Result<(IAudioClient, Format)> {
    unsafe {
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
        let mix = client.GetMixFormat()?;
        let format = Format { channels: usize::from((*mix).nChannels), rate: (*mix).nSamplesPerSec };
        let bits = (*mix).wBitsPerSample;
        let opened = client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 1_000_000, 0, mix, None);
        CoTaskMemFree(Some(mix.cast()));
        opened?;
        if bits != 32 { Err(failed("unexpected sound format")) } else { Ok((client, format)) }
    }
}

/// Listens to what the PC plays, on whichever device that is right now.
struct Ear {
    id: String,
    client: IAudioClient,
    capture: IAudioCaptureClient,
    format: Format,
}

unsafe fn id_of(device: &IMMDevice) -> windows::core::Result<String> {
    unsafe {
        let id = device.GetId()?;
        let text = id.to_string().unwrap_or_default();
        CoTaskMemFree(Some(id.0.cast()));
        Ok(text)
    }
}

impl Ear {
    unsafe fn open(devices: &IMMDeviceEnumerator) -> windows::core::Result<Self> {
        unsafe {
            let device = devices.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let (client, format) = open(&device, AUDCLNT_STREAMFLAGS_LOOPBACK)?;
            let capture = client.GetService()?;
            client.Start()?;
            Ok(Self { id: id_of(&device)?, client, capture, format })
        }
    }

    unsafe fn still_the_one(&self, devices: &IMMDeviceEnumerator) -> bool {
        unsafe { devices.GetDefaultAudioEndpoint(eRender, eConsole).and_then(|d| id_of(&d)).is_ok_and(|id| id == self.id) }
    }

    unsafe fn listen(&self, feel: &mut Feel) -> windows::core::Result<()> {
        unsafe {
            while self.capture.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                self.capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null();
                let n = self.format.channels;
                for i in 0..frames as usize {
                    // Only the first two. On this very controller, the others are our own haptics.
                    let channel = |c: usize| data.cast::<f32>().add(i * n + c.min(n - 1)).read_unaligned();
                    feel.push(if silent { [0.0; 2] } else { [channel(0), channel(1)] }, self.format.rate);
                }
                self.capture.ReleaseBuffer(frames)?;
            }
            Ok(())
        }
    }
}

impl Drop for Ear {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

struct Com;
impl Com {
    fn start() -> windows::core::Result<Self> {
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().map(|()| Self)
    }
}
impl Drop for Com {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

/// Plays until there's nothing left to play or the controller is gone.
fn run(
    controller: &HidInfo,
    container: GUID,
    wanted: &Mutex<Wanted>,
    tell: &mpsc::Sender<Result<(), String>>,
) -> windows::core::Result<()> {
    let _com = Com::start()?;
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let (client, format) = open(&speaker_of(&devices, container)?, 0)?;
        if format.channels < 4 || format.rate != RATE {
            return Err(failed("its sound device has no haptic channels"));
        }
        let render: IAudioRenderClient = client.GetService()?;
        let size = client.GetBufferSize()?;
        // Enough not to stutter, little enough to feel immediate.
        let ahead = (RATE * 25 / 1000).min(size);
        client.Start()?;
        let _ = tell.send(Ok(()));

        let mut feel = Feel::default();
        let mut ear: Option<Ear> = None;
        let mut checked: Option<Instant> = None;
        let mut idle_since: Option<Instant> = None;
        loop {
            if lock(wanted).sound.is_none() {
                (ear, checked) = (None, None);
                feel = Feel::default();
            } else {
                if checked.is_none_or(|t| t.elapsed() > Duration::from_secs(1)) {
                    checked = Some(Instant::now());
                    // One rumble from a game would silence the haptics for good.
                    if !lights::testing_rumble() {
                        let _ = lights::make_way(controller);
                    }
                    if !ear.as_ref().is_some_and(|e| e.still_the_one(&devices)) {
                        ear = Ear::open(&devices).ok(); // without any sound device, tried again in a second
                    }
                }
                if ear.as_ref().is_some_and(|e| e.listen(&mut feel).is_err()) {
                    ear = None;
                }
            }
            let room = ahead.saturating_sub(client.GetCurrentPadding()?);
            if room > 0 {
                let data = render.GetBuffer(room)?.cast::<f32>();
                let mut w = lock(wanted);
                for i in 0..room as usize {
                    let [left, right] = w.next(&mut feel);
                    for c in 0..format.channels {
                        let v = match c {
                            2 => left,
                            3 => right,
                            _ => 0.0,
                        };
                        data.add(i * format.channels + c).write_unaligned(v);
                    }
                }
                drop(w);
                render.ReleaseBuffer(room, 0)?;
            }
            {
                let mut w = lock(wanted);
                if !w.idle() {
                    idle_since = None;
                } else if idle_since.get_or_insert_with(Instant::now).elapsed() > Duration::from_millis(200) {
                    w.over = true;
                    break;
                }
            }
            thread::sleep(Duration::from_millis(4));
        }
        client.Stop()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn effects_stay_in_range_and_end_quietly() {
        for effect in [Effect::Heartbeat, Effect::Rain, Effect::Engine] {
            let s = effect.samples();
            assert_eq!(s.len(), RATE as usize * 3);
            assert!(s.iter().flatten().all(|v| v.abs() <= 1.0), "{effect:?}");
            assert!(s.iter().flatten().any(|v| v.abs() > 0.5), "{effect:?}");
            assert!(s[s.len() - 10..].iter().flatten().all(|v| v.abs() < 0.05), "{effect:?}");
        }
    }

    fn felt(tone: f32, rate: u32) -> f32 {
        let mut feel = Feel::default();
        let mut most = 0.0f32;
        for i in 0..rate {
            let v = (TAU * tone * i as f32 / rate as f32).sin() * 0.3;
            feel.push([v, 0.0], rate);
            while let Some(s) = feel.waiting.pop_front() {
                assert_eq!(s[1], 0.0, "left stays left");
                if i > rate / 2 {
                    most = most.max(s[0].abs());
                }
            }
        }
        most
    }

    #[test]
    fn low_tones_are_felt_and_voices_are_not() {
        for rate in [44_100, 48_000, 96_000] {
            assert!(felt(50.0, rate) > 0.5, "{rate}");
            assert!(felt(2000.0, rate) < 0.01, "{rate}");
        }
    }

    #[test]
    fn other_speeds_are_converted_and_never_pile_up() {
        let mut feel = Feel::default();
        let mut got = 0;
        for _ in 0..44_100 {
            feel.push([0.0; 2], 44_100);
            got += feel.waiting.drain(..).count();
        }
        assert!((47_990..=48_010).contains(&got), "{got}");
        for _ in 0..48_000 {
            feel.push([0.0; 2], 48_000);
        }
        assert!(feel.waiting.len() <= MOST_WAITING * 2);
    }

    #[test]
    fn nothing_to_play_is_idle() {
        let mut w = Wanted { effect: vec![[1.0; 2]; 2], strength: 0.5, ..Default::default() };
        assert!(!w.idle());
        assert_eq!(w.next(&mut Feel::default()), [0.5, 0.5]);
        w.next(&mut Feel::default());
        assert!(w.idle());
        w.sound = Some(1.0);
        assert!(!w.idle());
    }
}
