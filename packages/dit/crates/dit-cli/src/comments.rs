//! `dit comments`: resolves a bound session's comment target, lists comments, and posts new
//! timestamped comments through `dit`'s authenticated hub connection.

use dit_core::remote::Remote;
use serde::{Deserialize, Serialize};

use crate::commands::CliError;
use crate::context::Context;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommentTargetType {
    TrackAudio,
    Session,
}

impl CommentTargetType {
    pub fn as_str(self) -> &'static str {
        match self {
            CommentTargetType::TrackAudio => "track_audio",
            CommentTargetType::Session => "session",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentTarget {
    pub target_type: CommentTargetType,
    pub target_id: i64,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentAuthor {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentRecord {
    pub id: i64,
    pub content: String,
    #[serde(default)]
    pub position_ms: Option<i64>,
    #[serde(default)]
    pub resolved_at: Option<String>,
    #[serde(default)]
    pub user: Option<CommentAuthor>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentListResult {
    pub target: CommentTarget,
    pub comments: Vec<CommentRecord>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionBody {
    id: i64,
    name: String,
    #[serde(default)]
    track_id: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrackAudioVersion {
    id: i64,
    version: i64,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    is_primary: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CreateCommentBody<'a> {
    target_type: &'static str,
    target_id: i64,
    content: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    position_ms: Option<i64>,
}

/// Resolves the best comment target for `session_id`: prefers the linked track's primary or
/// highest-version audio (where timestamped waveform comments live), falling back to the session.
pub fn resolve_target(cx: &Context, session_id: i64) -> Result<CommentTarget, CliError> {
    let remote = cx.remote.open().map_err(|e| CliError(e.to_string()))?;
    resolve_target_with(&remote, session_id)
}

/// Resolves the comment target for `session_id` and fetches its comments in one command.
pub fn list(cx: &Context, session_id: i64) -> Result<CommentListResult, CliError> {
    let remote = cx.remote.open().map_err(|e| CliError(e.to_string()))?;
    let target = resolve_target_with(&remote, session_id)?;
    let comments: Vec<CommentRecord> = remote
        .get(&format!(
            "/comments/{}/{}",
            target.target_type.as_str(),
            target.target_id
        ))
        .map_err(|e| CliError(e.to_string()))?;
    Ok(CommentListResult { target, comments })
}

/// Creates a comment on `target_type`/`target_id`, optionally pinned at `position_ms`.
pub fn add(
    cx: &Context,
    target_type: CommentTargetType,
    target_id: i64,
    content: &str,
    position_ms: Option<i64>,
) -> Result<CommentRecord, CliError> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err(CliError("Comment content cannot be empty.".to_string()));
    }
    let remote = cx.remote.open().map_err(|e| CliError(e.to_string()))?;
    let body = CreateCommentBody {
        target_type: target_type.as_str(),
        target_id,
        content: trimmed,
        position_ms,
    };
    remote
        .post("/comments", &body)
        .map_err(|e| CliError(e.to_string()))
}

fn resolve_target_with(remote: &Remote, session_id: i64) -> Result<CommentTarget, CliError> {
    let session: SessionBody = remote
        .get(&format!("/sessions/{session_id}"))
        .map_err(|e| CliError(e.to_string()))?;

    if let Some(track_id) = session.track_id {
        let audios: Vec<TrackAudioVersion> = remote
            .get(&format!("/tracks/{track_id}/audios"))
            .map_err(|e| CliError(e.to_string()))?;
        let preferred = audios
            .iter()
            .find(|a| a.is_primary)
            .or_else(|| audios.iter().max_by_key(|a| a.version));
        if let Some(audio) = preferred {
            let suffix = match audio.label.as_deref().filter(|s| !s.is_empty()) {
                Some(label) => format!("v{} ({label})", audio.version),
                None => format!("v{}", audio.version),
            };
            return Ok(CommentTarget {
                target_type: CommentTargetType::TrackAudio,
                target_id: audio.id,
                label: format!("{} \u{00b7} Audio {suffix}", session.name),
            });
        }
    }

    Ok(CommentTarget {
        target_type: CommentTargetType::Session,
        target_id: session.id,
        label: format!("{} \u{00b7} Session", session.name),
    })
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::path::PathBuf;
    use std::thread;

    use dit_core::remote::{Instance, RemoteError, Token, TokenStore, UserConfig};

    use super::*;
    use crate::context::{Env, RemoteSource};

    struct StaticTokens(String);

    impl TokenStore for StaticTokens {
        fn get(&self, _instance: &Instance) -> Result<Option<Token>, RemoteError> {
            Ok(Some(Token::new(self.0.clone())))
        }
        fn set(&self, _instance: &Instance, _token: &Token) -> Result<(), RemoteError> {
            Ok(())
        }
        fn delete(&self, _instance: &Instance) -> Result<(), RemoteError> {
            Ok(())
        }
    }

    struct MockRemote {
        config_path: PathBuf,
    }

    impl RemoteSource for MockRemote {
        fn config_path(&self) -> Result<PathBuf, RemoteError> {
            Ok(self.config_path.clone())
        }

        fn tokens(&self) -> Result<Box<dyn TokenStore>, RemoteError> {
            Ok(Box::new(StaticTokens("tok_test".to_string())))
        }
    }

    fn spawn_server(
        responses: Vec<(&'static str, &'static str)>,
    ) -> (String, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            let mut recorded = Vec::new();
            for (status, body) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let mut req = Vec::new();
                let mut buf = [0u8; 4096];
                let mut header_end = None;
                let mut content_length = 0usize;
                loop {
                    let n = stream.read(&mut buf).unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    req.extend_from_slice(&buf[..n]);
                    if header_end.is_none()
                        && let Some(pos) = req.windows(4).position(|w| w == b"\r\n\r\n")
                    {
                        let end = pos + 4;
                        header_end = Some(end);
                        let headers = String::from_utf8_lossy(&req[..end]);
                        for line in headers.lines() {
                            if let Some((name, value)) = line.split_once(':')
                                && name.eq_ignore_ascii_case("content-length")
                            {
                                content_length = value.trim().parse().unwrap_or(0);
                            }
                        }
                    }
                    if let Some(end) = header_end
                        && req.len() >= end + content_length
                    {
                        break;
                    }
                }
                recorded.push(String::from_utf8_lossy(&req).into_owned());
                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
            recorded
        });
        (format!("http://{addr}"), handle)
    }

    #[test]
    fn list_resolves_primary_track_audio_and_fetches_comments() {
        let (url, handle) = spawn_server(vec![
            ("200 OK", r#"{"id":10,"name":"Chorus","trackId":7}"#),
            (
                "200 OK",
                r#"[{"id":101,"version":1,"label":null,"isPrimary":false},{"id":102,"version":2,"label":"Mix","isPrimary":true}]"#,
            ),
            (
                "200 OK",
                r#"[{"id":5,"content":"Bring snare up","positionMs":4000,"resolvedAt":null,"user":{"name":"Spence"}}]"#,
            ),
        ]);
        let tmp = tempfile::tempdir().unwrap();
        let cfg_path = tmp.path().join("config.toml");
        let instance = Instance::parse(&url).unwrap();
        UserConfig {
            instance: Some(instance.clone()),
            ..UserConfig::default()
        }
        .save(&cfg_path)
        .unwrap();

        let source = MockRemote {
            config_path: cfg_path,
        };
        let mut sink = std::io::sink();
        let cx = Context::new(Env::default(), &mut sink, &source);

        let listed = list(&cx, 10).unwrap();
        assert_eq!(listed.target.target_type, CommentTargetType::TrackAudio);
        assert_eq!(listed.target.target_id, 102);
        assert_eq!(listed.target.label, "Chorus \u{00b7} Audio v2 (Mix)");
        assert_eq!(listed.comments.len(), 1);
        assert_eq!(listed.comments[0].content, "Bring snare up");
        assert_eq!(listed.comments[0].position_ms, Some(4000));

        let reqs = handle.join().unwrap();
        assert!(reqs[0].starts_with("GET /api/sessions/10 "));
        assert!(reqs[1].starts_with("GET /api/tracks/7/audios "));
        assert!(reqs[2].starts_with("GET /api/comments/track_audio/102 "));
    }

    #[test]
    fn add_posts_comment_payload_with_position_ms() {
        let (url, handle) = spawn_server(vec![(
            "201 Created",
            r#"{"id":9,"content":"Tuck hat","positionMs":12500,"resolvedAt":null,"user":{"name":"Spence"}}"#,
        )]);
        let tmp = tempfile::tempdir().unwrap();
        let cfg_path = tmp.path().join("config.toml");
        let instance = Instance::parse(&url).unwrap();
        UserConfig {
            instance: Some(instance.clone()),
            ..UserConfig::default()
        }
        .save(&cfg_path)
        .unwrap();

        let source = MockRemote {
            config_path: cfg_path,
        };
        let mut sink = std::io::sink();
        let cx = Context::new(Env::default(), &mut sink, &source);

        let created = add(
            &cx,
            CommentTargetType::TrackAudio,
            102,
            "Tuck hat",
            Some(12500),
        )
        .unwrap();
        assert_eq!(created.id, 9);
        let reqs = handle.join().unwrap();
        assert!(reqs[0].starts_with("POST /api/comments "));
        assert!(reqs[0].contains(r#""targetType":"track_audio""#));
        assert!(reqs[0].contains(r#""targetId":102"#));
        assert!(reqs[0].contains(r#""positionMs":12500"#));
    }
}
