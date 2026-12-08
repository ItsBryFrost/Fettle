//! The paddles and profiles of an Xbox Elite Series 2 on a cable, through Windows' own driver for Xbox controllers.
//! What the messages mean is in `docs/xbox-elite-series-2.md`.

use crate::{
    bench::{Bench, lock},
    identify, log,
    store::now,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    sync::{
        Mutex, Once,
        atomic::{AtomicU32, Ordering},
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager};
use windows::{
    Win32::{
        Foundation::{CloseHandle, GENERIC_READ, GENERIC_WRITE, HANDLE},
        Storage::FileSystem::{CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING, ReadFile},
        System::IO::DeviceIoControl,
    },
    core::w,
};

pub const PID: u16 = 0x0b00;
/// The driver introduces every controller again to whoever asks.
const INTRODUCE: u32 = 0x4000_1cd0;
/// Send a message to a controller and wait for its answer.
const ASK: u32 = 0x4000_1ccc;
/// In front of everything the driver passes on: the controller, the message, its flags, a counter, and the length.
const HEADER: usize = 20;

const HELLO: u8 = 0x02;
const PADDLES_REPORT: u8 = 0x0c;
const REPORT: u8 = 0x20;
const SETTINGS: u8 = 0x4d;
/// From Windows, not from the controller: whether Fettle is in front. Only then it hears what's pressed.
const IN_FRONT: u8 = 0xe0;

struct Door(HANDLE);
// A handle can be used from any thread.
unsafe impl Send for Door {}

impl Door {
    fn open() -> Result<Self, String> {
        let access = (GENERIC_READ | GENERIC_WRITE).0;
        let share = FILE_SHARE_READ | FILE_SHARE_WRITE;
        unsafe { CreateFileW(w!(r"\\.\XboxGIP"), access, share, None, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, None) }
            .map(Self)
            .map_err(|e| format!("Windows' Xbox driver: {e}"))
    }
}

impl Drop for Door {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// The last one that was introduced.
static DEVICE: Mutex<Option<[u8; 8]>> = Mutex::new(None);
/// Upper right, lower right, upper left, lower left.
static PADDLES: AtomicU32 = AtomicU32::new(0);

pub fn paddles() -> u32 {
    PADDLES.load(Ordering::Relaxed)
}

/// Follows the paddles from now on. Windows' usual Xbox interface doesn't have them.
pub fn listen() {
    static START: Once = Once::new();
    START.call_once(|| {
        thread::spawn(|| {
            let mut said = false;
            loop {
                if let Err(e) = hear() {
                    if !said {
                        log::write(&format!("Elite paddles: {e}"));
                        said = true;
                    }
                }
                PADDLES.store(0, Ordering::Relaxed);
                thread::sleep(Duration::from_secs(2));
            }
        });
    });
}

fn hear() -> Result<(), String> {
    let door = Door::open()?;
    unsafe { DeviceIoControl(door.0, INTRODUCE, None, 0, None, 0, None, None) }.map_err(|e| e.to_string())?;
    let mut buffer = [0; 4096];
    loop {
        let mut len = 0;
        unsafe { ReadFile(door.0, Some(&mut buffer), Some(&mut len), None) }.map_err(|e| e.to_string())?;
        match understand(&buffer[..len as usize]) {
            Some(Heard::Hello(device)) => {
                *lock(&DEVICE) = Some(device);
                PADDLES.store(0, Ordering::Relaxed);
            }
            Some(Heard::Paddles(device, held)) if *lock(&DEVICE) == Some(device) => PADDLES.store(held, Ordering::Relaxed),
            // What was held is let go unheard.
            Some(Heard::Behind) => PADDLES.store(0, Ordering::Relaxed),
            _ => {}
        }
    }
}

#[derive(Debug, PartialEq)]
enum Heard {
    Hello([u8; 8]),
    Paddles([u8; 8], u32),
    Behind,
}

fn understand(message: &[u8]) -> Option<Heard> {
    let (header, data) = message.split_at_checked(HEADER)?;
    let device = header[..8].try_into().ok()?;
    // The low half of the flags is the part of the controller. Others are its keyboard and its headset.
    if header[9] & 0x0f != 0 {
        return None;
    }
    match header[8] {
        HELLO => {
            let number = |at: usize| Some(u16::from_le_bytes([*data.get(at)?, *data.get(at + 1)?]));
            ((number(8)?, number(10)?) == (identify::MICROSOFT, PID)).then_some(Heard::Hello(device))
        }
        // Which of the two has the paddles depends on its software. The shorter reports of other models don't have them here.
        REPORT if data.len() == 47 => Some(Heard::Paddles(device, u32::from(data[14] & 0x0f))),
        PADDLES_REPORT if data.len() == 17 => Some(Heard::Paddles(device, u32::from(data[14] & 0x0f))),
        IN_FRONT if data.first() == Some(&0) => Some(Heard::Behind),
        _ => None,
    }
}

/// Sends one settings message and waits for the answer.
trait Wire {
    fn ask(&mut self, say: &[u8], answer: usize) -> Result<Vec<u8>, String>;
}

struct Elite {
    door: Door,
    device: [u8; 8],
}

impl Wire for Elite {
    fn ask(&mut self, say: &[u8], answer: usize) -> Result<Vec<u8>, String> {
        let message = request(self.device, say);
        let mut back = vec![0; answer];
        let mut len = 0;
        let mut tries = 0;
        loop {
            let (from, to) = (message.as_ptr().cast(), back.as_mut_ptr().cast());
            let sent = unsafe { DeviceIoControl(self.door.0, ASK, Some(from), message.len() as u32, Some(to), answer as u32, Some(&mut len), None) };
            tries += 1;
            match sent {
                Ok(()) => break,
                Err(e) if tries == 3 => return Err(format!("message {:02x}: {e}", say[0])),
                // Another program may be asking it something.
                Err(_) => thread::sleep(Duration::from_millis(150)),
            }
        }
        back.truncate(len as usize);
        Ok(back)
    }
}

/// The driver wants the controller and the length twice.
fn request(device: [u8; 8], say: &[u8]) -> Vec<u8> {
    let len = (say.len() as u32).to_le_bytes();
    [&device[..], &[SETTINGS, 0, 0, 0], &len, &[0; 4], &device, &len, say].concat()
}

const WRITE: u8 = 1;
const READ: u8 = 2;
/// Before writing, it opens the settings. After it, it keeps them.
const KEEP: u8 = 3;
const RELOAD: u8 = 7;

const FIRST_PAGE: u8 = 0x20;
const PAGES: u8 = 12;
/// Where the buttons are in a page.
const BUTTONS: std::ops::Range<usize> = 1..17;
/// Empty unless a button is a keyboard key. How that works isn't fully known.
const KEYS: [std::ops::Range<usize>; 2] = [17..28, 51..56];
/// In the first byte of every page that a program has written.
const CHANGED: u8 = 1;

/// The buttons, the buttons while a shift button is held, and how the sticks move in both. In the order Microsoft's app writes them.
fn pages(profile: u8) -> [u8; 4] {
    [0, 6, 1, 7].map(|p| FIRST_PAGE + 2 * profile + p)
}

fn size(page: u8) -> u8 {
    if page % 2 == 0 { 56 } else { 43 }
}

fn known(button: u8) -> bool {
    matches!(button, 0 | 4..=15)
}

/// It has keyboard keys or a shift button from Microsoft's app. Changing only the buttons would mix them up.
fn locked(page: &[u8]) -> bool {
    !page[BUTTONS].iter().all(|b| known(*b)) || KEYS.into_iter().any(|r| page[r].iter().any(|b| *b != 0))
}

/// What's in a page, and whether its profile is in use.
fn read_page(wire: &mut impl Wire, page: u8) -> Result<(Vec<u8>, bool), String> {
    let size = size(page);
    let mut ask = || wire.ask(&[READ, page, size], usize::from(size) + 4);
    let mut answer = ask()?;
    // Now and then it's busy, and only sends back two bytes.
    for _ in 0..3 {
        if answer.len() > 2 {
            break;
        }
        thread::sleep(Duration::from_millis(150));
        answer = ask()?;
    }
    if answer.len() != usize::from(size) + 4 || answer[0] != READ || answer[2..4] != [page, size] {
        return Err(format!("not page {page:02x}: {:02x?}", &answer[..answer.len().min(4)]));
    }
    let in_use = answer[1] & 0x80 != 0;
    Ok((answer.split_off(4), in_use))
}

fn write_pages(wire: &mut impl Wire, all: &[(u8, Vec<u8>)]) -> Result<(), String> {
    let keep = |wire: &mut _| match Wire::ask(wire, &[KEEP], 3)?.first() {
        Some(&KEEP) => Ok(()),
        _ => Err("it didn't open its settings".to_string()),
    };
    keep(wire)?;
    for (page, data) in all {
        let answer = wire.ask(&[&[WRITE, *page, data.len() as u8], &data[..]].concat(), 3)?;
        if answer.len() != 3 || (answer[0], answer[2]) != (WRITE, *page) {
            return Err(format!("it didn't take page {page:02x}: {answer:02x?}"));
        }
    }
    wire.ask(&[RELOAD, 0], 2)?;
    keep(wire)?;
    for (page, data) in all {
        // The first byte is the controller's own business.
        if read_page(wire, *page)?.0[1..] != data[1..] {
            return Err(format!("page {page:02x} didn't stay"));
        }
    }
    Ok(())
}

/// What each button does, in the order of `INPUTS` in `src/lib/elite.ts`. 0 is nothing.
type Buttons = [u8; 16];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Profile {
    buttons: Buttons,
    /// Of its light. `None`: white.
    color: Option<[u8; 3]>,
    /// Fettle can't change this one.
    locked: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct All {
    /// `None` while the controller's own button has turned them off.
    in_use: Option<u8>,
    profiles: Vec<Profile>,
}

fn read(wire: &mut impl Wire) -> Result<All, String> {
    let mut all = All { in_use: None, profiles: Vec::new() };
    for profile in 0..3 {
        let (page, in_use) = read_page(wire, pages(profile)[0])?;
        if in_use {
            all.in_use = Some(profile);
        }
        let color = (page[45] != 0xff).then(|| [page[46], page[47], page[48]]);
        all.profiles.push(Profile { buttons: page[BUTTONS].try_into().map_err(|_| "a short page")?, color, locked: locked(&page) });
    }
    Ok(all)
}

/// `keep_copy` gets all pages before anything is written, and nothing is written if it fails.
fn set_buttons(wire: &mut impl Wire, profile: u8, buttons: &Buttons, keep_copy: impl FnOnce(&[u8]) -> Result<(), String>) -> Result<(), String> {
    if profile > 2 || !buttons.iter().all(|b| known(*b)) {
        return Err("buttons that don't exist".into());
    }
    let mut copy = Vec::new();
    for page in FIRST_PAGE..FIRST_PAGE + PAGES {
        copy.push((page, read_page(wire, page)?.0));
    }
    let before = pages(profile).map(|page| copy[usize::from(page - FIRST_PAGE)].clone());
    if before[0].1[BUTTONS] == buttons[..] {
        return Ok(());
    }
    if locked(&before[0].1) {
        return Err("it has keyboard keys or a shift button".into());
    }
    keep_copy(&copy.into_iter().flat_map(|(_, data)| data).collect::<Vec<_>>())?;
    let mut after = before.clone();
    after[0].1[BUTTONS].copy_from_slice(buttons);
    for (_, data) in &mut after {
        data[0] |= CHANGED;
    }
    write_pages(wire, &after).inspect_err(|_| {
        if let Err(e) = write_pages(wire, &before) {
            log::write(&format!("Elite profile: couldn't put the old one back: {e}"));
        }
    })
}

/// One conversation at a time. Remembers if a copy of the settings was kept since Fettle started.
static TALKING: Mutex<bool> = Mutex::new(false);

fn connect() -> Result<Elite, String> {
    let device = lock(&DEVICE).ok_or("Windows didn't introduce it")?;
    Ok(Elite { door: Door::open()?, device })
}

fn save_copy(dir: &Path, all: &[u8], copied: &mut bool) -> Result<(), String> {
    if !*copied {
        fs::write(dir.join(format!("elite-before-{}.bin", now())), all).map_err(|e| format!("couldn't keep a copy: {e}"))?;
        *copied = true;
    }
    Ok(())
}

/// The three profiles inside. `None`: Fettle can't read them, or there are two of these and no telling which is which.
#[tauri::command]
pub async fn elite_profiles(app: AppHandle, id: String) -> Option<All> {
    let work = move || {
        let _talking = lock(&TALKING);
        if !app.state::<Bench>().only_elite(&id) {
            return None;
        }
        connect().and_then(|mut wire| read(&mut wire)).inspect_err(|e| log::write(&format!("Elite profiles: {e}"))).ok()
    };
    tauri::async_runtime::spawn_blocking(work).await.ok().flatten()
}

#[tauri::command]
pub async fn set_elite_buttons(app: AppHandle, id: String, profile: u8, buttons: Buttons) -> Result<(), String> {
    let work = move || {
        let mut copied = lock(&TALKING);
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let found = if app.state::<Bench>().only_elite(&id) { connect() } else { Err("no such controller".into()) };
        found.and_then(|mut wire| set_buttons(&mut wire, profile, &buttons, |all| save_copy(&dir, all, &mut copied)))
    };
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string()).flatten().map_err(|e| {
        log::write(&format!("Elite profile: {e}"));
        t!(
            "The controller didn't save this. Check its cable, close the Xbox Accessories app, and try again.",
            "O controle não salvou isso. Confira o cabo, feche o app Acessórios do Xbox e tente de novo.",
            "El mando no guardó esto. Comprueba el cable, cierra la app Accesorios de Xbox e inténtalo de nuevo."
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEVICE_ID: [u8; 8] = [1, 2, 3, 4, 5, 6, 0, 0];
    const USUAL: Buttons = [5, 7, 4, 6, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

    /// Answers like a real one with software 5.23.
    struct Pretend {
        pages: Vec<Vec<u8>>,
        open: bool,
        writes: Vec<u8>,
        /// It stops taking this page.
        refuses: Option<u8>,
        /// For this many questions.
        busy: u8,
    }

    impl Pretend {
        fn new() -> Self {
            let page = |p| {
                let mut data = vec![0; usize::from(size(p))];
                data[0] = 0x10;
                if p % 2 == 0 {
                    data[BUTTONS].copy_from_slice(&USUAL);
                    data[28..32].fill(100);
                    data[45] = 0xff;
                }
                data
            };
            Self { pages: (FIRST_PAGE..FIRST_PAGE + PAGES).map(page).collect(), open: false, writes: vec![], refuses: None, busy: 0 }
        }
    }

    impl Wire for Pretend {
        fn ask(&mut self, say: &[u8], answer: usize) -> Result<Vec<u8>, String> {
            if say[0] == READ && self.busy > 0 {
                self.busy -= 1;
                return Ok(vec![READ, 0x81]);
            }
            let back = match *say {
                [READ, page, len] => {
                    assert_eq!(len, size(page));
                    let in_use = if (page - FIRST_PAGE) % 6 < 2 { 0x80 } else { 0 };
                    [&[READ, in_use, page, len], &self.pages[usize::from(page - FIRST_PAGE)][..]].concat()
                }
                [WRITE, page, len, ref data @ ..] => {
                    assert!(self.open && len == size(page) && data.len() == usize::from(len));
                    if self.refuses.take_if(|p| *p == page).is_some() {
                        return Err("gone".into());
                    }
                    self.pages[usize::from(page - FIRST_PAGE)] = data.to_vec();
                    self.writes.push(page);
                    vec![WRITE, 0, page]
                }
                [KEEP] => {
                    self.open = true;
                    vec![KEEP, 0x80, FIRST_PAGE]
                }
                [RELOAD, 0] => vec![RELOAD, 0],
                _ => panic!("{say:02x?}"),
            };
            assert_eq!(back.len(), answer);
            Ok(back)
        }
    }

    #[test]
    fn hears_the_paddles() {
        let message = |id: u8, flags: u8, data: &[u8]| [&DEVICE_ID[..], &[id, flags], &[0; 10], data].concat();
        // From a real one: the upper left paddle, which presses Y.
        let mut report = [0; 47];
        (report[0], report[14], report[20]) = (0x80, 4, 1);
        assert_eq!(understand(&message(REPORT, 0, &report)), Some(Heard::Paddles(DEVICE_ID, 4)));
        assert_eq!(understand(&message(REPORT, 0, &report[..18])), None, "another model");
        assert_eq!(understand(&message(REPORT, 1, &report)), None, "its keyboard");
        let hello = [&DEVICE_ID[..], &[0x5e, 4, 0, 0x0b, 5, 0, 0x17, 0]].concat();
        assert_eq!(understand(&message(HELLO, 0x20, &hello)), Some(Heard::Hello(DEVICE_ID)));
        assert_eq!(understand(&message(IN_FRONT, 0x20, &[0; 8])), Some(Heard::Behind));
        assert_eq!(understand(&message(IN_FRONT, 0x20, &[1, 0, 0, 0, 0, 0, 0, 0])), None);
        assert_eq!(understand(&[0; 5]), None);
    }

    #[test]
    fn a_request_has_the_form_the_driver_wants() {
        let r = request(DEVICE_ID, &[READ, 0x20, 56]);
        assert_eq!((r.len(), r[8], r[12], r[28]), (35, SETTINGS, 3, 3));
        assert_eq!((&r[..8], &r[20..28], &r[32..]), (&DEVICE_ID[..], &DEVICE_ID[..], &[READ, 0x20, 56][..]));
    }

    #[test]
    fn changes_only_the_buttons_of_one_profile() {
        let mut pad = Pretend::new();
        let old = pad.pages.clone();
        let mut new = USUAL;
        new[..4].copy_from_slice(&[0, 14, 8, 12]);
        let mut copy = vec![];
        set_buttons(&mut pad, 1, &new, |all| Ok(copy = all.to_vec())).unwrap();
        assert_eq!(copy, old.concat());
        assert_eq!(pad.writes, [0x22, 0x28, 0x23, 0x29]);
        for (i, (now, old)) in pad.pages.iter().zip(&old).enumerate() {
            match i {
                2 => assert_eq!((&now[BUTTONS], &now[17..], now[0]), (&new[..], &old[17..], 0x11)),
                3 | 8 | 9 => assert_eq!((&now[1..], now[0]), (&old[1..], 0x11)),
                _ => assert_eq!(now, old),
            }
        }
        let all = read(&mut pad).unwrap();
        assert_eq!((all.in_use, all.profiles[1].buttons, all.profiles[2].buttons), (Some(0), new, USUAL));
    }

    #[test]
    fn writes_nothing_without_a_copy_or_a_change() {
        let mut pad = Pretend::new();
        set_buttons(&mut pad, 0, &USUAL, |_| panic!("no change")).unwrap();
        let mut new = USUAL;
        new[0] = 0;
        assert!(set_buttons(&mut pad, 0, &new, |_| Err("full".into())).is_err());
        assert!(set_buttons(&mut pad, 3, &new, |_| Ok(())).is_err());
        new[0] = 16;
        assert!(set_buttons(&mut pad, 0, &new, |_| Ok(())).is_err());
        assert!(pad.writes.is_empty());
    }

    #[test]
    fn leaves_keys_and_shift_buttons_alone() {
        let mut new = USUAL;
        new[3] = 0;
        // As Microsoft's app writes them: the F key on a trigger, and the first paddle as the shift button.
        for set in [&[(18, 9), (55, 0x80)][..], &[(1, 1)]] {
            let mut pad = Pretend::new();
            for (at, byte) in set {
                pad.pages[0][*at] = *byte;
            }
            let all = read(&mut pad).unwrap();
            assert_eq!(all.profiles.iter().map(|p| p.locked).collect::<Vec<_>>(), [true, false, false]);
            assert!(set_buttons(&mut pad, 0, &new, |_| Ok(())).is_err());
            assert!(pad.writes.is_empty());
            set_buttons(&mut pad, 1, &new, |_| Ok(())).unwrap();
        }
    }

    #[test]
    fn asks_again_when_it_is_busy() {
        let mut pad = Pretend::new();
        pad.busy = 2;
        assert_eq!(read(&mut pad).unwrap().profiles.len(), 3);
        pad.busy = 9;
        assert!(read(&mut pad).is_err());
    }

    #[test]
    fn puts_the_old_one_back_when_it_fails() {
        let mut pad = Pretend::new();
        let old = pad.pages.clone();
        pad.refuses = Some(0x21);
        let mut new = USUAL;
        new[0] = 0;
        assert!(set_buttons(&mut pad, 0, &new, |_| Ok(())).is_err());
        assert_eq!(pad.pages, old);
    }

    fn real() -> Elite {
        listen();
        for _ in 0..30 {
            thread::sleep(Duration::from_millis(100));
            if let Ok(elite) = connect() {
                return elite;
            }
        }
        panic!("no Elite Series 2 on a cable");
    }

    /// Reads a connected one, without changing it.
    #[test]
    #[ignore]
    fn real_elite_is_readable() {
        let mut wire = real();
        println!("{:?}", read(&mut wire).unwrap());
        for page in FIRST_PAGE..FIRST_PAGE + PAGES {
            println!("{page:02x}: {:02x?}", read_page(&mut wire, page).unwrap().0);
        }
    }

    /// Changes a paddle in a profile that isn't in use, and puts everything back as it was.
    #[test]
    #[ignore]
    fn real_elite_takes_new_buttons() {
        let mut wire = real();
        let every = |wire: &mut Elite| (FIRST_PAGE..FIRST_PAGE + PAGES).map(|p| read_page(wire, p).unwrap().0).collect::<Vec<_>>();
        let all = read(&mut wire).unwrap();
        let profile = (0..3).rev().find(|p| Some(*p) != all.in_use && !all.profiles[usize::from(*p)].locked).unwrap();
        let old = every(&mut wire);
        let mut new = all.profiles[usize::from(profile)].buttons;
        new[3] = if new[3] == 12 { 13 } else { 12 };
        let result = set_buttons(&mut wire, profile, &new, |copy| fs::write(std::env::temp_dir().join("elite-test-copy.bin"), copy).map_err(|e| e.to_string()));
        println!("profile {}: {result:?}, {:?}", profile + 1, read(&mut wire));
        let back = pages(profile).map(|p| (p, old[usize::from(p - FIRST_PAGE)].clone()));
        write_pages(&mut wire, &back).unwrap();
        assert_eq!(every(&mut wire), old);
        result.unwrap();
    }
}
