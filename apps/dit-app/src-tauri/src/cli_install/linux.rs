//! Linux CLI install: symlinks `~/.local/bin/dit` to the bundled `dit` binary without needing root privileges.

use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

fn target_link() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".local").join("bin").join("dit"))
}

pub fn installed_for(sidecar: &Path) -> Option<String> {
    let link = target_link()?;
    installed(&link, sidecar)
}

/// `link` when it is a symlink pointing at `sidecar`.
pub fn installed(link: &Path, sidecar: &Path) -> Option<String> {
    let target = fs::read_link(link).ok()?;
    let target = if target.is_relative() {
        link.parent()?.join(target)
    } else {
        target
    };
    let same = match (target.canonicalize(), sidecar.canonicalize()) {
        (Ok(target), Ok(sidecar)) => target == sidecar,
        _ => target == sidecar,
    };
    same.then(|| link.display().to_string())
}

pub fn install(sidecar: &Path) -> Result<(), String> {
    let link = target_link().ok_or_else(|| "This system has no home folder.".to_string())?;
    install_link(sidecar, &link)
}

fn install_link(sidecar: &Path, link: &Path) -> Result<(), String> {
    if let Some(parent) = link.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Couldn't create {}: {error}", parent.display()))?;
    }
    let tmp = link.with_extension(format!("tmp-{}", std::process::id()));
    let _ = fs::remove_file(&tmp);
    symlink(sidecar, &tmp)
        .map_err(|error| format!("The dit command was not installed: {error}"))?;
    fs::rename(&tmp, link).map_err(|error| {
        let _ = fs::remove_file(&tmp);
        format!("The dit command was not installed: {error}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_and_replaces_symlink_in_local_bin() {
        let dir = tempfile::tempdir().unwrap();
        let sidecar = dir.path().join("dit-bundled");
        let other = dir.path().join("dit-other");
        fs::write(&sidecar, b"v1").unwrap();
        fs::write(&other, b"other").unwrap();
        let link = dir.path().join(".local").join("bin").join("dit");

        assert_eq!(installed(&link, &sidecar), None);
        install_link(&other, &link).unwrap();
        assert_eq!(installed(&link, &sidecar), None);

        install_link(&sidecar, &link).unwrap();
        assert_eq!(installed(&link, &sidecar), Some(link.display().to_string()));
    }
}
