//! Optional OpenAI-compatible LLM client for turning a set's [`DetailedDiff`] into a concise commit message.
//!
//! One wire format (`/chat/completions`) covers OpenRouter, Gemini's OpenAI-compatible endpoint, local servers
//! (Ollama, LM Studio, llama.cpp), and any custom OpenAI-compatible provider. API keys live in the [`TokenStore`]
//! under [`LLM_API_KEY_SECRET`], never in `config.toml`.

use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use ureq::Agent;
use ureq::http::Uri;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

use crate::diff::DetailedDiff;
use crate::remote::{Token, TokenStore};

/// The Keychain account name under `dit`'s service for the user's LLM API key.
pub const LLM_API_KEY_SECRET: &str = "llm-api-key";

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(45);
const MAX_RESPONSE_BYTES: u64 = 1024 * 1024;

/// Presets for common OpenAI-compatible providers. Each variant owns its default endpoint URL, default model, and
/// whether an API key is required.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LlmProvider {
    #[default]
    Off,
    Openrouter,
    Gemini,
    Local,
    Custom,
}

impl LlmProvider {
    pub fn default_base_url(self) -> Option<&'static str> {
        match self {
            LlmProvider::Openrouter => Some("https://openrouter.ai/api/v1"),
            LlmProvider::Gemini => Some("https://generativelanguage.googleapis.com/v1beta/openai"),
            LlmProvider::Local => Some("http://localhost:11434/v1"),
            LlmProvider::Off | LlmProvider::Custom => None,
        }
    }

    pub fn default_model(self) -> Option<&'static str> {
        match self {
            LlmProvider::Openrouter => Some("google/gemini-2.5-flash"),
            LlmProvider::Gemini => Some("gemini-2.5-flash"),
            LlmProvider::Off | LlmProvider::Local | LlmProvider::Custom => None,
        }
    }

    pub fn requires_api_key(self) -> bool {
        matches!(self, LlmProvider::Openrouter | LlmProvider::Gemini)
    }
}

/// Non-secret LLM settings stored in `config.toml` under `[llm]`.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LlmConfig {
    #[serde(default)]
    pub provider: LlmProvider,
    /// OpenAI-compatible base URL; overrides the provider's default when non-empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    /// Model identifier; overrides the provider's default when non-empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

impl LlmConfig {
    pub fn is_enabled(&self) -> bool {
        self.provider != LlmProvider::Off
    }

    pub fn resolved_base_url(&self) -> Option<String> {
        let raw = self
            .base_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| self.provider.default_base_url())?;
        Some(raw.trim_end_matches('/').to_string())
    }

    pub fn resolved_model(&self) -> Option<String> {
        self.model
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| self.provider.default_model())
            .map(str::to_owned)
    }

    /// Whether this config has everything it needs to send a request.
    pub fn is_ready(&self, has_api_key: bool) -> bool {
        self.is_enabled()
            && self.resolved_base_url().is_some()
            && self.resolved_model().is_some()
            && (!self.provider.requires_api_key() || has_api_key)
    }
}

#[derive(Debug, Error)]
pub enum LlmError {
    #[error("AI commit messages are turned off. Configure a provider in Settings first.")]
    NotConfigured,
    #[error("Enter a valid http:// or https:// endpoint URL for your LLM provider.")]
    BadUrl,
    #[error("Enter a model name for your LLM provider.")]
    MissingModel,
    #[error("Add an API key for your LLM provider in Settings.")]
    MissingApiKey,
    #[error("Couldn't reach the LLM endpoint: {0}")]
    Network(String),
    #[error("The LLM provider refused the API key ({0}).")]
    Auth(String),
    #[error("The LLM provider rate-limited the request ({0}).")]
    RateLimit(String),
    #[error("The LLM provider returned an error: {0}")]
    Api(String),
    #[error("The LLM returned an empty commit message.")]
    EmptyResponse,
}

/// Reads the stored LLM API key from `tokens`, if any.
pub fn load_api_key(tokens: &dyn TokenStore) -> Option<Token> {
    tokens.get_named(LLM_API_KEY_SECRET).ok().flatten()
}

/// Saves or clears the LLM API key in `tokens`.
pub fn save_api_key(tokens: &dyn TokenStore, key: Option<&str>) -> Result<(), String> {
    match key.map(str::trim).filter(|s| !s.is_empty()) {
        Some(secret) => tokens
            .set_named(LLM_API_KEY_SECRET, &Token::new(secret.to_string()))
            .map_err(|e| e.to_string()),
        None => tokens
            .delete_named(LLM_API_KEY_SECRET)
            .map_err(|e| e.to_string()),
    }
}

const SYSTEM_PROMPT: &str = "\
You write concise, plain-English commit messages for DAW music project changes.

Rules:
- Output ONLY the commit message on one line. No quotes, no markdown, no bullets, no prefix like \"Commit message:\".
- Keep it under 72 characters when possible.
- Summarize musically: group related track changes by group or instrument role instead of listing every track name.
- Only describe changes present in the diff. Never invent changes.

Examples:
Diff:
Tracks changed:
- [midi] 14-Serum 2 (in group: Main Chords): +Glue Compressor; tweaked EQ Eight (Band 1 Freq)
- [midi] 15-Pigments (in group: Main Chords): +Glue Compressor
Message:
added glue compression and eq tweaks to main chords synths

Diff:
tempo 120 -> 126
Tracks changed:
- [audio] Kick (in group: DRUMS): volume -2.0 dB -> 0.0 dB
- [audio] Snare (in group: DRUMS): volume -4.5 dB -> -2.5 dB; tweaked Reverb (DryWet)
Message:
bumped tempo to 126 and rebalanced drum levels

Diff:
Tracks added:
- [audio] Lead Vox Double (in group: Vocals) [EQ Eight, Compressor]
Tracks changed:
- [audio] Lead Vox (in group: Vocals): edited automation
Message:
added vocal double track and refined lead vocal automation";

/// Builds the user prompt sent alongside [`SYSTEM_PROMPT`].
pub fn build_user_prompt(diff: &DetailedDiff, set_name: Option<&str>) -> String {
    let body = diff.to_prompt_text(set_name);
    format!("Diff:\n{body}\n\nWrite the commit message:")
}

/// Generates a single-line commit message for `diff` using `config` and an optional `api_key`.
pub fn generate_commit_message(
    config: &LlmConfig,
    api_key: Option<&Token>,
    diff: &DetailedDiff,
    set_name: Option<&str>,
) -> Result<String, LlmError> {
    let prompt = build_user_prompt(diff, set_name);
    let raw = complete(config, api_key, SYSTEM_PROMPT, &prompt)?;
    clean_response(&raw).ok_or(LlmError::EmptyResponse)
}

/// Sends a minimal prompt to verify the configured endpoint, model, and API key work.
pub fn test_connection(config: &LlmConfig, api_key: Option<&Token>) -> Result<(), LlmError> {
    let raw = complete(config, api_key, "Reply with the single word ok.", "Ping")?;
    if raw.trim().is_empty() {
        return Err(LlmError::EmptyResponse);
    }
    Ok(())
}

fn chat_completions_url(base: &str) -> Result<String, LlmError> {
    let trimmed = base.trim().trim_end_matches('/');
    let uri: Uri = trimmed.parse().map_err(|_| LlmError::BadUrl)?;
    let scheme = uri.scheme_str().ok_or(LlmError::BadUrl)?;
    if !matches!(scheme, "http" | "https") || uri.authority().is_none() {
        return Err(LlmError::BadUrl);
    }
    if trimmed.ends_with("/chat/completions") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("{trimmed}/chat/completions"))
    }
}

fn build_agent() -> Agent {
    let tls = TlsConfig::builder()
        .provider(TlsProvider::Rustls)
        .root_certs(RootCerts::PlatformVerifier)
        .unversioned_rustls_crypto_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .build();
    Agent::config_builder()
        .tls_config(tls)
        .http_status_as_error(false)
        .timeout_connect(Some(CONNECT_TIMEOUT))
        .timeout_global(Some(REQUEST_TIMEOUT))
        .build()
        .into()
}

#[derive(Serialize)]
struct ChatMessage<'a> {
    role: &'a str,
    content: &'a str,
}

#[derive(Serialize)]
struct ChatRequest<'a> {
    model: &'a str,
    messages: [ChatMessage<'a>; 2],
    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u32>,
}

#[derive(Deserialize)]
struct ChatResponse {
    #[serde(default)]
    choices: Vec<ChatChoice>,
}

#[derive(Deserialize)]
struct ChatChoice {
    message: Option<ChatChoiceMessage>,
}

#[derive(Deserialize)]
struct ChatChoiceMessage {
    content: Option<String>,
}

#[derive(Deserialize)]
struct ErrorEnvelope {
    error: Option<ErrorDetail>,
    message: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum ErrorDetail {
    Object { message: Option<String> },
    Text(String),
}

fn extract_api_error(status: u16, body: &str) -> String {
    if let Ok(env) = serde_json::from_str::<ErrorEnvelope>(body) {
        if let Some(detail) = env.error {
            match detail {
                ErrorDetail::Object { message: Some(msg) } if !msg.trim().is_empty() => {
                    return msg.trim().to_string();
                }
                ErrorDetail::Text(msg) if !msg.trim().is_empty() => {
                    return msg.trim().to_string();
                }
                _ => {}
            }
        }
        if let Some(msg) = env.message
            && !msg.trim().is_empty()
        {
            return msg.trim().to_string();
        }
    }
    let snippet: String = body.trim().chars().take(160).collect();
    if snippet.is_empty() {
        format!("HTTP {status}")
    } else {
        format!("HTTP {status}: {snippet}")
    }
}

fn complete(
    config: &LlmConfig,
    api_key: Option<&Token>,
    system: &str,
    user: &str,
) -> Result<String, LlmError> {
    if !config.is_enabled() {
        return Err(LlmError::NotConfigured);
    }
    let base = config.resolved_base_url().ok_or(LlmError::BadUrl)?;
    let url = chat_completions_url(&base)?;
    let model = config.resolved_model().ok_or(LlmError::MissingModel)?;
    if config.provider.requires_api_key() && api_key.is_none() {
        return Err(LlmError::MissingApiKey);
    }

    let agent = build_agent();
    let full = ChatRequest {
        model: &model,
        messages: [
            ChatMessage {
                role: "system",
                content: system,
            },
            ChatMessage {
                role: "user",
                content: user,
            },
        ],
        temperature: Some(0.2),
        max_tokens: Some(512),
    };
    let (status, body) = send_chat(&agent, &url, config.provider, api_key, &full)?;
    // Some reasoning endpoints (e.g. OpenAI o-series) reject `temperature` or `max_tokens` with HTTP 400;
    // retry once with the minimal `{ model, messages }` payload.
    let (status, body) = if status == 400
        && (body.contains("max_tokens")
            || body.contains("max_completion_tokens")
            || body.contains("temperature"))
    {
        let minimal = ChatRequest {
            model: &model,
            messages: full.messages,
            temperature: None,
            max_tokens: None,
        };
        send_chat(&agent, &url, config.provider, api_key, &minimal)?
    } else {
        (status, body)
    };

    if status == 401 || status == 403 {
        return Err(LlmError::Auth(extract_api_error(status, &body)));
    }
    if status == 429 {
        return Err(LlmError::RateLimit(extract_api_error(status, &body)));
    }
    if !(200..300).contains(&status) {
        return Err(LlmError::Api(extract_api_error(status, &body)));
    }

    let parsed: ChatResponse = serde_json::from_str(&body)
        .map_err(|e| LlmError::Api(format!("unexpected response JSON: {e}")))?;
    parsed
        .choices
        .into_iter()
        .find_map(|choice| choice.message.and_then(|msg| msg.content))
        .ok_or(LlmError::EmptyResponse)
}

fn send_chat(
    agent: &Agent,
    url: &str,
    provider: LlmProvider,
    api_key: Option<&Token>,
    payload: &ChatRequest<'_>,
) -> Result<(u16, String), LlmError> {
    let mut req = agent
        .post(url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json");
    if let Some(key) = api_key {
        req = req.header("Authorization", &format!("Bearer {}", key.secret()));
    }
    if provider == LlmProvider::Openrouter || url.contains("openrouter.ai") {
        req = req
            .header("HTTP-Referer", "https://projammr.com")
            .header("X-Title", "dit");
    }
    let mut response = req
        .send_json(payload)
        .map_err(|e| LlmError::Network(e.to_string()))?;
    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .with_config()
        .limit(MAX_RESPONSE_BYTES)
        .read_to_string()
        .map_err(|e| LlmError::Network(e.to_string()))?;
    Ok((status, body))
}

/// Strips `<think>...</think>` reasoning blocks, code fences, chatty prefixes, quotes, and extra lines from a
/// model's reply so small or reasoning models still yield a single clean commit message line.
pub fn clean_response(raw: &str) -> Option<String> {
    let without_think = strip_think_blocks(raw);
    let mut text = without_think.trim();

    // Unwrap a single fenced code block if the model wrapped its answer in ```...```.
    if let Some(rest) = text.strip_prefix("```") {
        let after_lang = rest.split_once('\n').map_or(rest, |(_, tail)| tail);
        text = after_lang
            .trim_end()
            .strip_suffix("```")
            .unwrap_or(after_lang)
            .trim();
    }

    // Take the first meaningful line.
    let mut line = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("```"))?;

    // Strip common prefixes small models sometimes add despite instructions.
    loop {
        let lower = line.to_ascii_lowercase();
        let next = if lower.starts_with("commit message:") {
            &line["commit message:".len()..]
        } else if lower.starts_with("message:") {
            &line["message:".len()..]
        } else if lower.starts_with("summary:") {
            &line["summary:".len()..]
        } else if let Some(rest) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")) {
            rest
        } else {
            break;
        };
        line = next.trim();
    }

    // Strip matching outer quotes or backticks.
    for (open, close) in [
        ('"', '"'),
        ('\'', '\''),
        ('`', '`'),
        ('\u{201c}', '\u{201d}'),
    ] {
        if let Some(inner) = line.strip_prefix(open).and_then(|s| s.strip_suffix(close)) {
            line = inner.trim();
        }
    }

    let collapsed = line.split_whitespace().collect::<Vec<_>>().join(" ");
    (!collapsed.is_empty()).then_some(collapsed)
}

fn strip_think_blocks(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(start) = lower.find("<think>") else {
            out.push_str(rest);
            break;
        };
        out.push_str(&rest[..start]);
        let after_open = &rest[start + "<think>".len()..];
        let lower_after = after_open.to_ascii_lowercase();
        match lower_after.find("</think>") {
            Some(end) => rest = &after_open[end + "</think>".len()..],
            None => break,
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    use super::*;
    use crate::diff::TrackChange;
    use crate::meta::TrackKind;

    fn mock_server(status: &str, body: &str) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let status = status.to_string();
        let body = body.to_string();
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req = vec![0u8; 8192];
            let n = stream.read(&mut req).unwrap_or(0);
            let received = String::from_utf8_lossy(&req[..n]).into_owned();
            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
            received
        });
        (format!("http://{addr}/v1"), handle)
    }

    #[test]
    fn clean_response_strips_thinking_fences_prefixes_and_quotes() {
        assert_eq!(
            clean_response(
                "<think>hmm lots of synths</think>\nCommit message: \"added glue compression to chords\"\nExtra line"
            ),
            Some("added glue compression to chords".to_string())
        );
        assert_eq!(
            clean_response("```\n- tweaked drum bus levels\n```"),
            Some("tweaked drum bus levels".to_string())
        );
        assert_eq!(clean_response("<think>only thinking</think>   "), None);
    }

    #[test]
    fn provider_presets_resolve_default_urls_models_and_key_requirements() {
        let or = LlmConfig {
            provider: LlmProvider::Openrouter,
            ..LlmConfig::default()
        };
        assert_eq!(
            or.resolved_base_url().as_deref(),
            Some("https://openrouter.ai/api/v1")
        );
        assert_eq!(
            or.resolved_model().as_deref(),
            Some("google/gemini-2.5-flash")
        );
        assert!(!or.is_ready(false));
        assert!(or.is_ready(true));

        let local = LlmConfig {
            provider: LlmProvider::Local,
            base_url: None,
            model: Some("qwen2.5:7b".to_string()),
        };
        assert_eq!(
            local.resolved_base_url().as_deref(),
            Some("http://localhost:11434/v1")
        );
        assert!(local.is_ready(false));
    }

    #[test]
    fn generate_commit_message_calls_openai_compatible_endpoint_and_cleans_reply() {
        let reply = r#"{"choices":[{"message":{"content":"<think>check</think>\n\"added compression to main chords synths\""}}]}"#;
        let (base_url, handle) = mock_server("200 OK", reply);
        let config = LlmConfig {
            provider: LlmProvider::Custom,
            base_url: Some(base_url),
            model: Some("deepseek-flash".to_string()),
        };
        let diff = DetailedDiff {
            tracks_changed: vec![TrackChange {
                name: "15-Serum 2".to_string(),
                renamed_from: None,
                kind: Some(TrackKind::Midi),
                group: Some("Main Chords".to_string()),
                devices_added: vec!["Glue Compressor".to_string()],
                devices_removed: vec![],
                details: vec!["tweaked Serum 2".to_string()],
            }],
            ..DetailedDiff::default()
        };
        let key = Token::new("sk-test-123".to_string());
        let msg = generate_commit_message(&config, Some(&key), &diff, Some("my song")).unwrap();
        assert_eq!(msg, "added compression to main chords synths");

        let received = handle.join().unwrap();
        assert!(received.starts_with("POST /v1/chat/completions HTTP/1.1"));
        assert!(
            received
                .to_ascii_lowercase()
                .contains("authorization: bearer sk-test-123")
        );
        assert!(received.contains("Glue Compressor"));
        assert!(received.contains("Main Chords"));
    }

    #[test]
    fn unauthorized_response_surfaces_clear_auth_error() {
        let (base_url, handle) =
            mock_server("401 Unauthorized", r#"{"error":{"message":"invalid key"}}"#);
        let config = LlmConfig {
            provider: LlmProvider::Custom,
            base_url: Some(base_url),
            model: Some("test-model".to_string()),
        };
        let err = test_connection(&config, Some(&Token::new("bad".into()))).unwrap_err();
        let _ = handle.join();
        assert!(matches!(err, LlmError::Auth(ref msg) if msg == "invalid key"));
    }
}
