//! Projammr-specific hub API endpoints on top of `dit_core::remote::Remote`.

use serde::de::IgnoredAny;
use serde::{Deserialize, Deserializer, Serialize};

use dit_core::CommitKind;
use dit_core::remote::{HUB_PREFIX, Remote, RemoteError, encode_uri_component};

fn deserialize_flexible_timestamp<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Value {
        Str(String),
        Int(i64),
        Null,
    }
    match Value::deserialize(deserializer)? {
        Value::Str(s) => Ok(s),
        Value::Int(ms) => Ok(ms.to_string()),
        Value::Null => Ok(String::new()),
    }
}

/// A project the signed-in user belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Project {
    pub id: i64,
    pub name: String,
}

/// The projects the signed-in user belongs to (`GET /me/projects`).
pub fn projects(remote: &Remote) -> Result<Vec<Project>, RemoteError> {
    remote.get("/me/projects")
}

/// One commit row returned by `GET /sessions/:id/commits`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubSessionCommit {
    pub id: i64,
    pub hash: String,
    #[serde(default)]
    pub parent_hash: Option<String>,
    #[serde(default)]
    pub merge_parent_hash: Option<String>,
    #[serde(default)]
    pub save_hash: Option<String>,
    pub branch: String,
    pub message: String,
    pub kind: CommitKind,
    #[serde(default, deserialize_with = "deserialize_flexible_timestamp")]
    pub committed_at: String,
    #[serde(default, alias = "authorName")]
    pub author: Option<String>,
    #[serde(default)]
    pub machine_name: Option<String>,
}

/// Lists commits of a session (`GET /sessions/:id/commits`), optionally filtered to `branch`,
/// paginated before `before` (commit id cursor), and capped at `limit`.
pub fn list_session_commits(
    remote: &Remote,
    session_id: i64,
    branch: Option<&str>,
    before: Option<i64>,
    limit: Option<usize>,
) -> Result<Vec<HubSessionCommit>, RemoteError> {
    let mut params = Vec::new();
    if let Some(limit) = limit {
        params.push(format!("limit={limit}"));
    }
    if let Some(branch) = branch {
        params.push(format!("branch={}", encode_uri_component(branch)));
    }
    if let Some(before) = before {
        params.push(format!("before={before}"));
    }
    let path = if params.is_empty() {
        format!("/sessions/{session_id}/commits")
    } else {
        format!("/sessions/{session_id}/commits?{}", params.join("&"))
    };
    remote.get(&path)
}

/// A track summary as returned by `GET /projects/:id/tracks/summary`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubTrack {
    pub id: i64,
    pub title: String,
    #[serde(default)]
    pub archived_at: Option<String>,
}

/// Outcome of linking a session to a track by title.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedTrack {
    pub session_id: i64,
    pub track_id: i64,
    pub title: String,
    /// `true` when a new track was created on the hub; `false` when an existing
    /// track in the project matched by title.
    pub created: bool,
}

/// Lists non-archived track summaries in `project_id` (`GET /projects/:id/tracks/summary`).
pub fn project_tracks(remote: &Remote, project_id: i64) -> Result<Vec<HubTrack>, RemoteError> {
    let tracks: Vec<HubTrack> = remote.get(&format!("/projects/{project_id}/tracks/summary"))?;
    Ok(tracks
        .into_iter()
        .filter(|track| track.archived_at.is_none())
        .collect())
}

/// Links `session_id` to `track_id` (`PATCH /sessions/:id { trackId }`).
pub fn assign_session_track(
    remote: &Remote,
    session_id: i64,
    track_id: i64,
) -> Result<(), RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body {
        track_id: i64,
    }
    remote.patch::<IgnoredAny>(&format!("/sessions/{session_id}"), &Body { track_id })?;
    Ok(())
}

/// Resolves a track in `project_id` by `title` (exact match first, then case-insensitive),
/// creating it via `POST /tracks` when absent, and links `session_id` to it via
/// `PATCH /sessions/:id`.
pub fn assign_track_by_title(
    remote: &Remote,
    project_id: i64,
    session_id: i64,
    title: &str,
) -> Result<AssignedTrack, RemoteError> {
    let trimmed = title.trim();
    let tracks = project_tracks(remote, project_id)?;
    let folded = trimmed.to_lowercase();
    let matched = tracks
        .iter()
        .find(|t| t.title == trimmed)
        .or_else(|| tracks.iter().find(|t| t.title.to_lowercase() == folded));
    let (track_id, final_title, created) = match matched {
        Some(track) => (track.id, track.title.clone(), false),
        None => {
            let id = create_track(remote, project_id, trimmed)?;
            (id, trimmed.to_string(), true)
        }
    };
    assign_session_track(remote, session_id, track_id)?;
    Ok(AssignedTrack {
        session_id,
        track_id,
        title: final_title,
        created,
    })
}

/// Makes a track titled `title` in the project and returns its id (`POST /tracks`).
pub fn create_track(remote: &Remote, project_id: i64, title: &str) -> Result<i64, RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body<'a> {
        project_id: i64,
        title: &'a str,
    }
    #[derive(Deserialize)]
    struct Created {
        id: i64,
    }
    let created: Created = remote.post("/tracks", &Body { project_id, title })?;
    Ok(created.id)
}

/// The id of the project's repo named `name`, created when there is none (`POST /projects/:id/repos`).
pub fn create_repo(
    remote: &Remote,
    project_id: i64,
    name: &str,
    local_path: Option<&str>,
) -> Result<i64, RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body<'a> {
        name: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        local_path: Option<&'a str>,
    }
    #[derive(Deserialize)]
    struct Created {
        id: i64,
    }
    let created: Created = remote.post(
        &format!("/projects/{project_id}/repos"),
        &Body { name, local_path },
    )?;
    Ok(created.id)
}

/// Adopts a set into `repo_id` on the hub, optionally binding it to `session_id` or `track_id`.
#[allow(clippy::too_many_arguments)]
pub fn adopt_set_into(
    remote: &Remote,
    repo_id: i64,
    set_id: &str,
    file_name: &str,
    session_id: Option<i64>,
    track_id: Option<i64>,
    quiet: bool,
    local_path: Option<&str>,
    local_filepath: Option<&str>,
) -> Result<i64, RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body<'a> {
        dit_set_id: &'a str,
        file_name: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        session_id: Option<i64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        track_id: Option<i64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        local_path: Option<&'a str>,
        #[serde(skip_serializing_if = "Option::is_none")]
        local_filepath: Option<&'a str>,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        quiet: bool,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Adopted {
        session_id: i64,
    }
    let adopted: Adopted = remote.post(
        &format!("{HUB_PREFIX}/repos/{repo_id}/sets"),
        &Body {
            dit_set_id: set_id,
            file_name,
            session_id,
            track_id,
            local_path,
            local_filepath,
            quiet,
        },
    )?;
    Ok(adopted.session_id)
}
