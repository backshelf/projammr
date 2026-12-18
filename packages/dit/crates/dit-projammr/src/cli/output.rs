//! Text and JSON formatters for `dit-projammr` CLI commands.

use dit_cli::output::{counted, month_year, plural, size};

use crate::daemon::renders::driver::UploadEnd;
use crate::daemon::renders::scan::{AddedRender, ScanMatchStatus, ScanResult};
use crate::daemon::renders::{RenderEvent, RenderState};
use crate::remote::AssignedTrack;

use super::adopt::{AdoptResult, AdoptStatus};
use super::backfill::{Brought, Ending};
use super::comments::{CommentListResult, CommentRecord, CommentTarget};
use super::cover::CoverSetResult;
use super::renders::{Accepted, Listed, Rejected, STALE_LINE};

pub fn adopt(result: &AdoptResult) -> String {
    let mut lines = Vec::new();
    if result.bound_now {
        lines.push(format!(
            "Bound this repo to {} on {}.",
            result.project, result.host
        ));
    }
    if result.sets.is_empty() {
        lines.push("No sets in this repo.".to_string());
    } else {
        for set in &result.sets {
            let detail = match set.status {
                AdoptStatus::Adopted => {
                    format!("adopted as session #{}", set.session_id.unwrap_or_default())
                }
                AdoptStatus::AlreadyAdopted => format!(
                    "already adopted (session #{})",
                    set.session_id.unwrap_or_default()
                ),
                AdoptStatus::Taken => format!(
                    "refused — {}",
                    set.error.as_deref().unwrap_or("session already taken")
                ),
            };
            lines.push(format!("{}: {detail}", set.file));
        }
    }
    lines.join("\n")
}

pub fn link_track(track: &AssignedTrack) -> String {
    if track.created {
        format!(
            "Created and linked to track '{}' (#{}).",
            track.title, track.track_id
        )
    } else {
        format!("Linked to track '{}' (#{}).", track.title, track.track_id)
    }
}

fn state_name(state: RenderState) -> &'static str {
    match state {
        RenderState::Waiting => "waiting",
        RenderState::Proposed => "proposed",
        RenderState::Uploading => "uploading",
        RenderState::QueuedOffline => "queued-offline",
        RenderState::Added => "added",
        RenderState::OverLimit => "over-limit",
        RenderState::Rejected => "rejected",
    }
}

pub fn renders(result: &Listed) -> String {
    let mut lines: Vec<String> = result
        .cards
        .iter()
        .map(|card| {
            format!(
                "{} {} {} ({}, {})",
                card.id,
                state_name(card.state),
                card.name,
                plural(card.files.len(), "file"),
                size(card.files.iter().map(|file| file.size).sum()),
            )
        })
        .collect();
    if lines.is_empty() {
        lines.push("No renders.".to_string());
    }
    if result.stale {
        lines.push(STALE_LINE.to_string());
    }
    lines.join("\n")
}

fn session_of(card: &RenderEvent) -> String {
    card.session_id
        .map_or_else(String::new, |session| format!(" to session {session}"))
}

pub fn render_accepted(result: &Accepted) -> String {
    let card = &result.card;
    match &result.ended {
        None => format!(
            "Adding {}{}: the dit app is uploading it.",
            card.name,
            session_of(card)
        ),
        Some(UploadEnd::Added) => format!("Added {}{}.", card.name, session_of(card)),
        Some(UploadEnd::NoTrack) => {
            format!("Uploaded {}, but its session has no track yet.", card.name)
        }
        Some(UploadEnd::Offline { .. } | UploadEnd::SignedOut { .. }) => {
            format!("Queued {}.", card.name)
        }
        Some(UploadEnd::Refused { .. } | UploadEnd::Failed { .. }) => String::new(),
    }
}

pub fn render_refusal(result: &Accepted) -> Option<String> {
    let card = &result.card;
    match result.ended.as_ref()? {
        UploadEnd::Added => None,
        UploadEnd::NoTrack => Some(format!(
            "This session has no track yet. Give it one, then run dit-projammr renders accept {} again.",
            card.id
        )),
        UploadEnd::Offline { message } => Some(format!(
            "{message} {} stays queued; the dit app retries it when it runs.",
            card.name
        )),
        UploadEnd::SignedOut { host } => Some(format!(
            "Signed out of {host}. Run dit login. {} stays queued.",
            card.name
        )),
        UploadEnd::Refused { message } | UploadEnd::Failed { message } => Some(message.clone()),
    }
}

pub fn render_rejected(result: &Rejected) -> String {
    let card = &result.card;
    let mut line = format!("Rejected {} as not a bounce.", card.name);
    if result.never_here
        && let Some(folder) = card.files.first().and_then(|file| file.path.parent())
    {
        line.push_str(&format!(
            " Nothing will be proposed from {} again.",
            folder.display()
        ));
    }
    line
}

pub fn render_added(result: &AddedRender) -> String {
    let name = result
        .file
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| result.file.display().to_string());
    let mut details = vec![format!("asset #{}", result.asset_id)];
    if let Some(version) = result.version {
        details.push(format!("v{version}"));
    }
    if result.is_primary {
        details.push("primary".to_string());
    }
    if result.deduplicated {
        details.push("deduplicated".to_string());
    }
    match result.session_id {
        Some(session_id) => format!(
            "Added {name} to track #{} via session #{} ({}).",
            result.track_id,
            session_id,
            details.join(", ")
        ),
        None => format!(
            "Added {name} to track #{} ({}).",
            result.track_id,
            details.join(", ")
        ),
    }
}

fn scan_status_name(status: ScanMatchStatus) -> &'static str {
    match status {
        ScanMatchStatus::Proposed => "proposed",
        ScanMatchStatus::Uploaded => "uploaded",
        ScanMatchStatus::Deduplicated => "deduplicated",
        ScanMatchStatus::OverLimit => "over-limit",
        ScanMatchStatus::SkippedNoTrack => "skipped-no-track",
        ScanMatchStatus::Failed => "failed",
    }
}

pub fn render_scan(result: &ScanResult) -> String {
    if result.matches.is_empty() {
        return format!(
            "No matching renders found in {} ({}, {}, {} unmatched).",
            result.dir.display(),
            plural(result.total_audio_files, "audio file"),
            plural(result.skipped_batch_renders, "batch render skipped"),
            result.unmatched_renders,
        );
    }
    let mut lines = Vec::new();
    for item in &result.matches {
        let track_part = match (item.track_id, &item.track_title) {
            (Some(id), Some(title)) => format!("track #{id} '{title}'"),
            (Some(id), None) => format!("track #{id}"),
            (None, _) => "no track".to_string(),
        };
        let mut line = format!(
            "{}  {} ({}, {:.0}%) -> session #{} ({track_part})",
            scan_status_name(item.status),
            item.name,
            size(item.size),
            item.confidence * 100.0,
            item.session_id,
        );
        if let Some(asset_id) = item.asset_id {
            line.push_str(&format!(" [asset #{asset_id}]"));
        }
        if let Some(err) = &item.error {
            line.push_str(&format!(" — {err}"));
        }
        lines.push(line);
    }
    let mode = if result.applied { "applied" } else { "dry run" };
    lines.push(format!(
        "{mode}: {}, {} unmatched, {} batch skipped.",
        plural(result.matches.len(), "match"),
        result.unmatched_renders,
        result.skipped_batch_renders,
    ));
    lines.join("\n")
}

pub fn render_scan_refusal(result: &ScanResult) -> Option<String> {
    let failed = result
        .matches
        .iter()
        .filter(|m| m.status == ScanMatchStatus::Failed)
        .count();
    (failed > 0).then(|| format!("{} could not be uploaded.", plural(failed, "render")))
}

pub fn cover_set(result: &CoverSetResult) -> String {
    format!(
        "Set cover image #{} ({}) on {} #{}.",
        result.image.id,
        result.image.asset_path,
        result.target.kind_name(),
        result.target.id()
    )
}

pub fn comment_target(result: &CommentTarget) -> String {
    format!(
        "{} ({} #{})",
        result.label,
        result.target_type.as_str(),
        result.target_id
    )
}

pub fn comment_list(result: &CommentListResult) -> String {
    if result.comments.is_empty() {
        return format!("No comments on {}.", result.target.label);
    }
    let mut lines = vec![format!("{}:", result.target.label)];
    for comment in &result.comments {
        let pos = comment
            .position_ms
            .map(|ms| format!(" @{ms}ms"))
            .unwrap_or_default();
        lines.push(format!("  #{}{pos} {}", comment.id, comment.content));
    }
    lines.join("\n")
}

pub fn comment_added(result: &CommentRecord) -> String {
    format!("Posted comment #{}: {}", result.id, result.content)
}

pub fn backfill_result(result: &Brought) -> String {
    let mut lines = Vec::new();
    for folder in &result.folders {
        let name = std::path::Path::new(&folder.path)
            .file_name()
            .map_or_else(|| folder.path.clone(), |n| n.to_string_lossy().into_owned());
        match folder.state {
            Ending::Done => {
                let mut line = format!(
                    "brought in {name}: {}, {}, {}",
                    counted(u64::from(folder.sets.unwrap_or(0)), "set"),
                    counted(folder.saves.unwrap_or(0), "save"),
                    size(folder.bytes.unwrap_or(0))
                );
                if let Some(repo_id) = folder.repo_id {
                    let mut detail = vec![format!("repo #{repo_id}")];
                    if let Some(track_id) = folder.track_id {
                        let kind = if folder.matched_existing == Some(true) {
                            "matched"
                        } else {
                            "new"
                        };
                        match &folder.track_title {
                            Some(title) => {
                                detail.push(format!("track #{track_id} '{title}' ({kind})"))
                            }
                            None => detail.push(format!("track #{track_id} ({kind})")),
                        }
                    }
                    line.push_str(&format!(" ({})", detail.join(", ")));
                }
                lines.push(line);
            }
            Ending::Failed => lines.push(format!(
                "failed {name}: {}",
                folder
                    .error
                    .as_deref()
                    .unwrap_or("it could not be brought in")
            )),
            Ending::Paused | Ending::Waiting => {}
        }
    }
    if result.paused {
        lines.push("paused; run the same command to carry on".to_string());
    }
    let summary = &result.summary;
    if let Some(first) = summary.first_save
        && summary.projects > 0
    {
        lines.push(format!(
            "history goes back to {}: {} across {} in {}",
            month_year(first),
            counted(summary.saves, "save"),
            counted(u64::from(summary.sets), "set"),
            counted(u64::from(summary.projects), "project")
        ));
    }
    lines.join("\n")
}
