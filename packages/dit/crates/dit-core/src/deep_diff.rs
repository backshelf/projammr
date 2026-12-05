//! Structured, DAW-assisted deep diff between two saves' trees and metadata.
//!
//! Compiles without the `store` feature so `dit.wasm` can run it over an
//! in-memory pack. Reads ONLY `Tree` objects and `LeafKind::Text` leaves;
//! `LeafKind::Blob` leaves are substituted with `blob:<object-id>` markers and
//! are never fetched from the object store.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::daw::{Daw, PartDiffContext};
use crate::diff::{
    PartKey, find_track, group_path, keyed, section_name, track_name, track_positions,
};
use crate::meta::{SetMeta, TrackKind};
use crate::store::{ObjectId, ObjectRead, PartEntry, StoreError, read_leaf, read_tree_object};
use crate::tree::{LeafKind, PartKind};

/// Maximum changed/added/removed tracks included in one [`DeepDiff`].
pub const MAX_DEEP_TRACKS: usize = 256;

/// Maximum changed/added/removed sections included in one [`DeepDiff`].
pub const MAX_DEEP_SECTIONS: usize = 64;

/// Maximum device diffs kept per track or section.
pub const MAX_DEEP_DEVICES_PER_PART: usize = 64;

/// Maximum named parameter changes kept per device before counting the rest in `more_params_count`.
pub const MAX_DEEP_PARAMS_PER_DEVICE: usize = 16;

/// Maximum clip diffs kept per track.
pub const MAX_DEEP_CLIPS_PER_TRACK: usize = 128;

/// Maximum automation target diffs kept per track or section.
pub const MAX_DEEP_AUTOMATION_PER_PART: usize = 64;

/// Lifecycle status of a track, device, clip, automation target, or section in a deep diff.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DeepChangeStatus {
    Added,
    Removed,
    Changed,
}

/// Before/after transition for a single scalar property.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepValueChange<T> {
    pub from: Option<T>,
    pub to: Option<T>,
}

/// Kind of a clip inside a [`DeepClipDiff`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DeepClipKind {
    Audio,
    Midi,
}

/// Structured deep diff between two saves, matching the camelCase JSON contract.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepDiff {
    pub tracks: Vec<DeepTrackDiff>,
    pub sections: Vec<DeepSectionDiff>,
    pub samples_replaced: Vec<String>,
    pub truncated: bool,
}

/// Structured diff of one track.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepTrackDiff {
    pub id: Option<i64>,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous_name: Option<String>,
    pub kind: TrackKind,
    pub status: DeepChangeStatus,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub group_path: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mixer: Option<DeepMixerDiff>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<DeepRoutingDiff>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frozen: Option<DeepValueChange<bool>>,
    pub devices: Vec<DeepDeviceDiff>,
    pub clips: Vec<DeepClipDiff>,
    pub automation: Vec<DeepAutomationDiff>,
}

/// Mixer parameter changes on a track or section.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepMixerDiff {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub volume_db: Option<DeepValueChange<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pan: Option<DeepValueChange<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub muted: Option<DeepValueChange<bool>>,
    pub sends: Vec<DeepSendDiff>,
}

impl DeepMixerDiff {
    pub fn is_empty(&self) -> bool {
        self.volume_db.is_none()
            && self.pan.is_none()
            && self.muted.is_none()
            && self.sends.is_empty()
    }
}

/// Change to one send level on a track's mixer. `None` represents `-inf dB` (off).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepSendDiff {
    pub target: String,
    pub from_db: Option<f64>,
    pub to_db: Option<f64>,
}

/// Input/output routing changes on a track.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepRoutingDiff {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<DeepValueChange<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<DeepValueChange<String>>,
}

impl DeepRoutingDiff {
    pub fn is_empty(&self) -> bool {
        self.input.is_none() && self.output.is_none()
    }
}

/// One changed parameter on a device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepDeviceParamDiff {
    pub name: String,
    pub from: Option<String>,
    pub to: Option<String>,
}

/// Structured diff of one device in a track or section chain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepDeviceDiff {
    pub name: String,
    pub tag: String,
    pub status: DeepChangeStatus,
    pub is_plugin: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bypassed: Option<DeepValueChange<bool>>,
    pub params: Vec<DeepDeviceParamDiff>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more_params_count: Option<usize>,
    pub blob_changed: bool,
    pub rack_changed: bool,
}

/// Musical note summary for a MIDI clip diff.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepMidiSummary {
    pub note_count_before: usize,
    pub note_count_after: usize,
    pub min_key: Option<u8>,
    pub max_key: Option<u8>,
    pub max_polyphony: usize,
}

/// Structured diff of one audio or MIDI clip.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepClipDiff {
    pub kind: DeepClipKind,
    pub name: String,
    pub status: DeepChangeStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sample_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bar_range: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locator: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<DeepValueChange<bool>>,
    pub content_changed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub midi_summary: Option<DeepMidiSummary>,
}

/// Structured diff of one automation envelope target.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepAutomationDiff {
    pub target: String,
    pub status: DeepChangeStatus,
}

/// Structured diff of one non-track section (e.g. `MainTrack`, `MasterTrack`, `Scenes`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepSectionDiff {
    pub tag: String,
    pub status: DeepChangeStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mixer: Option<DeepMixerDiff>,
    pub devices: Vec<DeepDeviceDiff>,
    pub automation: Vec<DeepAutomationDiff>,
    pub details: Vec<String>,
}

/// Per-part structured diff returned by [`Daw::diff_part`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepPartDiff {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mixer: Option<DeepMixerDiff>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<DeepRoutingDiff>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frozen: Option<DeepValueChange<bool>>,
    pub devices: Vec<DeepDeviceDiff>,
    pub clips: Vec<DeepClipDiff>,
    pub automation: Vec<DeepAutomationDiff>,
    #[serde(default)]
    pub details: Vec<String>,
}

/// Joins a part's masked `Text` leaves into one buffer, substituting each `Blob` leaf with its
/// content-addressed `blob:<hex>` marker without ever calling `objects.get()` on a `Blob` leaf.
pub(crate) fn part_diff_bytes(
    objects: &impl ObjectRead,
    part: &PartEntry,
) -> Result<Vec<u8>, StoreError> {
    part_diff_bytes_with_digests(objects, part, None)
}

/// Joins a part's masked `Text` leaves into one buffer, substituting each `Blob` leaf with its
/// precomputed normalized digest from `blob_digests` when available (else its raw `ObjectId`),
/// without ever reading any `Blob` leaf from `objects`.
pub(crate) fn part_diff_bytes_with_digests(
    objects: &impl ObjectRead,
    part: &PartEntry,
    blob_digests: Option<&BTreeMap<String, String>>,
) -> Result<Vec<u8>, StoreError> {
    let mut out = Vec::new();
    for leaf in &part.leaves {
        match leaf.kind {
            LeafKind::Text => {
                let bytes = read_leaf(objects, &leaf.object)?;
                out.extend_from_slice(&bytes);
            }
            LeafKind::Blob => {
                out.extend_from_slice(b"blob:");
                let raw = leaf.object.to_string();
                let marker = blob_digests
                    .and_then(|map| map.get(&raw))
                    .map(String::as_str)
                    .unwrap_or(&raw);
                out.extend_from_slice(marker.as_bytes());
            }
        }
    }
    Ok(out)
}

/// Returns `true` when two paired parts have identical shape and `Text` leaves, and every
/// differing `Blob` leaf resolves to the same normalized digest in `a_digests`/`b_digests`.
/// Works without reading any `Blob` leaves from storage (shared by both web WASM and desktop).
fn parts_equal_via_digests(
    a: &PartEntry,
    a_digests: Option<&BTreeMap<String, String>>,
    b: &PartEntry,
    b_digests: Option<&BTreeMap<String, String>>,
) -> bool {
    if a.kind == b.kind && a.tag == b.tag && a.id == b.id && a.leaves == b.leaves {
        return true;
    }
    let (Some(a_map), Some(b_map)) = (a_digests, b_digests) else {
        return false;
    };
    if a.kind != b.kind || a.tag != b.tag || a.id != b.id || a.leaves.len() != b.leaves.len() {
        return false;
    }
    for (la, lb) in a.leaves.iter().zip(&b.leaves) {
        if la.kind != lb.kind || la.tag != lb.tag {
            return false;
        }
        if la.object == lb.object {
            continue;
        }
        match la.kind {
            LeafKind::Text => return false,
            LeafKind::Blob => {
                let a_raw = la.object.to_string();
                let b_raw = lb.object.to_string();
                let a_norm = a_map.get(&a_raw).map(String::as_str).unwrap_or(&a_raw);
                let b_norm = b_map.get(&b_raw).map(String::as_str).unwrap_or(&b_raw);
                if a_norm != b_norm {
                    return false;
                }
            }
        }
    }
    true
}

/// Returns whether two paired parts are identical after applying [`Daw::blob_diff_digest`] to
/// differing `LeafKind::Blob` leaves. Never reads any leaf when raw entries match, when leaf
/// shapes differ, or when any `LeafKind::Text` leaf differs.
#[cfg(feature = "store")]
pub(crate) fn parts_effectively_equal(
    objects: &impl ObjectRead,
    daw: &dyn Daw,
    a: &PartEntry,
    b: &PartEntry,
) -> Result<bool, StoreError> {
    if a.kind == b.kind && a.tag == b.tag && a.id == b.id && a.leaves == b.leaves {
        return Ok(true);
    }
    if a.kind != b.kind || a.tag != b.tag || a.id != b.id || a.leaves.len() != b.leaves.len() {
        return Ok(false);
    }
    let mut differing_blobs = Vec::new();
    for (la, lb) in a.leaves.iter().zip(&b.leaves) {
        if la.kind != lb.kind || la.tag != lb.tag {
            return Ok(false);
        }
        if la.object == lb.object {
            continue;
        }
        match la.kind {
            LeafKind::Text => return Ok(false),
            LeafKind::Blob => differing_blobs.push((la, lb)),
        }
    }
    for (la, lb) in differing_blobs {
        let a_bytes = read_leaf(objects, &la.object)?;
        let b_bytes = read_leaf(objects, &lb.object)?;
        if daw.blob_diff_digest(la.tag.as_deref(), &a_bytes)
            != daw.blob_diff_digest(lb.tag.as_deref(), &b_bytes)
        {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Returns whether two stored trees are effectively equal once differing `LeafKind::Blob` leaves
/// are compared through [`Daw::blob_diff_digest`]. Gap text leaves (locators, scale) are compared
/// by exact object id.
#[cfg(feature = "store")]
pub(crate) fn trees_effectively_equal(
    objects: &impl ObjectRead,
    daw: &dyn Daw,
    a_tree_id: &ObjectId,
    b_tree_id: &ObjectId,
) -> Result<bool, StoreError> {
    if a_tree_id == b_tree_id {
        return Ok(true);
    }
    let a_tree = read_tree_object(objects, a_tree_id)?;
    let b_tree = read_tree_object(objects, b_tree_id)?;
    if a_tree.parts.len() != b_tree.parts.len() {
        return Ok(false);
    }
    for (pa, pb) in a_tree.parts.iter().zip(&b_tree.parts) {
        if !parts_effectively_equal(objects, daw, pa, pb)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Joins two paired parts into diffable XML buffers, keeping zero-read `blob:<object-id>` markers
/// for unchanged blobs and substituting `blob:<normalized-digest>` only for differing `Blob`
/// leaves so normalized-equal plugin blobs match across sides.
#[cfg(feature = "store")]
pub(crate) fn part_diff_bytes_paired(
    objects: &impl ObjectRead,
    daw: &dyn Daw,
    a_part: &PartEntry,
    b_part: &PartEntry,
) -> Result<(Vec<u8>, Vec<u8>), StoreError> {
    let shared_blobs: HashSet<ObjectId> = {
        let a_blobs: HashSet<ObjectId> = a_part
            .leaves
            .iter()
            .filter(|l| l.kind == LeafKind::Blob)
            .map(|l| l.object)
            .collect();
        b_part
            .leaves
            .iter()
            .filter(|l| l.kind == LeafKind::Blob && a_blobs.contains(&l.object))
            .map(|l| l.object)
            .collect()
    };

    let render = |part: &PartEntry| -> Result<Vec<u8>, StoreError> {
        let mut out = Vec::new();
        for leaf in &part.leaves {
            match leaf.kind {
                LeafKind::Text => {
                    let bytes = read_leaf(objects, &leaf.object)?;
                    out.extend_from_slice(&bytes);
                }
                LeafKind::Blob => {
                    out.extend_from_slice(b"blob:");
                    if shared_blobs.contains(&leaf.object) {
                        out.extend_from_slice(leaf.object.to_string().as_bytes());
                    } else {
                        let bytes = read_leaf(objects, &leaf.object)?;
                        let digest = daw.blob_diff_digest(leaf.tag.as_deref(), &bytes);
                        out.extend_from_slice(hex::encode(digest).as_bytes());
                    }
                }
            }
        }
        Ok(out)
    };

    Ok((render(a_part)?, render(b_part)?))
}

/// Parses a time signature string like `"3/4"` or `"6/8"` into quarter-note beats per bar.
pub(crate) fn beats_per_bar_from_time_sig(time_sig: Option<&str>) -> Option<f64> {
    let (num, den) = time_sig?.trim().split_once('/')?;
    let num: f64 = num.trim().parse().ok()?;
    let den: f64 = den.trim().parse().ok()?;
    if num > 0.0 && den > 0.0 && num.is_finite() && den.is_finite() {
        Some(num * (4.0 / den))
    } else {
        None
    }
}

fn cap_part_diff(part: &mut DeepPartDiff, truncated: &mut bool) {
    if part.devices.len() > MAX_DEEP_DEVICES_PER_PART {
        part.devices.truncate(MAX_DEEP_DEVICES_PER_PART);
        *truncated = true;
    }
    for dev in &mut part.devices {
        if dev.params.len() > MAX_DEEP_PARAMS_PER_DEVICE {
            let extra = dev.params.len() - MAX_DEEP_PARAMS_PER_DEVICE;
            dev.params.truncate(MAX_DEEP_PARAMS_PER_DEVICE);
            dev.more_params_count = Some(dev.more_params_count.unwrap_or(0) + extra);
        }
    }
    if part.clips.len() > MAX_DEEP_CLIPS_PER_TRACK {
        part.clips.truncate(MAX_DEEP_CLIPS_PER_TRACK);
        *truncated = true;
    }
    if part.automation.len() > MAX_DEEP_AUTOMATION_PER_PART {
        part.automation.truncate(MAX_DEEP_AUTOMATION_PER_PART);
        *truncated = true;
    }
}

/// Computes a structured [`DeepDiff`] between two trees using ONLY `Tree` objects and `LeafKind::Text` leaves.
/// `LeafKind::Blob` leaves are never read from `objects` and are substituted with `blob:<object-id>` markers.
pub fn deep_diff(
    objects: &impl ObjectRead,
    daw: &dyn Daw,
    from_tree: ObjectId,
    from_meta: Option<&SetMeta>,
    to_tree: ObjectId,
    to_meta: Option<&SetMeta>,
    samples_replaced: Vec<String>,
) -> Result<DeepDiff, StoreError> {
    deep_diff_inner(
        objects,
        daw,
        from_tree,
        from_meta,
        to_tree,
        to_meta,
        samples_replaced,
        false,
    )
}

/// Store-backed [`DeepDiff`] that applies [`Daw::blob_diff_digest`] to differing `LeafKind::Blob`
/// leaves so untouched plugins with volatile runtime state are omitted.
#[cfg(feature = "store")]
pub(crate) fn deep_diff_normalized(
    objects: &impl ObjectRead,
    daw: &dyn Daw,
    from_tree: ObjectId,
    from_meta: Option<&SetMeta>,
    to_tree: ObjectId,
    to_meta: Option<&SetMeta>,
    samples_replaced: Vec<String>,
) -> Result<DeepDiff, StoreError> {
    deep_diff_inner(
        objects,
        daw,
        from_tree,
        from_meta,
        to_tree,
        to_meta,
        samples_replaced,
        true,
    )
}

#[allow(clippy::too_many_arguments)]
fn deep_diff_inner(
    objects: &impl ObjectRead,
    daw: &dyn Daw,
    from_tree: ObjectId,
    from_meta: Option<&SetMeta>,
    to_tree: ObjectId,
    to_meta: Option<&SetMeta>,
    samples_replaced: Vec<String>,
    normalize_blobs: bool,
) -> Result<DeepDiff, StoreError> {
    let a_tree = read_tree_object(objects, &from_tree)?;
    if from_tree == to_tree {
        return Ok(DeepDiff {
            tracks: Vec::new(),
            sections: Vec::new(),
            samples_replaced,
            truncated: false,
        });
    }
    let b_tree = read_tree_object(objects, &to_tree)?;

    let a_parts = keyed(&a_tree);
    let b_parts = keyed(&b_tree);
    let a_by_key: HashMap<&PartKey, (&[u8; 32], &PartEntry)> = a_parts
        .iter()
        .map(|p| (&p.key, (&p.digest, p.part)))
        .collect();
    let b_keys: HashSet<&PartKey> = b_parts.iter().map(|p| &p.key).collect();

    let return_names: Vec<String> = to_meta
        .or(from_meta)
        .and_then(|m| m.structure.as_ref())
        .map(|s| {
            s.tracks
                .iter()
                .filter(|t| t.kind == TrackKind::Return)
                .map(|t| t.name.clone())
                .collect()
        })
        .unwrap_or_default();

    let mut gap_bytes = Vec::new();
    for part in &b_tree.parts {
        if part.kind == PartKind::Gap {
            for leaf in &part.leaves {
                if leaf.kind == LeafKind::Text {
                    let bytes = read_leaf(objects, &leaf.object)?;
                    gap_bytes.extend_from_slice(&bytes);
                }
            }
        }
    }

    let part_ctx = PartDiffContext {
        return_names,
        locators: daw.extract_locators(&gap_bytes),
        beats_per_bar: beats_per_bar_from_time_sig(
            to_meta
                .or(from_meta)
                .and_then(|m| m.time_signature.as_deref()),
        ),
    };

    let a_positions = from_meta
        .and_then(|m| m.structure.as_ref())
        .map(|s| track_positions(&s.tracks));
    let b_positions = to_meta
        .and_then(|m| m.structure.as_ref())
        .map(|s| track_positions(&s.tracks));

    let mut tracks = Vec::new();
    let mut sections = Vec::new();
    let mut truncated = false;

    let a_digests = from_meta.and_then(|m| m.blob_digests.as_ref());
    let b_digests = to_meta.and_then(|m| m.blob_digests.as_ref());

    for entry in &b_parts {
        let before = a_by_key.get(&entry.key);
        let differs = before.is_none_or(|(digest, _)| *digest != &entry.digest);
        if !differs {
            continue;
        }
        if let Some((_, earlier_part)) = before
            && parts_equal_via_digests(earlier_part, a_digests, entry.part, b_digests)
        {
            continue;
        }
        #[cfg(feature = "store")]
        if normalize_blobs
            && let Some((_, earlier_part)) = before
            && parts_effectively_equal(objects, daw, earlier_part, entry.part)?
        {
            continue;
        }
        #[cfg(not(feature = "store"))]
        let _ = normalize_blobs;
        if entry.key.track {
            if tracks.len() >= MAX_DEEP_TRACKS {
                truncated = true;
                continue;
            }
            let current = find_track(entry.part, to_meta);
            let id = entry
                .part
                .id
                .as_deref()
                .and_then(|raw| raw.parse::<i64>().ok())
                .or_else(|| current.and_then(|(_, t)| t.id));
            let kind = current
                .map(|(_, t)| t.kind)
                .unwrap_or_else(|| daw.infer_track_kind(entry.part.tag.as_deref()));
            let group_path = current
                .map(|(_, t)| group_path(t, to_meta))
                .unwrap_or_default();

            match before {
                None => {
                    let after_bytes = part_diff_bytes_with_digests(objects, entry.part, b_digests)?;
                    let mut part_diff =
                        daw.diff_part(entry.part.tag.as_deref(), &[], &after_bytes, &part_ctx);
                    cap_part_diff(&mut part_diff, &mut truncated);
                    tracks.push(DeepTrackDiff {
                        id,
                        name: track_name(entry.part, to_meta),
                        previous_name: None,
                        kind,
                        status: DeepChangeStatus::Added,
                        group_path,
                        mixer: None,
                        routing: None,
                        frozen: None,
                        devices: part_diff.devices,
                        clips: part_diff.clips,
                        automation: part_diff.automation,
                    });
                }
                Some((_, earlier_part)) => {
                    let earlier = find_track(earlier_part, from_meta);
                    let previous_name = match (earlier, current) {
                        (Some((ai, et)), Some((bi, ct)))
                            if et.name != ct.name
                                && !daw.is_track_renumber(
                                    et,
                                    a_positions
                                        .as_ref()
                                        .and_then(|p| p.get(ai).copied())
                                        .unwrap_or(0),
                                    ct,
                                    b_positions
                                        .as_ref()
                                        .and_then(|p| p.get(bi).copied())
                                        .unwrap_or(0),
                                ) =>
                        {
                            Some(et.name.clone())
                        }
                        _ => None,
                    };
                    let (before_bytes, after_bytes) = {
                        #[cfg(feature = "store")]
                        if normalize_blobs && (a_digests.is_none() || b_digests.is_none()) {
                            part_diff_bytes_paired(objects, daw, earlier_part, entry.part)?
                        } else {
                            (
                                part_diff_bytes_with_digests(objects, earlier_part, a_digests)?,
                                part_diff_bytes_with_digests(objects, entry.part, b_digests)?,
                            )
                        }
                        #[cfg(not(feature = "store"))]
                        {
                            (
                                part_diff_bytes_with_digests(objects, earlier_part, a_digests)?,
                                part_diff_bytes_with_digests(objects, entry.part, b_digests)?,
                            )
                        }
                    };
                    let mut part_diff = daw.diff_part(
                        entry.part.tag.as_deref(),
                        &before_bytes,
                        &after_bytes,
                        &part_ctx,
                    );
                    cap_part_diff(&mut part_diff, &mut truncated);
                    tracks.push(DeepTrackDiff {
                        id,
                        name: track_name(entry.part, to_meta),
                        previous_name,
                        kind,
                        status: DeepChangeStatus::Changed,
                        group_path,
                        mixer: part_diff.mixer.filter(|m| !m.is_empty()),
                        routing: part_diff.routing.filter(|r| !r.is_empty()),
                        frozen: part_diff.frozen,
                        devices: part_diff.devices,
                        clips: part_diff.clips,
                        automation: part_diff.automation,
                    });
                }
            }
        } else {
            if sections.len() >= MAX_DEEP_SECTIONS {
                truncated = true;
                continue;
            }
            let (status, mut part_diff) = match before {
                None => {
                    let after_bytes = part_diff_bytes_with_digests(objects, entry.part, b_digests)?;
                    let mut diff =
                        daw.diff_part(entry.part.tag.as_deref(), &[], &after_bytes, &part_ctx);
                    diff.mixer = None;
                    (DeepChangeStatus::Added, diff)
                }
                Some((_, earlier_part)) => {
                    let (before_bytes, after_bytes) = {
                        #[cfg(feature = "store")]
                        if normalize_blobs && (a_digests.is_none() || b_digests.is_none()) {
                            part_diff_bytes_paired(objects, daw, earlier_part, entry.part)?
                        } else {
                            (
                                part_diff_bytes_with_digests(objects, earlier_part, a_digests)?,
                                part_diff_bytes_with_digests(objects, entry.part, b_digests)?,
                            )
                        }
                        #[cfg(not(feature = "store"))]
                        {
                            (
                                part_diff_bytes_with_digests(objects, earlier_part, a_digests)?,
                                part_diff_bytes_with_digests(objects, entry.part, b_digests)?,
                            )
                        }
                    };
                    let diff = daw.diff_part(
                        entry.part.tag.as_deref(),
                        &before_bytes,
                        &after_bytes,
                        &part_ctx,
                    );
                    (DeepChangeStatus::Changed, diff)
                }
            };
            cap_part_diff(&mut part_diff, &mut truncated);
            sections.push(DeepSectionDiff {
                tag: section_name(entry.part),
                status,
                mixer: part_diff.mixer.filter(|m| !m.is_empty()),
                devices: part_diff.devices,
                automation: part_diff.automation,
                details: part_diff.details,
            });
        }
    }

    for entry in &a_parts {
        if b_keys.contains(&entry.key) {
            continue;
        }
        if entry.key.track {
            if tracks.len() >= MAX_DEEP_TRACKS {
                truncated = true;
                continue;
            }
            let found = find_track(entry.part, from_meta);
            let id = entry
                .part
                .id
                .as_deref()
                .and_then(|raw| raw.parse::<i64>().ok())
                .or_else(|| found.and_then(|(_, t)| t.id));
            let kind = found
                .map(|(_, t)| t.kind)
                .unwrap_or_else(|| daw.infer_track_kind(entry.part.tag.as_deref()));
            let group_path = found
                .map(|(_, t)| group_path(t, from_meta))
                .unwrap_or_default();
            let before_bytes = part_diff_bytes_with_digests(objects, entry.part, a_digests)?;
            let mut part_diff =
                daw.diff_part(entry.part.tag.as_deref(), &before_bytes, &[], &part_ctx);
            cap_part_diff(&mut part_diff, &mut truncated);
            tracks.push(DeepTrackDiff {
                id,
                name: track_name(entry.part, from_meta),
                previous_name: None,
                kind,
                status: DeepChangeStatus::Removed,
                group_path,
                mixer: None,
                routing: None,
                frozen: None,
                devices: part_diff.devices,
                clips: part_diff.clips,
                automation: part_diff.automation,
            });
        } else {
            if sections.len() >= MAX_DEEP_SECTIONS {
                truncated = true;
                continue;
            }
            let before_bytes = part_diff_bytes(objects, entry.part)?;
            let mut part_diff =
                daw.diff_part(entry.part.tag.as_deref(), &before_bytes, &[], &part_ctx);
            part_diff.mixer = None;
            cap_part_diff(&mut part_diff, &mut truncated);
            sections.push(DeepSectionDiff {
                tag: section_name(entry.part),
                status: DeepChangeStatus::Removed,
                mixer: None,
                devices: part_diff.devices,
                automation: part_diff.automation,
                details: part_diff.details,
            });
        }
    }

    Ok(DeepDiff {
        tracks,
        sections,
        samples_replaced,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};

    use serde_json::json;

    use super::*;
    use crate::daw::{Backup, DawError};
    use crate::meta::{SetStructure, StructureTrack};
    use crate::store::{LeafEntry, ObjectKind, TreeObject, encode_tree};
    use crate::tree::Tree;

    /// In-memory object reader that records every `get` call and panics if any
    /// forbidden (`LeafKind::Blob`) object id is ever requested.
    struct SpyObjects {
        objects: HashMap<ObjectId, (ObjectKind, Vec<u8>)>,
        forbidden_blobs: HashSet<ObjectId>,
        reads: RefCell<Vec<ObjectId>>,
    }

    impl SpyObjects {
        fn new() -> Self {
            Self {
                objects: HashMap::new(),
                forbidden_blobs: HashSet::new(),
                reads: RefCell::new(Vec::new()),
            }
        }

        fn put_text(&mut self, bytes: &[u8]) -> ObjectId {
            let id = ObjectId::of(ObjectKind::Blob, bytes);
            self.objects.insert(id, (ObjectKind::Blob, bytes.to_vec()));
            id
        }

        fn register_forbidden_blob(&mut self, bytes: &[u8]) -> ObjectId {
            let id = ObjectId::of(ObjectKind::Blob, bytes);
            self.forbidden_blobs.insert(id);
            id
        }

        fn put_tree(&mut self, tree: &TreeObject) -> ObjectId {
            let bytes = encode_tree(tree);
            let id = ObjectId::of(ObjectKind::Tree, &bytes);
            self.objects.insert(id, (ObjectKind::Tree, bytes));
            id
        }
    }

    impl ObjectRead for SpyObjects {
        fn get(&self, id: &ObjectId) -> Result<(ObjectKind, Vec<u8>), StoreError> {
            assert!(
                !self.forbidden_blobs.contains(id),
                "deep_diff must NEVER read a LeafKind::Blob object ({id})"
            );
            self.reads.borrow_mut().push(*id);
            self.objects
                .get(id)
                .cloned()
                .ok_or(StoreError::Missing(*id))
        }
    }

    /// Minimal test DAW that echoes received before/after byte strings into device blob changes
    /// and extracts locators from `LOC=<beat>:<name>` lines.
    struct StubDaw;

    impl Daw for StubDaw {
        fn id(&self) -> &'static str {
            "stub"
        }
        fn display_name(&self) -> &'static str {
            "Stub"
        }
        fn set_extensions(&self) -> &'static [&'static str] {
            &["stub"]
        }
        fn managed_subfolders(&self) -> &'static [&'static str] {
            &[]
        }
        fn is_project_folder(&self, _: &Path) -> bool {
            false
        }
        fn find_sets(&self, _: &Path) -> std::io::Result<Vec<PathBuf>> {
            Ok(vec![])
        }
        fn decode(&self, _: &[u8]) -> Result<Vec<u8>, DawError> {
            Err(DawError::Unsupported)
        }
        fn encode(&self, _: &[u8]) -> Result<Vec<u8>, DawError> {
            Err(DawError::Unsupported)
        }
        fn split(&self, _: &[u8]) -> Result<Tree, DawError> {
            Err(DawError::Unsupported)
        }
        fn mask(&self, text: &[u8], _: &mut Vec<String>) -> Vec<u8> {
            text.to_vec()
        }
        fn unmask(&self, _: &[u8], _: &[String]) -> Result<(Vec<u8>, usize), DawError> {
            Err(DawError::Unsupported)
        }
        fn parse(&self, _: &[u8]) -> Result<SetMeta, DawError> {
            Err(DawError::Unsupported)
        }
        fn list_backups(&self, _: &Path) -> std::io::Result<Vec<Backup>> {
            Ok(vec![])
        }
        fn extract_locators(&self, gap_text: &[u8]) -> Vec<(f64, String)> {
            let text = std::str::from_utf8(gap_text).unwrap_or("");
            let mut out = Vec::new();
            for line in text.lines() {
                if let Some(rest) = line.strip_prefix("LOC=")
                    && let Some((beat, name)) = rest.split_once(':')
                    && let Ok(beat) = beat.parse::<f64>()
                {
                    out.push((beat, name.to_string()));
                }
            }
            out.sort_by(|a, b| a.0.total_cmp(&b.0));
            out
        }
        fn diff_part(
            &self,
            tag: Option<&str>,
            before: &[u8],
            after: &[u8],
            context: &PartDiffContext,
        ) -> DeepPartDiff {
            let before_s = std::str::from_utf8(before).unwrap_or("");
            let after_s = std::str::from_utf8(after).unwrap_or("");
            let mut part = DeepPartDiff::default();
            if before_s != after_s && (before_s.contains("blob:") || after_s.contains("blob:")) {
                part.devices.push(DeepDeviceDiff {
                    name: "Serum 2".to_string(),
                    tag: "PluginDevice".to_string(),
                    status: DeepChangeStatus::Changed,
                    is_plugin: true,
                    bypassed: None,
                    params: Vec::new(),
                    more_params_count: None,
                    blob_changed: true,
                    rack_changed: false,
                });
            }
            if let Some(target) = context.return_names.first()
                && after_s.contains("SEND")
            {
                part.mixer = Some(DeepMixerDiff {
                    volume_db: None,
                    pan: None,
                    muted: None,
                    sends: vec![DeepSendDiff {
                        target: target.clone(),
                        from_db: None,
                        to_db: Some(-6.0),
                    }],
                });
            }
            if let Some((_, loc)) = context.locators.first()
                && after_s.contains("CLIP")
            {
                part.clips.push(DeepClipDiff {
                    kind: DeepClipKind::Midi,
                    name: "Lead".to_string(),
                    status: DeepChangeStatus::Added,
                    sample_name: None,
                    bar_range: Some([1.0, 5.0]),
                    locator: Some(loc.clone()),
                    disabled: None,
                    content_changed: false,
                    midi_summary: Some(DeepMidiSummary {
                        note_count_before: 0,
                        note_count_after: 4,
                        min_key: Some(60),
                        max_key: Some(67),
                        max_polyphony: 3,
                    }),
                });
            }
            if tag == Some("Scenes") && before_s != after_s {
                part.details.push("added scene \"Chorus\"".to_string());
            }
            part
        }
    }

    #[test]
    fn never_reads_blob_leaves_and_substitutes_blob_markers() {
        let mut store = SpyObjects::new();
        let gap_text = store.put_text(b"LOC=0:Intro\nLOC=64:Chorus\n");
        let track_prefix = store.put_text(b"<AudioTrack><ProcessorState>");
        let track_suffix = store.put_text(b"</ProcessorState>SEND CLIP</AudioTrack>");
        let blob_before = store.register_forbidden_blob(b"opaque-plugin-state-v1");
        let blob_after = store.register_forbidden_blob(b"opaque-plugin-state-v2");

        let from_tree = store.put_tree(&TreeObject {
            parts: vec![
                PartEntry {
                    kind: PartKind::Gap,
                    tag: None,
                    id: None,
                    leaves: vec![LeafEntry {
                        kind: LeafKind::Text,
                        tag: None,
                        object: gap_text,
                    }],
                },
                PartEntry {
                    kind: PartKind::Track,
                    tag: Some("AudioTrack".into()),
                    id: Some("1".into()),
                    leaves: vec![
                        LeafEntry {
                            kind: LeafKind::Text,
                            tag: None,
                            object: track_prefix,
                        },
                        LeafEntry {
                            kind: LeafKind::Blob,
                            tag: Some("ProcessorState".into()),
                            object: blob_before,
                        },
                        LeafEntry {
                            kind: LeafKind::Text,
                            tag: None,
                            object: track_suffix,
                        },
                    ],
                },
            ],
        });
        let to_tree = store.put_tree(&TreeObject {
            parts: vec![
                PartEntry {
                    kind: PartKind::Gap,
                    tag: None,
                    id: None,
                    leaves: vec![LeafEntry {
                        kind: LeafKind::Text,
                        tag: None,
                        object: gap_text,
                    }],
                },
                PartEntry {
                    kind: PartKind::Track,
                    tag: Some("AudioTrack".into()),
                    id: Some("1".into()),
                    leaves: vec![
                        LeafEntry {
                            kind: LeafKind::Text,
                            tag: None,
                            object: track_prefix,
                        },
                        LeafEntry {
                            kind: LeafKind::Blob,
                            tag: Some("ProcessorState".into()),
                            object: blob_after,
                        },
                        LeafEntry {
                            kind: LeafKind::Text,
                            tag: None,
                            object: track_suffix,
                        },
                    ],
                },
            ],
        });

        let meta = SetMeta {
            time_signature: Some("4/4".into()),
            structure: Some(SetStructure {
                tracks: vec![
                    StructureTrack {
                        kind: TrackKind::Group,
                        name: "SYNTHS".into(),
                        devices: vec![],
                        id: Some(10),
                        group_id: None,
                        color: None,
                    },
                    StructureTrack {
                        kind: TrackKind::Audio,
                        name: "Lead".into(),
                        devices: vec!["Serum 2".into()],
                        id: Some(1),
                        group_id: Some(10),
                        color: None,
                    },
                    StructureTrack {
                        kind: TrackKind::Return,
                        name: "A Reverb".into(),
                        devices: vec![],
                        id: Some(20),
                        group_id: None,
                        color: None,
                    },
                ],
                clips: None,
                scenes: None,
                plugins: None,
                truncated: None,
            }),
            ..SetMeta::default()
        };

        let diff = deep_diff(
            &store,
            &StubDaw,
            from_tree,
            Some(&meta),
            to_tree,
            Some(&meta),
            vec!["kick.wav".into()],
        )
        .unwrap();

        assert!(!diff.truncated);
        assert_eq!(diff.samples_replaced, vec!["kick.wav"]);
        assert_eq!(diff.tracks.len(), 1);
        let track = &diff.tracks[0];
        assert_eq!(track.id, Some(1));
        assert_eq!(track.name, "Lead");
        assert_eq!(track.kind, TrackKind::Audio);
        assert_eq!(track.status, DeepChangeStatus::Changed);
        assert_eq!(track.group_path, vec!["SYNTHS"]);
        assert!(track.devices[0].blob_changed);
        assert_eq!(track.mixer.as_ref().unwrap().sends[0].target, "A Reverb");
        assert_eq!(track.clips[0].locator.as_deref(), Some("Intro"));

        // Confirm zero blob reads happened.
        let reads = store.reads.borrow();
        assert!(!reads.contains(&blob_before));
        assert!(!reads.contains(&blob_after));
    }

    #[test]
    fn sets_truncated_when_track_cap_is_exceeded() {
        let mut store = SpyObjects::new();
        let text = store.put_text(b"<AudioTrack/>");
        let from_tree = store.put_tree(&TreeObject { parts: vec![] });
        let parts = (0..=MAX_DEEP_TRACKS)
            .map(|i| PartEntry {
                kind: PartKind::Track,
                tag: Some("AudioTrack".into()),
                id: Some(i.to_string()),
                leaves: vec![LeafEntry {
                    kind: LeafKind::Text,
                    tag: None,
                    object: text,
                }],
            })
            .collect();
        let to_tree = store.put_tree(&TreeObject { parts });

        let diff = deep_diff(&store, &StubDaw, from_tree, None, to_tree, None, vec![]).unwrap();
        assert!(diff.truncated);
        assert_eq!(diff.tracks.len(), MAX_DEEP_TRACKS);
    }

    #[test]
    fn json_serialization_matches_frozen_camel_case_contract() {
        let diff = DeepDiff {
            tracks: vec![DeepTrackDiff {
                id: Some(7),
                name: "Lead".into(),
                previous_name: Some("Synth 1".into()),
                kind: TrackKind::Midi,
                status: DeepChangeStatus::Changed,
                group_path: vec!["SYNTHS".into()],
                mixer: Some(DeepMixerDiff {
                    volume_db: Some(DeepValueChange {
                        from: Some(0.0),
                        to: Some(-6.0),
                    }),
                    pan: Some(DeepValueChange {
                        from: Some(0.0),
                        to: Some(0.5),
                    }),
                    muted: Some(DeepValueChange {
                        from: Some(false),
                        to: Some(true),
                    }),
                    sends: vec![DeepSendDiff {
                        target: "A Reverb".into(),
                        from_db: None,
                        to_db: Some(-8.0),
                    }],
                }),
                routing: Some(DeepRoutingDiff {
                    input: Some(DeepValueChange {
                        from: Some("All Ins".into()),
                        to: Some("Ext. In".into()),
                    }),
                    output: None,
                }),
                frozen: Some(DeepValueChange {
                    from: Some(false),
                    to: Some(true),
                }),
                devices: vec![DeepDeviceDiff {
                    name: "EQ Eight".into(),
                    tag: "Eq8".into(),
                    status: DeepChangeStatus::Changed,
                    is_plugin: false,
                    bypassed: Some(DeepValueChange {
                        from: Some(false),
                        to: Some(true),
                    }),
                    params: vec![DeepDeviceParamDiff {
                        name: "Band 1 Freq".into(),
                        from: Some("100".into()),
                        to: Some("250".into()),
                    }],
                    more_params_count: Some(2),
                    blob_changed: false,
                    rack_changed: false,
                }],
                clips: vec![DeepClipDiff {
                    kind: DeepClipKind::Midi,
                    name: "Chorus Chords".into(),
                    status: DeepChangeStatus::Changed,
                    sample_name: None,
                    bar_range: Some([17.0, 21.0]),
                    locator: Some("Chorus".into()),
                    disabled: Some(DeepValueChange {
                        from: Some(false),
                        to: Some(true),
                    }),
                    content_changed: true,
                    midi_summary: Some(DeepMidiSummary {
                        note_count_before: 1,
                        note_count_after: 3,
                        min_key: Some(60),
                        max_key: Some(67),
                        max_polyphony: 3,
                    }),
                }],
                automation: vec![DeepAutomationDiff {
                    target: "Volume".into(),
                    status: DeepChangeStatus::Changed,
                }],
            }],
            sections: vec![DeepSectionDiff {
                tag: "MainTrack".into(),
                status: DeepChangeStatus::Changed,
                mixer: None,
                devices: vec![],
                automation: vec![],
                details: vec![],
            }],
            samples_replaced: vec!["kick.wav".into()],
            truncated: false,
        };

        let expected = json!({
            "tracks": [{
                "id": 7,
                "name": "Lead",
                "previousName": "Synth 1",
                "kind": "midi",
                "status": "changed",
                "groupPath": ["SYNTHS"],
                "mixer": {
                    "volumeDb": { "from": 0.0, "to": -6.0 },
                    "pan": { "from": 0.0, "to": 0.5 },
                    "muted": { "from": false, "to": true },
                    "sends": [{ "target": "A Reverb", "fromDb": null, "toDb": -8.0 }]
                },
                "routing": {
                    "input": { "from": "All Ins", "to": "Ext. In" }
                },
                "frozen": { "from": false, "to": true },
                "devices": [{
                    "name": "EQ Eight",
                    "tag": "Eq8",
                    "status": "changed",
                    "isPlugin": false,
                    "bypassed": { "from": false, "to": true },
                    "params": [{ "name": "Band 1 Freq", "from": "100", "to": "250" }],
                    "moreParamsCount": 2,
                    "blobChanged": false,
                    "rackChanged": false
                }],
                "clips": [{
                    "kind": "midi",
                    "name": "Chorus Chords",
                    "status": "changed",
                    "barRange": [17.0, 21.0],
                    "locator": "Chorus",
                    "disabled": { "from": false, "to": true },
                    "contentChanged": true,
                    "midiSummary": {
                        "noteCountBefore": 1,
                        "noteCountAfter": 3,
                        "minKey": 60,
                        "maxKey": 67,
                        "maxPolyphony": 3
                    }
                }],
                "automation": [{ "target": "Volume", "status": "changed" }]
            }],
            "sections": [{
                "tag": "MainTrack",
                "status": "changed",
                "devices": [],
                "automation": [],
                "details": []
            }],
            "samplesReplaced": ["kick.wav"],
            "truncated": false
        });

        let value = serde_json::to_value(&diff).unwrap();
        assert_eq!(value, expected);
        let roundtrip: DeepDiff = serde_json::from_value(value).unwrap();
        assert_eq!(roundtrip, diff);
    }
}
