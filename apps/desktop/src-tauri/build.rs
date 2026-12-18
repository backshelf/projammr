//! Obtains `dit` (pinned to the `backshelf/dit` tag in root `Cargo.toml`, or `DIT_CLI_BIN` when
//! provided) and builds `dit-projammr` (from root `Cargo.toml`) where `bundle.externalBin` looks
//! for them, then runs Tauri's own build step. Both sidecars are placed here rather than by a
//! separate script so `tauri dev`, `tauri build`, clippy, and tests all find them without extra
//! setup steps.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::{env, fs};

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let repo_root = manifest.join("../../..");
    let root_manifest = repo_root.join("Cargo.toml");
    let target = env::var("TARGET").unwrap();
    let release = env::var("PROFILE").is_ok_and(|profile| profile == "release");
    let is_windows = env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    let exe_suffix = if is_windows { ".exe" } else { "" };

    let target_root = env::var_os("CARGO_TARGET_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root.join("target"));

    let dit_bin = resolve_dit_cli(&root_manifest, &target_root, &target, release, exe_suffix);
    let projammr_bin = build_sidecar(
        &root_manifest,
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

    println!("cargo:rerun-if-env-changed=DIT_CLI_BIN");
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

/// Resolves the `dit` CLI binary: uses `DIT_CLI_BIN` when set, otherwise installs `dit-cli` from
/// the `backshelf/dit` git URL and tag pinned in root `Cargo.toml` into a tag-keyed cache folder.
fn resolve_dit_cli(
    root_manifest: &Path,
    target_root: &Path,
    target: &str,
    release: bool,
    exe_suffix: &str,
) -> PathBuf {
    if let Some(override_bin) = env::var_os("DIT_CLI_BIN").filter(|value| !value.is_empty()) {
        let path = PathBuf::from(override_bin);
        assert!(
            path.is_file(),
            "DIT_CLI_BIN points to a missing file: {}",
            path.display()
        );
        return path;
    }

    let (git_url, tag) = read_dit_cli_pin(root_manifest);
    let profile = if release { "release" } else { "debug" };
    let install_root = target_root.join(format!("dit-cli-{tag}-{target}-{profile}"));
    let cached_bin = install_root.join("bin").join(format!("dit{exe_suffix}"));
    if cached_bin.is_file() {
        return cached_bin;
    }

    let mut cargo = Command::new(env::var("CARGO").unwrap());
    cargo
        .args([
            "install", "--git", &git_url, "--tag", &tag, "--locked", "--target", target, "--bin",
            "dit", "--root",
        ])
        .arg(&install_root);
    if !release {
        cargo.arg("--debug");
    }
    cargo.arg("dit-cli");

    for (name, _) in env::vars() {
        if name.starts_with("CARGO_") && !name.eq_ignore_ascii_case("CARGO_HOME") {
            cargo.env_remove(name);
        }
    }
    cargo.env("CARGO_TARGET_DIR", target_root.join("dit-cli-build"));

    let status = cargo
        .status()
        .unwrap_or_else(|error| panic!("run cargo install for dit-cli@{tag}: {error}"));
    assert!(
        status.success(),
        "installing dit-cli@{tag} from {git_url} failed: {status}"
    );
    assert!(
        cached_bin.is_file(),
        "expected dit binary at {} after cargo install",
        cached_bin.display()
    );
    cached_bin
}

/// Extracts `(git, tag)` from the `dit-cli = { git = "...", tag = "..." }` entry in `Cargo.toml`.
fn read_dit_cli_pin(root_manifest: &Path) -> (String, String) {
    let text = fs::read_to_string(root_manifest)
        .unwrap_or_else(|error| panic!("read {}: {error}", root_manifest.display()));
    for line in text.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with("dit-cli") || !trimmed.contains('{') {
            continue;
        }
        let git = extract_toml_field(trimmed, "git");
        let tag = extract_toml_field(trimmed, "tag");
        if let (Some(git), Some(tag)) = (git, tag) {
            return (git, tag);
        }
    }
    panic!(
        "could not find `dit-cli = {{ git = \"...\", tag = \"...\" }}` in {}",
        root_manifest.display()
    );
}

fn extract_toml_field(line: &str, key: &str) -> Option<String> {
    let needle = format!("{key} = \"");
    let start = line.find(&needle)? + needle.len();
    let rest = &line[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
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
