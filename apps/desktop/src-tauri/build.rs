//! Builds `dit` (from `dit/Cargo.toml`) and `dit-projammr` (from root `Cargo.toml`) where `bundle.externalBin` looks
//! for them, then runs Tauri's own build step. Both sidecars are built here rather than by a script so `tauri dev`,
//! `tauri build`, clippy, and tests all find them without extra setup steps.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::{env, fs};

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let repo_root = manifest.join("../../..");
    let dit_root = repo_root.join("dit");
    let target = env::var("TARGET").unwrap();
    let release = env::var("PROFILE").is_ok_and(|profile| profile == "release");
    let is_windows = env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    let exe_suffix = if is_windows { ".exe" } else { "" };

    let target_root = env::var_os("CARGO_TARGET_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root.join("target"));

    let dit_bin = build_sidecar(
        &dit_root.join("Cargo.toml"),
        "dit-cli",
        "dit",
        &target_root.join("dit-cli"),
        &target,
        release,
        exe_suffix,
    );
    let projammr_bin = build_sidecar(
        &repo_root.join("Cargo.toml"),
        "dit-projammr",
        "dit-projammr",
        &target_root.join("dit-projammr"),
        &target,
        release,
        exe_suffix,
    );

    let binaries = manifest.join("binaries");
    fs::create_dir_all(&binaries).unwrap();
    install(
        &dit_bin,
        &binaries.join(format!("dit-{target}{exe_suffix}")),
    );
    install(
        &projammr_bin,
        &binaries.join(format!("dit-projammr-{target}{exe_suffix}")),
    );

    // Watch only the crates `dit-cli` and `dit-projammr` depend on so edits to unrelated workspace
    // crates (`dit-wasm`) or test fixtures never retrigger the nested CLI builds.
    for watched in [
        "Cargo.toml",
        "Cargo.lock",
        "crates/dit-cli/Cargo.toml",
        "crates/dit-cli/src",
        "crates/dit-core/Cargo.toml",
        "crates/dit-core/src",
        "crates/dit-daemon/Cargo.toml",
        "crates/dit-daemon/src",
        "crates/dit-daw-ableton/Cargo.toml",
        "crates/dit-daw-ableton/src",
        "crates/dit-daw-ableton/script",
        "crates/dit-daws/Cargo.toml",
        "crates/dit-daws/src",
        "crates/dit-ipc/Cargo.toml",
        "crates/dit-ipc/src",
    ] {
        println!(
            "cargo:rerun-if-changed={}",
            dit_root.join(watched).display()
        );
    }
    for watched in [
        "Cargo.toml",
        "Cargo.lock",
        "crates/dit-projammr/Cargo.toml",
        "crates/dit-projammr/src",
    ] {
        println!(
            "cargo:rerun-if-changed={}",
            repo_root.join(watched).display()
        );
    }
    tauri_build::build();
}

/// Builds a sidecar binary from `manifest_path` in its own `target_dir` so this build script
/// never contends for the lock of the outer cargo invocation.
fn build_sidecar(
    manifest_path: &Path,
    package: &str,
    bin_name: &str,
    target_dir: &Path,
    target: &str,
    release: bool,
    exe_suffix: &str,
) -> PathBuf {
    let mut cargo = Command::new(env::var("CARGO").unwrap());
    cargo
        .args([
            "build", "--locked", "-p", package, "--bin", bin_name, "--target", target,
        ])
        .arg("--manifest-path")
        .arg(manifest_path)
        .arg("--target-dir")
        .arg(target_dir);
    if release {
        cargo.arg("--release");
    }
    // What the outer cargo set for this crate is not for another one.
    for (name, _) in env::vars() {
        if name.starts_with("CARGO_") && !name.eq_ignore_ascii_case("CARGO_HOME") {
            cargo.env_remove(name);
        }
    }
    let status = cargo
        .status()
        .unwrap_or_else(|error| panic!("run cargo to build {package}: {error}"));
    assert!(status.success(), "building {package} failed: {status}");
    let profile = if release { "release" } else { "debug" };
    target_dir
        .join(target)
        .join(profile)
        .join(format!("{bin_name}{exe_suffix}"))
}

/// Copies `from` to `to` unless `to` already is that file, so an unchanged cli leaves the bundle input alone.
fn install(from: &Path, to: &Path) {
    let same = matches!((fs::read(from), fs::read(to)), (Ok(a), Ok(b)) if a == b);
    if !same {
        fs::copy(from, to).unwrap_or_else(|error| panic!("copy {}: {error}", from.display()));
    }
}
