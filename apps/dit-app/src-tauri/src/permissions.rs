//! Screen Recording permission: macOS requires it before another app's window titles are readable so dit can see
//! which set Live has open. On Windows and Linux no equivalent OS permission gate exists, so it reports granted.

/// Whether the permission is granted, without asking.
#[cfg(target_os = "macos")]
pub fn granted() -> bool {
    core_graphics::access::ScreenCaptureAccess.preflight()
}

/// Whether the permission is granted, without asking. Always `true` off macOS.
#[cfg(not(target_os = "macos"))]
pub fn granted() -> bool {
    true
}

/// Asks for the permission. macOS shows its own prompt the first time and never again, so once the app has asked
/// (`asked`) the answer is to take the person to System Settings, where the switch is. Returns whether it is granted.
#[cfg(target_os = "macos")]
pub fn request(asked: bool) -> Result<bool, String> {
    use std::process::Command;

    const SETTINGS_PANE: &str =
        "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

    if granted() {
        return Ok(true);
    }
    if asked {
        let status = Command::new("open")
            .arg(SETTINGS_PANE)
            .status()
            .map_err(|error| format!("Couldn't open System Settings: {error}"))?;
        if !status.success() {
            return Err(format!("Couldn't open System Settings: open {status}"));
        }
        return Ok(false);
    }
    Ok(core_graphics::access::ScreenCaptureAccess.request())
}

/// Non-blocking no-op off macOS, where Screen Recording permission does not apply.
#[cfg(not(target_os = "macos"))]
pub fn request(_asked: bool) -> Result<bool, String> {
    Ok(true)
}

#[cfg(all(test, not(target_os = "macos")))]
mod tests {
    use super::*;

    #[test]
    fn screen_recording_is_granted_off_macos() {
        assert!(granted());
        assert_eq!(request(false), Ok(true));
        assert_eq!(request(true), Ok(true));
    }
}
