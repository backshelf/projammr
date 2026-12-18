//! Signing in and out of the hub while the daemon runs. Runs on macOS, Linux, and Windows.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use dit_core::remote::test_support::{MockServer, Recorded, Reply, remote_to};
use dit_core::{Registry, RemoteBinding, Repo, RepoList};
use dit_daemon::queue::QueueOptions;
use dit_daemon::{Config, DaemonEvent, SystemClock};
use dit_daw_ableton::Ableton;
use dit_projammr::daemon::{Hub, Options, ProjammrEvent, Running, start};
use dit_projammr::remote::Machine;
use serde_json::json;

const PROJECT: &str = "Contract Fixtures Project";
const SET: &str = "Empty Set.als";

fn hub() -> MockServer {
    MockServer::route(|request: &Recorded| {
        let body = match request.path_only() {
            "/api/dit/v1/repos/3" => {
                json!({"id": 3, "sets": [], "pushSamples": false, "pushSamplesForced": false})
            }
            "/api/dit/v1/repos/3/objects/missing" => json!({"missing": []}),
            "/api/dit/v1/repos/3/commits" => json!({"inserted": 1}),
            "/api/dit/v1/repos/3/sets" => json!({"ditSetId": "x", "sessionId": 11}),
            "/api/dit/v1/repos/3/saves" => json!({"saved": 1}),
            "/api/dit/v1/repos/3/segments" => json!({"recorded": 0}),
            "/api/dit/v1/limits" => {
                json!({"protocolVersion": 1, "maxBytes": 1 << 20, "pushSamplesEverywhere": false})
            }
            path if path.starts_with("/api/machines/") => {
                json!({"id": "m", "name": "Studio", "online": true, "openSessionId": null})
            }
            other => return Reply::json(404, json!({"error": other}).to_string()),
        };
        Reply::json(200, body.to_string())
    })
}

fn hub_for(server: &MockServer) -> Hub {
    Hub {
        remote: Arc::new(remote_to(server)),
        machine: Machine {
            id: "mach-1234567890abcdef".into(),
            name: "Studio".into(),
            platform: "macOS".into(),
            app_version: "0.0.0".into(),
        },
    }
}

fn count(server: &MockServer, method: &str, path: &str) -> usize {
    server
        .requests()
        .iter()
        .filter(|r| r.method == method && r.path_only().starts_with(path))
        .count()
}

fn canonical_plain(path: &Path) -> PathBuf {
    let canonical = path.canonicalize().unwrap();
    let Some(text) = canonical.to_str() else {
        return canonical;
    };
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{unc}"));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    canonical
}

fn wait_for_launched(running: &Running) {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .expect("timed out waiting for DaemonEvent::Launched");
        match running.events().recv_timeout(remaining) {
            Ok(ProjammrEvent::Daemon(DaemonEvent::Launched)) => return,
            Ok(_) => continue,
            Err(_) => panic!("timed out waiting for DaemonEvent::Launched"),
        }
    }
}

fn wait(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(60);
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn the_app_signs_in_and_out_without_restarting_the_daemon() {
    if std::env::var_os("DIT_SKIP_FS_TESTS").is_some() {
        return;
    }
    let _temp = tempfile::tempdir().unwrap();
    let root = canonical_plain(_temp.path());
    let dir = root.join(PROJECT);
    fs::create_dir(&dir).unwrap();
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../dit/crates/dit-daw-ableton/fixtures")
        .join(PROJECT);
    fs::copy(source.join(SET), dir.join(SET)).unwrap();
    let repo = Repo::init(&dir, &Ableton).unwrap();
    repo.record_save(&dir.join(SET)).unwrap();
    let (first, second) = (hub(), hub());
    repo.bind_remote(&RemoteBinding {
        instance: first.url.clone(),
        repo: 3,
    })
    .unwrap();
    let home = root.join("home");
    fs::create_dir(&home).unwrap();
    let repos_file = home.join("repos.toml");
    RepoList::update(&repos_file, |list| {
        list.bootstrapped = true;
        list.add(&dir);
    })
    .unwrap();
    let config = Config {
        registry: Registry::new(vec![&Ableton]).unwrap(),
        home,
        repos_file,
        clock: Arc::new(SystemClock),
        lock_wait: Duration::from_secs(2),
    };
    let options = Options {
        tick: Duration::from_millis(250),
        poll: Duration::from_secs(3600),
        queue: QueueOptions { debounce_ms: 100 },
        ..Options::default()
    };
    let Ok(running) = start(config, options) else {
        eprintln!("skipped: this platform cannot start a watcher here");
        return;
    };
    assert!(!running.has_hub());
    wait_for_launched(&running);
    assert_eq!(count(&first, "POST", "/api/dit/v1/repos/3/saves"), 0);

    running.attach_hub(hub_for(&first)).unwrap();
    assert!(running.has_hub());
    wait(
        "the tracked repo's save and a beat at the first hub",
        || {
            count(&first, "POST", "/api/dit/v1/repos/3/saves") >= 1
                && count(&first, "PUT", "/api/machines/") >= 1
        },
    );

    running.detach_hub();
    assert!(!running.has_hub());
    let beats = count(&first, "PUT", "/api/machines/");

    repo.bind_remote(&RemoteBinding {
        instance: second.url.clone(),
        repo: 3,
    })
    .unwrap();
    running.attach_hub(hub_for(&second)).unwrap();
    wait("a beat at the second hub", || {
        count(&second, "PUT", "/api/machines/") >= 1
    });
    assert_eq!(
        count(&first, "PUT", "/api/machines/"),
        beats,
        "no beat after signing out"
    );
    running.stop();
}

#[test]
fn a_held_repo_is_not_pushed_when_a_hub_is_attached_until_released() {
    if std::env::var_os("DIT_SKIP_FS_TESTS").is_some() {
        return;
    }
    let _temp = tempfile::tempdir().unwrap();
    let root = canonical_plain(_temp.path());
    let dir = root.join(PROJECT);
    fs::create_dir(&dir).unwrap();
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../dit/crates/dit-daw-ableton/fixtures")
        .join(PROJECT);
    fs::copy(source.join(SET), dir.join(SET)).unwrap();
    let repo = Repo::init(&dir, &Ableton).unwrap();
    repo.record_save(&dir.join(SET)).unwrap();
    let server = hub();
    repo.bind_remote(&RemoteBinding {
        instance: server.url.clone(),
        repo: 3,
    })
    .unwrap();
    let home = root.join("home");
    fs::create_dir(&home).unwrap();
    let repos_file = home.join("repos.toml");
    RepoList::update(&repos_file, |list| {
        list.bootstrapped = true;
        list.add(&dir);
    })
    .unwrap();
    let config = Config {
        registry: Registry::new(vec![&Ableton]).unwrap(),
        home,
        repos_file,
        clock: Arc::new(SystemClock),
        lock_wait: Duration::from_secs(2),
    };
    let options = Options {
        tick: Duration::from_millis(250),
        poll: Duration::from_secs(3600),
        queue: QueueOptions { debounce_ms: 100 },
        ..Options::default()
    };
    let Ok(running) = start(config, options) else {
        eprintln!("skipped: this platform cannot start a watcher here");
        return;
    };
    wait_for_launched(&running);

    running.hold(&dir);
    running.attach_hub(hub_for(&server)).unwrap();
    wait("a beat at the hub", || {
        count(&server, "PUT", "/api/machines/") >= 1
    });
    assert_eq!(count(&server, "POST", "/api/dit/v1/repos/3/saves"), 0);

    running.release(&dir);
    wait("the released repo's save", || {
        count(&server, "POST", "/api/dit/v1/repos/3/saves") >= 1
    });
    running.stop();
}
