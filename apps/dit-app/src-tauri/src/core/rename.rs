//! Accepting or declining a detected set rename proposal.
//!
//! - Accept: re-points the tracked set in `.dit/sets.toml` (`Repo::rename_set`) keeping its `set_id` and full
//!   lineage, syncs the rename to the hub (`dit_core::remote::rename_set`), and tells the daemon `Input::AcceptRename`.
//! - Decline: tells the daemon `Input::DeclineRename` (recording the new file as a fresh set) and marks the vanished
//!   hub session `missingAt` via `PATCH /sessions/:id`.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use dit_cli::RemoteSource;
use dit_core::remote::Remote;
use dit_core::{Registry, Repo};
use dit_daemon::event::Input;
use dit_daemon::queue::Phase;
use serde_json::{Value, json};

use super::Core;

/// Formats epoch milliseconds as an ISO-8601 UTC string (`YYYY-MM-DDTHH:MM:SS.mmmZ`).
///
/// Civil date conversion from days since 1970-01-01 follows Howard Hinnant's algorithm:
/// https://howardhinnant.github.io/date_algorithms.html#civil_from_days
pub fn format_utc_iso_ms(ms: i64) -> String {
    let secs = ms.div_euclid(1_000);
    let millis = ms.rem_euclid(1_000);
    let days = secs.div_euclid(86_400);
    let sec_of_day = secs.rem_euclid(86_400);
    let hour = sec_of_day / 3_600;
    let minute = (sec_of_day % 3_600) / 60;
    let second = sec_of_day % 60;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(m <= 2);

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Executes the local `Repo::rename_set` and best-effort hub `POST /dit/v1/repos/:id/sets/:setId/rename` for an accepted
/// rename proposal. Returns an optional notice when local rename succeeded but the hub couldn't be updated.
pub fn accept_rename_work(
    registry: &Registry,
    remote: Option<&Remote>,
    repo: &Path,
    old_set_id: &str,
    new_file: &Path,
) -> Result<Option<String>, String> {
    let opened = Repo::open(repo, registry).map_err(|e| e.to_string())?;
    let renamed = opened
        .rename_set(old_set_id, new_file, false)
        .map_err(|e| e.to_string())?;
    if new_file.exists() {
        let _ = opened.record_save(new_file);
    }
    let Some(remote) = remote else {
        return Ok(None);
    };
    let Ok(Some(binding)) = opened.remote_binding() else {
        return Ok(None);
    };
    if binding.instance != remote.client().instance().url() {
        return Ok(None);
    }
    if !matches!(opened.pushed_to(old_set_id, &binding), Ok(Some(_))) {
        return Ok(None);
    }
    let new_file_name = Path::new(&renamed.new_rel)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| renamed.new_rel.clone());
    let local_filepath = opened.root().join(&renamed.new_rel).display().to_string();
    match dit_core::remote::rename_set(
        remote,
        binding.repo,
        old_set_id,
        &new_file_name,
        Some(&local_filepath),
    ) {
        Ok(_) => Ok(None),
        Err(error) => Ok(Some(format!(
            "Renamed locally. Couldn't update the hub: {error}"
        ))),
    }
}

/// Marks the vanished set's hub session `missingAt` via `PATCH /sessions/:id` when the repo is bound and pushed on the
/// signed-in instance. Returns an optional notice if the hub call fails.
pub fn mark_session_missing_work(
    registry: &Registry,
    remote: Option<&Remote>,
    repo: &Path,
    old_set_id: &str,
    at_ms: i64,
) -> Option<String> {
    let remote = remote?;
    let opened = Repo::open(repo, registry).ok()?;
    let binding = opened.remote_binding().ok()??;
    if binding.instance != remote.client().instance().url() {
        return None;
    }
    let pushed = opened.pushed_to(old_set_id, &binding).ok()??;
    let missing_at = format_utc_iso_ms(at_ms);
    match remote.patch::<Value>(
        &format!("/sessions/{}", pushed.session_id),
        &json!({ "missingAt": missing_at }),
    ) {
        Ok(_) => None,
        Err(error) => Some(format!(
            "Tracked as a new set. Couldn't mark the old session missing on the hub: {error}"
        )),
    }
}

impl Core {
    /// Confirms a detected set rename: preserves local & hub lineage and clears the proposal in the daemon.
    pub fn accept_rename(
        self: &Arc<Self>,
        repo: &str,
        old_set_id: &str,
        new_file: &str,
    ) -> Result<(), String> {
        let repo_path = PathBuf::from(repo);
        let new_file_path = PathBuf::from(new_file);
        let remote = self.remote.open().ok();
        let notice = accept_rename_work(
            &self.registry,
            remote.as_ref(),
            &repo_path,
            old_set_id,
            &new_file_path,
        )?;
        let daemon_repo = repo_path.clone();
        let daemon_set_id = old_set_id.to_string();
        let daemon_new_file = new_file_path.clone();
        let _ = self.tell(move |running| {
            running.send(Input::AcceptRename {
                repo: daemon_repo.clone(),
                old_set_id: daemon_set_id,
                new_file: daemon_new_file,
            });
            running.push(&daemon_repo, Phase::Saves);
        });
        self.with_reducer(|reducer| {
            reducer.clear_rename_proposal(&repo_path, old_set_id, &new_file_path);
            if let Some(notice) = notice {
                reducer.notice(notice);
            }
        });
        self.refresh();
        self.learn_set();
        Ok(())
    }

    /// Declines a detected set rename: records the new file as a fresh set in the daemon and marks the old hub session
    /// `missingAt`.
    pub fn decline_rename(
        self: &Arc<Self>,
        repo: &str,
        old_set_id: &str,
        new_file: &str,
    ) -> Result<(), String> {
        let repo_path = PathBuf::from(repo);
        let new_file_path = PathBuf::from(new_file);
        let daemon_repo = repo_path.clone();
        let daemon_set_id = old_set_id.to_string();
        let daemon_new_file = new_file_path.clone();
        self.tell(move |running| {
            running.send(Input::DeclineRename {
                repo: daemon_repo.clone(),
                old_set_id: daemon_set_id,
                new_file: daemon_new_file,
            });
            running.push(&daemon_repo, Phase::Saves);
        })?;
        let remote = self.remote.open().ok();
        let notice = mark_session_missing_work(
            &self.registry,
            remote.as_ref(),
            &repo_path,
            old_set_id,
            now_epoch_ms(),
        );
        self.with_reducer(|reducer| {
            reducer.clear_rename_proposal(&repo_path, old_set_id, &new_file_path);
            if let Some(notice) = notice {
                reducer.notice(notice);
            }
        });
        self.refresh();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use dit_core::RemoteBinding;
    use dit_core::remote::test_support::{MockServer, remote_to};
    use dit_core::repo::PushedSet;

    use super::*;

    const FIXTURES: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../packages/dit/crates/dit-daw-ableton/fixtures/Contract Fixtures Project"
    );

    #[test]
    fn utc_iso_formatter_matches_rfc3339_timestamps() {
        assert_eq!(format_utc_iso_ms(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            format_utc_iso_ms(1_760_000_000_123),
            "2025-10-09T08:53:20.123Z"
        );
        assert_eq!(
            format_utc_iso_ms(1_709_208_000_000),
            "2024-02-29T12:00:00.000Z"
        );
    }

    fn bound_pushed_repo(
        dir: &Path,
        instance: &str,
        repo_id: i64,
        session_id: i64,
    ) -> (Registry, PathBuf, String, PathBuf) {
        let registry = dit_daws::registry();
        let folder = dir.join("Song Project");
        fs::create_dir(&folder).unwrap();
        let old_file = folder.join("Song v1.als");
        fs::copy(Path::new(FIXTURES).join("Empty Set.als"), &old_file).unwrap();
        let repo = Repo::init(&folder, registry.all()[0]).unwrap();
        repo.record_save(&old_file).unwrap();
        let set_id = repo.sets().unwrap().into_keys().next().unwrap();
        repo.bind_remote(&RemoteBinding {
            instance: instance.to_string(),
            repo: repo_id,
        })
        .unwrap();
        repo.write_pushed(
            &set_id,
            &PushedSet {
                instance: instance.to_string(),
                repo_id,
                session_id,
                branches: Default::default(),
            },
        )
        .unwrap();
        // Simulate rename on disk: old file gone, new file present.
        let new_file = repo.root().join("Song v2.als");
        fs::rename(repo.root().join("Song v1.als"), &new_file).unwrap();
        (registry, repo.root().to_path_buf(), set_id, new_file)
    }

    #[test]
    fn accept_rename_updates_local_repo_and_calls_hub_rename_set() {
        let server = MockServer::start(vec![(
            200,
            json!({
                "sessionId": 812,
                "ditSetId": "placeholder",
                "name": "Song v2",
                "localFilepath": "/tmp/Song v2.als"
            })
            .to_string(),
        )]);
        let remote = remote_to(&server);
        let dir = tempfile::tempdir().unwrap();
        let (registry, root, set_id, new_file) = bound_pushed_repo(dir.path(), &server.url, 7, 812);

        let notice = accept_rename_work(&registry, Some(&remote), &root, &set_id, &new_file)
            .expect("accept succeeds");
        assert_eq!(notice, None);

        // Local sets.toml now maps the same set_id to Song v2.als.
        let repo = Repo::open(&root, &registry).unwrap();
        assert_eq!(
            repo.sets().unwrap().get(&set_id).map(String::as_str),
            Some("Song v2.als")
        );

        // Hub received POST /api/dit/v1/repos/7/sets/<set_id>/rename with newFileName + localFilepath.
        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].method, "POST");
        assert_eq!(
            requests[0].path,
            format!("/api/dit/v1/repos/7/sets/{set_id}/rename")
        );
        let body = requests[0].json();
        assert_eq!(body["newFileName"], "Song v2.als");
        assert_eq!(body["localFilepath"], new_file.display().to_string());
    }

    #[test]
    fn decline_rename_patches_old_session_missing_at() {
        let server = MockServer::start(vec![(200, json!({ "id": 812 }).to_string())]);
        let remote = remote_to(&server);
        let dir = tempfile::tempdir().unwrap();
        let (registry, root, set_id, _new_file) =
            bound_pushed_repo(dir.path(), &server.url, 7, 812);

        let notice =
            mark_session_missing_work(&registry, Some(&remote), &root, &set_id, 1_760_000_000_000);
        assert_eq!(notice, None);

        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].method, "PATCH");
        assert_eq!(requests[0].path, "/api/sessions/812");
        let body = requests[0].json();
        assert_eq!(body["missingAt"], "2025-10-09T08:53:20.000Z");
    }
}
