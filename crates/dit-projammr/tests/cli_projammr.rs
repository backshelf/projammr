//! Integration tests for `dit-projammr` CLI commands (`adopt`, `link-track`, `push --project`,
//! offline `renders`, and `backfill` refusal checks), plus invocation via `dit-projammr` binary.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::{Arc, Mutex};

use dit_cli::{Env, RemoteSource};
use dit_core::Daw;
use dit_core::remote::test_support::{MockServer, Reply, remote_to};
use dit_core::remote::{Remote, RemoteError, TokenStore};
use dit_daw_ableton::Ableton;
use dit_ipc::Run;
use dit_projammr::daemon::renders::ledger::{Ledger, ProposalFile, ProposalState};
use dit_projammr::daemon::renders::probe::fingerprint;
use serde_json::{Value, json};
use tempfile::TempDir;

const PROJECT: &str = "Contract Fixtures Project";
const EMPTY: &str = "Empty Set.als";
const ARRANGED: &str = "Arranged Set.als";
const REPO_ID: i64 = 7;
const PROJECT_ID: i64 = 42;

fn copy_fixture_project(root: &Path, name: &str, files: &[&str]) -> PathBuf {
    let dir = root.join(name);
    fs::create_dir_all(&dir).unwrap();
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures/ableton")
        .join(PROJECT);
    for file in files {
        fs::copy(source.join(file), dir.join(file)).unwrap();
    }
    dir
}

fn set_tempo(path: &Path, bpm: &str) {
    let xml = String::from_utf8(Ableton.decode(&fs::read(path).unwrap()).unwrap()).unwrap();
    let tempo = xml.find("<Tempo>").expect("set has tempo");
    let value = tempo + xml[tempo..].find("<Manual Value=\"").unwrap() + "<Manual Value=\"".len();
    let end = value + xml[value..].find('"').unwrap();
    let edited = format!("{}{bpm}{}", &xml[..value], &xml[end..]);
    fs::write(path, Ableton.encode(edited.as_bytes()).unwrap()).unwrap();
}

struct MockSource {
    _dir: TempDir,
    config: PathBuf,
    server: MockServer,
}

impl MockSource {
    fn new(server: MockServer) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("dit").join("config.toml");
        fs::create_dir_all(config.parent().unwrap()).unwrap();
        MockSource {
            _dir: dir,
            config,
            server,
        }
    }

    fn run_dit(&self, cwd: &Path, args: &[&str]) -> (dit_ipc::Done, String) {
        let run = Run {
            cwd: cwd.to_path_buf(),
            env: Env {
                author: Some("tester".to_string()),
                user: Some("tester".to_string()),
                machine: Some("studio-mac".to_string()),
            },
            argv: args.iter().map(|s| s.to_string()).collect(),
        };
        let mut stderr = Vec::new();
        let done = dit_cli::handle(run, &mut stderr, self);
        (done, String::from_utf8(stderr).unwrap())
    }

    fn run(&self, cwd: &Path, args: &[&str]) -> (dit_ipc::Done, String) {
        let run = Run {
            cwd: cwd.to_path_buf(),
            env: Env {
                author: Some("tester".to_string()),
                user: Some("tester".to_string()),
                machine: Some("studio-mac".to_string()),
            },
            argv: args.iter().map(|s| s.to_string()).collect(),
        };
        let mut stderr = Vec::new();
        let done = dit_projammr::cli::handle(run, &mut stderr, self, None, None);
        (done, String::from_utf8(stderr).unwrap())
    }

    fn json(&self, cwd: &Path, args: &[&str]) -> Value {
        let mut all = args.to_vec();
        all.push("--json");
        let (done, stderr) = self.run(cwd, &all);
        assert_eq!(
            done.code, 0,
            "dit-projammr {all:?} failed: {:?} (stderr: {stderr})",
            done.refusal
        );
        serde_json::from_str(&done.stdout).expect("valid JSON output")
    }
}

impl RemoteSource for MockSource {
    fn config_path(&self) -> Result<PathBuf, RemoteError> {
        Ok(self.config.clone())
    }

    fn tokens(&self) -> Result<Box<dyn TokenStore>, RemoteError> {
        Err(RemoteError::NoKeyring)
    }

    fn open(&self) -> Result<Remote, RemoteError> {
        Ok(remote_to(&self.server))
    }
}

#[test]
fn adopt_binds_and_adopts_sets_cleanly_in_json_and_text() {
    let root = tempfile::tempdir().unwrap();
    let project_dir = copy_fixture_project(root.path(), "Adopt Project", &[EMPTY, ARRANGED]);

    let next_sid = Arc::new(Mutex::new(500i64));
    let next_sid_cb = next_sid.clone();
    let adopted_bodies = Arc::new(Mutex::new(Vec::<Value>::new()));
    let adopted_cb = adopted_bodies.clone();

    let server = MockServer::route(move |req| match (req.method.as_str(), req.path_only()) {
        ("GET", "/api/me/projects") => Reply::json(
            200,
            json!([{"id": PROJECT_ID, "name": "Album"}]).to_string(),
        ),
        ("POST", "/api/projects/42/repos") => Reply::json(201, json!({"id": REPO_ID}).to_string()),
        ("GET", "/api/dit/v1/repos/7") => Reply::json(
            200,
            json!({
                "id": REPO_ID,
                "projectId": PROJECT_ID,
                "name": "Adopt Project",
                "sets": [],
                "pushSamples": false,
                "pushSamplesForced": false,
            })
            .to_string(),
        ),
        ("POST", "/api/dit/v1/repos/7/sets") => {
            adopted_cb.lock().unwrap().push(req.json());
            let mut sid = next_sid_cb.lock().unwrap();
            let out = *sid;
            *sid += 1;
            Reply::json(200, json!({"sessionId": out}).to_string())
        }
        ("POST", "/api/tracks") => Reply::json(201, json!({"id": 77}).to_string()),
        other => panic!("unexpected request {other:?}"),
    });
    let source = MockSource::new(server);

    let (init_done, _) = source.run_dit(&project_dir, &["init"]);
    assert_eq!(init_done.code, 0, "{:?}", init_done.refusal);

    // Works with or without the leading `projammr` prefix (IPC dispatch sends `projammr ...`).
    let parsed = source.json(&project_dir, &["projammr", "adopt"]);
    assert_eq!(parsed["repoId"], REPO_ID);
    assert_eq!(parsed["project"], "Album");
    assert_eq!(parsed["sets"].as_array().unwrap().len(), 2);
    assert!(
        parsed["sets"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["status"] == "adopted" && s["sessionId"].is_i64())
    );
    assert_eq!(adopted_bodies.lock().unwrap().len(), 2);

    // Second run is idempotent.
    let (again, _) = source.run(&project_dir, &["adopt"]);
    assert_eq!(again.code, 0, "{:?}", again.refusal);
    assert!(again.stdout.contains("already adopted"), "{}", again.stdout);
    assert_eq!(adopted_bodies.lock().unwrap().len(), 2);

    // Targeted `--new-track` adoption on a fresh project works too.
    let dir2 = copy_fixture_project(root.path(), "Adopt Track Project", &[EMPTY]);
    source.run_dit(&dir2, &["init"]);
    let (text, _) = source.run(&dir2, &["adopt", EMPTY, "--new-track", "Solaris"]);
    assert_eq!(text.code, 0, "{:?}", text.refusal);
    assert!(
        text.stdout.contains("Bound this repo to Album"),
        "{}",
        text.stdout
    );
    assert!(
        text.stdout.contains("adopted as session #"),
        "{}",
        text.stdout
    );
}

#[test]
fn adopt_handles_taken_session_and_refuses_multi_set_session_flag() {
    let root = tempfile::tempdir().unwrap();
    let project_dir = copy_fixture_project(root.path(), "Taken Project", &[EMPTY, ARRANGED]);

    let server = MockServer::route(|req| match (req.method.as_str(), req.path_only()) {
        ("GET", "/api/me/projects") => Reply::json(
            200,
            json!([{"id": PROJECT_ID, "name": "Album"}]).to_string(),
        ),
        ("POST", "/api/projects/42/repos") => Reply::json(201, json!({"id": REPO_ID}).to_string()),
        ("POST", "/api/dit/v1/repos/7/sets") => Reply::json(
            409,
            json!({"error": "Session 99 already belongs to another repo"}).to_string(),
        ),
        other => panic!("unexpected request {other:?}"),
    });
    let source = MockSource::new(server);
    source.run_dit(&project_dir, &["init"]);

    let (multi, _) = source.run(&project_dir, &["adopt", "--session", "99"]);
    assert_eq!(multi.code, 1);
    assert!(
        multi
            .refusal
            .as_deref()
            .unwrap_or_default()
            .contains("--session"),
        "{:?}",
        multi.refusal
    );

    let (taken, _) = source.run(&project_dir, &["adopt", EMPTY, "--session", "99", "--json"]);
    assert_eq!(taken.code, 1);
    let parsed: Value = serde_json::from_str(&taken.stdout).unwrap();
    assert_eq!(parsed["sets"][0]["status"], "taken");
    assert!(
        parsed["sets"][0]["error"]
            .as_str()
            .unwrap()
            .contains("another repo")
    );
}

#[test]
fn push_project_and_link_track_bind_and_assign_tracks_by_title() {
    let root = tempfile::tempdir().unwrap();
    let project_dir = copy_fixture_project(root.path(), "Track Link Project", &[EMPTY]);

    let tracks = Arc::new(Mutex::new(vec![json!({"id": 11, "title": "Midnight Sun"})]));
    let tracks_cb = tracks.clone();
    let patched = Arc::new(Mutex::new(Vec::<(String, Value)>::new()));
    let patched_cb = patched.clone();

    let server = MockServer::route(move |req| match (req.method.as_str(), req.path_only()) {
        ("GET", "/api/me/projects") => Reply::json(
            200,
            json!([{"id": PROJECT_ID, "name": "Album"}]).to_string(),
        ),
        ("POST", "/api/projects/42/repos") => Reply::json(201, json!({"id": REPO_ID}).to_string()),
        ("GET", "/api/dit/v1/repos/7") => Reply::json(
            200,
            json!({
                "id": REPO_ID,
                "projectId": PROJECT_ID,
                "name": "Track Link Project",
                "sets": [],
                "pushSamples": false,
                "pushSamplesForced": false,
            })
            .to_string(),
        ),
        ("POST", "/api/dit/v1/repos/7/sets") => {
            Reply::json(200, json!({"sessionId": 301}).to_string())
        }
        ("POST", "/api/dit/v1/repos/7/saves") => Reply::json(200, json!({"ok": true}).to_string()),
        ("POST", "/api/dit/v1/repos/7/objects/missing") => {
            Reply::json(200, json!({"missing": [], "claimed": []}).to_string())
        }
        ("POST", "/api/dit/v1/repos/7/commits") => {
            Reply::json(200, json!({"ok": true}).to_string())
        }
        ("GET", "/api/projects/42/tracks/summary") => {
            Reply::json(200, json!(*tracks_cb.lock().unwrap()).to_string())
        }
        ("POST", "/api/tracks") => {
            let title = req.json()["title"].as_str().unwrap().to_string();
            let id = 12;
            tracks_cb
                .lock()
                .unwrap()
                .push(json!({"id": id, "title": title}));
            Reply::json(201, json!({"id": id}).to_string())
        }
        ("PATCH", "/api/sessions/301") => {
            patched_cb
                .lock()
                .unwrap()
                .push((req.path_only().to_string(), req.json()));
            Reply::json(200, json!({"id": 301}).to_string())
        }
        other => panic!("unexpected request {other:?}"),
    });
    let source = MockSource::new(server);

    source.run_dit(&project_dir, &["init"]);
    let (commit, _) = source.run_dit(
        &project_dir,
        &["commit", "--no-push", "-m", "initial", EMPTY],
    );
    assert_eq!(commit.code, 0, "{:?}", commit.refusal);

    let pushed = source.json(&project_dir, &["push", "--project", "album"]);
    assert_eq!(pushed["bound"]["project"], "Album");
    assert_eq!(pushed["bound"]["repoId"], REPO_ID);

    let linked = source.json(&project_dir, &["link-track", "midnight sun", EMPTY]);
    assert_eq!(linked["trackId"], 11);
    assert_eq!(linked["title"], "Midnight Sun");
    assert_eq!(linked["created"], false);
    assert_eq!(patched.lock().unwrap().last().unwrap().1["trackId"], 11);

    set_tempo(&project_dir.join(EMPTY), "128");
    let (created, _) = source.run(&project_dir, &["link-track", "Brand New Song", EMPTY]);
    assert_eq!(created.code, 0, "{:?}", created.refusal);
    assert!(
        created
            .stdout
            .contains("Created and linked to track 'Brand New Song' (#12)."),
        "{}",
        created.stdout
    );
}

struct SignedOutSource {
    _dir: TempDir,
    config: PathBuf,
}

impl SignedOutSource {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("dit").join("config.toml");
        fs::create_dir_all(config.parent().unwrap()).unwrap();
        SignedOutSource { _dir: dir, config }
    }

    fn run_dit(&self, cwd: &Path, args: &[&str]) -> (dit_ipc::Done, String) {
        let run = Run {
            cwd: cwd.to_path_buf(),
            env: Env {
                author: Some("tester".to_string()),
                user: Some("tester".to_string()),
                machine: Some("studio-mac".to_string()),
            },
            argv: args.iter().map(|s| s.to_string()).collect(),
        };
        let mut stderr = Vec::new();
        let done = dit_cli::handle(run, &mut stderr, self);
        (done, String::from_utf8(stderr).unwrap())
    }

    fn run(&self, cwd: &Path, args: &[&str]) -> (dit_ipc::Done, String) {
        let run = Run {
            cwd: cwd.to_path_buf(),
            env: Env {
                author: Some("tester".to_string()),
                user: Some("tester".to_string()),
                machine: Some("studio-mac".to_string()),
            },
            argv: args.iter().map(|s| s.to_string()).collect(),
        };
        let mut stderr = Vec::new();
        let done = dit_projammr::cli::handle(run, &mut stderr, self, None, None);
        (done, String::from_utf8(stderr).unwrap())
    }
}

impl RemoteSource for SignedOutSource {
    fn config_path(&self) -> Result<PathBuf, RemoteError> {
        Ok(self.config.clone())
    }

    fn tokens(&self) -> Result<Box<dyn TokenStore>, RemoteError> {
        Err(RemoteError::NoKeyring)
    }

    fn open(&self) -> Result<Remote, RemoteError> {
        Err(RemoteError::NotSignedIn {
            host: "hub.example.com".to_string(),
        })
    }
}

#[test]
fn plain_push_routes_to_projammr_and_binds_unbound_http_repo() {
    let argv = |args: &[&str]| args.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert!(dit_projammr::cli::is_projammr_command(&argv(&["push"])));
    assert!(dit_projammr::cli::is_projammr_command(&argv(&[
        "push", EMPTY
    ])));
    assert!(dit_projammr::cli::is_projammr_command(&argv(&[
        "--json", "push"
    ])));
    assert!(dit_projammr::cli::is_projammr_command(&argv(&[
        "push",
        "--project",
        "Album"
    ])));

    let root = tempfile::tempdir().unwrap();
    let project_dir = copy_fixture_project(root.path(), "Plain Push Project", &[EMPTY]);

    let server = MockServer::route(move |req| match (req.method.as_str(), req.path_only()) {
        ("GET", "/api/me/projects") => Reply::json(
            200,
            json!([{"id": PROJECT_ID, "name": "Album"}]).to_string(),
        ),
        ("POST", "/api/projects/42/repos") => Reply::json(201, json!({"id": REPO_ID}).to_string()),
        ("GET", "/api/dit/v1/repos/7") => Reply::json(
            200,
            json!({
                "id": REPO_ID,
                "projectId": PROJECT_ID,
                "name": "Plain Push Project",
                "sets": [],
                "pushSamples": false,
                "pushSamplesForced": false,
            })
            .to_string(),
        ),
        ("POST", "/api/dit/v1/repos/7/sets") => {
            Reply::json(200, json!({"sessionId": 301}).to_string())
        }
        ("POST", "/api/dit/v1/repos/7/saves") => Reply::json(200, json!({"ok": true}).to_string()),
        ("POST", "/api/dit/v1/repos/7/objects/missing") => {
            Reply::json(200, json!({"missing": [], "claimed": []}).to_string())
        }
        ("POST", "/api/dit/v1/repos/7/commits") => {
            Reply::json(200, json!({"ok": true}).to_string())
        }
        other => panic!("unexpected request {other:?}"),
    });
    let source = MockSource::new(server);

    let (init_done, _) = source.run_dit(&project_dir, &["init"]);
    assert_eq!(init_done.code, 0, "{:?}", init_done.refusal);
    let (commit_done, _) = source.run_dit(
        &project_dir,
        &["commit", "--no-push", "-m", "initial", EMPTY],
    );
    assert_eq!(commit_done.code, 0, "{:?}", commit_done.refusal);

    let pushed = source.json(&project_dir, &["push"]);
    assert_eq!(pushed["bound"]["project"], "Album");
    assert_eq!(pushed["bound"]["repoId"], REPO_ID);
}

#[test]
fn plain_push_pushes_folder_remote_without_login_and_rejects_project_flag() {
    let root = tempfile::tempdir().unwrap();
    let project_dir = copy_fixture_project(root.path(), "Folder Push Project", &[EMPTY]);
    let remote_dir = root.path().join("backup.dit");
    let source = SignedOutSource::new();

    let (init_done, _) = source.run_dit(&project_dir, &["init"]);
    assert_eq!(init_done.code, 0, "{:?}", init_done.refusal);
    let (add_done, _) = source.run_dit(
        &project_dir,
        &["remote", "add", remote_dir.to_str().unwrap()],
    );
    assert_eq!(add_done.code, 0, "{:?}", add_done.refusal);
    let (commit_done, _) = source.run_dit(
        &project_dir,
        &["commit", "--no-push", "-m", "initial", EMPTY],
    );
    assert_eq!(commit_done.code, 0, "{:?}", commit_done.refusal);

    // Folder push succeeds via dit-projammr even when signed out of any HTTP hub.
    let (push_done, _) = source.run(&project_dir, &["push"]);
    assert_eq!(push_done.code, 0, "{:?}", push_done.refusal);
    assert!(remote_dir.join("dit-remote.toml").exists());

    // Passing `--project` on a folder-bound repo returns a clear error without requiring login.
    let (flag_done, _) = source.run(&project_dir, &["push", "--project", "Album"]);
    assert_eq!(flag_done.code, 1);
    let refusal = flag_done.refusal.as_deref().unwrap_or_default();
    assert!(refusal.contains("folder remote"), "{refusal}");
    assert!(refusal.contains("--project"), "{refusal}");
}

/// Offline `dit-projammr` binary tests (renders ledger & backfill argument validation).
mod offline_binary {
    use super::*;

    struct BinFixture {
        _root: TempDir,
        dir: PathBuf,
        home: PathBuf,
    }

    impl BinFixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let dir = copy_fixture_project(root.path(), PROJECT, &[EMPTY, ARRANGED]);
            let home = root.path().join("home");
            fs::create_dir_all(&home).unwrap();
            BinFixture {
                _root: root,
                dir,
                home,
            }
        }

        fn config_dir(&self) -> PathBuf {
            if cfg!(target_os = "macos") {
                self.home.join("Library/Application Support/dit")
            } else {
                self.home.join("dit")
            }
        }

        fn ledger_path(&self) -> PathBuf {
            self.config_dir().join("renders.json")
        }

        fn run(&self, args: &[&str]) -> Output {
            Command::new(env!("CARGO_BIN_EXE_dit-projammr"))
                .current_dir(&self.dir)
                .args(args)
                .env("HOME", &self.home)
                .env("XDG_CONFIG_HOME", &self.home)
                .env("DIT_HOME", &self.home)
                .env("DIT_CONFIG_DIR", self.config_dir())
                .output()
                .unwrap()
        }

        fn propose(
            &self,
            name: &str,
            files: &[(&str, usize)],
            state: ProposalState,
            session: Option<i64>,
        ) -> u64 {
            let folder = self.dir.join("Bounces");
            fs::create_dir_all(&folder).unwrap();
            let found: Vec<ProposalFile> = files
                .iter()
                .map(|(file, size)| {
                    let path = folder.join(file);
                    let bytes: Vec<u8> = (0..*size).map(|at| (at * 31 % 251) as u8).collect();
                    fs::write(&path, bytes).unwrap();
                    ProposalFile {
                        path,
                        size: *size as u64,
                        mtime_ms: 0,
                        fingerprint: None,
                    }
                })
                .collect();
            Ledger::update(&self.ledger_path(), |ledger| {
                let id = ledger.propose(name, found, 0);
                let proposal = ledger.by_id_mut(id).unwrap();
                proposal.state = state;
                proposal.session_id = session;
                id
            })
            .unwrap()
        }
    }

    const STALE: &str = "The dit app isn't running; this list may be out of date.";

    #[test]
    fn renders_list_reject_and_offline_queueing_work_via_binary() {
        let fixture = BinFixture::new();
        let id = fixture.propose(
            "Canopy v3",
            &[("Canopy v3.wav", 4096), ("Canopy v3.mp3", 1024)],
            ProposalState::Proposed,
            None,
        );

        let listed = fixture.run(&["renders"]);
        assert!(listed.status.success());
        assert_eq!(
            String::from_utf8_lossy(&listed.stdout).trim_end(),
            format!("1 proposed Canopy v3 (2 files, 5.0 KB)\n{STALE}")
        );

        let accepted = fixture.run(&["renders", "accept", &id.to_string(), "--set", "5"]);
        assert!(!accepted.status.success());
        assert!(String::from_utf8_lossy(&accepted.stderr).contains("stays queued"));

        let id2 = fixture.propose(
            "Scratch",
            &[("Scratch.wav", 1024)],
            ProposalState::Proposed,
            Some(5),
        );
        let rejected = fixture.run(&["renders", "reject", &id2.to_string(), "--never-here"]);
        assert!(rejected.status.success());
        let ledger = Ledger::load(&fixture.ledger_path()).unwrap();
        assert_eq!(ledger.by_id(id2).unwrap().state, ProposalState::Rejected);
        assert!(
            ledger.is_rejected(&fingerprint(&fixture.dir.join("Bounces/Scratch.wav")).unwrap())
        );
    }

    #[test]
    fn backfill_rejects_mixed_folders_and_roots_and_unsigned_in_import() {
        let fixture = BinFixture::new();
        let root = fixture.dir.parent().unwrap().to_str().unwrap();

        let mixed = fixture.run(&["backfill", "--in", root, "Some Project"]);
        assert!(!mixed.status.success());

        let unsigned = fixture.run(&["backfill", "."]);
        assert_eq!(unsigned.status.code(), Some(1));
        assert!(unsigned.stdout.is_empty());
        assert!(!fixture.dir.join(".dit").exists());
    }
}
