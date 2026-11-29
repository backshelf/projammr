//! Opening a set file in its DAW: each platform finds the installed DAW application and launches the set file with
//! it, rather than whatever arbitrary app happens to own the extension.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

use std::path::{Path, PathBuf};

use dit_core::{Daw, Registry};

#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
use windows as platform;

/// Whether `daw`'s application is installed on this computer.
pub fn is_installed(daw: &dyn Daw) -> bool {
    platform::installed_application(daw).is_some()
}

fn name_of(file: &Path) -> String {
    file.file_name().map_or_else(
        || file.display().to_string(),
        |name| name.to_string_lossy().into_owned(),
    )
}

/// Opens the set file in its DAW. An error is one line for the panel: the file is gone, no DAW of dit's owns that
/// kind of file, or the DAW is not installed ("Live wasn't found.").
pub fn open(registry: &Registry, file: &Path) -> Result<(), String> {
    open_with(
        registry,
        file,
        platform::installed_application,
        platform::launch,
    )
}

/// [`open`] with the system's two answers (where the app is, how it launches) given, so a test supplies them.
fn open_with(
    registry: &Registry,
    file: &Path,
    find: impl Fn(&dyn Daw) -> Option<PathBuf>,
    run: impl FnOnce(&Path, &Path) -> Result<(), String>,
) -> Result<(), String> {
    let name = name_of(file);
    if !file.is_file() {
        return Err(format!("{name} isn't where dit last saw it."));
    }
    let daw = registry
        .for_file(file)
        .ok_or_else(|| format!("dit doesn't know which app opens {name}."))?;
    let application = find(daw).ok_or_else(|| {
        format!(
            "{} wasn't found. {name} is at {}.",
            daw.app_names()
                .first()
                .copied()
                .unwrap_or(daw.display_name()),
            file.display()
        )
    })?;
    run(&application, file).map_err(|error| format!("Couldn't open {name}: {error}"))
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    fn set_file(dir: &Path) -> PathBuf {
        let file = dir.join("science.als");
        std::fs::write(&file, "x").unwrap();
        file
    }

    #[test]
    fn a_missing_file_is_refused_in_words_before_anything_is_looked_for() {
        let error = open_with(
            &dit_daws::registry(),
            Path::new("/does/not/exist/Song.als"),
            |_| panic!("no lookup for a file that is not there"),
            |_, _| panic!("no open"),
        )
        .unwrap_err();
        assert_eq!(error, "Song.als isn't where dit last saw it.");
    }

    #[test]
    fn a_file_no_daw_owns_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("notes.txt");
        std::fs::write(&file, "x").unwrap();
        let error = open_with(&dit_daws::registry(), &file, |_| None, |_, _| Ok(())).unwrap_err();
        assert_eq!(error, "dit doesn't know which app opens notes.txt.");
    }

    #[test]
    fn the_app_is_looked_up_for_the_daw_and_launches_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = set_file(dir.path());
        let asked_id = RefCell::new(String::new());
        let launched = RefCell::new(None::<(PathBuf, PathBuf)>);

        open_with(
            &dit_daws::registry(),
            &file,
            |daw| {
                *asked_id.borrow_mut() = daw.id().to_string();
                Some(PathBuf::from("/Applications/Ableton Live 12 Suite.app"))
            },
            |app, target| {
                *launched.borrow_mut() = Some((app.to_path_buf(), target.to_path_buf()));
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(*asked_id.borrow(), "ableton");
        assert_eq!(
            *launched.borrow(),
            Some((
                PathBuf::from("/Applications/Ableton Live 12 Suite.app"),
                file
            ))
        );
    }

    #[test]
    fn a_daw_that_is_not_installed_says_so_and_where_the_file_is() {
        let dir = tempfile::tempdir().unwrap();
        let file = set_file(dir.path());
        let error = open_with(
            &dit_daws::registry(),
            &file,
            |_| None,
            |_, _| panic!("nothing to open with"),
        )
        .unwrap_err();
        assert_eq!(
            error,
            format!("Live wasn't found. science.als is at {}.", file.display())
        );
    }

    #[test]
    fn a_failed_open_is_worded_with_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = set_file(dir.path());
        let error = open_with(
            &dit_daws::registry(),
            &file,
            |_| Some(PathBuf::from("/Applications/Live.app")),
            |_, _| Err("open exit status: 1".to_string()),
        )
        .unwrap_err();
        assert_eq!(error, "Couldn't open science.als: open exit status: 1");
    }
}
