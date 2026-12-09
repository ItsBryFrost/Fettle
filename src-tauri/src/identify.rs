//! Which controller is it? From the maker and product numbers every controller announces.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Family {
    Ds4,
    DualSense,
    Xbox,
    Switch,
    EightBitDo,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Model {
    pub family: Family,
    /// `None`: no product name we're sure of; the screen shows a translated general one.
    pub name: Option<&'static str>,
}

pub const SONY: u16 = 0x054c;
/// The normal one, not the Edge.
pub const DUALSENSE: u16 = 0x0ce6;
pub const MICROSOFT: u16 = 0x045e;
/// Windows gives newer Xbox controllers this number on a cable. `HidInfo::real` has their own.
pub const ANY_XBOX: u16 = 0x02ff;
pub const NINTENDO: u16 = 0x057e;
pub const EIGHT_BIT_DO: u16 = 0x2dc8;
/// The 8BitDo Ultimate 2 outside Xbox mode, with its switch on D and on BT.
pub const ULTIMATE_2: u16 = 0x6011;
pub const ULTIMATE_2_AIR: u16 = 0x6012;
/// The Ultimate C Wired Controller for Xbox. A tester's says 0x2026; 0x2027 was our guess before that.
pub const ULTIMATE_C_XBOX: u16 = 0x2026;
pub const ULTIMATE_C_XBOX_TOO: u16 = 0x2027;
pub const SWITCH_PRO: u16 = 0x2009;
/// 8BitDo controllers can pretend to be a Switch Pro Controller. Their Bluetooth address still starts like this.
pub const EIGHT_BIT_DO_ADDRESS: u64 = 0xe417d8;
/// Steam's own pretend controllers, not something on the desk.
pub const VALVE: u16 = 0x28de;

pub fn identify(vid: u16, pid: u16) -> Model {
    use Family::*;
    let (family, name) = match (vid, pid) {
        (SONY, 0x05c4 | 0x09cc | 0x0ba0) => (Ds4, Some("DualShock 4")),
        (SONY, DUALSENSE) => (DualSense, Some("DualSense")),
        (SONY, 0x0df2) => (DualSense, Some("DualSense Edge")),
        (MICROSOFT, 0x028e | 0x028f | 0x0719) => (Xbox, Some("Xbox 360")),
        (MICROSOFT, 0x02d1 | 0x02dd | 0x02ea | 0x02e0 | 0x02fd) => (Xbox, Some("Xbox One")),
        (MICROSOFT, 0x02e3) => (Xbox, Some("Xbox Elite")),
        (MICROSOFT, 0x0b00 | 0x0b05 | 0x0b22) => (Xbox, Some("Xbox Elite Series 2")),
        (MICROSOFT, 0x0b12 | 0x0b13) => (Xbox, Some("Xbox Series X|S")),
        (MICROSOFT, _) => (Xbox, None),
        (NINTENDO, SWITCH_PRO) => (Switch, Some("Switch Pro Controller")),
        (NINTENDO, 0x2069) => (Switch, Some("Switch 2 Pro Controller")),
        (NINTENDO, 0x2006) => (Switch, Some("Joy-Con (L)")),
        (NINTENDO, 0x2007) => (Switch, Some("Joy-Con (R)")),
        (NINTENDO, _) => (Switch, None),
        (EIGHT_BIT_DO, 0x6000 | 0x6100) => (EightBitDo, Some("8BitDo SF30 Pro")),
        (EIGHT_BIT_DO, 0x6001 | 0x6101) => (EightBitDo, Some("8BitDo SN30 Pro")),
        (EIGHT_BIT_DO, 0x6003 | 0x6006) => (EightBitDo, Some("8BitDo Pro 2")),
        (EIGHT_BIT_DO, 0x6009) => (EightBitDo, Some("8BitDo Pro 3")),
        (EIGHT_BIT_DO, 0x310a | 0x301b..=0x301d) => (EightBitDo, Some("8BitDo Ultimate 2C")),
        (EIGHT_BIT_DO, 0x310b | ULTIMATE_2 | ULTIMATE_2_AIR) => (EightBitDo, Some("8BitDo Ultimate 2")),
        // `src/lib/calibration.ts` knows it by this name.
        (EIGHT_BIT_DO, ULTIMATE_C_XBOX | ULTIMATE_C_XBOX_TOO) => (EightBitDo, Some("8BitDo Ultimate C for Xbox")),
        (EIGHT_BIT_DO, _) => (EightBitDo, Some("8BitDo")),
        _ => (Other, None),
    };
    Model { family, name }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_first_controllers() {
        assert_eq!(identify(0x054c, 0x09cc).name, Some("DualShock 4"));
        assert_eq!(identify(0x054c, 0x0ce6).family, Family::DualSense);
        assert_eq!(identify(0x045e, 0xffff), Model { family: Family::Xbox, name: None });
        assert_eq!(identify(0x1234, 1).family, Family::Other);
        assert_eq!(identify(MICROSOFT, ANY_XBOX).name, None);
        assert_eq!(identify(MICROSOFT, 0x0b00).name, Some("Xbox Elite Series 2"));
    }
}
