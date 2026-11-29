//! Windows sleep and wake observation via a hidden top-level Win32 message window receiving `WM_POWERBROADCAST`.
//!
//! Windows only broadcasts `WM_POWERBROADCAST` to top-level windows (not `HWND_MESSAGE` windows), so this creates an
//! unshown top-level window on a dedicated thread.

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};
use std::sync::{Arc, OnceLock};
use std::thread;

use tauri::{AppHandle, Manager};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, MSG, PBT_APMRESUMEAUTOMATIC,
    PBT_APMSUSPEND, RegisterClassW, WM_POWERBROADCAST, WNDCLASSW, WS_OVERLAPPED,
};

use crate::core::Core;

static WAKE_APP: OnceLock<AppHandle> = OnceLock::new();

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PowerEvent {
    Sleep,
    Wake,
}

fn classify_power_broadcast(wparam: WPARAM) -> Option<PowerEvent> {
    if wparam == PBT_APMSUSPEND as WPARAM {
        Some(PowerEvent::Sleep)
    } else if wparam == PBT_APMRESUMEAUTOMATIC as WPARAM {
        Some(PowerEvent::Wake)
    } else {
        None
    }
}

unsafe extern "system" fn wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_POWERBROADCAST
        && let Some(event) = classify_power_broadcast(wparam)
        && let Some(app) = WAKE_APP.get()
        && let Some(core) = app.try_state::<Arc<Core>>()
    {
        match event {
            PowerEvent::Sleep => core.sleep(),
            PowerEvent::Wake => core.wake(),
        }
        return 1;
    }
    // SAFETY: forwards all unhandled messages to the default Win32 window procedure.
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

fn wide_null(text: &str) -> Vec<u16> {
    OsStr::new(text).encode_wide().chain(Some(0)).collect()
}

pub fn observe(app: &AppHandle) {
    if WAKE_APP.set(app.clone()).is_err() {
        return;
    }
    let _ = thread::Builder::new()
        .name("dit-wake".to_string())
        .spawn(run_power_loop);
}

fn run_power_loop() {
    let class_name = wide_null("DitPowerBroadcastWindow");
    let title = wide_null("dit-power");
    // SAFETY: registers a hidden top-level window class and pumps its thread message queue.
    unsafe {
        let hinstance = GetModuleHandleW(null());
        let wc = WNDCLASSW {
            lpfnWndProc: Some(wnd_proc),
            hInstance: hinstance,
            lpszClassName: class_name.as_ptr(),
            ..std::mem::zeroed()
        };
        RegisterClassW(&wc);
        let hwnd = CreateWindowExW(
            0,
            class_name.as_ptr(),
            title.as_ptr(),
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            null_mut(),
            null_mut(),
            hinstance,
            null(),
        );
        if hwnd.is_null() {
            return;
        }
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            DispatchMessageW(&msg);
        }
    }
}

#[cfg(test)]
mod tests {
    use windows_sys::Win32::UI::WindowsAndMessaging::PBT_APMPOWERSTATUSCHANGE;

    use super::*;

    #[test]
    fn classifies_suspend_and_resume_broadcasts() {
        assert_eq!(
            classify_power_broadcast(PBT_APMSUSPEND as WPARAM),
            Some(PowerEvent::Sleep)
        );
        assert_eq!(
            classify_power_broadcast(PBT_APMRESUMEAUTOMATIC as WPARAM),
            Some(PowerEvent::Wake)
        );
        assert_eq!(
            classify_power_broadcast(PBT_APMPOWERSTATUSCHANGE as WPARAM),
            None
        );
    }
}
