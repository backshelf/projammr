//! "Install the dit command": places the bundled `dit` CLI on the user's `PATH` using the platform's convention
//! (`/usr/local/bin/dit` symlink on macOS, `~/.local/bin/dit` symlink on Linux, `%LOCALAPPDATA%\dit\bin\dit.exe` +
//! user `PATH` on Windows).

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

use std::path::PathBuf;

#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
use windows as platform;

/// Sidecar filename beside the app's own executable.
const CLI_BINARY: &str = if cfg!(windows) { "dit.exe" } else { "dit" };

/// The `dit` the app carries: the bundler puts an external binary next to the app's own executable, in a bundle and
/// in a development build alike.
pub fn bundled() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|error| format!("dit can't find itself: {error}"))?;
    let sidecar = exe
        .parent()
        .map(|folder| folder.join(CLI_BINARY))
        .ok_or("dit can't find the folder it runs from.")?;
    if sidecar.is_file() {
        Ok(sidecar)
    } else {
        Err(format!(
            "This build of dit doesn't carry the dit command ({} is missing).",
            sidecar.display()
        ))
    }
}

/// The installed CLI path when the `dit` command currently resolves to this app's bundled binary.
pub fn installed_path() -> Option<String> {
    let sidecar = bundled().ok()?;
    platform::installed_for(&sidecar)
}

/// Installs this app's bundled `dit` CLI for terminal use.
pub fn install() -> Result<(), String> {
    let sidecar = bundled()?;
    platform::install(&sidecar)
}
