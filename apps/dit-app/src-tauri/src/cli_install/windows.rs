//! Windows CLI install: copies the bundled `dit.exe` into `%LOCALAPPDATA%\dit\bin\dit.exe` (no administrator
//! privileges required) and adds that folder to the user's `HKCU\Environment\Path` via Win32 Registry APIs, then
//! broadcasts `WM_SETTINGCHANGE`.

use std::ffi::OsStr;
use std::fs;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr::null_mut;

use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
use windows_sys::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE,
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE,
};

fn target_dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|base| base.join("dit").join("bin"))
}

fn target_binary() -> Option<PathBuf> {
    target_dir().map(|dir| dir.join("dit.exe"))
}

pub fn installed_for(sidecar: &Path) -> Option<String> {
    let dest = target_binary()?;
    let bin_dir = dest.parent()?;
    if !same_binary(&dest, sidecar) {
        return None;
    }
    let user_path = read_user_path().unwrap_or_default();
    if !path_contains_dir(&user_path, bin_dir) {
        return None;
    }
    Some(dest.display().to_string())
}

pub fn install(sidecar: &Path) -> Result<(), String> {
    let dest = target_binary()
        .ok_or_else(|| "This system has no local application data folder.".to_string())?;
    let bin_dir = dest
        .parent()
        .ok_or_else(|| "Could not determine dit CLI folder.".to_string())?;
    install_binary(sidecar, &dest)?;
    ensure_user_path_contains(bin_dir)?;
    Ok(())
}

/// Copies `sidecar` to `dest` (creating parent directories) unless `dest` already has identical contents.
fn install_binary(sidecar: &Path, dest: &Path) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Couldn't create {}: {error}", parent.display()))?;
    }
    if same_binary(dest, sidecar) {
        return Ok(());
    }
    fs::copy(sidecar, dest)
        .map_err(|error| format!("Couldn't copy dit.exe to {}: {error}", dest.display()))?;
    Ok(())
}

fn same_binary(a: &Path, b: &Path) -> bool {
    let (Ok(meta_a), Ok(meta_b)) = (fs::metadata(a), fs::metadata(b)) else {
        return false;
    };
    if !meta_a.is_file() || !meta_b.is_file() || meta_a.len() != meta_b.len() {
        return false;
    }
    matches!((fs::read(a), fs::read(b)), (Ok(bytes_a), Ok(bytes_b)) if bytes_a == bytes_b)
}

fn normalize_dir(entry: &str) -> String {
    entry
        .trim()
        .trim_matches('"')
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn path_contains_dir(path_env: &str, dir: &Path) -> bool {
    let needle = normalize_dir(&dir.to_string_lossy());
    if needle.is_empty() {
        return false;
    }
    path_env
        .split(';')
        .any(|segment| normalize_dir(segment) == needle)
}

/// Returns the updated `PATH` value with `dir` appended if it was not already present, or `None` if no change is
/// needed.
fn add_to_path_list(current: &str, dir: &Path) -> Option<String> {
    if path_contains_dir(current, dir) {
        return None;
    }
    let dir_str = dir.to_string_lossy();
    let trimmed = current.trim_end_matches(';');
    if trimmed.is_empty() {
        Some(dir_str.into_owned())
    } else {
        Some(format!("{trimmed};{dir_str}"))
    }
}

fn wide_null(text: &str) -> Vec<u16> {
    OsStr::new(text).encode_wide().chain(Some(0)).collect()
}

fn read_user_path() -> Result<String, String> {
    let subkey = wide_null("Environment");
    let mut handle: HKEY = null_mut();
    // SAFETY: `subkey` is NUL-terminated and `handle` receives the opened key.
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_QUERY_VALUE,
            &mut handle,
        )
    };
    if status != ERROR_SUCCESS {
        return Err(format!("Couldn't open HKCU\\Environment (code {status})."));
    }
    let result = query_path_value(handle);
    // SAFETY: `handle` was opened by `RegOpenKeyExW`.
    unsafe {
        RegCloseKey(handle);
    }
    result
}

fn query_path_value(key: HKEY) -> Result<String, String> {
    let name = wide_null("Path");
    let mut value_type: REG_VALUE_TYPE = 0;
    let mut byte_len: u32 = 0;
    // SAFETY: queries buffer length for `HKCU\Environment\Path`.
    let status = unsafe {
        RegQueryValueExW(
            key,
            name.as_ptr(),
            null_mut(),
            &mut value_type,
            null_mut(),
            &mut byte_len,
        )
    };
    if status == ERROR_FILE_NOT_FOUND {
        return Ok(String::new());
    }
    if status != ERROR_SUCCESS {
        return Err(format!("Couldn't read user PATH (code {status})."));
    }
    if byte_len == 0 || (value_type != REG_SZ && value_type != REG_EXPAND_SZ) {
        return Ok(String::new());
    }
    let mut buf = vec![0u16; (byte_len as usize).div_ceil(2)];
    let mut actual_bytes = (buf.len() * 2) as u32;
    // SAFETY: `buf` is sized for `actual_bytes` bytes of UTF-16 data.
    let status = unsafe {
        RegQueryValueExW(
            key,
            name.as_ptr(),
            null_mut(),
            &mut value_type,
            buf.as_mut_ptr().cast::<u8>(),
            &mut actual_bytes,
        )
    };
    if status != ERROR_SUCCESS {
        return Err(format!("Couldn't read user PATH (code {status})."));
    }
    let u16_len = (actual_bytes as usize) / 2;
    let slice = &buf[..u16_len.min(buf.len())];
    let trimmed = slice
        .iter()
        .position(|&c| c == 0)
        .map_or(slice, |i| &slice[..i]);
    Ok(String::from_utf16_lossy(trimmed))
}

fn ensure_user_path_contains(bin_dir: &Path) -> Result<(), String> {
    let subkey = wide_null("Environment");
    let mut handle: HKEY = null_mut();
    // SAFETY: opens `HKCU\Environment` with query+set access for the current user.
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_QUERY_VALUE | KEY_SET_VALUE,
            &mut handle,
        )
    };
    if status != ERROR_SUCCESS {
        return Err(format!(
            "Couldn't update your user PATH (registry error {status})."
        ));
    }

    let outcome = (|| -> Result<bool, String> {
        let current = query_path_value(handle)?;
        let Some(updated) = add_to_path_list(&current, bin_dir) else {
            return Ok(false);
        };
        let name = wide_null("Path");
        let value = wide_null(&updated);
        let byte_len = (value.len() * 2) as u32;
        // SAFETY: `name` and `value` are NUL-terminated UTF-16 buffers valid for `byte_len` bytes.
        let wrote = unsafe {
            RegSetValueExW(
                handle,
                name.as_ptr(),
                0,
                REG_EXPAND_SZ,
                value.as_ptr().cast::<u8>(),
                byte_len,
            )
        };
        if wrote != ERROR_SUCCESS {
            return Err(format!(
                "Couldn't save your user PATH (registry error {wrote})."
            ));
        }
        Ok(true)
    })();

    // SAFETY: `handle` was opened by `RegOpenKeyExW`.
    unsafe {
        RegCloseKey(handle);
    }

    if outcome? {
        broadcast_environment_change();
    }
    Ok(())
}

fn broadcast_environment_change() {
    let env = wide_null("Environment");
    let mut result = 0usize;
    // SAFETY: broadcasts `WM_SETTINGCHANGE` with a NUL-terminated UTF-16 `"Environment"` payload.
    unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            env.as_ptr() as isize,
            SMTO_ABORTIFHUNG,
            1000,
            &mut result,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_list_deduplicates_case_and_trailing_separators() {
        let bin = Path::new(r"C:\Users\me\AppData\Local\dit\bin");
        assert!(path_contains_dir(
            r"C:\Windows\System32;c:\users\me\appdata\local\dit\bin\",
            bin
        ));
        assert!(path_contains_dir(
            r#""C:/Users/me/AppData/Local/dit/bin""#,
            bin
        ));
        assert_eq!(
            add_to_path_list(r"C:\Tools;c:\users\me\appdata\local\dit\bin", bin),
            None
        );
        assert_eq!(
            add_to_path_list(r"C:\Tools;", bin),
            Some(r"C:\Tools;C:\Users\me\AppData\Local\dit\bin".to_string())
        );
        assert_eq!(
            add_to_path_list("", bin),
            Some(r"C:\Users\me\AppData\Local\dit\bin".to_string())
        );
    }

    #[test]
    fn install_binary_copies_and_verifies_identical_contents() {
        let dir = tempfile::tempdir().unwrap();
        let sidecar = dir.path().join("bundled-dit.exe");
        let dest = dir.path().join("nested").join("bin").join("dit.exe");
        fs::write(&sidecar, b"dit-binary-v1").unwrap();

        assert!(!same_binary(&dest, &sidecar));
        install_binary(&sidecar, &dest).unwrap();
        assert!(same_binary(&dest, &sidecar));

        // Re-running is idempotent, and updating sidecar replaces dest.
        install_binary(&sidecar, &dest).unwrap();
        fs::write(&sidecar, b"dit-binary-v2-longer").unwrap();
        assert!(!same_binary(&dest, &sidecar));
        install_binary(&sidecar, &dest).unwrap();
        assert!(same_binary(&dest, &sidecar));
    }
}
