//! Xbox controllers, and others in Xbox mode, through Windows' own Xbox interface.

use crate::report::{PadState, button::*};
use std::sync::OnceLock;
use windows::{
    Win32::{
        System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW},
        UI::Input::XboxController::*,
    },
    core::{PCSTR, w},
};

#[repr(C)]
#[derive(Default)]
struct CapabilitiesEx {
    capabilities: XINPUT_CAPABILITIES,
    vid: u16,
    pid: u16,
    version: u16,
    unknown: u16,
    unknown2: u32,
}
type GetCapabilitiesEx = unsafe extern "system" fn(u32, u32, u32, *mut CapabilitiesEx) -> u32;

/// The maker and product numbers. Windows has this call without a public name, as number 108.
pub fn numbers(slot: u32) -> Option<(u16, u16)> {
    static CALL: OnceLock<Option<GetCapabilitiesEx>> = OnceLock::new();
    let call = (*CALL.get_or_init(|| unsafe {
        let library = LoadLibraryExW(w!("xinput1_4.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
        let address = GetProcAddress(library, PCSTR(108 as *const u8))?;
        Some(std::mem::transmute::<unsafe extern "system" fn() -> isize, GetCapabilitiesEx>(address))
    }))?;
    let mut caps = CapabilitiesEx::default();
    (unsafe { call(1, slot, 0, &mut caps) } == 0).then_some((caps.vid, caps.pid))
}

pub fn wired(slot: u32) -> bool {
    let mut battery = XINPUT_BATTERY_INFORMATION::default();
    let known = unsafe { XInputGetBatteryInformation(slot, BATTERY_DEVTYPE_GAMEPAD, &mut battery) } == 0;
    known && battery.BatteryType == BATTERY_TYPE_WIRED
}

pub fn read(slot: u32) -> Option<PadState> {
    let mut state = XINPUT_STATE::default();
    (unsafe { XInputGetState(slot, &mut state) } == 0).then(|| convert(&state.Gamepad))
}

/// The same as bytes: a zero, then buttons, triggers and sticks.
#[cfg(feature = "pulse")]
pub fn raw(slot: u32) -> Option<[u8; 13]> {
    let mut state = XINPUT_STATE::default();
    if unsafe { XInputGetState(slot, &mut state) } != 0 {
        return None;
    }
    let pad = state.Gamepad;
    let mut out = [0; 13];
    out[1..3].copy_from_slice(&pad.wButtons.0.to_le_bytes());
    (out[3], out[4]) = (pad.bLeftTrigger, pad.bRightTrigger);
    for (i, v) in [pad.sThumbLX, pad.sThumbLY, pad.sThumbRX, pad.sThumbRY].iter().enumerate() {
        out[5 + i * 2..7 + i * 2].copy_from_slice(&v.to_le_bytes());
    }
    Some(out)
}

/// Until told otherwise. The heavy motor is on the left.
pub fn rumble(slot: u32, left: u8, right: u8) -> Result<(), String> {
    let speed = |v: u8| u16::from(v) * 257;
    let motors = XINPUT_VIBRATION { wLeftMotorSpeed: speed(left), wRightMotorSpeed: speed(right) };
    match unsafe { XInputSetState(slot, &motors) } {
        0 => Ok(()),
        e => Err(format!("Windows' error {e}")),
    }
}

fn convert(pad: &XINPUT_GAMEPAD) -> PadState {
    let axis = |v: i16| if v < 0 { f32::from(v) / 32768.0 } else { f32::from(v) / 32767.0 };
    let map = [
        (XINPUT_GAMEPAD_A, SOUTH),
        (XINPUT_GAMEPAD_B, EAST),
        (XINPUT_GAMEPAD_X, WEST),
        (XINPUT_GAMEPAD_Y, NORTH),
        (XINPUT_GAMEPAD_DPAD_UP, UP),
        (XINPUT_GAMEPAD_DPAD_DOWN, DOWN),
        (XINPUT_GAMEPAD_DPAD_LEFT, LEFT),
        (XINPUT_GAMEPAD_DPAD_RIGHT, RIGHT),
        (XINPUT_GAMEPAD_LEFT_SHOULDER, L1),
        (XINPUT_GAMEPAD_RIGHT_SHOULDER, R1),
        (XINPUT_GAMEPAD_LEFT_THUMB, L3),
        (XINPUT_GAMEPAD_RIGHT_THUMB, R3),
        (XINPUT_GAMEPAD_BACK, SELECT),
        (XINPUT_GAMEPAD_START, START),
    ];
    PadState {
        // Windows counts up as positive; Fettle counts down, like the Sony controllers do.
        left: [axis(pad.sThumbLX), -axis(pad.sThumbLY)],
        right: [axis(pad.sThumbRX), -axis(pad.sThumbRY)],
        l2: f32::from(pad.bLeftTrigger) / 255.0,
        r2: f32::from(pad.bRightTrigger) / 255.0,
        buttons: map.iter().filter(|(bit, _)| pad.wButtons.0 & bit.0 != 0).fold(0, |all, (_, b)| all | b),
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_directions_and_buttons() {
        let s = convert(&XINPUT_GAMEPAD {
            sThumbLX: i16::MIN,
            sThumbLY: i16::MAX,
            bRightTrigger: 255,
            wButtons: XINPUT_GAMEPAD_BUTTON_FLAGS(XINPUT_GAMEPAD_A.0 | XINPUT_GAMEPAD_START.0),
            ..Default::default()
        });
        assert_eq!(s.left, [-1.0, -1.0]); // left and up
        assert_eq!((s.r2, s.buttons), (1.0, SOUTH | START));
    }
}
