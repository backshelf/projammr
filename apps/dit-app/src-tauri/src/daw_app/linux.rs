//! Linux DAW discovery and launching: checks `$PATH` and standard XDG `.desktop` application entries for an
//! installed executable matching the DAW, spawning it directly without a shell.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use dit_core::Daw;

/// Looks for an installed DAW executable on Linux via `$PATH` and XDG `.desktop` files. Ableton Live has no native
/// Linux build, so this returns `None` unless a matching executable or desktop entry is installed.
pub fn installed_application(daw: &dyn Daw) -> Option<PathBuf> {
    if let Some(path_env) = std::env::var_os("PATH") {
        let dirs: Vec<PathBuf> = std::env::split_paths(&path_env).collect();
        if let Some(found) = find_in_path(daw, &dirs) {
            return Some(found);
        }
    }
    find_in_desktop_dirs(daw, &xdg_application_dirs())
}

/// Spawns `application` with `file` as its argument without blocking on the DAW process to exit.
pub fn launch(application: &Path, file: &Path) -> Result<(), String> {
    Command::new(application)
        .arg(file)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

fn xdg_application_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(data_home) = dirs::data_local_dir() {
        dirs.push(data_home.join("applications"));
    }
    if let Some(data_dirs) = std::env::var_os("XDG_DATA_DIRS").filter(|v| !v.is_empty()) {
        for base in std::env::split_paths(&data_dirs) {
            dirs.push(base.join("applications"));
        }
    } else {
        dirs.push(PathBuf::from("/usr/local/share/applications"));
        dirs.push(PathBuf::from("/usr/share/applications"));
    }
    dirs
}

fn candidate_binaries(daw: &dyn Daw) -> Vec<String> {
    let mut names = Vec::new();
    if daw.id() == "ableton" {
        names.push("ableton-live".to_string());
    } else {
        names.push(daw.id().to_ascii_lowercase());
    }
    for app in daw.app_names() {
        let slug = app.to_ascii_lowercase().replace(' ', "-");
        if slug != "live" && !names.contains(&slug) {
            names.push(slug);
        }
    }
    names
}

fn find_in_path(daw: &dyn Daw, dirs: &[PathBuf]) -> Option<PathBuf> {
    let names = candidate_binaries(daw);
    for dir in dirs {
        for name in &names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn find_in_desktop_dirs(daw: &dyn Daw, dirs: &[PathBuf]) -> Option<PathBuf> {
    let display_lower = daw.display_name().to_ascii_lowercase();
    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("desktop") {
                continue;
            }
            let Ok(text) = fs::read_to_string(&path) else {
                continue;
            };
            if let Some(exec) = parse_matching_desktop(&text, &display_lower)
                && exec.is_file()
            {
                return Some(exec);
            }
        }
    }
    None
}

fn parse_matching_desktop(text: &str, display_lower: &str) -> Option<PathBuf> {
    let mut in_entry = false;
    let mut name_matches = false;
    let mut exec_line: Option<&str> = None;
    for raw in text.lines() {
        let line = raw.trim();
        if line.starts_with('[') {
            in_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_entry {
            continue;
        }
        if let Some(name) = line.strip_prefix("Name=") {
            if name.trim().to_ascii_lowercase().contains(display_lower) {
                name_matches = true;
            }
        } else if let Some(exec) = line.strip_prefix("Exec=") {
            exec_line = Some(exec.trim());
        }
    }
    if !name_matches {
        return None;
    }
    let exec = exec_line?;
    let bin = if let Some(rest) = exec.strip_prefix('"') {
        rest.split('"').next()?
    } else {
        exec.split_whitespace().next()?
    };
    (!bin.is_empty()).then(|| PathBuf::from(bin))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_matching_desktop_entry_and_ignores_unrelated_apps() {
        let matching = "[Desktop Entry]\nName=Ableton Live 12\nExec=\"/opt/ableton/live\" %f\n";
        assert_eq!(
            parse_matching_desktop(matching, "ableton live"),
            Some(PathBuf::from("/opt/ableton/live"))
        );
        let unrelated = "[Desktop Entry]\nName=Text Editor\nExec=/usr/bin/gedit %F\n";
        assert_eq!(parse_matching_desktop(unrelated, "ableton live"), None);
    }
}
