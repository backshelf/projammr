//! Windows DAW discovery and launching: resolves registered file associations for the DAW's set extensions (verifying
//! the handler belongs to the DAW) and scans standard Ableton Live installation directories, spawning the DAW directly
//! without going through a shell.

use std::ffi::OsStr;
use std::fs;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::ptr::null_mut;

use dit_core::Daw;
use windows_sys::Win32::Foundation::ERROR_SUCCESS;
use windows_sys::Win32::System::Registry::{
    HKEY, HKEY_CLASSES_ROOT, HKEY_CURRENT_USER, KEY_READ, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE,
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW,
};

/// Finds an installed executable for `daw` on Windows, checking the registered file association first (so custom
/// install locations win) and falling back to standard Ableton Live install directories.
pub fn installed_application(daw: &dyn Daw) -> Option<PathBuf> {
    if let Some(exe) = find_via_registry(daw) {
        return Some(exe);
    }
    if daw.id() == "ableton" {
        return find_ableton_in_roots(&ableton_install_roots());
    }
    None
}

/// Spawns `application` with `file` as its argument without blocking on the DAW process to exit.
pub fn launch(application: &Path, file: &Path) -> Result<(), String> {
    Command::new(application)
        .arg(file)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

fn ableton_install_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for var in ["ProgramData", "ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(base) = std::env::var_os(var).filter(|v| !v.is_empty()) {
            roots.push(PathBuf::from(base).join("Ableton"));
        }
    }
    if let Some(local) = dirs::data_local_dir() {
        roots.push(local.join("Programs").join("Ableton"));
    }
    roots
}

/// Searches `roots` (such as `C:\ProgramData\Ableton`) for `Live *\Program\Ableton Live *.exe`, returning the
/// highest version / edition found.
fn find_ableton_in_roots(roots: &[PathBuf]) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for root in roots {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let folder = entry.path();
            let program = folder.join("Program");
            let Ok(files) = fs::read_dir(&program) else {
                continue;
            };
            for file in files.flatten() {
                let path = file.path();
                if path.is_file() && is_ableton_exe(&path) {
                    candidates.push(path);
                }
            }
        }
    }
    candidates.sort_by_key(|b| std::cmp::Reverse(ableton_sort_key(b)));
    candidates.into_iter().next()
}

fn is_ableton_exe(path: &Path) -> bool {
    let is_exe = path
        .extension()
        .and_then(OsStr::to_str)
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"));
    if !is_exe {
        return false;
    }
    let Some(stem) = path.file_stem().and_then(OsStr::to_str) else {
        return false;
    };
    let lower = stem.to_ascii_lowercase();
    lower.starts_with("ableton live")
}

/// Sort key placing newer Live versions and fuller editions first, with stable path tie-breaking.
fn ableton_sort_key(path: &Path) -> (u32, u32, u8, String) {
    let stem = path.file_stem().and_then(OsStr::to_str).unwrap_or_default();
    let lower = stem.to_ascii_lowercase();
    let mut nums = lower
        .split(|c: char| !c.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .filter_map(|part| part.parse::<u32>().ok());
    let major = nums.next().unwrap_or(0);
    let minor = nums.next().unwrap_or(0);
    let edition = if lower.contains("suite") {
        4
    } else if lower.contains("standard") {
        3
    } else if lower.contains("intro") {
        2
    } else if lower.contains("lite") {
        1
    } else {
        0
    };
    (major, minor, edition, lower)
}

fn matches_daw_executable(daw: &dyn Daw, exe: &Path) -> bool {
    if !exe.is_file() {
        return false;
    }
    if daw.id() == "ableton" && is_ableton_exe(exe) {
        return true;
    }
    let Some(stem) = exe.file_stem().and_then(OsStr::to_str) else {
        return false;
    };
    let lower = stem.to_ascii_lowercase();
    daw.app_names().iter().any(|name| {
        let target = name.to_ascii_lowercase();
        lower == target || lower.starts_with(&format!("{target} "))
    })
}

fn find_via_registry(daw: &dyn Daw) -> Option<PathBuf> {
    for ext in daw.set_extensions() {
        let dot_ext = format!(".{ext}");
        let prog_id = read_reg_default(HKEY_CURRENT_USER, &format!("Software\\Classes\\{dot_ext}"))
            .or_else(|| read_reg_default(HKEY_CLASSES_ROOT, &dot_ext));
        let Some(prog_id) = prog_id.filter(|id| !id.is_empty()) else {
            continue;
        };
        let cmd = read_reg_default(
            HKEY_CURRENT_USER,
            &format!("Software\\Classes\\{prog_id}\\shell\\open\\command"),
        )
        .or_else(|| {
            read_reg_default(
                HKEY_CLASSES_ROOT,
                &format!("{prog_id}\\shell\\open\\command"),
            )
        });
        let Some(cmd) = cmd else {
            continue;
        };
        if let Some(exe) = parse_registry_command(&cmd)
            && matches_daw_executable(daw, &exe)
        {
            return Some(exe);
        }
    }
    None
}

/// Extracts the executable path from a Windows `shell\open\command` string, e.g.
/// `"C:\ProgramData\Ableton\Live 12 Suite\Program\Ableton Live 12 Suite.exe" "%1"`.
fn parse_registry_command(cmd: &str) -> Option<PathBuf> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('"') {
        let end = rest.find('"')?;
        let path = rest[..end].trim();
        return (!path.is_empty()).then(|| PathBuf::from(path));
    }
    let lower = trimmed.to_ascii_lowercase();
    if let Some(idx) = lower.find(".exe") {
        let end = idx + 4;
        return Some(PathBuf::from(trimmed[..end].trim()));
    }
    trimmed
        .split_whitespace()
        .next()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
}

fn wide_null(text: &str) -> Vec<u16> {
    OsStr::new(text).encode_wide().chain(Some(0)).collect()
}

fn read_reg_default(root: HKEY, subkey: &str) -> Option<String> {
    let subkey_wide = wide_null(subkey);
    let mut handle: HKEY = null_mut();
    // SAFETY: `subkey_wide` is NUL-terminated and `handle` receives the opened key.
    let opened = unsafe { RegOpenKeyExW(root, subkey_wide.as_ptr(), 0, KEY_READ, &mut handle) };
    if opened != ERROR_SUCCESS {
        return None;
    }
    let result = query_reg_string(handle, None);
    // SAFETY: `handle` was opened by `RegOpenKeyExW`.
    unsafe {
        RegCloseKey(handle);
    }
    result
}

fn query_reg_string(key: HKEY, name: Option<&str>) -> Option<String> {
    let name_wide = name.map(wide_null);
    let name_ptr = name_wide.as_ref().map_or(std::ptr::null(), Vec::as_ptr);
    let mut value_type: REG_VALUE_TYPE = 0;
    let mut byte_len: u32 = 0;
    // SAFETY: first call queries the required buffer size.
    let status = unsafe {
        RegQueryValueExW(
            key,
            name_ptr,
            null_mut(),
            &mut value_type,
            null_mut(),
            &mut byte_len,
        )
    };
    if status != ERROR_SUCCESS
        || byte_len == 0
        || (value_type != REG_SZ && value_type != REG_EXPAND_SZ)
    {
        return None;
    }
    let mut buf = vec![0u16; (byte_len as usize).div_ceil(2)];
    let mut actual_bytes = (buf.len() * 2) as u32;
    // SAFETY: `buf` is sized to hold `actual_bytes` bytes of UTF-16 registry data.
    let status = unsafe {
        RegQueryValueExW(
            key,
            name_ptr,
            null_mut(),
            &mut value_type,
            buf.as_mut_ptr().cast::<u8>(),
            &mut actual_bytes,
        )
    };
    if status != ERROR_SUCCESS {
        return None;
    }
    let u16_len = (actual_bytes as usize) / 2;
    let slice = &buf[..u16_len.min(buf.len())];
    let trimmed = slice
        .iter()
        .position(|&c| c == 0)
        .map_or(slice, |i| &slice[..i]);
    Some(String::from_utf16_lossy(trimmed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_newest_ableton_live_edition_in_install_roots() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Ableton");
        for (folder, exe) in [
            ("Live 9 Lite", "Ableton Live 9 Lite.exe"),
            ("Live 11 Standard", "Ableton Live 11 Standard.exe"),
            ("Live 12 Suite", "Ableton Live 12 Suite.exe"),
            ("Live 12 Intro", "Ableton Live 12 Intro.exe"),
        ] {
            let program = root.join(folder).join("Program");
            fs::create_dir_all(&program).unwrap();
            fs::write(program.join(exe), b"").unwrap();
        }
        let found = find_ableton_in_roots(std::slice::from_ref(&root)).unwrap();
        assert_eq!(
            found,
            root.join("Live 12 Suite")
                .join("Program")
                .join("Ableton Live 12 Suite.exe")
        );
    }

    #[test]
    fn parses_quoted_and_unquoted_registry_open_commands() {
        assert_eq!(
            parse_registry_command(
                "\"C:\\ProgramData\\Ableton\\Live 12 Suite\\Program\\Ableton Live 12 Suite.exe\" \"%1\""
            ),
            Some(PathBuf::from(
                "C:\\ProgramData\\Ableton\\Live 12 Suite\\Program\\Ableton Live 12 Suite.exe"
            ))
        );
        assert_eq!(
            parse_registry_command("D:\\DAW\\Ableton Live 12.exe %1"),
            Some(PathBuf::from("D:\\DAW\\Ableton Live 12.exe"))
        );
        assert_eq!(parse_registry_command("   "), None);
    }

    #[test]
    fn rejects_unrelated_executables_for_ableton() {
        let dir = tempfile::tempdir().unwrap();
        let ableton_exe = dir.path().join("Ableton Live 12 Suite.exe");
        let notepad_exe = dir.path().join("notepad.exe");
        fs::write(&ableton_exe, b"").unwrap();
        fs::write(&notepad_exe, b"").unwrap();

        let registry = dit_daws::registry();
        let ableton = registry.by_id("ableton").unwrap();
        assert!(matches_daw_executable(ableton, &ableton_exe));
        assert!(!matches_daw_executable(ableton, &notepad_exe));
    }
}
