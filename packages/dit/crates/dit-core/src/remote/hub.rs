//! The hub's repo endpoints as typed calls: the bodies a push sends and the answers it reads.

use serde::de::IgnoredAny;
use serde::{Deserialize, Deserializer, Serialize};

use super::{Remote, RemoteError, upload_timeout};
use crate::meta::{SampleRef, SetMeta};
use crate::repo::{CommitKind, PushSamples, Save, Segment, Source};
use crate::store::ObjectId;

/// The most hashes one `objects/missing` request may ask about.
const MISSING_CHUNK: usize = 10_000;

/// Deserializes a JSON timestamp that may arrive as an ISO-8601 string or as
/// integer epoch milliseconds (used in some fixtures).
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

/// Percent-encodes a URL path segment or query parameter value (RFC 3986
/// unreserved characters stay literal).
pub(super) fn encode_uri_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        let unreserved = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~');
        if unreserved {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// A project the signed-in user belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Project {
    pub id: i64,
    pub name: String,
}

/// The projects the signed-in user belongs to.
pub fn projects(remote: &Remote) -> Result<Vec<Project>, RemoteError> {
    remote.get("/me/projects")
}

/// A branch tip summary returned inside `GET /repos/:id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubBranchTip {
    pub commit_id: i64,
    pub message: String,
    #[serde(default, deserialize_with = "deserialize_flexible_timestamp")]
    pub committed_at: String,
}

/// One active branch of a set returned inside `GET /repos/:id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubRepoBranch {
    pub name: String,
    #[serde(default)]
    pub head_commit_hash: Option<String>,
    #[serde(default)]
    pub save_hash: Option<String>,
    #[serde(default)]
    pub tip: Option<HubBranchTip>,
}

/// A set a hub repo has adopted, and the session that holds it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdoptedSet {
    pub dit_set_id: String,
    pub session_id: i64,
    #[serde(default)]
    pub session_name: String,
    #[serde(default)]
    pub relative_path: Option<String>,
    #[serde(default)]
    pub current_branch: Option<String>,
    #[serde(default)]
    pub branches: Vec<HubRepoBranch>,
}

impl AdoptedSet {
    /// Repo-relative main set path, falling back to `<sessionName>.<default_ext>`
    /// when `relativePath` is absent or empty.
    pub fn effective_relative_path(&self, default_ext: &str) -> String {
        match self.relative_path.as_deref().map(str::trim) {
            Some(path) if !path.is_empty() => path.replace('\\', "/"),
            _ => format!("{}.{default_ext}", self.session_name),
        }
    }
}

/// A hub repo with the sets it has adopted and whether it takes sample objects.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoWithSets {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub project_id: i64,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub daw: Option<String>,
    pub sets: Vec<AdoptedSet>,
    pub push_samples: bool,
    pub push_samples_forced: bool,
}

impl RepoWithSets {
    pub fn push_samples(&self) -> PushSamples {
        PushSamples {
            enabled: self.push_samples,
            forced: self.push_samples_forced,
        }
    }
}

/// Answer of `PATCH /repos/:id/sets/:setId/branches/:branch`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubRenamedBranch {
    pub id: i64,
    pub name: String,
    #[serde(default)]
    pub head_commit_hash: Option<String>,
}

/// Answer of `POST /repos/:id/sets/:setId/rename`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubRenamedSet {
    pub session_id: i64,
    pub dit_set_id: String,
    pub name: String,
    #[serde(default)]
    pub local_filepath: Option<String>,
}

/// A commit record as returned by `GET /commits/:id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubCommitRecord {
    pub id: i64,
    pub hash: String,
    #[serde(default)]
    pub parent_hash: Option<String>,
    #[serde(default)]
    pub merge_parent_hash: Option<String>,
    #[serde(default)]
    pub save_hash: Option<String>,
    pub message: String,
    pub kind: CommitKind,
    #[serde(default, deserialize_with = "deserialize_flexible_timestamp")]
    pub committed_at: String,
    pub branch: String,
    #[serde(default)]
    pub dit_set_id: Option<String>,
    pub repo_id: i64,
    #[serde(default)]
    pub repo_name: String,
    #[serde(default)]
    pub project_id: i64,
    pub session_id: i64,
    #[serde(default)]
    pub session_name: String,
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

/// Sets the hub repo `id`'s push-samples switch; the answer is the repo as `repo` reads it. A viewer, or an instance
/// that will not show the repo, is refused.
pub(super) fn set_push_samples(
    remote: &Remote,
    id: i64,
    on: bool,
) -> Result<RepoWithSets, RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body {
        push_samples: bool,
    }
    remote.patch(&format!("/repos/{id}"), &Body { push_samples: on })
}

/// Asks for the hub repo `id` and the sets it has adopted (`GET /repos/:id`);
/// an instance that does not hold it, or will not show it to the signed-in
/// user, refuses.
pub fn repo(remote: &Remote, id: i64) -> Result<RepoWithSets, RemoteError> {
    remote.get(&format!("/repos/{id}"))
}

/// Fetches a commit record by id (`GET /commits/:id`).
pub fn get_commit(remote: &Remote, commit_id: i64) -> Result<HubCommitRecord, RemoteError> {
    remote.get(&format!("/commits/{commit_id}"))
}

/// Lists commits of a session (`GET /sessions/:id/commits`), optionally
/// filtered to `branch`, paginated before `before` (commit id cursor), and
/// capped at `limit`.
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

/// Renames an active branch on the hub (`PATCH /repos/:id/sets/:setId/branches/:branch`).
pub fn rename_branch(
    remote: &Remote,
    repo_id: i64,
    set_id: &str,
    branch: &str,
    new_name: &str,
) -> Result<HubRenamedBranch, RemoteError> {
    #[derive(Serialize)]
    struct Body<'a> {
        name: &'a str,
    }
    remote.patch(
        &format!(
            "/repos/{repo_id}/sets/{}/branches/{}",
            encode_uri_component(set_id),
            encode_uri_component(branch),
        ),
        &Body { name: new_name },
    )
}

/// Soft-deletes a branch on the hub (`DELETE /repos/:id/sets/:setId/branches/:branch`).
pub fn delete_branch(
    remote: &Remote,
    repo_id: i64,
    set_id: &str,
    branch: &str,
) -> Result<(), RemoteError> {
    remote.delete_ok(&format!(
        "/repos/{repo_id}/sets/{}/branches/{}",
        encode_uri_component(set_id),
        encode_uri_component(branch),
    ))
}

/// Renames a set on the hub (`POST /repos/:id/sets/:setId/rename`), keeping its
/// session, `ditSetId`, lineage and track link intact.
pub fn rename_set(
    remote: &Remote,
    repo_id: i64,
    set_id: &str,
    new_file_name: &str,
    local_filepath: Option<&str>,
) -> Result<HubRenamedSet, RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body<'a> {
        new_file_name: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        local_filepath: Option<&'a str>,
    }
    remote.post(
        &format!(
            "/repos/{repo_id}/sets/{}/rename",
            encode_uri_component(set_id),
        ),
        &Body {
            new_file_name,
            local_filepath,
        },
    )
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

/// Resolves a track in `project_id` by `title` (exact match first, then
/// case-insensitive), creating it via `POST /tracks` when absent, and links
/// `session_id` to it via `PATCH /sessions/:id`.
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

/// Makes a track titled `title` in the project and returns its id, as the app's track proposal does.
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

/// The id of the project's repo named `name`, created when there is none.
pub(super) fn create_repo(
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

/// The most bytes one upload may carry on this instance.
pub(super) fn upload_limit(remote: &Remote) -> Result<usize, RemoteError> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Limits {
        max_bytes: usize,
    }
    Ok(remote.get::<Limits>("/uploads/limits")?.max_bytes)
}

/// What a pack upload did: objects the repo now holds that it did not, and objects it already held.
#[derive(Debug, Clone, Copy, Default, Deserialize)]
pub(super) struct Stored {
    pub(super) stored: usize,
    pub(super) known: usize,
}

/// The answer of `objects/missing`.
#[derive(Debug, Default, Deserialize)]
pub(super) struct Held {
    /// Not held: to upload.
    pub(super) missing: Vec<ObjectId>,
    /// Held by a repo of a project the caller is a member of, and now linked to this repo without an upload.
    #[serde(default)]
    pub(super) claimed: Vec<ObjectId>,
}

/// One commit as `POST /repos/:id/commits` takes it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CommitItem {
    pub(super) hash: ObjectId,
    pub(super) save_hash: ObjectId,
    pub(super) parent_hash: Option<ObjectId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) merge_parent_hash: Option<ObjectId>,
    pub(super) message: String,
    pub(super) kind: CommitKind,
    pub(super) committed_at: i64,
    pub(super) machine_name: String,
    pub(super) saves: Vec<CommitSave>,
    /// The leaf ids of the commit's own save's samples, listed once; the hub says how many of them it holds.
    pub(super) sample_objects: Vec<ObjectId>,
    /// The commit's own Save and its Commit object, which the hub links to the repo once it holds them: what lets a
    /// restore rebuild the commit's lineage from the hub. Empty in a commit sent before they were uploaded.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(super) lineage_objects: Vec<ObjectId>,
}

/// A save a commit covers, with the objects it rebuilds from.
#[derive(Debug, Clone, Serialize)]
pub(super) struct CommitSave {
    pub(super) hash: ObjectId,
    pub(super) objects: Vec<ObjectId>,
}

/// One save as `POST /repos/:id/saves` takes it: its ids and metadata, never its content. A save that holds its file
/// whole (`raw`) has no `xmlHash`, `tree`, `side` or `meta`, and `raw` names the leaf that holds the file; every
/// other save omits `raw`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveItem<'a> {
    hash: &'a ObjectId,
    xml_hash: Option<&'a str>,
    tree: Option<&'a ObjectId>,
    side: Option<&'a ObjectId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    raw: Option<&'a ObjectId>,
    file_updated_at: i64,
    machine_name: &'a str,
    meta: Option<&'a SetMeta>,
    view_only: bool,
    unreadable: bool,
    samples: &'a [SampleRef],
}

impl<'a> SaveItem<'a> {
    fn new(id: &'a ObjectId, save: &'a Save) -> Self {
        SaveItem {
            hash: id,
            xml_hash: save.xml_hash.as_deref(),
            tree: save.tree.as_ref(),
            side: save.side.as_ref(),
            raw: save.raw.as_ref(),
            file_updated_at: save.file_updated_at,
            machine_name: &save.machine,
            meta: save.meta.as_ref(),
            view_only: save.view_only,
            unreadable: save.unreadable,
            samples: &save.samples,
        }
    }
}

/// A repo on the hub.
pub(super) struct HubRepo<'a> {
    pub(super) remote: &'a Remote,
    pub(super) id: i64,
}

impl HubRepo<'_> {
    /// Adopts a set into the repo and returns the hub session that holds it; a set already adopted answers with its
    /// session.
    pub(super) fn adopt_set(
        &self,
        set_id: &str,
        file_name: &str,
        local_path: Option<&str>,
        local_filepath: Option<&str>,
    ) -> Result<i64, RemoteError> {
        self.adopt_set_into(
            set_id,
            file_name,
            None,
            None,
            false,
            local_path,
            local_filepath,
        )
    }

    /// Like [`HubRepo::adopt_set`], into the session `session_id` names, or onto the track `track_id` names, when
    /// either is given. A session a repo holds already is a 409. `quiet` has the hub log no activity.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn adopt_set_into(
        &self,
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
        let adopted: Adopted = self.remote.post(
            &self.path("sets"),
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

    /// Records saves of a branch, by hash; a save the hub already has is updated in place.
    pub(super) fn push_saves(
        &self,
        set_id: &str,
        branch: &str,
        saves: &[(ObjectId, Save)],
        local_path: Option<&str>,
        local_filepath: Option<&str>,
    ) -> Result<(), RemoteError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Body<'a> {
            dit_set_id: &'a str,
            branch: &'a str,
            saves: Vec<SaveItem<'a>>,
            #[serde(skip_serializing_if = "Option::is_none")]
            local_path: Option<&'a str>,
            #[serde(skip_serializing_if = "Option::is_none")]
            local_filepath: Option<&'a str>,
        }
        let saves = saves
            .iter()
            .map(|(id, save)| SaveItem::new(id, save))
            .collect();
        self.remote.post::<IgnoredAny>(
            &self.path("saves"),
            &Body {
                dit_set_id: set_id,
                branch,
                saves,
                local_path,
                local_filepath,
            },
        )?;
        Ok(())
    }

    /// Which of `ids` the repo does not hold and which the hub linked to it without an upload, asked in chunks the
    /// hub accepts.
    pub(super) fn missing(&self, ids: &[ObjectId]) -> Result<Held, RemoteError> {
        #[derive(Serialize)]
        struct Body<'a> {
            hashes: &'a [ObjectId],
        }
        let mut held = Held::default();
        for hashes in ids.chunks(MISSING_CHUNK) {
            let answer: Held = self
                .remote
                .post(&self.path("objects/missing"), &Body { hashes })?;
            held.missing.extend(answer.missing);
            held.claimed.extend(answer.claimed);
        }
        Ok(held)
    }

    /// Uploads one pack.
    pub(super) fn push_pack(&self, pack: &[u8]) -> Result<Stored, RemoteError> {
        self.remote
            .post_bytes(&self.path("objects"), pack, upload_timeout(pack.len()))
    }

    /// Records the spans this machine had a branch's set open, by their start: a span the hub has is extended in
    /// place.
    pub(super) fn push_segments(
        &self,
        set_id: &str,
        branch: &str,
        machine: &str,
        segments: &[Segment],
    ) -> Result<(), RemoteError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Body<'a> {
            dit_set_id: &'a str,
            segments: Vec<Item<'a>>,
        }
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Item<'a> {
            branch: &'a str,
            machine_name: &'a str,
            started_at: i64,
            ended_at: i64,
            source: Source,
        }
        let segments = segments
            .iter()
            .map(|segment| Item {
                branch,
                machine_name: machine,
                started_at: segment.start,
                ended_at: segment.end,
                source: segment.source,
            })
            .collect();
        self.remote.post::<IgnoredAny>(
            &self.path("segments"),
            &Body {
                dit_set_id: set_id,
                segments,
            },
        )?;
        Ok(())
    }

    /// Records commits of a branch, oldest first.
    pub(super) fn push_commits(
        &self,
        set_id: &str,
        branch: &str,
        commits: &[CommitItem],
    ) -> Result<(), RemoteError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Body<'a> {
            dit_set_id: &'a str,
            branch: &'a str,
            commits: &'a [CommitItem],
        }
        self.remote.post::<IgnoredAny>(
            &self.path("commits"),
            &Body {
                dit_set_id: set_id,
                branch,
                commits,
            },
        )?;
        Ok(())
    }

    fn path(&self, rest: &str) -> String {
        format!("/repos/{}/{rest}", self.id)
    }
}
