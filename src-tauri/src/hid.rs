//! Finding controllers and listening to them through Windows.
//!
//! Listening opens a controller with read access only, so it can't send one anything. Only
//! `calibrate.rs`, `lights.rs` and, for Nintendo controllers, `bench.rs` use the functions here that do.

use crate::identify;
use windows::{
    Win32::{
        Devices::{DeviceAndDriverInstallation::*, HumanInterfaceDevice::*, Properties::*},
        Foundation::*,
        Storage::FileSystem::*,
        System::{IO::*, Threading::*},
    },
    core::{GUID, PCWSTR},
};

#[derive(Debug, Clone, PartialEq)]
pub struct HidInfo {
    pub path: String,
    pub vid: u16,
    pub pid: u16,
    pub gamepad: bool,
    pub report_len: usize,
    pub feature_len: usize,
    pub output_len: usize,
    pub bluetooth: bool,
    /// Also reachable as an Xbox controller, which is the better way to read it.
    pub xinput: bool,
    /// It calls itself a receiver, so the controller itself has no cable.
    pub receiver: bool,
    /// The maker and product numbers of a controller that Windows only calls `ANY_XBOX`.
    pub real: Option<(u16, u16)>,
}

pub struct Handle(HANDLE);
// A Windows handle may be used from any thread.
unsafe impl Send for Handle {}
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn open(path: &str, access: u32, flags: FILE_FLAGS_AND_ATTRIBUTES) -> windows::core::Result<Handle> {
    let wide: Vec<u16> = path.encode_utf16().chain([0]).collect();
    unsafe {
        CreateFileW(
            PCWSTR(wide.as_ptr()),
            access,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            flags,
            None,
        )
    }
    .map(Handle)
}

/// The address of every input device that's connected now.
pub fn paths() -> Vec<String> {
    let mut out = Vec::new();
    unsafe {
        let guid = HidD_GetHidGuid();
        let Ok(set) = SetupDiGetClassDevsW(Some(&guid), None, None, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE) else {
            return out;
        };
        for index in 0.. {
            let mut interface = SP_DEVICE_INTERFACE_DATA {
                cbSize: size_of::<SP_DEVICE_INTERFACE_DATA>() as u32,
                ..Default::default()
            };
            if SetupDiEnumDeviceInterfaces(set, None, &guid, index, &mut interface).is_err() {
                break;
            }
            let mut size = 0;
            // The first call only asks for the size, and reports that as an error.
            let _ = SetupDiGetDeviceInterfaceDetailW(set, &interface, None, 0, Some(&mut size), None);
            if size < 6 {
                continue;
            }
            // u32 units keep the structure aligned.
            let mut buffer = vec![0u32; (size as usize).div_ceil(4) + 1];
            let detail = buffer.as_mut_ptr().cast::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>();
            (*detail).cbSize = size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;
            if SetupDiGetDeviceInterfaceDetailW(set, &interface, Some(detail), size, None, None).is_ok() {
                let path = PCWSTR(std::ptr::addr_of!((*detail).DevicePath).cast());
                if let Ok(path) = path.to_string() {
                    out.push(path.to_lowercase());
                }
            }
        }
        let _ = SetupDiDestroyDeviceInfoList(set);
    }
    out
}

/// What the device is. Asks for no access at all, so it works while a game is using it.
pub fn describe(path: &str) -> Option<HidInfo> {
    let handle = open(path, 0, FILE_FLAGS_AND_ATTRIBUTES(0)).ok()?;
    unsafe {
        let mut attributes = HIDD_ATTRIBUTES { Size: size_of::<HIDD_ATTRIBUTES>() as u32, ..Default::default() };
        if !HidD_GetAttributes(handle.0, &mut attributes) {
            return None;
        }
        let mut parsed = PHIDP_PREPARSED_DATA::default();
        if !HidD_GetPreparsedData(handle.0, &mut parsed) {
            return None;
        }
        let mut caps = HIDP_CAPS::default();
        let ok = HidP_GetCaps(parsed, &mut caps) == HIDP_STATUS_SUCCESS;
        let _ = HidD_FreePreparsedData(parsed);
        let mut name = [0u16; 127];
        let named = HidD_GetProductString(handle.0, name.as_mut_ptr().cast(), size_of_val(&name) as u32);
        ok.then(|| HidInfo {
            path: path.to_string(),
            vid: attributes.VendorID,
            pid: attributes.ProductID,
            gamepad: caps.UsagePage == 1 && matches!(caps.Usage, 4 | 5),
            report_len: usize::from(caps.InputReportByteLength),
            feature_len: usize::from(caps.FeatureReportByteLength),
            output_len: usize::from(caps.OutputReportByteLength),
            bluetooth: is_bluetooth(path),
            xinput: path.contains("&ig_"),
            receiver: named && String::from_utf16_lossy(&name).to_lowercase().contains("receiver"),
            real: ((attributes.VendorID, attributes.ProductID) == (identify::MICROSOFT, identify::ANY_XBOX))
                .then(|| real_numbers(&parents(path)))
                .flatten(),
        })
    }
}

/// Bluetooth devices carry the Bluetooth input service in their address: classic or low energy.
fn is_bluetooth(path: &str) -> bool {
    path.contains("{00001124-0000-1000-8000-00805f9b34fb}") || path.contains("{00001812-0000-1000-8000-00805f9b34fb}")
}

/// A Sony controller's own address, the same by cable and Bluetooth, so it's known again either way.
/// Over Bluetooth this works for other brands too.
/// By cable it's in a report meant for this. Over Bluetooth Windows already has it, which matters:
/// asking the controller itself there could change how it talks to other programs.
pub fn sony_address(info: &HidInfo, report: u8) -> Option<u64> {
    let handle = open(&info.path, 0, FILE_FLAGS_AND_ATTRIBUTES(0)).ok()?;
    let address = if info.bluetooth {
        let mut text = [0u16; 64];
        unsafe { HidD_GetSerialNumberString(handle.0, text.as_mut_ptr().cast(), size_of_val(&text) as u32) }
            .then_some(())?;
        address_from_text(&String::from_utf16_lossy(&text))?
    } else {
        let mut bytes = vec![0u8; info.feature_len.max(7)];
        bytes[0] = report;
        unsafe { HidD_GetFeature(handle.0, bytes.as_mut_ptr().cast(), bytes.len() as u32) }.then_some(())?;
        address_from_report(&bytes)
    };
    // Some copies of these controllers answer with nothing in it.
    (address != 0 && address != 0xffff_ffff_ffff).then_some(address)
}

/// Windows gives everything that's one thing on the desk the same number, such as a controller's buttons
/// and its sound device.
pub fn container(info: &HidInfo) -> Option<GUID> {
    let node = node(&info.path)?;
    let mut kind = DEVPROPTYPE::default();
    let mut id = GUID::zeroed();
    let mut size = size_of::<GUID>() as u32;
    let key = &DEVPKEY_Device_ContainerId;
    (unsafe { CM_Get_DevNode_PropertyW(node, key, &mut kind, Some((&raw mut id).cast()), &mut size, 0) } == CR_SUCCESS).then_some(id)
}

/// Its place in Windows' tree of devices.
fn node(path: &str) -> Option<u32> {
    let wide: Vec<u16> = path.encode_utf16().chain([0]).collect();
    let mut kind = DEVPROPTYPE::default();
    unsafe {
        let mut name = [0u16; 512];
        let mut size = size_of_val(&name) as u32;
        let key = &DEVPKEY_Device_InstanceId;
        let path = PCWSTR(wide.as_ptr());
        if CM_Get_Device_Interface_PropertyW(path, key, &mut kind, Some(name.as_mut_ptr().cast()), &mut size, 0) != CR_SUCCESS {
            return None;
        }
        let mut node = 0;
        (CM_Locate_DevNodeW(&mut node, PCWSTR(name.as_ptr()), CM_LOCATE_DEVNODE_NORMAL) == CR_SUCCESS).then_some(node)
    }
}

/// What it's connected through, the nearest first.
fn parents(path: &str) -> Vec<String> {
    let mut out = Vec::new();
    let Some(mut node) = node(path) else { return out };
    for _ in 0..4 {
        let (mut parent, mut name) = (0, [0u16; 512]);
        unsafe {
            if CM_Get_Parent(&mut parent, node, 0) != CR_SUCCESS || CM_Get_Device_IDW(parent, &mut name, 0) != CR_SUCCESS {
                break;
            }
        }
        let len = name.iter().position(|c| *c == 0).unwrap_or(name.len());
        out.push(String::from_utf16_lossy(&name[..len]).to_lowercase());
        node = parent;
    }
    out
}

/// The nearest device from Microsoft or 8BitDo with a number of its own. A wireless adapter isn't a controller, so it
/// doesn't count.
fn real_numbers(parents: &[String]) -> Option<(u16, u16)> {
    parents
        .iter()
        .filter_map(|p| numbers_in(p))
        .find(|n| matches!(n.0, identify::MICROSOFT | identify::EIGHT_BIT_DO) && *n != (identify::MICROSOFT, identify::ANY_XBOX))
        .filter(|&(vid, pid)| identify::identify(vid, pid).name.is_some())
}

fn numbers_in(parent: &str) -> Option<(u16, u16)> {
    let hex = |s: &str| u16::from_str_radix(s.get(..4)?, 16).ok();
    let (vid, pid) = parent.strip_prefix("usb\\vid_")?.split_once("&pid_")?;
    Some((hex(vid)?, hex(pid)?))
}

/// The maker and product numbers of what it's connected through, without the serial numbers there.
#[cfg(feature = "pulse")]
pub fn chain(path: &str) -> Vec<(u16, u16)> {
    parents(path).iter().filter_map(|p| numbers_in(p)).collect()
}

/// The version it announces, which often changes with its software.
#[cfg(feature = "pulse")]
pub fn version(path: &str) -> Option<u16> {
    let handle = open(path, 0, FILE_FLAGS_AND_ATTRIBUTES(0)).ok()?;
    let mut attributes = HIDD_ATTRIBUTES { Size: size_of::<HIDD_ATTRIBUTES>() as u32, ..Default::default() };
    unsafe { HidD_GetAttributes(handle.0, &mut attributes) }.then_some(attributes.VersionNumber)
}

/// A way in for questions and commands, which `calibrate.rs` sends.
pub fn open_for_features(info: &HidInfo) -> windows::core::Result<Handle> {
    open(&info.path, GENERIC_READ.0 | GENERIC_WRITE.0, FILE_FLAGS_AND_ATTRIBUTES(0))
}

/// Windows wants room for the controller's longest message, and sends only as much as this one has.
pub fn set_feature(handle: &Handle, feature_len: usize, message: &[u8]) -> Result<(), String> {
    let mut bytes = message.to_vec();
    bytes.resize(feature_len.max(message.len()), 0);
    unsafe { HidD_SetFeature(handle.0, bytes.as_ptr().cast(), bytes.len() as u32) }
        .then_some(())
        .ok_or_else(|| windows::core::Error::from_thread().message())
}

pub fn get_feature(handle: &Handle, feature_len: usize, report: u8) -> Result<Vec<u8>, String> {
    let mut bytes = vec![0u8; feature_len.max(64)];
    bytes[0] = report;
    unsafe { HidD_GetFeature(handle.0, bytes.as_mut_ptr().cast(), bytes.len() as u32) }
        .then_some(bytes)
        .ok_or_else(|| windows::core::Error::from_thread().message())
}

/// Send a message like the ones games send. Gives up after a second: a controller that's just being
/// turned off can leave Windows waiting.
pub fn write(info: &HidInfo, message: &[u8]) -> Result<(), String> {
    let mut bytes = message.to_vec();
    bytes.resize(info.output_len.max(message.len()), 0);
    let text = |e: windows::core::Error| e.message();
    let device = open(&info.path, GENERIC_READ.0 | GENERIC_WRITE.0, FILE_FLAG_OVERLAPPED).map_err(text)?;
    let event = Handle(unsafe { CreateEventW(None, true, false, None) }.map_err(text)?);
    let mut overlapped = OVERLAPPED { hEvent: event.0, ..Default::default() };
    unsafe {
        if let Err(e) = WriteFile(device.0, Some(&bytes), None, Some(&mut overlapped)) {
            if e.code() != ERROR_IO_PENDING.to_hresult() {
                return Err(e.message());
            }
        }
        if WaitForSingleObject(event.0, 1000) == WAIT_TIMEOUT {
            let _ = CancelIoEx(device.0, Some(&overlapped));
        }
        // Also after giving up: Windows has to let go of the bytes before they're freed.
        let mut written = 0;
        GetOverlappedResult(device.0, &overlapped, &mut written, true).map_err(text)
    }
}

fn address_from_text(text: &str) -> Option<u64> {
    let digits: String = text.chars().take_while(|c| *c != '\0').filter(|c| *c != ':' && *c != '-').collect();
    (digits.len() == 12).then(|| u64::from_str_radix(&digits, 16).ok()).flatten()
}

/// Six bytes after the report number, last one first.
fn address_from_report(bytes: &[u8]) -> u64 {
    bytes[1..7].iter().rev().fold(0, |all, b| all << 8 | u64::from(*b))
}

pub struct Listener {
    // Boxed: Windows writes into both while a read is pending, so they can't move.
    overlapped: Box<OVERLAPPED>,
    buffer: Box<[u8]>,
    pending: bool,
    event: Handle,
    device: Handle,
}
unsafe impl Send for Listener {}

impl Listener {
    pub fn open(info: &HidInfo) -> windows::core::Result<Self> {
        let device = open(&info.path, GENERIC_READ.0, FILE_FLAG_OVERLAPPED)?;
        let event = Handle(unsafe { CreateEventW(None, true, false, None) }?);
        Ok(Self {
            overlapped: Box::new(OVERLAPPED { hEvent: event.0, ..Default::default() }),
            buffer: vec![0; info.report_len.max(1)].into(),
            pending: false,
            event,
            device,
        })
    }

    /// The next report, `None` if nothing came in time, or an error once the controller is gone.
    pub fn next(&mut self, timeout_ms: u32) -> windows::core::Result<Option<&[u8]>> {
        unsafe {
            if !self.pending {
                if let Err(e) = ReadFile(self.device.0, Some(&mut self.buffer), None, Some(&mut *self.overlapped)) {
                    if e.code() != ERROR_IO_PENDING.to_hresult() {
                        return Err(e);
                    }
                }
                self.pending = true;
            }
            if WaitForSingleObject(self.event.0, timeout_ms) == WAIT_TIMEOUT {
                return Ok(None);
            }
            let mut read = 0;
            let result = GetOverlappedResult(self.device.0, &*self.overlapped, &mut read, true);
            self.pending = false;
            result?;
            Ok(Some(&self.buffer[..(read as usize).min(self.buffer.len())]))
        }
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        if self.pending {
            unsafe {
                let _ = CancelIoEx(self.device.0, Some(&*self.overlapped));
                // Wait until Windows has let go of the buffer before it's freed.
                let mut read = 0;
                let _ = GetOverlappedResult(self.device.0, &*self.overlapped, &mut read, true);
            }
        }
    }
}

// ---------- For learning a controller, in Fettle Pulse ----------

#[cfg(feature = "pulse")]
pub use anatomy::{anatomy, node_container, node_details, present};

#[cfg(feature = "pulse")]
mod anatomy {
    use super::*;
    use serde::Serialize;
    use serde_json::{Map, Value, json};
    use std::collections::HashSet;

    /// What a device says about its own messages.
    #[derive(Serialize)]
    pub struct Anatomy {
        pub page: u16,
        pub usage: u16,
        pub maker: Option<String>,
        pub product: Option<String>,
        /// Buttons and values in what it sends, then in what it takes.
        sends: Vec<Value>,
        takes: Vec<Value>,
    }

    /// Asks for no access, like `describe`.
    pub fn anatomy(path: &str) -> Option<Anatomy> {
        let handle = super::open(path, 0, FILE_FLAGS_AND_ATTRIBUTES(0)).ok()?;
        unsafe {
            let text = |ok: bool, text: &[u16]| {
                let len = text.iter().position(|c| *c == 0).unwrap_or(text.len());
                Some(String::from_utf16_lossy(&text[..len]).trim().to_string()).filter(|t| ok && !t.is_empty())
            };
            let (mut maker, mut product) = ([0u16; 127], [0u16; 127]);
            let has_maker = HidD_GetManufacturerString(handle.0, maker.as_mut_ptr().cast(), size_of_val(&maker) as u32);
            let has_product = HidD_GetProductString(handle.0, product.as_mut_ptr().cast(), size_of_val(&product) as u32);
            let mut parsed = PHIDP_PREPARSED_DATA::default();
            if !HidD_GetPreparsedData(handle.0, &mut parsed) {
                return None;
            }
            let mut caps = HIDP_CAPS::default();
            let ok = HidP_GetCaps(parsed, &mut caps) == HIDP_STATUS_SUCCESS;
            let anatomy = ok.then(|| Anatomy {
                page: caps.UsagePage,
                usage: caps.Usage,
                maker: text(has_maker, &maker),
                product: text(has_product, &product),
                sends: parts(parsed, HidP_Input, caps.NumberInputButtonCaps, caps.NumberInputValueCaps),
                takes: parts(parsed, HidP_Output, caps.NumberOutputButtonCaps, caps.NumberOutputValueCaps),
            });
            let _ = HidD_FreePreparsedData(parsed);
            anatomy
        }
    }

    unsafe fn parts(parsed: PHIDP_PREPARSED_DATA, kind: HIDP_REPORT_TYPE, buttons: u16, values: u16) -> Vec<Value> {
        let mut out = Vec::new();
        unsafe {
            let (mut list, mut len) = (vec![HIDP_BUTTON_CAPS::default(); usize::from(buttons)], buttons);
            if buttons > 0 && HidP_GetButtonCaps(kind, list.as_mut_ptr(), &mut len, parsed) == HIDP_STATUS_SUCCESS {
                for c in &list[..usize::from(len).min(list.len())] {
                    let usages = if c.IsRange { [c.Anonymous.Range.UsageMin, c.Anonymous.Range.UsageMax] } else { [c.Anonymous.NotRange.Usage; 2] };
                    out.push(json!({ "buttons": usages, "page": c.UsagePage, "message": c.ReportID }));
                }
            }
            let (mut list, mut len) = (vec![HIDP_VALUE_CAPS::default(); usize::from(values)], values);
            if values > 0 && HidP_GetValueCaps(kind, list.as_mut_ptr(), &mut len, parsed) == HIDP_STATUS_SUCCESS {
                for c in &list[..usize::from(len).min(list.len())] {
                    let usages = if c.IsRange { [c.Anonymous.Range.UsageMin, c.Anonymous.Range.UsageMax] } else { [c.Anonymous.NotRange.Usage; 2] };
                    out.push(json!({
                        "value": usages, "page": c.UsagePage, "message": c.ReportID, "bits": c.BitSize, "count": c.ReportCount, "from": c.LogicalMin, "to": c.LogicalMax,
                    }));
                }
            }
        }
        out
    }

    /// Everything that's connected now, by the names Windows uses. They have serial numbers in them, so they're
    /// never written down.
    pub fn present() -> HashSet<String> {
        let mut out = HashSet::new();
        unsafe {
            let Ok(set) = SetupDiGetClassDevsW(None, None, None, DIGCF_PRESENT | DIGCF_ALLCLASSES) else { return out };
            for index in 0.. {
                let mut info = SP_DEVINFO_DATA { cbSize: size_of::<SP_DEVINFO_DATA>() as u32, ..Default::default() };
                if SetupDiEnumDeviceInfo(set, index, &mut info).is_err() {
                    break;
                }
                let mut name = [0u16; 512];
                if CM_Get_Device_IDW(info.DevInst, &mut name, 0) == CR_SUCCESS {
                    let len = name.iter().position(|c| *c == 0).unwrap_or(name.len());
                    out.insert(String::from_utf16_lossy(&name[..len]));
                }
            }
            let _ = SetupDiDestroyDeviceInfoList(set);
        }
        out
    }

    fn locate(name: &str) -> Option<u32> {
        let wide: Vec<u16> = name.encode_utf16().chain([0]).collect();
        let mut node = 0;
        (unsafe { CM_Locate_DevNodeW(&mut node, PCWSTR(wide.as_ptr()), CM_LOCATE_DEVNODE_NORMAL) } == CR_SUCCESS).then_some(node)
    }

    fn property(node: u32, key: &DEVPROPKEY) -> Option<Vec<u8>> {
        let mut kind = DEVPROPTYPE::default();
        let mut bytes = vec![0u8; 4096];
        let mut size = bytes.len() as u32;
        (unsafe { CM_Get_DevNode_PropertyW(node, key, &mut kind, Some(bytes.as_mut_ptr()), &mut size, 0) } == CR_SUCCESS).then(|| {
            bytes.truncate(size as usize);
            bytes
        })
    }

    pub fn node_container(name: &str) -> Option<GUID> {
        let bytes = property(locate(name)?, &DEVPKEY_Device_ContainerId)?;
        // SAFETY: a GUID is 16 plain bytes.
        (bytes.len() == 16).then(|| unsafe { std::ptr::read_unaligned(bytes.as_ptr().cast::<GUID>()) })
    }

    /// Which driver it got, and the numbers Windows chose it by.
    pub fn node_details(name: &str) -> Value {
        let mut out = Map::new();
        let Some(node) = locate(name) else { return Value::Null };
        let texts = |key| -> Option<Vec<String>> {
            let wide: Vec<u16> = property(node, key)?.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
            Some(wide.split(|c| *c == 0).filter(|t| !t.is_empty()).map(|t| hide_address(&String::from_utf16_lossy(t))).collect())
        };
        for (title, key) in [("hardware", &DEVPKEY_Device_HardwareIds), ("compatible", &DEVPKEY_Device_CompatibleIds)] {
            if let Some(list) = texts(key) {
                out.insert(title.into(), json!(list));
            }
        }
        let single = [
            ("description", &DEVPKEY_Device_DeviceDesc),
            ("calls itself", &DEVPKEY_Device_BusReportedDeviceDesc),
            ("maker", &DEVPKEY_Device_Manufacturer),
            ("class", &DEVPKEY_Device_Class),
            ("service", &DEVPKEY_Device_Service),
            ("driver", &DEVPKEY_Device_DriverVersion),
            ("driver from", &DEVPKEY_Device_DriverProvider),
        ];
        for (title, key) in single {
            if let Some(text) = texts(key).and_then(|t| t.into_iter().next()) {
                out.insert(title.into(), json!(text));
            }
        }
        if let Some(&[a, b, c, d]) = property(node, &DEVPKEY_Device_ProblemCode).as_deref() {
            out.insert("problem".into(), json!(u32::from_le_bytes([a, b, c, d])));
        }
        Value::Object(out)
    }

    /// Bluetooth devices can have their address among the numbers: twelve digits that aren't the end of a longer code.
    fn hide_address(text: &str) -> String {
        let mut out = String::new();
        let mut rest = text;
        while !rest.is_empty() {
            let digits = rest.bytes().take_while(u8::is_ascii_hexdigit).count();
            if digits == 12 && !out.ends_with('-') {
                out.push_str("(address)");
            } else {
                out.push_str(&rest[..digits]);
            }
            rest = &rest[digits..];
            let Some(next) = rest.chars().next() else { break };
            out.push(next);
            rest = &rest[next.len_utf8()..];
        }
        out
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn hides_bluetooth_addresses() {
            assert_eq!(super::hide_address(r"BTHENUM\Dev_E417D8012345"), r"BTHENUM\Dev_(address)");
            let service = r"BTHENUM\{00001124-0000-1000-8000-00805f9b34fb}_VID&0002054c";
            assert_eq!(super::hide_address(service), service);
            assert_eq!(super::hide_address(r"USB\VID_2DC8&PID_2027&REV_0100 ação"), r"USB\VID_2DC8&PID_2027&REV_0100 ação");
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn finds_the_real_number_of_an_xbox_controller() {
        let real = |parents: &[&str]| super::real_numbers(&parents.iter().map(|p| p.to_string()).collect::<Vec<_>>());
        let any = r"usb\vid_045e&pid_02ff&ig_00\00&00&0000";
        // As a real Elite Series 2 is on a cable.
        assert_eq!(real(&[any, r"usb\vid_045e&pid_0b00\3032", r"usb\root_hub30\9&3"]), Some((0x045e, 0x0b00)));
        // Not seen on a real one: the numbers are its own, the rest is as with the Elite.
        assert_eq!(real(&[any, r"usb\vid_2dc8&pid_2027\1", r"usb\root_hub30\9&3"]), Some((0x2dc8, 0x2027)));
        assert_eq!(real(&[any, r"usb\vid_05e3&pid_0608\1"]), None, "a USB hub");
        assert_eq!(real(&[any, r"usb\vid_045e&pid_02fe\1", r"usb\root_hub30\9&3"]), None, "a wireless adapter");
        assert_eq!(real(&[any]), None);
    }

    #[test]
    fn reads_the_same_address_both_ways() {
        assert_eq!(super::address_from_text("0011223344ff\0\0"), Some(0x0011_2233_44ff));
        assert_eq!(super::address_from_report(&[0x12, 0xff, 0x44, 0x33, 0x22, 0x11, 0x00, 9]), 0x0011_2233_44ff);
        assert_eq!(super::address_from_text("serial"), None);
    }

    #[test]
    fn tells_cable_from_bluetooth() {
        assert!(super::is_bluetooth(r"\\?\hid#{00001124-0000-1000-8000-00805f9b34fb}_vid&0002054c_pid&09cc#x"));
        assert!(!super::is_bluetooth(r"\\?\hid#vid_054c&pid_09cc&mi_03#x"));
    }
}
