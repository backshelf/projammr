//! The hub side of a render: the instance's upload limits, the lookup of a file already uploaded, the upload of one,
//! and the acceptance of an uploaded file as a version of a session's track.
//!
//! The steps are separate so the caller can persist between them and resume after a crash: [`lookup`] by the file's
//! fingerprint, then [`upload`] when the hub does not hold it, then write the asset id down, then [`accept`]. Every
//! step is safe to repeat: a lookup hit skips the upload, and the hub converges a repeated accept on the same rows.

use std::path::Path;
use std::sync::atomic::AtomicBool;

use dit_core::remote::multipart::{MultipartError, upload_file, upload_file_cancellable};
use dit_core::remote::{Remote, RemoteError};
use serde::{Deserialize, Serialize};

/// The status of the hub's answer to an accept of a session that has no track.
const CONFLICT: u16 = 409;

/// The `code` the hub gives a 409 when the session has no track to render into.
const NO_TRACK_CODE: &str = "session_has_no_track";

/// Normalizes an audio extension reported by the hub (which sends dotted extensions like `".wav"`)
/// or local callers (`"wav"`, `".MP3"`) into lowercase dotless form (`"wav"`, `"mp3"`).
pub fn normalize_audio_ext(raw: &str) -> String {
    raw.trim().trim_start_matches('.').to_ascii_lowercase()
}

fn deserialize_audio_types<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw = Vec::<String>::deserialize(deserializer)?;
    Ok(raw
        .into_iter()
        .map(|ext| normalize_audio_ext(&ext))
        .filter(|ext| !ext.is_empty())
        .collect())
}

/// What the instance accepts as an upload.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    /// The largest file one upload may carry, in bytes.
    pub max_bytes: u64,
    /// The audio extensions the instance takes, normalized to lowercase without a leading dot.
    #[serde(deserialize_with = "deserialize_audio_types")]
    pub audio_types: Vec<String>,
    /// The instance pushes samples for every repo, so a repo made now does too. An instance that does not say
    /// does not.
    #[serde(default)]
    pub push_samples_everywhere: bool,
}

impl Limits {
    /// Whether `path`'s extension is accepted by this instance's configured `audio_types`.
    /// Returns `true` when the hub returned an empty allowlist (no restriction reported).
    pub fn allows_audio_path(&self, path: &Path) -> bool {
        if self.audio_types.is_empty() {
            return true;
        }
        let Some(ext) = path.extension().and_then(|ext| ext.to_str()) else {
            return false;
        };
        let normalized = normalize_audio_ext(ext);
        self.audio_types
            .iter()
            .any(|allowed| allowed == &normalized)
    }
}

/// Reads the instance's upload limits.
pub fn limits(remote: &Remote) -> Result<Limits, RemoteError> {
    remote.get("/uploads/limits")
}

/// An asset the hub holds for a fingerprint, as `POST /assets/lookup` answers it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Match {
    fingerprint: String,
    asset_id: i64,
}

/// The id of the asset of `project_id` the hub already holds for `fingerprint`, or `None` when it holds none: the
/// file then needs [`upload`].
pub fn lookup(
    remote: &Remote,
    project_id: i64,
    fingerprint: &str,
) -> Result<Option<i64>, RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body<'a> {
        project_id: i64,
        fingerprints: [&'a str; 1],
    }
    let matches: Vec<Match> = remote.post(
        "/assets/lookup",
        &Body {
            project_id,
            fingerprints: [fingerprint],
        },
    )?;
    Ok(matches
        .into_iter()
        .find(|found| found.fingerprint == fingerprint)
        .map(|found| found.asset_id))
}

/// What `POST /assets/upload` answers: the asset it made.
#[derive(Deserialize)]
struct Uploaded {
    id: i64,
}

/// Why uploading a render file failed: either the local file could not be read
/// (a permanent local failure, never queued offline) or the hub refused/dropped the request.
#[derive(Debug)]
pub enum UploadError {
    Local(String),
    Remote(RemoteError),
}

impl std::fmt::Display for UploadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            UploadError::Local(message) => f.write_str(message),
            UploadError::Remote(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for UploadError {}

impl From<RemoteError> for UploadError {
    fn from(error: RemoteError) -> Self {
        UploadError::Remote(error)
    }
}

impl From<MultipartError> for UploadError {
    fn from(error: MultipartError) -> Self {
        match error {
            MultipartError::Local(message) => UploadError::Local(message),
            MultipartError::Remote(error) => UploadError::Remote(error),
        }
    }
}

/// Optional local file provenance passed alongside an asset upload so the hub can order historical versions by
/// their filesystem timestamps.
#[derive(Debug, Clone, Default)]
pub struct UploadMeta<'a> {
    pub local_filepath: Option<&'a str>,
    pub local_file_created_at: Option<i64>,
    pub local_file_updated_at: Option<i64>,
    pub local_file_machine_name: Option<&'a str>,
}

/// Uploads the file at `path` to `project_id` as an asset carrying `fingerprint`, and returns the asset's id. The
/// caller persists the id before [`accept`].
///
/// The request is a `multipart/form-data` body of known length, streamed from the disk in chunks so a large file is
/// never held in memory. `progress(sent, total)` is called as the body is read, with the bytes of the whole body read
/// so far (nondecreasing) and its length; the last call has `sent == total`. A file that changes length while it is
/// read fails the upload. A missing or unreadable local file is [`UploadError::Local`]; the instance refusing the
/// file (over its size limit, not audio) is [`UploadError::Remote`] carrying [`RemoteError::Refused`].
pub fn upload(
    remote: &Remote,
    project_id: i64,
    fingerprint: &str,
    path: &Path,
    progress: &mut dyn FnMut(u64, u64),
) -> Result<i64, UploadError> {
    upload_with_meta(remote, project_id, fingerprint, path, None, progress)
}

/// Like [`upload`], aborting the streaming upload promptly when `cancel` becomes `true`.
pub fn upload_cancellable(
    remote: &Remote,
    project_id: i64,
    fingerprint: &str,
    path: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(u64, u64),
) -> Result<i64, UploadError> {
    let fields = vec![
        ("projectId", project_id.to_string()),
        ("fingerprint", fingerprint.to_string()),
    ];
    let uploaded: Uploaded = upload_file_cancellable(
        remote,
        "/assets/upload",
        &fields,
        path,
        "render",
        content_type(path),
        cancel,
        progress,
    )?;
    Ok(uploaded.id)
}

/// Like [`upload`], additionally sending local provenance fields when provided.
pub fn upload_with_meta(
    remote: &Remote,
    project_id: i64,
    fingerprint: &str,
    path: &Path,
    meta: Option<&UploadMeta<'_>>,
    progress: &mut dyn FnMut(u64, u64),
) -> Result<i64, UploadError> {
    let mut fields = vec![
        ("projectId", project_id.to_string()),
        ("fingerprint", fingerprint.to_string()),
    ];
    if let Some(meta) = meta {
        if let Some(local_path) = meta.local_filepath {
            fields.push(("localFilepath", local_path.to_string()));
        }
        if let Some(created_at) = meta.local_file_created_at {
            fields.push(("localFileCreatedAt", created_at.to_string()));
        }
        if let Some(updated_at) = meta.local_file_updated_at {
            fields.push(("localFileUpdatedAt", updated_at.to_string()));
        }
        if let Some(machine) = meta.local_file_machine_name {
            fields.push(("localFileMachineName", machine.to_string()));
        }
    }
    let uploaded: Uploaded = upload_file(
        remote,
        "/assets/upload",
        &fields,
        path,
        "render",
        content_type(path),
        progress,
    )?;
    Ok(uploaded.id)
}

/// A linked audio version on a track, as returned by `POST /tracks/:id/audios` and `POST /sessions/:id/renders`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackAudioSummary {
    pub id: i64,
    pub asset_id: i64,
    pub version: i64,
    #[serde(default)]
    pub is_primary: bool,
}

/// Detailed outcome of accepting a render on a session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AcceptDetailed {
    Accepted {
        track_id: Option<i64>,
        audios: Vec<TrackAudioSummary>,
    },
    NoTrack,
}

/// What the hub did with an accept.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AcceptOutcome {
    /// The file is a version of the session's track. A repeated accept answers the same.
    Accepted {
        /// The track the version belongs to.
        track_id: Option<i64>,
    },
    /// The session has no track to render into: nothing was attached.
    NoTrack,
}

/// Accepts the asset `asset_id` as a render of session `session_id`, recording the save it was bounced from and
/// returning the updated track audios.
pub fn accept_detailed(
    remote: &Remote,
    session_id: i64,
    asset_id: i64,
    bounced_from_save_id: Option<i64>,
) -> Result<AcceptDetailed, RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body {
        asset_id: i64,
        bounced_from_save_id: Option<i64>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Accepted {
        track_id: Option<i64>,
        #[serde(default)]
        audios: Vec<TrackAudioSummary>,
    }
    let answer: Result<Accepted, RemoteError> = remote.post(
        &format!("/sessions/{session_id}/renders"),
        &Body {
            asset_id,
            bounced_from_save_id,
        },
    );
    match answer {
        Ok(accepted) => Ok(AcceptDetailed::Accepted {
            track_id: accepted.track_id,
            audios: accepted.audios,
        }),
        Err(RemoteError::Refused {
            status: CONFLICT,
            code: Some(code),
            ..
        }) if code == NO_TRACK_CODE => Ok(AcceptDetailed::NoTrack),
        Err(error) => Err(error),
    }
}

/// Accepts the asset `asset_id` as a render of session `session_id`, recording the save it was bounced from. A
/// session without a track is [`AcceptOutcome::NoTrack`]; an asset or save the hub rejects (400, 404) is
/// [`RemoteError::Refused`].
pub fn accept(
    remote: &Remote,
    session_id: i64,
    asset_id: i64,
    bounced_from_save_id: Option<i64>,
) -> Result<AcceptOutcome, RemoteError> {
    match accept_detailed(remote, session_id, asset_id, bounced_from_save_id)? {
        AcceptDetailed::Accepted { track_id, .. } => Ok(AcceptOutcome::Accepted { track_id }),
        AcceptDetailed::NoTrack => Ok(AcceptOutcome::NoTrack),
    }
}

/// Links `asset_id` directly as an audio version of `track_id`, optionally pinning it as the primary version.
pub fn link_track_audio(
    remote: &Remote,
    track_id: i64,
    asset_id: i64,
    primary: bool,
) -> Result<Vec<TrackAudioSummary>, RemoteError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body {
        asset_ids: [i64; 1],
        #[serde(skip_serializing_if = "Option::is_none")]
        primary_asset_id: Option<i64>,
    }
    #[derive(Deserialize)]
    struct Linked {
        #[serde(default)]
        audios: Vec<TrackAudioSummary>,
    }
    let linked: Linked = remote.post(
        &format!("/tracks/{track_id}/audios"),
        &Body {
            asset_ids: [asset_id],
            primary_asset_id: primary.then_some(asset_id),
        },
    )?;
    Ok(linked.audios)
}

/// Pins `track_audio_id` as its track's primary version.
pub fn set_primary_audio(remote: &Remote, track_audio_id: i64) -> Result<(), RemoteError> {
    let _: serde_json::Value = remote.patch(
        &format!("/track-audios/{track_audio_id}/primary"),
        &serde_json::json!({}),
    )?;
    Ok(())
}

/// The MIME type an audio file is declared as, by its extension; an extension the hub does not know is plain bytes.
fn content_type(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .map(|extension| extension.to_string_lossy().to_ascii_lowercase());
    match extension.as_deref() {
        Some("wav" | "wave") => "audio/wav",
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("aif" | "aiff") => "audio/aiff",
        Some("m4a" | "aac") => "audio/mp4",
        Some("ogg" | "oga" | "opus") => "audio/ogg",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io::{self, Read};

    use dit_core::remote::multipart::Envelope;
    use dit_core::remote::test_support::{MockServer, Recorded, Reply, remote_to};

    use super::*;

    /// `len` bytes that no boundary occurs in, different at every offset in a way a shifted copy would show.
    fn noise(len: usize) -> Vec<u8> {
        let mut state = 0x9E37_79B9_7F4A_7C15_u64;
        (0..len)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                (state >> 24) as u8
            })
            .collect()
    }

    /// Where `needle` first occurs in `haystack` at or after `from`.
    fn find(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
        haystack[from..]
            .windows(needle.len())
            .position(|window| window == needle)
            .map(|at| at + from)
    }

    /// A multipart part: name, filename, content type and bytes.
    type Part = (String, Option<String>, Option<String>, Vec<u8>);

    /// The parts of a multipart request.
    fn parts(request: &Recorded) -> Vec<Part> {
        let content_type = request.header("content-type").unwrap();
        let boundary = content_type
            .strip_prefix("multipart/form-data; boundary=")
            .unwrap();
        let delimiter = format!("--{boundary}").into_bytes();
        let body = &request.body;
        let mut found = Vec::new();
        let mut at = 0;
        assert_eq!(find(body, &delimiter, 0), Some(0));
        loop {
            let start = at + delimiter.len();
            if body[start..].starts_with(b"--\r\n") {
                assert_eq!(start + 4, body.len(), "nothing follows the closing line");
                return found;
            }
            assert!(body[start..].starts_with(b"\r\n"));
            let head_end = find(body, b"\r\n\r\n", start).unwrap();
            let head = String::from_utf8(body[start + 2..head_end].to_vec()).unwrap();
            let next = find(
                body,
                &[b"\r\n".as_slice(), &delimiter].concat(),
                head_end + 4,
            )
            .unwrap();
            let mut name = String::new();
            let mut filename = None;
            let mut kind = None;
            for line in head.split("\r\n") {
                if let Some(rest) = line.strip_prefix("Content-Disposition: form-data; ") {
                    for field in rest.split("; ") {
                        if let Some(value) = field.strip_prefix("name=\"") {
                            name = value.trim_end_matches('"').to_string();
                        } else if let Some(value) = field.strip_prefix("filename=\"") {
                            filename = Some(value.trim_end_matches('"').to_string());
                        }
                    }
                } else if let Some(value) = line.strip_prefix("Content-Type: ") {
                    kind = Some(value.to_string());
                }
            }
            found.push((name, filename, kind, body[head_end + 4..next].to_vec()));
            at = next + 2;
        }
    }

    fn server(replies: Vec<Reply>) -> (MockServer, Remote) {
        let server = MockServer::start_replies(replies);
        let remote = remote_to(&server);
        (server, remote)
    }

    #[test]
    fn upload_sends_a_well_formed_envelope_with_the_file_intact() {
        let dir = tempfile::tempdir().unwrap();
        let file_name = if cfg!(windows) {
            "My Mix.wav"
        } else {
            "My \"Mix\".wav"
        };
        let path = dir.path().join(file_name);
        let bytes = noise(3 * 1024 * 1024 + 17);
        fs::write(&path, &bytes).unwrap();
        let (server, remote) = server(vec![Reply::json(201, r#"{"id":77,"name":"x"}"#)]);

        let id = upload(&remote, 5, "dit:1:abc", &path, &mut |_, _| {}).unwrap();

        assert_eq!(id, 77);
        let requests = server.requests();
        let request = &requests[0];
        assert_eq!(request.method, "POST");
        assert_eq!(request.path_only(), "/api/assets/upload");
        assert_eq!(
            request.header("content-length").unwrap(),
            request.body.len().to_string()
        );
        assert!(request.header("transfer-encoding").is_none());
        let parts = parts(request);
        let names: Vec<_> = parts.iter().map(|part| part.0.as_str()).collect();
        assert_eq!(names, ["projectId", "fingerprint", "file"]);
        assert_eq!(parts[0].3, b"5");
        assert_eq!(parts[1].3, b"dit:1:abc");
        let (_, filename, kind, content) = &parts[2];
        let expected_filename = if cfg!(windows) {
            "My Mix.wav"
        } else {
            "My \\\"Mix\\\".wav"
        };
        assert_eq!(filename.as_deref(), Some(expected_filename));
        assert_eq!(kind.as_deref(), Some("audio/wav"));
        assert!(content == &bytes, "the file's bytes arrive intact");

        let quoted = Envelope::new("b", &[], "My \"Mix\".wav", "audio/wav", 0);
        let mut head = Vec::new();
        quoted.reader(&[][..], 0).read_to_end(&mut head).unwrap();
        assert!(
            String::from_utf8_lossy(&head).contains("filename=\"My \\\"Mix\\\".wav\""),
            "envelope escapes quotes in filename on all platforms"
        );
    }

    #[test]
    fn upload_progress_is_monotonic_and_ends_at_the_total() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Mix.mp3");
        fs::write(&path, noise(1_000_000)).unwrap();
        let (server, remote) = server(vec![Reply::json(201, r#"{"id":1}"#)]);
        let mut calls: Vec<(u64, u64)> = Vec::new();

        upload(&remote, 1, "dit:f", &path, &mut |sent, total| {
            calls.push((sent, total));
        })
        .unwrap();

        let body_length = server.requests()[0].body.len() as u64;
        assert!(calls.len() > 2, "called as the body is read");
        assert!(calls.windows(2).all(|pair| pair[0].0 < pair[1].0));
        assert!(calls.iter().all(|call| call.1 == body_length));
        assert_eq!(calls.last(), Some(&(body_length, body_length)));
    }

    #[test]
    fn upload_declares_the_type_by_extension() {
        for (name, expected) in [
            ("a.MP3", "audio/mpeg"),
            ("a.flac", "audio/flac"),
            ("a.aiff", "audio/aiff"),
            ("a.m4a", "audio/mp4"),
            ("a.xyz", "application/octet-stream"),
            ("a", "application/octet-stream"),
        ] {
            assert_eq!(content_type(Path::new(name)), expected, "{name}");
        }
    }

    #[test]
    fn upload_over_the_limit_is_the_hubs_refusal() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Big.wav");
        fs::write(&path, noise(1000)).unwrap();
        let (_server, remote) = server(vec![Reply::json(
            413,
            r#"{"error":"File is over the 1 MB upload limit"}"#,
        )]);

        let error = upload(&remote, 1, "dit:f", &path, &mut |_, _| {}).unwrap_err();

        assert!(
            matches!(&error, UploadError::Remote(RemoteError::Refused { status: 413, message, .. })
                if message == "File is over the 1 MB upload limit"),
            "{error:?}"
        );
    }

    #[test]
    fn upload_of_a_missing_file_fails_without_a_request() {
        let dir = tempfile::tempdir().unwrap();
        let (server, remote) = server(vec![]);

        let error = upload(
            &remote,
            1,
            "dit:f",
            &dir.path().join("gone.wav"),
            &mut |_, _| {},
        )
        .unwrap_err();

        assert!(matches!(error, UploadError::Local(_)), "{error:?}");
        assert!(server.requests().is_empty());
    }

    #[test]
    fn a_file_that_ends_early_is_an_error_not_a_short_body() {
        let mut reader =
            Envelope::new("b", &[], "a.wav", "audio/wav", 10).reader(&[0u8; 4][..], 10);
        let mut sink = Vec::new();
        let error = reader.read_to_end(&mut sink).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::UnexpectedEof);
    }

    #[test]
    fn upload_signed_out_on_401() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Mix.wav");
        fs::write(&path, noise(100)).unwrap();
        let (_server, remote) = server(vec![Reply::json(401, r#"{"error":"no"}"#)]);

        let error = upload(&remote, 1, "dit:f", &path, &mut |_, _| {}).unwrap_err();

        assert!(
            matches!(error, UploadError::Remote(RemoteError::SignedOut { .. })),
            "{error:?}"
        );
    }

    #[test]
    fn limits_reads_the_instance_limits() {
        let (server, remote) = server(vec![Reply::json(
            200,
            r#"{"maxBytes":52428800,"audioTypes":[".wav",".MP3","flac"],"imageTypes":["image/png"]}"#,
        )]);

        let found = limits(&remote).unwrap();

        assert_eq!(found.max_bytes, 52_428_800);
        assert_eq!(found.audio_types, ["wav", "mp3", "flac"]);
        assert!(found.allows_audio_path(Path::new("/m/Mix.WAV")));
        assert!(found.allows_audio_path(Path::new("/m/Mix.mp3")));
        assert!(!found.allows_audio_path(Path::new("/m/Mix.ogg")));
        assert!(!found.allows_audio_path(Path::new("/m/Mix")));
        assert_eq!(server.requests()[0].path_only(), "/api/uploads/limits");
    }

    #[test]
    fn lookup_hit_names_the_asset_of_the_fingerprint() {
        let (server, remote) = server(vec![Reply::json(
            200,
            r#"[{"fingerprint":"dit:2:b","assetId":9,"name":"x.wav","sessionIds":[1]},{"fingerprint":"dit:1:a","assetId":4,"name":"y.wav","sessionIds":[]}]"#,
        )]);

        assert_eq!(lookup(&remote, 3, "dit:1:a").unwrap(), Some(4));

        let requests = server.requests();
        assert_eq!(requests[0].path_only(), "/api/assets/lookup");
        assert_eq!(
            requests[0].json(),
            serde_json::json!({"projectId": 3, "fingerprints": ["dit:1:a"]})
        );
    }

    #[test]
    fn lookup_miss_is_none() {
        let (_server, remote) = server(vec![Reply::json(200, "[]")]);
        assert_eq!(lookup(&remote, 3, "dit:1:a").unwrap(), None);
    }

    #[test]
    fn lookup_signed_out_on_401() {
        let (_server, remote) = server(vec![Reply::json(401, r#"{"error":"no"}"#)]);
        let error = lookup(&remote, 3, "dit:1:a").unwrap_err();
        assert!(matches!(error, RemoteError::SignedOut { .. }), "{error:?}");
    }

    #[test]
    fn accept_201_and_200_replay_are_accepted() {
        let (server, remote) = server(vec![
            Reply::json(201, r#"{"trackId":12,"attached":true}"#),
            Reply::json(200, r#"{"trackId":12,"attached":true}"#),
        ]);

        for _ in 0..2 {
            assert_eq!(
                accept(&remote, 8, 77, Some(31)).unwrap(),
                AcceptOutcome::Accepted { track_id: Some(12) }
            );
        }

        let requests = server.requests();
        assert_eq!(requests[0].path_only(), "/api/sessions/8/renders");
        assert_eq!(
            requests[0].json(),
            serde_json::json!({"assetId": 77, "bouncedFromSaveId": 31})
        );
    }

    #[test]
    fn accept_without_a_save_sends_null() {
        let (server, remote) = server(vec![Reply::json(201, r#"{"trackId":12}"#)]);
        accept(&remote, 8, 77, None).unwrap();
        assert_eq!(
            server.requests()[0].json(),
            serde_json::json!({"assetId": 77, "bouncedFromSaveId": null})
        );
    }

    #[test]
    fn accept_409_no_track_is_an_outcome() {
        let (_server, remote) = server(vec![Reply::json(
            409,
            r#"{"error":"The session has no track to render into","code":"session_has_no_track"}"#,
        )]);
        assert_eq!(
            accept(&remote, 8, 77, None).unwrap(),
            AcceptOutcome::NoTrack
        );
    }

    #[test]
    fn accept_other_409_and_400_404_are_refusals() {
        let (_server, remote) = server(vec![
            Reply::json(409, r#"{"error":"busy","code":"other"}"#),
            Reply::json(
                400,
                r#"{"error":"A render must be an audio file","code":"not_audio"}"#,
            ),
            Reply::json(404, r#"{"error":"Asset not found"}"#),
        ]);
        for status in [409, 400, 404] {
            let error = accept(&remote, 8, 77, None).unwrap_err();
            assert!(
                matches!(&error, RemoteError::Refused { status: found, .. } if *found == status),
                "{error:?}"
            );
        }
    }

    #[test]
    fn accept_signed_out_on_401() {
        let (_server, remote) = server(vec![Reply::json(401, r#"{"error":"no"}"#)]);
        let error = accept(&remote, 8, 77, None).unwrap_err();
        assert!(matches!(error, RemoteError::SignedOut { .. }), "{error:?}");
    }
}
