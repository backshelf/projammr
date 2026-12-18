//! The machine waking and going to sleep. On waking the daemon beats to the hub at once and forgets any backoff, as its
//! connection may have gone while the computer slept. On going to sleep a backfill run pauses: its upload would only
//! fail, and the person carries it on.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

use tauri::AppHandle;

#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
use windows as platform;

/// Starts observing system sleep and wake events for the lifetime of the app.
pub fn observe(app: &AppHandle) {
    platform::observe(app);
}
