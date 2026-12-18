//! macOS DAW discovery and launching via `NSWorkspace` bundle identifiers and `open -a`.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

use dit_core::Daw;
use objc2_app_kit::NSWorkspace;
use objc2_foundation::NSString;

/// The installed application with the first of `daw.bundle_ids()` the system knows, as a path to its bundle.
pub fn installed_application(daw: &dyn Daw) -> Option<PathBuf> {
    let workspace = NSWorkspace::sharedWorkspace();
    daw.bundle_ids().iter().find_map(|id| {
        let url = workspace.URLForApplicationWithBundleIdentifier(&NSString::from_str(id))?;
        Some(PathBuf::from(url.path()?.to_string()))
    })
}

/// The arguments of `open` that open `file` with the application at `application`.
fn open_arguments(application: &Path, file: &Path) -> Vec<OsString> {
    vec![
        "-a".into(),
        application.as_os_str().to_owned(),
        file.as_os_str().to_owned(),
    ]
}

pub fn launch(application: &Path, file: &Path) -> Result<(), String> {
    let status = Command::new("open")
        .args(open_arguments(application, file))
        .status()
        .map_err(|error| error.to_string())?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| format!("open {status}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_arguments_pass_bundle_and_file() {
        let app = Path::new("/Applications/Ableton Live 12 Suite.app");
        let file = Path::new("/Users/me/Music/Song Project/Song.als");
        assert_eq!(
            open_arguments(app, file),
            [
                OsString::from("-a"),
                OsString::from("/Applications/Ableton Live 12 Suite.app"),
                OsString::from("/Users/me/Music/Song Project/Song.als"),
            ]
        );
    }
}
