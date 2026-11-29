//! Isolated 2-lineage Ableton Live `.als` stitch spike (Epic 7 de-risking prototype).
//!
//! Demonstrates merging tracks added independently on two branches (`ours` and `theirs`) from a
//! common `base` Live Set without corrupting Live's internal ID spaces or mutating opaque plugin
//! blobs (`<ProcessorState>`, `<ControllerState>`, `<Buffer>`).
//!
//! Run synthetic 3-scenario suite from `packages/dit`:
//!   cargo run --example merge_spike -p dit-daw-ableton [-- <out_dir>]
//!
//! Run against real Ableton Live `.als` files from `packages/dit`:
//!   cargo run --example merge_spike -p dit-daw-ableton -- <base.als> <ours.als> <theirs.als> <out.als>
//!
//! Optionally pass an output directory via `MERGE_SPIKE_OUT` when running the synthetic suite.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use dit_core::{Daw, Leaf, LeafKind, Part, PartKind, SetMeta, TrackKind, Tree, join};
use dit_daw_ableton::Ableton;
use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};
use regex::Regex;

const DEFAULT_OUTPUT_DIR: &str = r"C:\Users\spenc\.gemini\antigravity\brain\2056ef17-eaf5-400a-b8b3-2f6778d434bf\scratch\merge-spike";

const TRACK_TAGS: [&str; 4] = ["AudioTrack", "MidiTrack", "ReturnTrack", "GroupTrack"];
const SECTION_TRACK_TAGS: [&str; 3] = ["MainTrack", "MasterTrack", "PreHearTrack"];
const ROUTING_PARENT_TAGS: [&str; 5] = [
    "AudioOutputRouting",
    "AudioInputRouting",
    "MidiOutputRouting",
    "MidiInputRouting",
    "Routable",
];
const PLUGIN_HOST_TAGS: [&str; 3] = ["PluginDevice", "AuPluginDevice", "VstPluginDevice"];
const BLOB_TAGS: [&str; 3] = ["Buffer", "ProcessorState", "ControllerState"];

/// Returns `true` for every Ableton Live element whose `Id` attribute allocates from the
/// document-wide `<LiveSet><NextPointeeId>` sequence:
/// - `<Pointee Id="...">`
/// - `<AutomationTarget Id="...">` (and any `*AutomationTarget`)
/// - `<ModulationTarget Id="...">` and sequencer modulation targets such as
///   `<VolumeModulationTarget>`, `<TranspositionModulationTarget>`,
///   `<TransientEnvelopeModulationTarget>`, `<GrainSizeModulationTarget>`,
///   `<FluxModulationTarget>`, `<SampleOffsetModulationTarget>`,
///   `<ComplexProFormantsModulationTarget>`, and `<ComplexProEnvelopeModulationTarget>`
/// - `<ControllerTargets.0 Id="...">` .. `<ControllerTargets.130 Id="...">` under
///   `<MidiControllers>` on MIDI tracks
fn is_pointee_def_tag(name: &str) -> bool {
    name == "Pointee"
        || name.ends_with("AutomationTarget")
        || name.ends_with("ModulationTarget")
        || name.starts_with("ControllerTargets.")
}

/// Matches Ableton cross-track routing targets such as:
///   AudioOut/Track.14
///   AudioOut/Track.14/TrackIn
///   AudioIn/Track.14/PostMixer
///   MidiOut/Track.16/TrackIn
///   MidiIn/Track.15
static ROUTING_TRACK_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(AudioOut|AudioIn|MidiOut|MidiIn)/Track\.([0-9]+)((?:[/.].*)?)$")
        .expect("routing track regex is valid")
});

// ============================================================================
// Exact byte-span XML scanner (Text leaves only; Blob leaves never scanned)
// ============================================================================

#[derive(Debug, Clone)]
struct AttrSpan {
    key: String,
    val_start: usize,
    val_end: usize,
    value: String,
}

#[derive(Debug)]
enum ScanEvent {
    Open {
        name: String,
        attrs: Vec<AttrSpan>,
        self_closing: bool,
    },
    Close {
        name: String,
    },
}

const DELIMITED: [(&[u8], &[u8]); 3] = [(b"<!--", b"-->"), (b"<![CDATA[", b"]]>"), (b"<?", b"?>")];

/// Walks `xml` bytes, invoking `on_event` for every open/self-closing/close tag while skipping
/// comments, CDATA sections, processing instructions, and declarations. Every attribute span carries
/// exact byte offsets inside `xml` so callers can apply surgical byte-slice replacements without
/// re-serializing XML or altering unrelated whitespace.
fn scan_xml_tags(
    xml: &[u8],
    mut on_event: impl FnMut(ScanEvent) -> Result<(), String>,
) -> Result<(), String> {
    let mut pos = 0;
    while let Some(rel) = xml[pos..].iter().position(|&b| b == b'<') {
        let start = pos + rel;
        let rest = &xml[start..];

        let mut handled_delimited = false;
        for (open, close) in DELIMITED {
            if rest.starts_with(open) {
                let end = find_bytes(xml, close, start + open.len())
                    .ok_or_else(|| format!("unterminated markup at byte {start}"))?;
                pos = end + close.len();
                handled_delimited = true;
                break;
            }
        }
        if handled_delimited {
            continue;
        }

        let end = find_tag_end(xml, start)?;
        let inner = &xml[start + 1..end - 1];
        if inner.starts_with(b"!") {
            pos = end;
            continue;
        }

        if let Some(close_name) = inner.strip_prefix(b"/") {
            let name = std::str::from_utf8(close_name.trim_ascii_end())
                .map_err(|e| format!("invalid utf-8 in closing tag: {e}"))?
                .to_owned();
            on_event(ScanEvent::Close { name })?;
            pos = end;
            continue;
        }

        let (body, self_closing) = match inner.strip_suffix(b"/") {
            Some(trimmed) => (trimmed, true),
            None => (inner, false),
        };
        let name_len = body
            .iter()
            .position(u8::is_ascii_whitespace)
            .unwrap_or(body.len());
        let name = std::str::from_utf8(&body[..name_len])
            .map_err(|e| format!("invalid utf-8 in tag name: {e}"))?
            .to_owned();
        let attrs_offset = start + 1 + name_len;
        let attrs = parse_attr_spans(&body[name_len..], attrs_offset)?;
        on_event(ScanEvent::Open {
            name,
            attrs,
            self_closing,
        })?;
        pos = end;
    }
    Ok(())
}

fn find_bytes(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    haystack
        .get(from..)?
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|off| from + off)
}

fn find_tag_end(doc: &[u8], start: usize) -> Result<usize, String> {
    let mut quote = None;
    for (i, &b) in doc.iter().enumerate().skip(start + 1) {
        match quote {
            Some(q) if b == q => quote = None,
            Some(_) => {}
            None if b == b'"' || b == b'\'' => quote = Some(b),
            None if b == b'>' => return Ok(i + 1),
            None => {}
        }
    }
    Err(format!("unterminated tag at byte {start}"))
}

fn parse_attr_spans(attrs: &[u8], base_offset: usize) -> Result<Vec<AttrSpan>, String> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < attrs.len() {
        while i < attrs.len() && attrs[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= attrs.len() {
            break;
        }
        let key_start = i;
        while i < attrs.len() && attrs[i] != b'=' && !attrs[i].is_ascii_whitespace() {
            i += 1;
        }
        let key_end = i;
        while i < attrs.len() && attrs[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= attrs.len() || attrs[i] != b'=' {
            break;
        }
        i += 1;
        while i < attrs.len() && attrs[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= attrs.len() || (attrs[i] != b'"' && attrs[i] != b'\'') {
            break;
        }
        let quote = attrs[i];
        i += 1;
        let val_start = i;
        while i < attrs.len() && attrs[i] != quote {
            i += 1;
        }
        let val_end = i;
        if i < attrs.len() {
            i += 1;
        }
        let key = std::str::from_utf8(&attrs[key_start..key_end])
            .map_err(|e| format!("invalid utf-8 in attribute key: {e}"))?
            .to_owned();
        let value = std::str::from_utf8(&attrs[val_start..val_end])
            .map_err(|e| format!("invalid utf-8 in attribute value: {e}"))?
            .to_owned();
        out.push(AttrSpan {
            key,
            val_start: base_offset + val_start,
            val_end: base_offset + val_end,
            value,
        });
    }
    Ok(out)
}

fn attr_span<'a>(attrs: &'a [AttrSpan], key: &str) -> Option<&'a AttrSpan> {
    attrs.iter().find(|a| a.key == key)
}

fn apply_edits(src: &[u8], edits: &mut [(usize, usize, String)]) -> Result<Vec<u8>, String> {
    if edits.is_empty() {
        return Ok(src.to_vec());
    }
    edits.sort_by_key(|(start, _, _)| *start);
    let mut out = Vec::with_capacity(src.len() + 64);
    let mut cursor = 0;
    for (start, end, replacement) in edits.iter() {
        if *start < cursor || *end > src.len() || *start > *end {
            return Err(format!(
                "invalid or overlapping edit range {start}..{end} (cursor {cursor})"
            ));
        }
        out.extend_from_slice(&src[cursor..*start]);
        out.extend_from_slice(replacement.as_bytes());
        cursor = *end;
    }
    out.extend_from_slice(&src[cursor..]);
    Ok(out)
}

// ============================================================================
// 2-lineage Ableton Live `.als` stitcher
// ============================================================================

#[derive(Debug, Default)]
struct IdScan {
    track_ids: HashSet<i64>,
    max_track_id: i64,
    pointee_ids: HashSet<i64>,
    max_pointee_id: i64,
    next_pointee_id: Option<i64>,
}

/// Scans all Text leaves in a slice of parts, skipping Blob leaves completely.
fn scan_parts_ids(parts: &[Part], part_is_standalone_track: bool) -> Result<IdScan, String> {
    let mut scan = IdScan::default();
    let mut stack: Vec<String> = Vec::new();
    for part in parts {
        if part_is_standalone_track {
            stack.clear();
        }
        for leaf in &part.leaves {
            if leaf.kind == LeafKind::Blob {
                continue;
            }
            scan_xml_tags(&leaf.bytes, |ev| {
                match ev {
                    ScanEvent::Open {
                        name,
                        attrs,
                        self_closing,
                    } => {
                        // Opaque plugin/sample blobs are never LiveSet XML structures (matches `split.rs`).
                        // Always push non-self-closing tags so closing tags keep `stack` balanced.
                        let in_blob = stack.iter().any(|tag| BLOB_TAGS.contains(&tag.as_str()));
                        if !in_blob {
                            let parent = stack.last().map(String::as_str);
                            let grand_parent = stack
                                .len()
                                .checked_sub(2)
                                .and_then(|i| stack.get(i))
                                .map(String::as_str);

                            if name == "NextPointeeId"
                                && parent == Some("LiveSet")
                                && let Some(v) = attr_span(&attrs, "Value")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                            {
                                scan.next_pointee_id = Some(v);
                            }

                            let is_track = if part_is_standalone_track {
                                stack.is_empty() && TRACK_TAGS.contains(&name.as_str())
                            } else {
                                parent == Some("Tracks")
                                    && grand_parent == Some("LiveSet")
                                    && TRACK_TAGS.contains(&name.as_str())
                            };
                            if is_track
                                && let Some(id) = attr_span(&attrs, "Id")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                            {
                                scan.track_ids.insert(id);
                                scan.max_track_id = scan.max_track_id.max(id);
                            }

                            if is_pointee_def_tag(&name)
                                && let Some(id) = attr_span(&attrs, "Id")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                            {
                                scan.pointee_ids.insert(id);
                                scan.max_pointee_id = scan.max_pointee_id.max(id);
                            }
                        }

                        if !self_closing {
                            stack.push(name);
                        }
                    }
                    ScanEvent::Close { .. } => {
                        stack.pop();
                    }
                }
                Ok(())
            })?;
        }
    }
    Ok(scan)
}

/// Reads `<LiveSet><NextPointeeId Value="..." />` from a split tree's Gap parts without scanning
/// track bodies.
fn scan_header_next_pointee_id(parts: &[Part]) -> Result<Option<i64>, String> {
    let mut stack: Vec<String> = Vec::new();
    let mut found = None;
    for part in parts {
        if part.kind != PartKind::Gap {
            continue;
        }
        for leaf in &part.leaves {
            if leaf.kind != LeafKind::Text {
                continue;
            }
            scan_xml_tags(&leaf.bytes, |ev| {
                match ev {
                    ScanEvent::Open {
                        name,
                        attrs,
                        self_closing,
                    } => {
                        if name == "NextPointeeId"
                            && stack.last().map(String::as_str) == Some("LiveSet")
                            && let Some(v) =
                                attr_span(&attrs, "Value").and_then(|a| a.value.parse::<i64>().ok())
                        {
                            found = Some(v);
                        }
                        if !self_closing {
                            stack.push(name);
                        }
                    }
                    ScanEvent::Close { .. } => {
                        stack.pop();
                    }
                }
                Ok(())
            })?;
            if found.is_some() {
                return Ok(found);
            }
        }
    }
    Ok(found)
}

/// Extracts a Track part's direct-child `<TrackGroupId Value="..." />` (returns `Some(gid)` for
/// `gid >= 0`, `None` for `-1` or absent).
fn extract_track_group_id(part: &Part) -> Result<Option<i64>, String> {
    let mut stack: Vec<String> = Vec::new();
    let mut found = None;
    for leaf in &part.leaves {
        if leaf.kind == LeafKind::Blob {
            continue;
        }
        scan_xml_tags(&leaf.bytes, |ev| {
            match ev {
                ScanEvent::Open {
                    name,
                    attrs,
                    self_closing,
                } => {
                    if stack.len() == 1
                        && name == "TrackGroupId"
                        && let Some(gid) =
                            attr_span(&attrs, "Value").and_then(|a| a.value.parse::<i64>().ok())
                        && gid >= 0
                    {
                        found = Some(gid);
                    }
                    if !self_closing {
                        stack.push(name);
                    }
                }
                ScanEvent::Close { .. } => {
                    stack.pop();
                }
            }
            Ok(())
        })?;
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(found)
}

#[derive(Debug, Default)]
struct StitchStats {
    theirs_tracks_added: usize,
    track_id_remaps: BTreeMap<i64, i64>,
    pointee_id_remaps: BTreeMap<i64, i64>,
    device_id_remaps: usize,
    clip_id_remaps: usize,
    note_id_remaps: usize,
    envelope_target_remaps: usize,
    track_group_id_remaps: usize,
    routing_target_remaps: Vec<(String, String)>,
    old_next_pointee_id: i64,
    new_next_pointee_id: i64,
}

struct StitchOutput {
    merged_xml: Vec<u8>,
    stats: StitchStats,
}

struct RemapPlan {
    track_id_map: BTreeMap<i64, i64>,
    pointee_id_map: BTreeMap<i64, i64>,
    /// Per-added-track device ID remap (container-local per `<Devices>`, occurrence order).
    device_id_maps: Vec<Vec<Option<i64>>>,
    /// Per-added-track arrangement clip ID remap (container-local per `<Events>`, occurrence order).
    arr_clip_id_maps: Vec<Vec<Option<i64>>>,
    /// Per-added-track, per-MidiClip note ID remap (container-local per `<MidiClip>`) and next ID.
    clip_note_plans: Vec<Vec<ClipNotePlan>>,
    new_next_pointee_id: i64,
    device_id_remaps: usize,
    clip_id_remaps: usize,
    note_id_remaps: usize,
}

#[derive(Debug, Default, Clone)]
struct ClipNotePlan {
    note_id_map: HashMap<i64, i64>,
    next_note_id: i64,
}

/// Builds complete remap tables across all tracks added on `theirs` BEFORE rewriting any XML so
/// forward references (e.g. `<AutomationEnvelopes>` preceding `<DeviceChain>`, or cross-track
/// routing referencing a track appearing later in `<Tracks>`) resolve cleanly in Pass 2.
///
/// Global Live namespaces (`Track Id`, `PointeeId`) are deduplicated across the entire set,
/// while container-local namespaces (`<Devices>`, `<ArrangerAutomation><Events>`, `<MidiClip>`
/// `NoteId`) are deduplicated strictly within their enclosing container so untouched XML stays
/// verbatim (Live itself reuses e.g. `<PluginDevice Id="2">` across separate tracks).
fn build_remap_plan(
    ours_scan: &IdScan,
    theirs_added: &[&Part],
    theirs_scan: &IdScan,
    theirs_header_next_pointee: Option<i64>,
) -> Result<RemapPlan, String> {
    // Initialize global allocators strictly above BOTH `ours` and `theirs_added` to prevent
    // transitive collisions (where remapping A -> B would collide with an unmapped theirs ID B).
    let mut next_track_id = ours_scan.max_track_id.max(theirs_scan.max_track_id) + 1;
    let mut next_pointee_id = ours_scan
        .next_pointee_id
        .unwrap_or(0)
        .max(theirs_header_next_pointee.unwrap_or(0))
        .max(ours_scan.max_pointee_id + 1)
        .max(theirs_scan.max_pointee_id + 1);

    let mut occupied_tracks = ours_scan.track_ids.clone();
    let mut occupied_pointees = ours_scan.pointee_ids.clone();

    let mut track_id_map = BTreeMap::new();
    let mut pointee_id_map = BTreeMap::new();
    let mut device_id_maps = Vec::with_capacity(theirs_added.len());
    let mut arr_clip_id_maps = Vec::with_capacity(theirs_added.len());
    let mut clip_note_plans = Vec::with_capacity(theirs_added.len());

    let mut device_id_remaps = 0usize;
    let mut clip_id_remaps = 0usize;
    let mut note_id_remaps = 0usize;

    for part in theirs_added {
        let mut track_devices = Vec::new();
        let mut track_clips = Vec::new();
        let mut track_note_plans: Vec<ClipNotePlan> = Vec::new();

        // Container-local scopes (supports nested <Devices> inside racks).
        let mut device_scopes: Vec<(HashSet<i64>, i64)> = Vec::new();
        let mut arr_clip_scope: Option<(HashSet<i64>, i64)> = None;
        let mut active_clip_idx: Option<usize> = None;
        let mut active_clip_notes: HashSet<i64> = HashSet::new();
        let mut active_clip_max_note: i64 = 0;

        let mut stack: Vec<String> = Vec::new();
        for leaf in &part.leaves {
            if leaf.kind == LeafKind::Blob {
                continue;
            }
            scan_xml_tags(&leaf.bytes, |ev| {
                match ev {
                    ScanEvent::Open {
                        name,
                        attrs,
                        self_closing,
                    } => {
                        let in_blob = stack.iter().any(|tag| BLOB_TAGS.contains(&tag.as_str()));
                        if !in_blob {
                            let parent = stack.last().map(String::as_str);
                            let grand_parent = stack
                                .len()
                                .checked_sub(2)
                                .and_then(|i| stack.get(i))
                                .map(String::as_str);

                            if stack.is_empty()
                                && TRACK_TAGS.contains(&name.as_str())
                                && let Some(old_id) = attr_span(&attrs, "Id")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                            {
                                if occupied_tracks.contains(&old_id) {
                                    let new_id = next_track_id;
                                    next_track_id += 1;
                                    occupied_tracks.insert(new_id);
                                    track_id_map.insert(old_id, new_id);
                                } else {
                                    occupied_tracks.insert(old_id);
                                }
                            }

                            if is_pointee_def_tag(&name)
                                && let Some(old_id) = attr_span(&attrs, "Id")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                            {
                                if occupied_pointees.contains(&old_id) {
                                    let new_id = next_pointee_id;
                                    next_pointee_id += 1;
                                    occupied_pointees.insert(new_id);
                                    pointee_id_map.insert(old_id, new_id);
                                } else {
                                    occupied_pointees.insert(old_id);
                                    next_pointee_id = next_pointee_id.max(old_id + 1);
                                }
                            }

                            if name == "Devices" && !self_closing {
                                device_scopes.push((HashSet::new(), 0));
                            } else if parent == Some("Devices")
                                && let Some((seen, max_id)) = device_scopes.last_mut()
                                && let Some(old_id) = attr_span(&attrs, "Id")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                            {
                                if seen.contains(&old_id) {
                                    let new_id = (*max_id + 1).max(old_id + 1);
                                    *max_id = new_id;
                                    seen.insert(new_id);
                                    track_devices.push(Some(new_id));
                                    device_id_remaps += 1;
                                } else {
                                    *max_id = (*max_id).max(old_id);
                                    seen.insert(old_id);
                                    track_devices.push(None);
                                }
                            }

                            if name == "Events"
                                && parent == Some("ArrangerAutomation")
                                && !self_closing
                            {
                                arr_clip_scope = Some((HashSet::new(), 0));
                            } else if matches!(name.as_str(), "MidiClip" | "AudioClip")
                                && parent == Some("Events")
                                && grand_parent == Some("ArrangerAutomation")
                                && let Some((seen, max_id)) = arr_clip_scope.as_mut()
                                && let Some(old_id) = attr_span(&attrs, "Id")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                            {
                                if seen.contains(&old_id) {
                                    let new_id = (*max_id + 1).max(old_id + 1);
                                    *max_id = new_id;
                                    seen.insert(new_id);
                                    track_clips.push(Some(new_id));
                                    clip_id_remaps += 1;
                                } else {
                                    *max_id = (*max_id).max(old_id);
                                    seen.insert(old_id);
                                    track_clips.push(None);
                                }
                            }

                            if name == "MidiClip" && !self_closing {
                                track_note_plans.push(ClipNotePlan::default());
                                active_clip_idx = Some(track_note_plans.len() - 1);
                                active_clip_notes.clear();
                                active_clip_max_note = 0;
                            }

                            if name == "MidiNoteEvent"
                                && let Some(clip_idx) = active_clip_idx
                                && let Some(old_note) = attr_span(&attrs, "NoteId")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                            {
                                let assigned = if active_clip_notes.contains(&old_note) {
                                    let new_note = (active_clip_max_note + 1).max(old_note + 1);
                                    active_clip_notes.insert(new_note);
                                    track_note_plans[clip_idx]
                                        .note_id_map
                                        .insert(old_note, new_note);
                                    note_id_remaps += 1;
                                    new_note
                                } else {
                                    active_clip_notes.insert(old_note);
                                    old_note
                                };
                                active_clip_max_note = active_clip_max_note.max(assigned);
                            }
                        }

                        if !self_closing {
                            stack.push(name);
                        }
                    }
                    ScanEvent::Close { name } => {
                        let in_blob = stack
                            .iter()
                            .take(stack.len().saturating_sub(1))
                            .any(|tag| BLOB_TAGS.contains(&tag.as_str()));
                        stack.pop();
                        if !in_blob {
                            if name == "Devices" {
                                device_scopes.pop();
                            }
                            if name == "Events"
                                && stack.last().map(String::as_str) == Some("ArrangerAutomation")
                            {
                                arr_clip_scope = None;
                            }
                            if name == "MidiClip"
                                && let Some(clip_idx) = active_clip_idx.take()
                            {
                                track_note_plans[clip_idx].next_note_id = active_clip_max_note + 1;
                            }
                        }
                    }
                }
                Ok(())
            })?;
        }

        device_id_maps.push(track_devices);
        arr_clip_id_maps.push(track_clips);
        clip_note_plans.push(track_note_plans);
    }

    Ok(RemapPlan {
        track_id_map,
        pointee_id_map,
        device_id_maps,
        arr_clip_id_maps,
        clip_note_plans,
        new_next_pointee_id: next_pointee_id,
        device_id_remaps,
        clip_id_remaps,
        note_id_remaps,
    })
}

/// Pass 2: rewrites one added track part's Text leaves according to `plan`, leaving every
/// `LeafKind::Blob` leaf completely untouched byte-for-byte.
fn rewrite_added_track(
    part: &Part,
    track_idx: usize,
    plan: &RemapPlan,
    stats: &mut StitchStats,
) -> Result<Part, String> {
    let mut new_part_id = part.id.clone();
    let mut new_leaves = Vec::with_capacity(part.leaves.len());

    let mut stack: Vec<String> = Vec::new();
    let mut device_cursor = 0usize;
    let mut arr_clip_cursor = 0usize;
    let mut midi_clip_cursor = 0usize;
    let mut active_midi_clip: Option<usize> = None;

    for leaf in &part.leaves {
        if leaf.kind == LeafKind::Blob {
            // Blobs (ProcessorState, ControllerState, Buffer) pass through verbatim.
            new_leaves.push(leaf.clone());
            continue;
        }

        let mut edits: Vec<(usize, usize, String)> = Vec::new();
        scan_xml_tags(&leaf.bytes, |ev| {
            match ev {
                ScanEvent::Open {
                    name,
                    attrs,
                    self_closing,
                } => {
                    // Opaque plugin/sample blobs are never LiveSet XML structures (matches `split.rs`).
                    let in_blob = stack.iter().any(|tag| BLOB_TAGS.contains(&tag.as_str()));
                    if !in_blob {
                        let parent = stack.last().map(String::as_str);
                        let grand_parent = stack
                            .len()
                            .checked_sub(2)
                            .and_then(|i| stack.get(i))
                            .map(String::as_str);

                        // 1. Track root Id
                        if stack.is_empty()
                            && TRACK_TAGS.contains(&name.as_str())
                            && let Some(span) = attr_span(&attrs, "Id")
                            && let Ok(old_id) = span.value.parse::<i64>()
                            && let Some(&new_id) = plan.track_id_map.get(&old_id)
                        {
                            let rep = new_id.to_string();
                            new_part_id = Some(rep.clone());
                            edits.push((span.val_start, span.val_end, rep));
                        }

                        // 2. Direct-child TrackGroupId
                        if stack.len() == 1
                            && name == "TrackGroupId"
                            && let Some(span) = attr_span(&attrs, "Value")
                            && let Ok(old_group) = span.value.parse::<i64>()
                            && old_group >= 0
                            && let Some(&new_group) = plan.track_id_map.get(&old_group)
                        {
                            edits.push((span.val_start, span.val_end, new_group.to_string()));
                            stats.track_group_id_remaps += 1;
                        }

                        // 3. Cross-track audio/MIDI routing (track I/O and device <SideChain><RoutedInput><Routable>)
                        if name == "Target"
                            && parent.is_some_and(|p| ROUTING_PARENT_TAGS.contains(&p))
                            && let Some(span) = attr_span(&attrs, "Value")
                            && let Some(caps) = ROUTING_TRACK_RE.captures(&span.value)
                        {
                            let prefix = &caps[1];
                            let old_tid: i64 = caps[2].parse().unwrap_or(-1);
                            let suffix = &caps[3];
                            if let Some(&new_tid) = plan.track_id_map.get(&old_tid) {
                                let new_target = format!("{prefix}/Track.{new_tid}{suffix}");
                                stats
                                    .routing_target_remaps
                                    .push((span.value.clone(), new_target.clone()));
                                edits.push((span.val_start, span.val_end, new_target));
                            }
                        }

                        // 4. Pointee definitions (Pointee, *AutomationTarget, *ModulationTarget, ControllerTargets.*)
                        if is_pointee_def_tag(&name)
                            && let Some(span) = attr_span(&attrs, "Id")
                            && let Ok(old_id) = span.value.parse::<i64>()
                            && let Some(&new_id) = plan.pointee_id_map.get(&old_id)
                        {
                            edits.push((span.val_start, span.val_end, new_id.to_string()));
                        }

                        // 5. Pointee references (EnvelopeTarget/PointeeId, MacroMapping/PointeeId, TargetId)
                        if matches!(name.as_str(), "PointeeId" | "TargetId")
                            && let Some(span) = attr_span(&attrs, "Value")
                            && let Ok(old_id) = span.value.parse::<i64>()
                            && old_id > 0
                            && let Some(&new_id) = plan.pointee_id_map.get(&old_id)
                        {
                            edits.push((span.val_start, span.val_end, new_id.to_string()));
                            if parent == Some("EnvelopeTarget") {
                                stats.envelope_target_remaps += 1;
                            }
                        }

                        // 6. Device IDs under <Devices> (only rewritten on intra-container collision)
                        if parent == Some("Devices")
                            && let Some(span) = attr_span(&attrs, "Id")
                            && span.value.parse::<i64>().is_ok()
                        {
                            if let Some(Some(new_dev_id)) = plan
                                .device_id_maps
                                .get(track_idx)
                                .and_then(|v| v.get(device_cursor))
                            {
                                edits.push((span.val_start, span.val_end, new_dev_id.to_string()));
                            }
                            device_cursor += 1;
                        }

                        // 7. Arrangement clip IDs under <ArrangerAutomation><Events>
                        if matches!(name.as_str(), "MidiClip" | "AudioClip")
                            && parent == Some("Events")
                            && grand_parent == Some("ArrangerAutomation")
                            && let Some(span) = attr_span(&attrs, "Id")
                            && span.value.parse::<i64>().is_ok()
                        {
                            if let Some(Some(new_clip_id)) = plan
                                .arr_clip_id_maps
                                .get(track_idx)
                                .and_then(|v| v.get(arr_clip_cursor))
                            {
                                edits.push((span.val_start, span.val_end, new_clip_id.to_string()));
                            }
                            arr_clip_cursor += 1;
                        }

                        // 8. MIDI clip NoteId & NoteIdGenerator/NextId
                        if name == "MidiClip" && !self_closing {
                            active_midi_clip = Some(midi_clip_cursor);
                            midi_clip_cursor += 1;
                        }

                        if matches!(name.as_str(), "MidiNoteEvent" | "PerNoteEventList")
                            && let Some(clip_idx) = active_midi_clip
                            && let Some(span) = attr_span(&attrs, "NoteId")
                            && let Ok(old_note) = span.value.parse::<i64>()
                            && let Some(&new_note) = plan
                                .clip_note_plans
                                .get(track_idx)
                                .and_then(|v| v.get(clip_idx))
                                .and_then(|cp| cp.note_id_map.get(&old_note))
                        {
                            edits.push((span.val_start, span.val_end, new_note.to_string()));
                        }

                        if name == "NextId"
                            && parent == Some("NoteIdGenerator")
                            && let Some(clip_idx) = active_midi_clip
                            && let Some(span) = attr_span(&attrs, "Value")
                            && let Some(cp) = plan
                                .clip_note_plans
                                .get(track_idx)
                                .and_then(|v| v.get(clip_idx))
                        {
                            let old_next = span.value.parse::<i64>().unwrap_or(1);
                            let target_next = old_next.max(cp.next_note_id);
                            if target_next != old_next {
                                edits.push((span.val_start, span.val_end, target_next.to_string()));
                            }
                        }
                    }

                    if !self_closing {
                        stack.push(name);
                    }
                }
                ScanEvent::Close { name } => {
                    let in_blob = stack
                        .iter()
                        .take(stack.len().saturating_sub(1))
                        .any(|tag| BLOB_TAGS.contains(&tag.as_str()));
                    if !in_blob && name == "MidiClip" {
                        active_midi_clip = None;
                    }
                    stack.pop();
                }
            }
            Ok(())
        })?;

        let updated = apply_edits(&leaf.bytes, &mut edits)?;
        new_leaves.push(Leaf {
            kind: LeafKind::Text,
            tag: leaf.tag.clone(),
            bytes: updated,
        });
    }

    Ok(Part {
        kind: part.kind,
        tag: part.tag.clone(),
        id: new_part_id,
        leaves: new_leaves,
    })
}

/// Updates `<NextPointeeId Value="..." />` in the header Gap part of `tree`.
fn update_next_pointee_id(tree: &mut Tree, new_value: i64) -> Result<(), String> {
    for part in &mut tree.parts {
        if part.kind != PartKind::Gap {
            continue;
        }
        for leaf in &mut part.leaves {
            if leaf.kind != LeafKind::Text {
                continue;
            }
            let mut edits = Vec::new();
            let mut stack: Vec<String> = Vec::new();
            scan_xml_tags(&leaf.bytes, |ev| {
                match ev {
                    ScanEvent::Open {
                        name,
                        attrs,
                        self_closing,
                    } => {
                        if name == "NextPointeeId"
                            && stack.last().map(String::as_str) == Some("LiveSet")
                            && let Some(span) = attr_span(&attrs, "Value")
                        {
                            edits.push((span.val_start, span.val_end, new_value.to_string()));
                        }
                        if !self_closing {
                            stack.push(name);
                        }
                    }
                    ScanEvent::Close { .. } => {
                        stack.pop();
                    }
                }
                Ok(())
            })?;
            if !edits.is_empty() {
                leaf.bytes = apply_edits(&leaf.bytes, &mut edits)?;
                return Ok(());
            }
        }
    }
    Err("could not locate <LiveSet><NextPointeeId> in ours header".to_string())
}

/// Finds the insertion index in `parts` immediately after the last contiguous member of
/// `group_id` (including nested child groups), or `None` if `group_id` is not present.
fn find_group_end_insert_idx(parts: &[Part], group_id: i64) -> Result<Option<usize>, String> {
    let group_str = group_id.to_string();
    let Some(group_idx) = parts.iter().position(|p| {
        p.kind == PartKind::Track
            && p.tag.as_deref() == Some("GroupTrack")
            && p.id.as_deref() == Some(group_str.as_str())
    }) else {
        return Ok(None);
    };
    let mut active_groups: HashSet<i64> = HashSet::from([group_id]);
    let mut insert_idx = group_idx + 1;
    while insert_idx < parts.len() {
        let p = &parts[insert_idx];
        if p.kind != PartKind::Track {
            break;
        }
        let member_gid = extract_track_group_id(p)?;
        if member_gid.is_some_and(|g| active_groups.contains(&g)) {
            if p.tag.as_deref() == Some("GroupTrack")
                && let Some(nested_id) = p.id.as_deref().and_then(|s| s.parse::<i64>().ok())
            {
                active_groups.insert(nested_id);
            }
            insert_idx += 1;
        } else {
            break;
        }
    }
    Ok(Some(insert_idx))
}

/// Stitches tracks added on `theirs` (relative to `base`) into `ours`.
fn stitch_als(base_raw: &[u8], ours_raw: &[u8], theirs_raw: &[u8]) -> Result<StitchOutput, String> {
    let base_xml = Ableton
        .decode(base_raw)
        .map_err(|e| format!("decode base: {e}"))?;
    let ours_xml = Ableton
        .decode(ours_raw)
        .map_err(|e| format!("decode ours: {e}"))?;
    let theirs_xml = Ableton
        .decode(theirs_raw)
        .map_err(|e| format!("decode theirs: {e}"))?;

    let base_tree = Ableton
        .split(&base_xml)
        .map_err(|e| format!("split base: {e}"))?;
    let mut merged_tree = Ableton
        .split(&ours_xml)
        .map_err(|e| format!("split ours: {e}"))?;
    let theirs_tree = Ableton
        .split(&theirs_xml)
        .map_err(|e| format!("split theirs: {e}"))?;

    let base_track_keys: HashSet<(Option<String>, Option<String>)> = base_tree
        .parts
        .iter()
        .filter(|p| p.kind == PartKind::Track)
        .map(|p| (p.tag.clone(), p.id.clone()))
        .collect();

    let theirs_added: Vec<&Part> = theirs_tree
        .parts
        .iter()
        .filter(|p| p.kind == PartKind::Track)
        .filter(|p| !base_track_keys.contains(&(p.tag.clone(), p.id.clone())))
        .collect();

    let ours_scan = scan_parts_ids(&merged_tree.parts, false)?;
    let theirs_owned: Vec<Part> = theirs_added.iter().map(|p| (*p).clone()).collect();
    let theirs_scan = scan_parts_ids(&theirs_owned, true)?;
    let theirs_header_next_pointee = scan_header_next_pointee_id(&theirs_tree.parts)?;

    let plan = build_remap_plan(
        &ours_scan,
        &theirs_added,
        &theirs_scan,
        theirs_header_next_pointee,
    )?;

    let mut stats = StitchStats {
        theirs_tracks_added: theirs_added.len(),
        track_id_remaps: plan.track_id_map.clone(),
        pointee_id_remaps: plan.pointee_id_map.clone(),
        device_id_remaps: plan.device_id_remaps,
        clip_id_remaps: plan.clip_id_remaps,
        note_id_remaps: plan.note_id_remaps,
        old_next_pointee_id: ours_scan.next_pointee_id.unwrap_or(0),
        new_next_pointee_id: plan.new_next_pointee_id,
        ..StitchStats::default()
    };

    let mut rewritten_regular = Vec::new();
    let mut rewritten_returns = Vec::new();
    for (idx, part) in theirs_added.iter().enumerate() {
        let rewritten = rewrite_added_track(part, idx, &plan, &mut stats)?;
        if rewritten.tag.as_deref() == Some("ReturnTrack") {
            rewritten_returns.push(rewritten);
        } else {
            rewritten_regular.push(rewritten);
        }
    }

    // Track IDs of GroupTracks already present in `ours` (before stitching `theirs`).
    let existing_group_ids: HashSet<i64> = merged_tree
        .parts
        .iter()
        .filter(|p| p.kind == PartKind::Track && p.tag.as_deref() == Some("GroupTrack"))
        .filter_map(|p| p.id.as_deref().and_then(|s| s.parse::<i64>().ok()))
        .collect();

    // Partition added regular/group tracks: tracks joining a pre-existing `ours` GroupTrack are
    // inserted right after that group's contiguous member block; all other regular/group tracks
    // (including newly added GroupTracks + their contiguous members) are spliced in order right
    // before the first ReturnTrack (or before `</Tracks>`).
    let mut into_existing_groups: Vec<(i64, Part)> = Vec::new();
    let mut trailing_regular: Vec<Part> = Vec::new();
    for part in rewritten_regular {
        if let Some(gid) = extract_track_group_id(&part)?
            && existing_group_ids.contains(&gid)
        {
            into_existing_groups.push((gid, part));
        } else {
            trailing_regular.push(part);
        }
    }

    for (gid, part) in into_existing_groups {
        if let Some(insert_idx) = find_group_end_insert_idx(&merged_tree.parts, gid)? {
            merged_tree.parts.insert(insert_idx, part);
        } else {
            trailing_regular.push(part);
        }
    }

    let tracks_close_gap_idx = merged_tree
        .parts
        .iter()
        .position(|p| {
            p.kind == PartKind::Gap
                && p.leaves
                    .iter()
                    .any(|l| find_bytes(&l.bytes, b"</Tracks>", 0).is_some())
        })
        .ok_or_else(|| "could not find </Tracks> gap in ours".to_string())?;

    let first_return_idx = merged_tree
        .parts
        .iter()
        .enumerate()
        .find(|(_, p)| p.kind == PartKind::Track && p.tag.as_deref() == Some("ReturnTrack"))
        .map_or(tracks_close_gap_idx, |(i, _)| i);

    let regular_count = trailing_regular.len();
    merged_tree
        .parts
        .splice(first_return_idx..first_return_idx, trailing_regular);
    let return_insert_idx = tracks_close_gap_idx + regular_count;
    merged_tree
        .parts
        .splice(return_insert_idx..return_insert_idx, rewritten_returns);

    update_next_pointee_id(&mut merged_tree, plan.new_next_pointee_id)?;
    let merged_xml = join(&merged_tree);
    Ok(StitchOutput { merged_xml, stats })
}

// ============================================================================
// Automated validator (XML well-formedness, ID/ref invariants, dit round-trip)
// ============================================================================

struct ValidationExpectations<'a> {
    name: &'a str,
    expected_tracks: usize,
    expected_regular_tracks: i64,
    expected_midi_clips: i64,
    expected_audio_clips: Option<i64>,
    expected_automation_envelopes: usize,
    expected_clip_envelopes: usize,
    expected_routing_track_refs: usize,
    require_stock_only: bool,
}

#[derive(Debug)]
struct ValidationReport {
    total_pointees: usize,
    max_pointee_id: i64,
    next_pointee_id: i64,
    automation_envelopes: usize,
    main_envelopes: usize,
    clip_envelopes: usize,
    routing_track_refs: usize,
    return_tracks: usize,
    scenes: usize,
    blob_count: usize,
    meta: SetMeta,
}

fn quick_attr(e: &BytesStart<'_>, wanted: &str) -> Option<String> {
    e.attributes().flatten().find_map(|a| {
        if a.key.as_ref() == wanted {
            Some(String::from_utf8_lossy(a.value.as_bytes()).into_owned())
        } else {
            None
        }
    })
}

fn validate_merged_als(
    als_bytes: &[u8],
    exp: &ValidationExpectations<'_>,
) -> Result<ValidationReport, String> {
    // 1. Gzip decode + re-encode round-trip.
    let xml = Ableton
        .decode(als_bytes)
        .map_err(|e| format!("[{}] decode failed: {e}", exp.name))?;
    let reencoded = Ableton
        .encode(&xml)
        .map_err(|e| format!("[{}] re-encode failed: {e}", exp.name))?;
    let redecoded = Ableton
        .decode(&reencoded)
        .map_err(|e| format!("[{}] re-decode failed: {e}", exp.name))?;
    if redecoded != xml {
        return Err(format!("[{}] encode/decode round-trip mismatch", exp.name));
    }

    // 2. dit split + join + mask_tree + unmask_tree + parse round-trip.
    let tree = Ableton
        .split(&xml)
        .map_err(|e| format!("[{}] split failed: {e}", exp.name))?;
    if join(&tree) != xml {
        return Err(format!("[{}] join(split(xml)) != xml", exp.name));
    }
    let blob_count = tree
        .parts
        .iter()
        .flat_map(|p| &p.leaves)
        .filter(|l| l.kind == LeafKind::Blob)
        .count();
    let (masked, side) = dit_core::mask_tree(&Ableton, &tree);
    let unmasked = dit_core::unmask_tree(&Ableton, &masked, &side)
        .map_err(|e| format!("[{}] unmask_tree failed: {e}", exp.name))?;
    if unmasked != xml {
        return Err(format!("[{}] unmask(mask(xml)) != xml", exp.name));
    }
    let meta = Ableton
        .parse(&xml)
        .map_err(|e| format!("[{}] Ableton::parse failed: {e}", exp.name))?;

    // 3. Full quick-xml well-formedness & semantic invariant audit.
    let mut reader = Reader::from_reader(xml.as_slice());
    let mut buf = Vec::new();
    let mut stack: Vec<String> = Vec::new();

    let mut next_pointee_id: Option<i64> = None;
    let mut all_pointees: HashSet<i64> = HashSet::new();
    let mut max_pointee_id: i64 = 0;

    // Per-track & per-section-track (MainTrack / MasterTrack / PreHearTrack) audit state
    let mut tracks: Vec<TrackAudit> = Vec::new();
    let mut current_track: Option<TrackAudit> = None;
    let mut section_tracks: Vec<SectionTrackAudit> = Vec::new();
    let mut current_section_track: Option<SectionTrackAudit> = None;

    let mut device_scopes: Vec<HashSet<i64>> = Vec::new();
    let mut current_arr_clips: Option<HashSet<i64>> = None;
    let mut current_clip_notes: Option<(HashSet<i64>, Vec<i64>, Option<i64>)> = None;
    let mut in_clip_envelope = false;
    let mut in_track_envelope = false;
    let mut plugin_hosts_found = 0usize;
    let mut sends_pre_count: Option<usize> = None;
    let mut scenes_count: Option<usize> = None;

    let mut ctx = AuditState {
        case_name: exp.name,
        next_pointee_id: &mut next_pointee_id,
        all_pointees: &mut all_pointees,
        max_pointee_id: &mut max_pointee_id,
        current_track: &mut current_track,
        current_section_track: &mut current_section_track,
        device_scopes: &mut device_scopes,
        current_arr_clips: &mut current_arr_clips,
        current_clip_notes: &mut current_clip_notes,
        in_clip_envelope: &mut in_clip_envelope,
        in_track_envelope: &mut in_track_envelope,
        plugin_hosts_found: &mut plugin_hosts_found,
        sends_pre_count: &mut sends_pre_count,
        scenes_count: &mut scenes_count,
    };

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = e.name().as_ref().to_owned();
                ctx.on_open(&name, &e, false, &stack)?;
                stack.push(name);
            }
            Ok(Event::Empty(e)) => {
                let name = e.name().as_ref().to_owned();
                ctx.on_open(&name, &e, true, &stack)?;
            }
            Ok(Event::End(e)) => {
                let name = e.name().as_ref().to_owned();
                let popped = stack.pop();
                if popped.as_deref() != Some(name.as_str()) {
                    return Err(format!(
                        "[{}] mismatched closing tag </{name}> (expected {:?})",
                        exp.name, popped
                    ));
                }
                let in_blob = stack.iter().any(|tag| BLOB_TAGS.contains(&tag.as_str()));
                if !in_blob {
                    if name == "Devices" {
                        ctx.device_scopes.pop();
                    }
                    if name == "Events"
                        && stack.last().map(String::as_str) == Some("ArrangerAutomation")
                    {
                        *ctx.current_arr_clips = None;
                    }
                    if name == "AutomationEnvelope" {
                        *ctx.in_track_envelope = false;
                    }
                    if name == "ClipEnvelope" {
                        *ctx.in_clip_envelope = false;
                    }
                    if name == "MidiClip"
                        && let Some((notes, per_note_refs, next_id)) = ctx.current_clip_notes.take()
                    {
                        for r in per_note_refs {
                            if !notes.contains(&r) {
                                return Err(format!(
                                    "[{}] PerNoteEventList references missing NoteId {r}",
                                    exp.name
                                ));
                            }
                        }
                        if let Some(&max_n) = notes.iter().max()
                            && let Some(gen_next) = next_id
                            && gen_next <= max_n
                        {
                            return Err(format!(
                                "[{}] NoteIdGenerator/NextId ({gen_next}) <= max NoteId ({max_n})",
                                exp.name
                            ));
                        }
                    }
                    if stack.len() == 3
                        && stack[0] == "Ableton"
                        && stack[1] == "LiveSet"
                        && stack[2] == "Tracks"
                        && TRACK_TAGS.contains(&name.as_str())
                        && let Some(t) = ctx.current_track.take()
                    {
                        tracks.push(t);
                    }
                    if stack.len() == 2
                        && stack[0] == "Ableton"
                        && stack[1] == "LiveSet"
                        && SECTION_TRACK_TAGS.contains(&name.as_str())
                        && let Some(st) = ctx.current_section_track.take()
                    {
                        section_tracks.push(st);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("[{}] XML parse error: {e}", exp.name)),
            _ => {}
        }
        buf.clear();
    }

    if !stack.is_empty() {
        return Err(format!("[{}] unclosed tags: {stack:?}", exp.name));
    }

    // Check NextPointeeId > max(PointeeId).
    let next_pointee =
        next_pointee_id.ok_or_else(|| format!("[{}] missing <NextPointeeId>", exp.name))?;
    if next_pointee <= max_pointee_id {
        return Err(format!(
            "[{}] NextPointeeId ({next_pointee}) <= max PointeeId ({max_pointee_id})",
            exp.name
        ));
    }

    // Check stock-only constraint.
    if exp.require_stock_only && plugin_hosts_found > 0 {
        return Err(format!(
            "[{}] expected stock-only set, found {plugin_hosts_found} third-party plugin host(s)",
            exp.name
        ));
    }

    // Check Track ID uniqueness, ordering (ReturnTracks last).
    let mut track_ids = HashSet::new();
    let mut group_ids = HashSet::new();
    let mut saw_return = false;
    let mut return_tracks = 0usize;
    for t in &tracks {
        if !track_ids.insert(t.id) {
            return Err(format!("[{}] duplicate Track Id {}", exp.name, t.id));
        }
        if t.kind == "GroupTrack" {
            group_ids.insert(t.id);
        }
        if t.kind == "ReturnTrack" {
            saw_return = true;
            return_tracks += 1;
        } else if saw_return {
            return Err(format!(
                "[{}] non-ReturnTrack {} Id={} appears after a ReturnTrack",
                exp.name, t.kind, t.id
            ));
        }
    }

    // Verify ReturnTrack <-> SendsPre <-> TrackSendHolder parity.
    if let Some(sends_pre) = sends_pre_count
        && sends_pre != return_tracks
    {
        return Err(format!(
            "[{}] SendsPre has {sends_pre} SendPreBool(s), expected {return_tracks} (ReturnTrack count)",
            exp.name
        ));
    }
    for t in &tracks {
        if t.kind != "ReturnTrack"
            && let Some(sends) = t.send_holders
            && sends != return_tracks
        {
            return Err(format!(
                "[{}] Track {} has {sends} TrackSendHolder(s), expected {return_tracks} (ReturnTrack count)",
                exp.name, t.id
            ));
        }
    }

    // Verify Scenes <-> ClipSlotList / GroupTrackSlot parity.
    let scenes = scenes_count.unwrap_or(0);
    if scenes > 0 {
        for t in &tracks {
            if let Some(slots) = t.main_clip_slots
                && slots != scenes
            {
                return Err(format!(
                    "[{}] Track {} MainSequencer has {slots} ClipSlot(s), expected {scenes} (Scenes count)",
                    exp.name, t.id
                ));
            }
            if let Some(gslots) = t.group_slots
                && gslots != scenes
            {
                return Err(format!(
                    "[{}] GroupTrack {} has {gslots} GroupTrackSlot(s), expected {scenes} (Scenes count)",
                    exp.name, t.id
                ));
            }
        }
    }

    // Verify GroupTrack membership & contiguity (supports both flat and nested groups).
    let mut closed_groups: HashSet<i64> = HashSet::new();
    let mut group_stack: Vec<i64> = Vec::new();
    for t in &tracks {
        if let Some(gid) = t.group_id {
            if !group_ids.contains(&gid) {
                return Err(format!(
                    "[{}] Track {} references nonexistent GroupTrack {gid}",
                    exp.name, t.id
                ));
            }
            if closed_groups.contains(&gid) {
                return Err(format!(
                    "[{}] Track {} in group {gid} is non-contiguous with its GroupTrack",
                    exp.name, t.id
                ));
            }
            while let Some(&top) = group_stack.last() {
                if top == gid {
                    break;
                }
                group_stack.pop();
                closed_groups.insert(top);
            }
            if group_stack.last() != Some(&gid) {
                return Err(format!(
                    "[{}] Track {} has TrackGroupId {gid} before GroupTrack {gid} opened",
                    exp.name, t.id
                ));
            }
        } else {
            for g in group_stack.drain(..) {
                closed_groups.insert(g);
            }
        }
        if t.kind == "GroupTrack" {
            group_stack.push(t.id);
        }
    }

    // Verify EnvelopeTarget/PointeeId and Routing track references on all tracks.
    let mut total_auto_envs = 0usize;
    let mut total_clip_envs = 0usize;
    let mut total_routing_refs = 0usize;
    for t in &tracks {
        for &pid in &t.automation_env_refs {
            if !all_pointees.contains(&pid) {
                return Err(format!(
                    "[{}] Track {} AutomationEnvelope references unknown PointeeId {pid}",
                    exp.name, t.id
                ));
            }
            if !t.pointees.contains(&pid) {
                return Err(format!(
                    "[{}] Track {} AutomationEnvelope PointeeId {pid} points outside its own track",
                    exp.name, t.id
                ));
            }
            total_auto_envs += 1;
        }
        for &pid in &t.clip_env_refs {
            if !all_pointees.contains(&pid) {
                return Err(format!(
                    "[{}] Track {} ClipEnvelope references unknown PointeeId {pid}",
                    exp.name, t.id
                ));
            }
            if !t.pointees.contains(&pid) {
                return Err(format!(
                    "[{}] Track {} ClipEnvelope PointeeId {pid} points outside its own track",
                    exp.name, t.id
                ));
            }
            total_clip_envs += 1;
        }
        for (raw, target_tid) in &t.routing_refs {
            if !track_ids.contains(target_tid) {
                return Err(format!(
                    "[{}] Track {} routing '{raw}' references missing Track Id {target_tid}",
                    exp.name, t.id
                ));
            }
            if *target_tid == t.id {
                return Err(format!(
                    "[{}] Track {} routing '{raw}' forms a self-loop",
                    exp.name, t.id
                ));
            }
            total_routing_refs += 1;
        }
    }

    // Verify MainTrack / MasterTrack / PreHearTrack EnvelopeTarget/PointeeId references.
    let mut total_main_envs = 0usize;
    for st in &section_tracks {
        for &pid in &st.automation_env_refs {
            if !all_pointees.contains(&pid) {
                return Err(format!(
                    "[{}] {} AutomationEnvelope references unknown PointeeId {pid}",
                    exp.name, st.kind
                ));
            }
            if !st.pointees.contains(&pid) {
                return Err(format!(
                    "[{}] {} AutomationEnvelope PointeeId {pid} points outside {}",
                    exp.name, st.kind, st.kind
                ));
            }
            total_main_envs += 1;
        }
    }

    // Verify expected counts & parsed SetMeta.
    if tracks.len() != exp.expected_tracks {
        return Err(format!(
            "[{}] expected {} tracks, found {}",
            exp.name,
            exp.expected_tracks,
            tracks.len()
        ));
    }
    if meta.tracks_count != Some(exp.expected_regular_tracks) {
        return Err(format!(
            "[{}] SetMeta tracks_count {:?} != expected {}",
            exp.name, meta.tracks_count, exp.expected_regular_tracks
        ));
    }
    let structure = meta
        .structure
        .as_ref()
        .ok_or_else(|| format!("[{}] SetMeta.structure is None", exp.name))?;
    if structure.tracks.len() != exp.expected_tracks {
        return Err(format!(
            "[{}] SetStructure tracks len {} != {}",
            exp.name,
            structure.tracks.len(),
            exp.expected_tracks
        ));
    }
    let midi_clips = structure.clips.as_ref().map_or(0, |c| c.midi);
    if midi_clips != exp.expected_midi_clips {
        return Err(format!(
            "[{}] expected {} MIDI clips, parsed {midi_clips}",
            exp.name, exp.expected_midi_clips
        ));
    }
    if let Some(exp_audio) = exp.expected_audio_clips {
        let audio_clips = structure.clips.as_ref().map_or(0, |c| c.audio);
        if audio_clips != exp_audio {
            return Err(format!(
                "[{}] expected {exp_audio} audio clips, parsed {audio_clips}",
                exp.name
            ));
        }
    }
    if total_auto_envs != exp.expected_automation_envelopes {
        return Err(format!(
            "[{}] expected {} automation envelopes, found {total_auto_envs}",
            exp.name, exp.expected_automation_envelopes
        ));
    }
    if total_clip_envs != exp.expected_clip_envelopes {
        return Err(format!(
            "[{}] expected {} clip envelopes, found {total_clip_envs}",
            exp.name, exp.expected_clip_envelopes
        ));
    }
    if total_routing_refs != exp.expected_routing_track_refs {
        return Err(format!(
            "[{}] expected {} cross-track routing refs, found {total_routing_refs}",
            exp.name, exp.expected_routing_track_refs
        ));
    }
    if exp.require_stock_only && structure.plugins.is_some() {
        return Err(format!(
            "[{}] SetStructure reported third-party plugins in a stock-only set: {:?}",
            exp.name, structure.plugins
        ));
    }

    Ok(ValidationReport {
        total_pointees: all_pointees.len(),
        max_pointee_id,
        next_pointee_id: next_pointee,
        automation_envelopes: total_auto_envs,
        main_envelopes: total_main_envs,
        clip_envelopes: total_clip_envs,
        routing_track_refs: total_routing_refs,
        return_tracks,
        scenes,
        blob_count,
        meta,
    })
}

#[derive(Clone)]
struct TrackAudit {
    kind: String,
    id: i64,
    group_id: Option<i64>,
    pointees: HashSet<i64>,
    automation_env_refs: Vec<i64>,
    clip_env_refs: Vec<i64>,
    routing_refs: Vec<(String, i64)>,
    send_holders: Option<usize>,
    main_clip_slots: Option<usize>,
    group_slots: Option<usize>,
}

#[derive(Clone)]
struct SectionTrackAudit {
    kind: String,
    pointees: HashSet<i64>,
    automation_env_refs: Vec<i64>,
}

struct AuditState<'a> {
    case_name: &'a str,
    next_pointee_id: &'a mut Option<i64>,
    all_pointees: &'a mut HashSet<i64>,
    max_pointee_id: &'a mut i64,
    current_track: &'a mut Option<TrackAudit>,
    current_section_track: &'a mut Option<SectionTrackAudit>,
    device_scopes: &'a mut Vec<HashSet<i64>>,
    current_arr_clips: &'a mut Option<HashSet<i64>>,
    current_clip_notes: &'a mut Option<(HashSet<i64>, Vec<i64>, Option<i64>)>,
    in_clip_envelope: &'a mut bool,
    in_track_envelope: &'a mut bool,
    plugin_hosts_found: &'a mut usize,
    sends_pre_count: &'a mut Option<usize>,
    scenes_count: &'a mut Option<usize>,
}

impl AuditState<'_> {
    fn on_open(
        &mut self,
        name: &str,
        e: &BytesStart<'_>,
        self_closing: bool,
        stack: &[String],
    ) -> Result<(), String> {
        // Opaque plugin/sample blobs are never LiveSet XML structures (matches `split.rs`).
        if stack.iter().any(|tag| BLOB_TAGS.contains(&tag.as_str())) {
            return Ok(());
        }

        let parent = stack.last().map(String::as_str);
        let grand_parent = stack
            .len()
            .checked_sub(2)
            .and_then(|i| stack.get(i))
            .map(String::as_str);

        if name == "NextPointeeId"
            && parent == Some("LiveSet")
            && let Some(val) = quick_attr(e, "Value").and_then(|v| v.parse::<i64>().ok())
        {
            *self.next_pointee_id = Some(val);
        }

        if name == "SendsPre" && parent == Some("LiveSet") {
            *self.sends_pre_count = Some(0);
        } else if name == "SendPreBool"
            && parent == Some("SendsPre")
            && grand_parent == Some("LiveSet")
            && let Some(count) = self.sends_pre_count.as_mut()
        {
            *count += 1;
        }

        if name == "Scenes" && parent == Some("LiveSet") {
            *self.scenes_count = Some(0);
        } else if name == "Scene"
            && parent == Some("Scenes")
            && grand_parent == Some("LiveSet")
            && let Some(count) = self.scenes_count.as_mut()
        {
            *count += 1;
        }

        if stack.len() == 3
            && stack[0] == "Ableton"
            && stack[1] == "LiveSet"
            && stack[2] == "Tracks"
            && TRACK_TAGS.contains(&name)
            && !self_closing
        {
            let id = quick_attr(e, "Id")
                .and_then(|v| v.parse::<i64>().ok())
                .ok_or_else(|| format!("[{}] track <{name}> missing integer Id", self.case_name))?;
            *self.current_track = Some(TrackAudit {
                kind: name.to_owned(),
                id,
                group_id: None,
                pointees: HashSet::new(),
                automation_env_refs: Vec::new(),
                clip_env_refs: Vec::new(),
                routing_refs: Vec::new(),
                send_holders: None,
                main_clip_slots: None,
                group_slots: None,
            });
        }

        if stack.len() == 2
            && stack[0] == "Ableton"
            && stack[1] == "LiveSet"
            && SECTION_TRACK_TAGS.contains(&name)
            && !self_closing
        {
            *self.current_section_track = Some(SectionTrackAudit {
                kind: name.to_owned(),
                pointees: HashSet::new(),
                automation_env_refs: Vec::new(),
            });
        }

        if is_pointee_def_tag(name)
            && let Some(id) = quick_attr(e, "Id").and_then(|v| v.parse::<i64>().ok())
        {
            if !self.all_pointees.insert(id) {
                return Err(format!(
                    "[{}] duplicate PointeeId {id} on <{name}>",
                    self.case_name
                ));
            }
            *self.max_pointee_id = (*self.max_pointee_id).max(id);
            if let Some(track) = self.current_track.as_mut() {
                track.pointees.insert(id);
            }
            if let Some(st) = self.current_section_track.as_mut() {
                st.pointees.insert(id);
            }
        }

        if name == "TrackGroupId"
            && stack.len() == 4
            && let Some(track) = self.current_track.as_mut()
            && let Some(gid) = quick_attr(e, "Value").and_then(|v| v.parse::<i64>().ok())
            && gid >= 0
        {
            track.group_id = Some(gid);
        }

        if let Some(track) = self.current_track.as_mut() {
            if name == "Sends" && parent == Some("Mixer") && grand_parent == Some("DeviceChain") {
                track.send_holders = Some(0);
            } else if name == "TrackSendHolder"
                && parent == Some("Sends")
                && grand_parent == Some("Mixer")
                && let Some(c) = track.send_holders.as_mut()
            {
                *c += 1;
            }

            if name == "ClipSlotList"
                && parent == Some("MainSequencer")
                && track.kind != "GroupTrack"
            {
                track.main_clip_slots = Some(0);
            } else if name == "ClipSlot"
                && parent == Some("ClipSlotList")
                && grand_parent == Some("MainSequencer")
                && let Some(c) = track.main_clip_slots.as_mut()
            {
                *c += 1;
            }

            if name == "Slots" && stack.len() == 4 && track.kind == "GroupTrack" {
                track.group_slots = Some(0);
            } else if name == "GroupTrackSlot"
                && parent == Some("Slots")
                && stack.len() == 5
                && let Some(c) = track.group_slots.as_mut()
            {
                *c += 1;
            }
        }

        if name == "Target"
            && parent.is_some_and(|p| ROUTING_PARENT_TAGS.contains(&p))
            && let Some(track) = self.current_track.as_mut()
            && let Some(val) = quick_attr(e, "Value")
            && let Some(caps) = ROUTING_TRACK_RE.captures(&val)
            && let Ok(target_tid) = caps[2].parse::<i64>()
        {
            track.routing_refs.push((val, target_tid));
        }

        if name == "AutomationEnvelope" && !self_closing {
            *self.in_track_envelope = true;
        }
        if name == "ClipEnvelope" && !self_closing {
            *self.in_clip_envelope = true;
        }
        if name == "PointeeId"
            && parent == Some("EnvelopeTarget")
            && let Some(pid) = quick_attr(e, "Value").and_then(|v| v.parse::<i64>().ok())
            && pid > 0
        {
            if let Some(track) = self.current_track.as_mut() {
                if *self.in_clip_envelope {
                    track.clip_env_refs.push(pid);
                } else if *self.in_track_envelope {
                    track.automation_env_refs.push(pid);
                }
            } else if let Some(st) = self.current_section_track.as_mut()
                && *self.in_track_envelope
            {
                st.automation_env_refs.push(pid);
            }
        }

        if name == "Devices" && !self_closing {
            self.device_scopes.push(HashSet::new());
        } else if parent == Some("Devices")
            && let Some(devs) = self.device_scopes.last_mut()
            && let Some(id) = quick_attr(e, "Id").and_then(|v| v.parse::<i64>().ok())
        {
            if !devs.insert(id) {
                return Err(format!(
                    "[{}] duplicate device Id {id} inside <Devices>",
                    self.case_name
                ));
            }
            if PLUGIN_HOST_TAGS.contains(&name) {
                *self.plugin_hosts_found += 1;
            }
        }

        if name == "Events" && parent == Some("ArrangerAutomation") && !self_closing {
            *self.current_arr_clips = Some(HashSet::new());
        } else if matches!(name, "MidiClip" | "AudioClip")
            && parent == Some("Events")
            && grand_parent == Some("ArrangerAutomation")
            && let Some(clips) = self.current_arr_clips.as_mut()
            && let Some(id) = quick_attr(e, "Id").and_then(|v| v.parse::<i64>().ok())
            && !clips.insert(id)
        {
            return Err(format!(
                "[{}] duplicate arrangement clip Id {id} inside <Events>",
                self.case_name
            ));
        }

        if name == "MidiClip" && !self_closing {
            *self.current_clip_notes = Some((HashSet::new(), Vec::new(), None));
        } else if let Some((notes, per_note_refs, next_id)) = self.current_clip_notes.as_mut() {
            if name == "MidiNoteEvent"
                && let Some(nid) = quick_attr(e, "NoteId").and_then(|v| v.parse::<i64>().ok())
                && !notes.insert(nid)
            {
                return Err(format!(
                    "[{}] duplicate MidiNoteEvent NoteId {nid} inside <MidiClip>",
                    self.case_name
                ));
            }
            if name == "PerNoteEventList"
                && let Some(nid) = quick_attr(e, "NoteId").and_then(|v| v.parse::<i64>().ok())
            {
                per_note_refs.push(nid);
            }
            if name == "NextId"
                && parent == Some("NoteIdGenerator")
                && let Some(v) = quick_attr(e, "Value").and_then(|v| v.parse::<i64>().ok())
            {
                *next_id = Some(v);
            }
        }

        Ok(())
    }
}

// ============================================================================
// Realistic Ableton Live 11/12 XML builders (stock devices + test plugin)
// ============================================================================

struct PointeeAlloc {
    next: i64,
}

impl PointeeAlloc {
    fn new(start: i64) -> Self {
        Self { next: start }
    }

    fn alloc(&mut self) -> i64 {
        let id = self.next;
        self.next += 1;
        id
    }
}

struct FloatParam<'a> {
    tag: &'a str,
    manual: f64,
    min: f64,
    max: f64,
    auto_id: i64,
    mod_id: i64,
}

fn render_float_param(p: &FloatParam<'_>, indent: &str) -> String {
    format!(
        concat!(
            "{i}<{tag}>\n",
            "{i}\t<LomId Value=\"0\" />\n",
            "{i}\t<Manual Value=\"{manual}\" />\n",
            "{i}\t<MidiControllerRange>\n",
            "{i}\t\t<Min Value=\"{min}\" />\n",
            "{i}\t\t<Max Value=\"{max}\" />\n",
            "{i}\t</MidiControllerRange>\n",
            "{i}\t<AutomationTarget Id=\"{auto_id}\">\n",
            "{i}\t\t<LockEnvelope Value=\"0\" />\n",
            "{i}\t</AutomationTarget>\n",
            "{i}\t<ModulationTarget Id=\"{mod_id}\">\n",
            "{i}\t\t<LockEnvelope Value=\"0\" />\n",
            "{i}\t</ModulationTarget>\n",
            "{i}</{tag}>\n",
        ),
        i = indent,
        tag = p.tag,
        manual = p.manual,
        min = p.min,
        max = p.max,
        auto_id = p.auto_id,
        mod_id = p.mod_id,
    )
}

fn render_bool_param(tag: &str, manual: bool, auto_id: i64, indent: &str) -> String {
    format!(
        concat!(
            "{i}<{tag}>\n",
            "{i}\t<LomId Value=\"0\" />\n",
            "{i}\t<Manual Value=\"{manual}\" />\n",
            "{i}\t<AutomationTarget Id=\"{auto_id}\">\n",
            "{i}\t\t<LockEnvelope Value=\"0\" />\n",
            "{i}\t</AutomationTarget>\n",
            "{i}\t<MidiCCOnOffThresholds>\n",
            "{i}\t\t<Min Value=\"64\" />\n",
            "{i}\t\t<Max Value=\"127\" />\n",
            "{i}\t</MidiCCOnOffThresholds>\n",
            "{i}</{tag}>\n",
        ),
        i = indent,
        tag = tag,
        manual = manual,
        auto_id = auto_id,
    )
}

fn render_device_shell(tag: &str, id: i64, alloc: &mut PointeeAlloc, extra_params: &str) -> String {
    let on_id = alloc.alloc();
    let pointee_id = alloc.alloc();
    let on = render_bool_param("On", true, on_id, "\t\t\t\t\t\t\t");
    format!(
        concat!(
            "\t\t\t\t\t\t<{tag} Id=\"{id}\">\n",
            "\t\t\t\t\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<LomIdView Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<IsExpanded Value=\"true\" />\n",
            "{on}",
            "\t\t\t\t\t\t\t<ModulationSourceCount Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<ParametersListWrapper LomId=\"0\" />\n",
            "\t\t\t\t\t\t\t<Pointee Id=\"{pointee_id}\" />\n",
            "\t\t\t\t\t\t\t<LastSelectedTimeableIndex Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<LastSelectedClipEnvelopeIndex Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<LastPresetRef>\n",
            "\t\t\t\t\t\t\t\t<Value />\n",
            "\t\t\t\t\t\t\t</LastPresetRef>\n",
            "\t\t\t\t\t\t\t<LockedScripts />\n",
            "\t\t\t\t\t\t\t<IsFolded Value=\"false\" />\n",
            "\t\t\t\t\t\t\t<ShouldShowPresetName Value=\"true\" />\n",
            "\t\t\t\t\t\t\t<UserName Value=\"\" />\n",
            "\t\t\t\t\t\t\t<Annotation Value=\"\" />\n",
            "\t\t\t\t\t\t\t<SourceContext>\n",
            "\t\t\t\t\t\t\t\t<Value />\n",
            "\t\t\t\t\t\t\t</SourceContext>\n",
            "{extra_params}",
            "\t\t\t\t\t\t</{tag}>\n",
        ),
        tag = tag,
        id = id,
        on = on,
        pointee_id = pointee_id,
        extra_params = extra_params,
    )
}

fn device_operator(id: i64, alloc: &mut PointeeAlloc) -> String {
    render_device_shell("Operator", id, alloc, "")
}

fn device_wavetable(id: i64, alloc: &mut PointeeAlloc) -> String {
    render_device_shell("InstrumentVector", id, alloc, "")
}

fn device_eq8(id: i64, freq_hz: f64, alloc: &mut PointeeAlloc) -> String {
    let is_on_id = alloc.alloc();
    let freq_auto = alloc.alloc();
    let freq_mod = alloc.alloc();
    let gain_auto = alloc.alloc();
    let gain_mod = alloc.alloc();
    let q_auto = alloc.alloc();
    let q_mod = alloc.alloc();
    let band = format!(
        concat!(
            "\t\t\t\t\t\t\t<Bands.0>\n",
            "\t\t\t\t\t\t\t\t<ParameterA>\n",
            "{is_on}",
            "{freq}",
            "{gain}",
            "{q}",
            "\t\t\t\t\t\t\t\t</ParameterA>\n",
            "\t\t\t\t\t\t\t</Bands.0>\n",
        ),
        is_on = render_bool_param("IsOn", true, is_on_id, "\t\t\t\t\t\t\t\t\t"),
        freq = render_float_param(
            &FloatParam {
                tag: "Freq",
                manual: freq_hz,
                min: 10.0,
                max: 22000.0,
                auto_id: freq_auto,
                mod_id: freq_mod,
            },
            "\t\t\t\t\t\t\t\t\t"
        ),
        gain = render_float_param(
            &FloatParam {
                tag: "Gain",
                manual: 0.0,
                min: -15.0,
                max: 15.0,
                auto_id: gain_auto,
                mod_id: gain_mod,
            },
            "\t\t\t\t\t\t\t\t\t"
        ),
        q = render_float_param(
            &FloatParam {
                tag: "Q",
                manual: 0.71,
                min: 0.1,
                max: 18.0,
                auto_id: q_auto,
                mod_id: q_mod,
            },
            "\t\t\t\t\t\t\t\t\t"
        ),
    );
    render_device_shell("Eq8", id, alloc, &band)
}

/// Returns `(device_xml, cutoff_automation_target_id)`.
fn device_auto_filter(
    id: i64,
    cutoff: f64,
    resonance: f64,
    alloc: &mut PointeeAlloc,
) -> (String, i64) {
    let cutoff_auto = alloc.alloc();
    let cutoff_mod = alloc.alloc();
    let res_auto = alloc.alloc();
    let res_mod = alloc.alloc();
    let params = format!(
        "{}{}",
        render_float_param(
            &FloatParam {
                tag: "Cutoff",
                manual: cutoff,
                min: 20.0,
                max: 135.0,
                auto_id: cutoff_auto,
                mod_id: cutoff_mod,
            },
            "\t\t\t\t\t\t\t"
        ),
        render_float_param(
            &FloatParam {
                tag: "Resonance",
                manual: resonance,
                min: 0.0,
                max: 1.25,
                auto_id: res_auto,
                mod_id: res_mod,
            },
            "\t\t\t\t\t\t\t"
        ),
    );
    (
        render_device_shell("AutoFilter2", id, alloc, &params),
        cutoff_auto,
    )
}

/// Returns `(device_xml, dry_wet_automation_target_id)`.
fn device_reverb(id: i64, dry_wet: f64, decay_ms: f64, alloc: &mut PointeeAlloc) -> (String, i64) {
    let decay_auto = alloc.alloc();
    let decay_mod = alloc.alloc();
    let dw_auto = alloc.alloc();
    let dw_mod = alloc.alloc();
    let params = format!(
        "{}{}",
        render_float_param(
            &FloatParam {
                tag: "DecayTime",
                manual: decay_ms,
                min: 200.0,
                max: 60000.0,
                auto_id: decay_auto,
                mod_id: decay_mod,
            },
            "\t\t\t\t\t\t\t"
        ),
        render_float_param(
            &FloatParam {
                tag: "DryWet",
                manual: dry_wet,
                min: 0.0,
                max: 1.0,
                auto_id: dw_auto,
                mod_id: dw_mod,
            },
            "\t\t\t\t\t\t\t"
        ),
    );
    (render_device_shell("Reverb", id, alloc, &params), dw_auto)
}

fn device_utility(id: i64, alloc: &mut PointeeAlloc) -> String {
    let gain_auto = alloc.alloc();
    let gain_mod = alloc.alloc();
    let params = render_float_param(
        &FloatParam {
            tag: "Gain",
            manual: 0.0,
            min: -1.0,
            max: 1.0,
            auto_id: gain_auto,
            mod_id: gain_mod,
        },
        "\t\t\t\t\t\t\t",
    );
    render_device_shell("StereoGain", id, alloc, &params)
}

fn device_compressor(
    id: i64,
    sidechain_target: Option<(&str, &str)>,
    alloc: &mut PointeeAlloc,
) -> String {
    let thresh_auto = alloc.alloc();
    let thresh_mod = alloc.alloc();
    let mut params = render_float_param(
        &FloatParam {
            tag: "Threshold",
            manual: 0.25,
            min: 0.0003162277571,
            max: 1.0,
            auto_id: thresh_auto,
            mod_id: thresh_mod,
        },
        "\t\t\t\t\t\t\t",
    );
    if let Some((target, upper)) = sidechain_target {
        let _ = write!(
            params,
            concat!(
                "\t\t\t\t\t\t\t<SideChain>\n",
                "\t\t\t\t\t\t\t\t<AudioInputRouting>\n",
                "\t\t\t\t\t\t\t\t\t<Target Value=\"{target}\" />\n",
                "\t\t\t\t\t\t\t\t\t<UpperDisplayString Value=\"{upper}\" />\n",
                "\t\t\t\t\t\t\t\t\t<LowerDisplayString Value=\"Post Mixer\" />\n",
                "\t\t\t\t\t\t\t\t</AudioInputRouting>\n",
                "\t\t\t\t\t\t\t</SideChain>\n",
            ),
            target = target,
            upper = upper,
        );
    }
    render_device_shell("Compressor2", id, alloc, &params)
}

fn device_glue_compressor(id: i64, alloc: &mut PointeeAlloc) -> String {
    let thresh_auto = alloc.alloc();
    let thresh_mod = alloc.alloc();
    let params = render_float_param(
        &FloatParam {
            tag: "Threshold",
            manual: -12.0,
            min: -40.0,
            max: 0.0,
            auto_id: thresh_auto,
            mod_id: thresh_mod,
        },
        "\t\t\t\t\t\t\t",
    );
    render_device_shell("GlueCompressor", id, alloc, &params)
}

/// Only used inside the in-memory plugin blob pass-through self-check (never written to the 3
/// stock-device-only user `.als` files).
fn device_test_vst3_plugin(
    id: i64,
    plugin_name: &str,
    manufacturer: &str,
    processor_blob: &str,
    controller_blob: &str,
    alloc: &mut PointeeAlloc,
) -> String {
    let extra = format!(
        concat!(
            "\t\t\t\t\t\t\t<PluginDesc>\n",
            "\t\t\t\t\t\t\t\t<Vst3PluginInfo Id=\"0\">\n",
            "\t\t\t\t\t\t\t\t\t<Name Value=\"{plugin_name}\" />\n",
            "\t\t\t\t\t\t\t\t\t<Manufacturer Value=\"{manufacturer}\" />\n",
            "\t\t\t\t\t\t\t\t\t<Preset>\n",
            "\t\t\t\t\t\t\t\t\t\t<Vst3Preset Id=\"1\">\n",
            "\t\t\t\t\t\t\t\t\t\t\t<ProcessorState>{processor_blob}</ProcessorState>\n",
            "\t\t\t\t\t\t\t\t\t\t\t<ControllerState>{controller_blob}</ControllerState>\n",
            "\t\t\t\t\t\t\t\t\t\t</Vst3Preset>\n",
            "\t\t\t\t\t\t\t\t\t</Preset>\n",
            "\t\t\t\t\t\t\t\t</Vst3PluginInfo>\n",
            "\t\t\t\t\t\t\t</PluginDesc>\n",
        ),
        plugin_name = plugin_name,
        manufacturer = manufacturer,
        processor_blob = processor_blob,
        controller_blob = controller_blob,
    );
    render_device_shell("PluginDevice", id, alloc, &extra)
}

#[derive(Clone)]
struct MidiNoteSpec {
    key: u8,
    time: f64,
    duration: f64,
    velocity: u8,
    note_id: i64,
}

#[derive(Clone)]
struct EnvelopeSpec {
    env_id: i64,
    pointee_id: i64,
    /// `(time_beats, value)` pairs; `-63072000.0` anchor is emitted automatically from the first value.
    points: Vec<(f64, f64)>,
}

fn render_automation_envelope(env: &EnvelopeSpec, tag: &str, indent: &str) -> String {
    let anchor_val = env.points.first().map_or(0.0, |&(_, v)| v);
    let mut events = format!(
        "{indent}\t\t\t<FloatEvent Id=\"0\" Time=\"-63072000\" Value=\"{anchor_val}\" />\n"
    );
    for (idx, &(time, val)) in env.points.iter().enumerate() {
        let eid = idx + 1;
        let _ = writeln!(
            events,
            "{indent}\t\t\t<FloatEvent Id=\"{eid}\" Time=\"{time}\" Value=\"{val}\" />"
        );
    }
    format!(
        concat!(
            "{i}<{tag} Id=\"{id}\">\n",
            "{i}\t<EnvelopeTarget>\n",
            "{i}\t\t<PointeeId Value=\"{pid}\" />\n",
            "{i}\t</EnvelopeTarget>\n",
            "{i}\t<Automation>\n",
            "{i}\t\t<Events>\n",
            "{events}",
            "{i}\t\t</Events>\n",
            "{i}\t\t<AutomationTransformViewState>\n",
            "{i}\t\t\t<IsTransformPending Value=\"false\" />\n",
            "{i}\t\t\t<TimeAndValueTransforms />\n",
            "{i}\t\t</AutomationTransformViewState>\n",
            "{i}\t</Automation>\n",
            "{i}</{tag}>\n",
        ),
        i = indent,
        tag = tag,
        id = env.env_id,
        pid = env.pointee_id,
        events = events,
    )
}

fn render_midi_clip(
    clip_id: i64,
    name: &str,
    color: i64,
    start: f64,
    end: f64,
    notes: &[MidiNoteSpec],
    clip_envelopes: &[EnvelopeSpec],
) -> String {
    // Group notes by MidiKey into deterministic KeyTracks.
    let mut by_key: BTreeMap<u8, Vec<&MidiNoteSpec>> = BTreeMap::new();
    let mut max_note_id = 0i64;
    for n in notes {
        by_key.entry(n.key).or_default().push(n);
        max_note_id = max_note_id.max(n.note_id);
    }

    let mut key_tracks = String::new();
    for (kt_idx, (key, key_notes)) in by_key.into_iter().enumerate() {
        let _ = writeln!(key_tracks, "\t\t\t\t\t\t\t\t\t<KeyTrack Id=\"{kt_idx}\">");
        key_tracks.push_str("\t\t\t\t\t\t\t\t\t\t<Notes>\n");
        for n in key_notes {
            let _ = writeln!(
                key_tracks,
                "\t\t\t\t\t\t\t\t\t\t\t<MidiNoteEvent Time=\"{}\" Duration=\"{}\" Velocity=\"{}\" VelocityDeviation=\"0\" OffVelocity=\"64\" Probability=\"1\" IsEnabled=\"true\" NoteId=\"{}\" />",
                n.time, n.duration, n.velocity, n.note_id
            );
        }
        key_tracks.push_str("\t\t\t\t\t\t\t\t\t\t</Notes>\n");
        let _ = writeln!(
            key_tracks,
            "\t\t\t\t\t\t\t\t\t\t<MidiKey Value=\"{key}\" />"
        );
        key_tracks.push_str("\t\t\t\t\t\t\t\t\t</KeyTrack>\n");
    }

    let mut env_xml = String::new();
    for ce in clip_envelopes {
        env_xml.push_str(&render_automation_envelope(
            ce,
            "ClipEnvelope",
            "\t\t\t\t\t\t\t\t\t",
        ));
    }
    let envelopes_block = if env_xml.is_empty() {
        "\t\t\t\t\t\t\t<Envelopes>\n\t\t\t\t\t\t\t\t<Envelopes />\n\t\t\t\t\t\t\t</Envelopes>\n"
            .to_string()
    } else {
        format!(
            "\t\t\t\t\t\t\t<Envelopes>\n\t\t\t\t\t\t\t\t<Envelopes>\n{env_xml}\t\t\t\t\t\t\t\t</Envelopes>\n\t\t\t\t\t\t\t</Envelopes>\n"
        )
    };

    let len = end - start;
    let next_note_id = max_note_id + 1;
    format!(
        concat!(
            "\t\t\t\t\t\t<MidiClip Id=\"{clip_id}\" Time=\"{start}\">\n",
            "\t\t\t\t\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<LomIdView Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<CurrentStart Value=\"{start}\" />\n",
            "\t\t\t\t\t\t\t<CurrentEnd Value=\"{end}\" />\n",
            "\t\t\t\t\t\t\t<Loop>\n",
            "\t\t\t\t\t\t\t\t<LoopStart Value=\"0\" />\n",
            "\t\t\t\t\t\t\t\t<LoopEnd Value=\"{len}\" />\n",
            "\t\t\t\t\t\t\t\t<StartRelative Value=\"0\" />\n",
            "\t\t\t\t\t\t\t\t<LoopOn Value=\"true\" />\n",
            "\t\t\t\t\t\t\t\t<OutMarker Value=\"{len}\" />\n",
            "\t\t\t\t\t\t\t\t<HiddenLoopStart Value=\"0\" />\n",
            "\t\t\t\t\t\t\t\t<HiddenLoopEnd Value=\"{len}\" />\n",
            "\t\t\t\t\t\t\t</Loop>\n",
            "\t\t\t\t\t\t\t<Name Value=\"{name}\" />\n",
            "\t\t\t\t\t\t\t<Annotation Value=\"\" />\n",
            "\t\t\t\t\t\t\t<Color Value=\"{color}\" />\n",
            "\t\t\t\t\t\t\t<LaunchMode Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<LaunchQuantisation Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<TimeSignature>\n",
            "\t\t\t\t\t\t\t\t<TimeSignatures>\n",
            "\t\t\t\t\t\t\t\t\t<RemoteableTimeSignature Id=\"0\">\n",
            "\t\t\t\t\t\t\t\t\t\t<Numerator Value=\"4\" />\n",
            "\t\t\t\t\t\t\t\t\t\t<Denominator Value=\"4\" />\n",
            "\t\t\t\t\t\t\t\t\t\t<Time Value=\"0\" />\n",
            "\t\t\t\t\t\t\t\t\t</RemoteableTimeSignature>\n",
            "\t\t\t\t\t\t\t\t</TimeSignatures>\n",
            "\t\t\t\t\t\t\t</TimeSignature>\n",
            "{envelopes_block}",
            "\t\t\t\t\t\t\t<ScrollerTimePreserver>\n",
            "\t\t\t\t\t\t\t\t<LeftTime Value=\"0\" />\n",
            "\t\t\t\t\t\t\t\t<RightTime Value=\"{len}\" />\n",
            "\t\t\t\t\t\t\t</ScrollerTimePreserver>\n",
            "\t\t\t\t\t\t\t<TimeSelection>\n",
            "\t\t\t\t\t\t\t\t<AnchorTime Value=\"0\" />\n",
            "\t\t\t\t\t\t\t\t<OtherTime Value=\"0\" />\n",
            "\t\t\t\t\t\t\t</TimeSelection>\n",
            "\t\t\t\t\t\t\t<Legato Value=\"false\" />\n",
            "\t\t\t\t\t\t\t<Ram Value=\"false\" />\n",
            "\t\t\t\t\t\t\t<GrooveSettings>\n",
            "\t\t\t\t\t\t\t\t<GrooveId Value=\"-1\" />\n",
            "\t\t\t\t\t\t\t</GrooveSettings>\n",
            "\t\t\t\t\t\t\t<Disabled Value=\"false\" />\n",
            "\t\t\t\t\t\t\t<VelocityAmount Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<IsWarped Value=\"true\" />\n",
            "\t\t\t\t\t\t\t<TakeId Value=\"1\" />\n",
            "\t\t\t\t\t\t\t<Notes>\n",
            "\t\t\t\t\t\t\t\t<KeyTracks>\n",
            "{key_tracks}",
            "\t\t\t\t\t\t\t\t</KeyTracks>\n",
            "\t\t\t\t\t\t\t\t<PerNoteEventStore>\n",
            "\t\t\t\t\t\t\t\t\t<EventLists />\n",
            "\t\t\t\t\t\t\t\t</PerNoteEventStore>\n",
            "\t\t\t\t\t\t\t\t<NoteIdGenerator>\n",
            "\t\t\t\t\t\t\t\t\t<NextId Value=\"{next_note_id}\" />\n",
            "\t\t\t\t\t\t\t\t</NoteIdGenerator>\n",
            "\t\t\t\t\t\t\t</Notes>\n",
            "\t\t\t\t\t\t\t<BankSelectCoarse Value=\"-1\" />\n",
            "\t\t\t\t\t\t\t<BankSelectFine Value=\"-1\" />\n",
            "\t\t\t\t\t\t\t<ProgramChange Value=\"-1\" />\n",
            "\t\t\t\t\t\t</MidiClip>\n",
        ),
        clip_id = clip_id,
        start = start,
        end = end,
        len = len,
        name = name,
        color = color,
        envelopes_block = envelopes_block,
        key_tracks = key_tracks,
        next_note_id = next_note_id,
    )
}

struct TrackRouting<'a> {
    audio_in: (&'a str, &'a str, &'a str),
    midi_in: (&'a str, &'a str, &'a str),
    audio_out: (&'a str, &'a str, &'a str),
    midi_out: (&'a str, &'a str, &'a str),
}

impl Default for TrackRouting<'static> {
    fn default() -> Self {
        Self {
            audio_in: ("AudioIn/External/S0", "Ext. In", "1/2"),
            midi_in: ("MidiIn/External.All/-1", "All Ins", ""),
            audio_out: ("AudioOut/Master", "Master", ""),
            midi_out: ("MidiOut/None", "None", ""),
        }
    }
}

struct TrackBuildSpec<'a> {
    kind: TrackKind,
    id: i64,
    name: &'a str,
    color: i64,
    group_id: i64,
    routing: TrackRouting<'a>,
    devices_xml: String,
    arr_clips_xml: String,
    envelopes: Vec<EnvelopeSpec>,
    num_scenes: usize,
    num_returns: usize,
    /// Optional explicit PointeeId for Mixer/Volume (used when a track envelope targets Volume).
    volume_auto_id: Option<i64>,
}

fn render_track(spec: &TrackBuildSpec<'_>, alloc: &mut PointeeAlloc) -> String {
    let tag = match spec.kind {
        TrackKind::Midi => "MidiTrack",
        TrackKind::Audio => "AudioTrack",
        TrackKind::Group => "GroupTrack",
        TrackKind::Return => "ReturnTrack",
        TrackKind::Master | TrackKind::Other => unreachable!("only track kinds under <Tracks>"),
    };

    let mixer_on_id = alloc.alloc();
    let mixer_pointee_id = alloc.alloc();
    let speaker_id = alloc.alloc();
    let pan_auto = alloc.alloc();
    let pan_mod = alloc.alloc();
    let vol_auto = spec.volume_auto_id.unwrap_or_else(|| alloc.alloc());
    let vol_mod = alloc.alloc();
    let xfade_id = alloc.alloc();
    let seq_on_id = alloc.alloc();
    let seq_pointee_id = alloc.alloc();

    let mut sends_xml = String::new();
    if spec.kind != TrackKind::Return {
        for r in 0..spec.num_returns {
            let s_auto = alloc.alloc();
            let s_mod = alloc.alloc();
            let _ = write!(
                sends_xml,
                concat!(
                    "\t\t\t\t\t\t<TrackSendHolder Id=\"{r}\">\n",
                    "{send}",
                    "\t\t\t\t\t\t\t<ActiveByUser Value=\"true\" />\n",
                    "\t\t\t\t\t\t</TrackSendHolder>\n",
                ),
                r = r,
                send = render_float_param(
                    &FloatParam {
                        tag: "Send",
                        manual: 0.0003162277571,
                        min: 0.0003162277571,
                        max: 1.0,
                        auto_id: s_auto,
                        mod_id: s_mod,
                    },
                    "\t\t\t\t\t\t\t"
                ),
            );
        }
    }
    let sends_block = if sends_xml.is_empty() {
        "\t\t\t\t\t<Sends />\n".to_string()
    } else {
        format!("\t\t\t\t\t<Sends>\n{sends_xml}\t\t\t\t\t</Sends>\n")
    };

    let mut env_xml = String::new();
    for env in &spec.envelopes {
        env_xml.push_str(&render_automation_envelope(
            env,
            "AutomationEnvelope",
            "\t\t\t\t\t",
        ));
    }
    let auto_envs_block = if env_xml.is_empty() {
        "\t\t\t\t<AutomationEnvelopes>\n\t\t\t\t\t<Envelopes />\n\t\t\t\t</AutomationEnvelopes>\n"
            .to_string()
    } else {
        format!(
            "\t\t\t\t<AutomationEnvelopes>\n\t\t\t\t\t<Envelopes>\n{env_xml}\t\t\t\t\t</Envelopes>\n\t\t\t\t</AutomationEnvelopes>\n"
        )
    };

    let mut clip_slots = String::new();
    for s in 0..spec.num_scenes {
        if spec.kind == TrackKind::Group {
            let _ = writeln!(
                clip_slots,
                "\t\t\t\t\t\t<GroupTrackSlot Id=\"{s}\">\n\t\t\t\t\t\t\t<LomId Value=\"0\" />\n\t\t\t\t\t\t</GroupTrackSlot>"
            );
        } else {
            let _ = write!(
                clip_slots,
                concat!(
                    "\t\t\t\t\t\t<ClipSlot Id=\"{s}\">\n",
                    "\t\t\t\t\t\t\t<LomId Value=\"0\" />\n",
                    "\t\t\t\t\t\t\t<ClipSlot>\n",
                    "\t\t\t\t\t\t\t\t<Value />\n",
                    "\t\t\t\t\t\t\t</ClipSlot>\n",
                    "\t\t\t\t\t\t\t<HasStop Value=\"true\" />\n",
                    "\t\t\t\t\t\t\t<NeedRefreeze Value=\"true\" />\n",
                    "\t\t\t\t\t\t</ClipSlot>\n",
                ),
                s = s,
            );
        }
    }

    let sequencer_block = match spec.kind {
        TrackKind::Midi => {
            let arr_block = if spec.arr_clips_xml.is_empty() {
                "\t\t\t\t\t<ClipTimeable>\n\t\t\t\t\t\t<ArrangerAutomation>\n\t\t\t\t\t\t\t<Events />\n\t\t\t\t\t\t</ArrangerAutomation>\n\t\t\t\t\t</ClipTimeable>\n".to_string()
            } else {
                format!(
                    concat!(
                        "\t\t\t\t\t<ClipTimeable>\n",
                        "\t\t\t\t\t\t<ArrangerAutomation>\n",
                        "\t\t\t\t\t\t\t<Events>\n",
                        "{clips}",
                        "\t\t\t\t\t\t\t</Events>\n",
                        "\t\t\t\t\t\t\t<AutomationTransformViewState>\n",
                        "\t\t\t\t\t\t\t\t<IsTransformPending Value=\"false\" />\n",
                        "\t\t\t\t\t\t\t\t<TimeAndValueTransforms />\n",
                        "\t\t\t\t\t\t\t</AutomationTransformViewState>\n",
                        "\t\t\t\t\t\t</ArrangerAutomation>\n",
                        "\t\t\t\t\t</ClipTimeable>\n",
                    ),
                    clips = spec.arr_clips_xml
                )
            };
            format!(
                concat!(
                    "\t\t\t\t<MainSequencer>\n",
                    "\t\t\t\t\t<LomId Value=\"0\" />\n",
                    "\t\t\t\t\t<LomIdView Value=\"0\" />\n",
                    "\t\t\t\t\t<IsExpanded Value=\"true\" />\n",
                    "{seq_on}",
                    "\t\t\t\t\t<Pointee Id=\"{seq_pointee_id}\" />\n",
                    "\t\t\t\t\t<ClipSlotList>\n",
                    "{clip_slots}",
                    "\t\t\t\t\t</ClipSlotList>\n",
                    "\t\t\t\t\t<MonitoringEnum Value=\"1\" />\n",
                    "{arr_block}",
                    "\t\t\t\t</MainSequencer>\n",
                ),
                seq_on = render_bool_param("On", true, seq_on_id, "\t\t\t\t\t"),
                seq_pointee_id = seq_pointee_id,
                clip_slots = clip_slots,
                arr_block = arr_block,
            )
        }
        TrackKind::Audio => format!(
            concat!(
                "\t\t\t\t<MainSequencer>\n",
                "\t\t\t\t\t<LomId Value=\"0\" />\n",
                "\t\t\t\t\t<LomIdView Value=\"0\" />\n",
                "\t\t\t\t\t<IsExpanded Value=\"true\" />\n",
                "{seq_on}",
                "\t\t\t\t\t<Pointee Id=\"{seq_pointee_id}\" />\n",
                "\t\t\t\t\t<ClipSlotList>\n",
                "{clip_slots}",
                "\t\t\t\t\t</ClipSlotList>\n",
                "\t\t\t\t\t<MonitoringEnum Value=\"1\" />\n",
                "\t\t\t\t\t<Sample>\n",
                "\t\t\t\t\t\t<ArrangerAutomation>\n",
                "\t\t\t\t\t\t\t<Events />\n",
                "\t\t\t\t\t\t</ArrangerAutomation>\n",
                "\t\t\t\t\t</Sample>\n",
                "\t\t\t\t</MainSequencer>\n",
            ),
            seq_on = render_bool_param("On", true, seq_on_id, "\t\t\t\t\t"),
            seq_pointee_id = seq_pointee_id,
            clip_slots = clip_slots,
        ),
        TrackKind::Group => format!(
            concat!(
                "\t\t\t\t<MainSequencer>\n",
                "\t\t\t\t\t<LomId Value=\"0\" />\n",
                "\t\t\t\t\t<LomIdView Value=\"0\" />\n",
                "\t\t\t\t\t<IsExpanded Value=\"true\" />\n",
                "{seq_on}",
                "\t\t\t\t\t<Pointee Id=\"{seq_pointee_id}\" />\n",
                "\t\t\t\t\t<ClipSlotList>\n",
                "{clip_slots}",
                "\t\t\t\t\t</ClipSlotList>\n",
                "\t\t\t\t</MainSequencer>\n",
            ),
            seq_on = render_bool_param("On", true, seq_on_id, "\t\t\t\t\t"),
            seq_pointee_id = seq_pointee_id,
            clip_slots = clip_slots,
        ),
        TrackKind::Return => String::new(),
        TrackKind::Master | TrackKind::Other => unreachable!("only track kinds under <Tracks>"),
    };

    let devices_block = if spec.devices_xml.is_empty() {
        "\t\t\t\t<DeviceChain>\n\t\t\t\t\t<Devices />\n\t\t\t\t\t<SignalModulations />\n\t\t\t\t</DeviceChain>\n".to_string()
    } else {
        format!(
            "\t\t\t\t<DeviceChain>\n\t\t\t\t\t<Devices>\n{}\t\t\t\t\t</Devices>\n\t\t\t\t\t<SignalModulations />\n\t\t\t\t</DeviceChain>\n",
            spec.devices_xml
        )
    };

    let (ai_t, ai_u, ai_l) = spec.routing.audio_in;
    let (mi_t, mi_u, mi_l) = spec.routing.midi_in;
    let (ao_t, ao_u, ao_l) = spec.routing.audio_out;
    let (mo_t, mo_u, mo_l) = spec.routing.midi_out;

    format!(
        concat!(
            "\t\t\t<{tag} Id=\"{id}\">\n",
            "\t\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t\t<LomIdView Value=\"0\" />\n",
            "\t\t\t\t<IsContentSelectedInDocument Value=\"false\" />\n",
            "\t\t\t\t<PreferredContentViewMode Value=\"0\" />\n",
            "\t\t\t\t<TrackDelay>\n",
            "\t\t\t\t\t<Value Value=\"0\" />\n",
            "\t\t\t\t\t<IsValueSampleBased Value=\"false\" />\n",
            "\t\t\t\t</TrackDelay>\n",
            "\t\t\t\t<Name>\n",
            "\t\t\t\t\t<EffectiveName Value=\"{name}\" />\n",
            "\t\t\t\t\t<UserName Value=\"{name}\" />\n",
            "\t\t\t\t\t<Annotation Value=\"\" />\n",
            "\t\t\t\t\t<MemorizedFirstClipName Value=\"\" />\n",
            "\t\t\t\t</Name>\n",
            "\t\t\t\t<Color Value=\"{color}\" />\n",
            "{auto_envs_block}",
            "\t\t\t\t<TrackGroupId Value=\"{group_id}\" />\n",
            "\t\t\t\t<TrackUnfolded Value=\"true\" />\n",
            "\t\t\t\t<DevicesListWrapper LomId=\"0\" />\n",
            "\t\t\t\t<ClipSlotsListWrapper LomId=\"0\" />\n",
            "\t\t\t\t<ViewData Value=\"{{}}\" />\n",
            "\t\t\t\t<TakeLanes>\n",
            "\t\t\t\t\t<TakeLanes />\n",
            "\t\t\t\t\t<AreTakeLanesFolded Value=\"true\" />\n",
            "\t\t\t\t</TakeLanes>\n",
            "\t\t\t\t<LinkedTrackGroupId Value=\"-1\" />\n",
            "\t\t\t\t<Freeze Value=\"false\" />\n",
            "\t\t\t\t<DeviceChain>\n",
            "\t\t\t\t\t<AutomationLanes>\n",
            "\t\t\t\t\t\t<AutomationLanes>\n",
            "\t\t\t\t\t\t\t<AutomationLane Id=\"0\">\n",
            "\t\t\t\t\t\t\t\t<SelectedDevice Value=\"0\" />\n",
            "\t\t\t\t\t\t\t\t<SelectedEnvelope Value=\"0\" />\n",
            "\t\t\t\t\t\t\t\t<IsContentSelectedInDocument Value=\"false\" />\n",
            "\t\t\t\t\t\t\t\t<LaneHeight Value=\"68\" />\n",
            "\t\t\t\t\t\t\t</AutomationLane>\n",
            "\t\t\t\t\t\t</AutomationLanes>\n",
            "\t\t\t\t\t\t<AreAdditionalAutomationLanesFolded Value=\"false\" />\n",
            "\t\t\t\t\t</AutomationLanes>\n",
            "\t\t\t\t\t<ClipEnvelopeChooserViewState>\n",
            "\t\t\t\t\t\t<SelectedDevice Value=\"0\" />\n",
            "\t\t\t\t\t\t<SelectedEnvelope Value=\"0\" />\n",
            "\t\t\t\t\t\t<PreferModulationVisible Value=\"false\" />\n",
            "\t\t\t\t\t</ClipEnvelopeChooserViewState>\n",
            "\t\t\t\t\t<AudioInputRouting>\n",
            "\t\t\t\t\t\t<Target Value=\"{ai_t}\" />\n",
            "\t\t\t\t\t\t<UpperDisplayString Value=\"{ai_u}\" />\n",
            "\t\t\t\t\t\t<LowerDisplayString Value=\"{ai_l}\" />\n",
            "\t\t\t\t\t</AudioInputRouting>\n",
            "\t\t\t\t\t<MidiInputRouting>\n",
            "\t\t\t\t\t\t<Target Value=\"{mi_t}\" />\n",
            "\t\t\t\t\t\t<UpperDisplayString Value=\"{mi_u}\" />\n",
            "\t\t\t\t\t\t<LowerDisplayString Value=\"{mi_l}\" />\n",
            "\t\t\t\t\t</MidiInputRouting>\n",
            "\t\t\t\t\t<AudioOutputRouting>\n",
            "\t\t\t\t\t\t<Target Value=\"{ao_t}\" />\n",
            "\t\t\t\t\t\t<UpperDisplayString Value=\"{ao_u}\" />\n",
            "\t\t\t\t\t\t<LowerDisplayString Value=\"{ao_l}\" />\n",
            "\t\t\t\t\t</AudioOutputRouting>\n",
            "\t\t\t\t\t<MidiOutputRouting>\n",
            "\t\t\t\t\t\t<Target Value=\"{mo_t}\" />\n",
            "\t\t\t\t\t\t<UpperDisplayString Value=\"{mo_u}\" />\n",
            "\t\t\t\t\t\t<LowerDisplayString Value=\"{mo_l}\" />\n",
            "\t\t\t\t\t</MidiOutputRouting>\n",
            "\t\t\t\t\t<Mixer>\n",
            "\t\t\t\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t\t\t\t<LomIdView Value=\"0\" />\n",
            "\t\t\t\t\t\t<IsExpanded Value=\"true\" />\n",
            "{mixer_on}",
            "\t\t\t\t\t\t<Pointee Id=\"{mixer_pointee_id}\" />\n",
            "{sends_block}",
            "{speaker}",
            "\t\t\t\t\t\t<SoloSink Value=\"false\" />\n",
            "\t\t\t\t\t\t<PanMode Value=\"0\" />\n",
            "{pan}",
            "{volume}",
            "\t\t\t\t\t\t<CrossFadeState>\n",
            "\t\t\t\t\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t\t\t\t\t<Manual Value=\"1\" />\n",
            "\t\t\t\t\t\t\t<AutomationTarget Id=\"{xfade_id}\">\n",
            "\t\t\t\t\t\t\t\t<LockEnvelope Value=\"0\" />\n",
            "\t\t\t\t\t\t\t</AutomationTarget>\n",
            "\t\t\t\t\t\t</CrossFadeState>\n",
            "\t\t\t\t\t\t<SendsListWrapper LomId=\"0\" />\n",
            "\t\t\t\t\t</Mixer>\n",
            "{sequencer_block}",
            "{devices_block}",
            "\t\t\t\t</DeviceChain>\n",
            "\t\t\t</{tag}>\n",
        ),
        tag = tag,
        id = spec.id,
        name = spec.name,
        color = spec.color,
        auto_envs_block = auto_envs_block,
        group_id = spec.group_id,
        ai_t = ai_t,
        ai_u = ai_u,
        ai_l = ai_l,
        mi_t = mi_t,
        mi_u = mi_u,
        mi_l = mi_l,
        ao_t = ao_t,
        ao_u = ao_u,
        ao_l = ao_l,
        mo_t = mo_t,
        mo_u = mo_u,
        mo_l = mo_l,
        mixer_on = render_bool_param("On", true, mixer_on_id, "\t\t\t\t\t\t"),
        mixer_pointee_id = mixer_pointee_id,
        sends_block = sends_block,
        speaker = render_bool_param("Speaker", true, speaker_id, "\t\t\t\t\t\t"),
        pan = render_float_param(
            &FloatParam {
                tag: "Pan",
                manual: 0.0,
                min: -1.0,
                max: 1.0,
                auto_id: pan_auto,
                mod_id: pan_mod,
            },
            "\t\t\t\t\t\t"
        ),
        volume = render_float_param(
            &FloatParam {
                tag: "Volume",
                manual: 0.85,
                min: 0.0003162277571,
                max: 1.99526238,
                auto_id: vol_auto,
                mod_id: vol_mod,
            },
            "\t\t\t\t\t\t"
        ),
        xfade_id = xfade_id,
        sequencer_block = sequencer_block,
        devices_block = devices_block,
    )
}

fn render_live_set(
    tempo: f64,
    root_note: i64,
    scale_name: &str,
    num_scenes: usize,
    num_returns: usize,
    tracks_xml: &str,
    alloc: &mut PointeeAlloc,
) -> String {
    let master_on = alloc.alloc();
    let master_pointee = alloc.alloc();
    let tempo_auto = alloc.alloc();
    let tempo_mod = alloc.alloc();
    let tsig_auto = alloc.alloc();
    let master_vol_auto = alloc.alloc();
    let master_vol_mod = alloc.alloc();
    let master_pan_auto = alloc.alloc();
    let master_pan_mod = alloc.alloc();
    let prehear_pointee = alloc.alloc();

    let mut sends_pre = String::new();
    for i in 0..num_returns {
        let _ = writeln!(
            sends_pre,
            "\t\t\t<SendPreBool Id=\"{i}\" Value=\"false\" />"
        );
    }
    let mut scenes = String::new();
    for s in 0..num_scenes {
        let _ = write!(
            scenes,
            concat!(
                "\t\t\t<Scene Id=\"{s}\">\n",
                "\t\t\t\t<LomId Value=\"0\" />\n",
                "\t\t\t\t<Name Value=\"\" />\n",
                "\t\t\t\t<Annotation Value=\"\" />\n",
                "\t\t\t\t<Color Value=\"-1\" />\n",
                "\t\t\t\t<Tempo Value=\"{tempo}\" />\n",
                "\t\t\t\t<IsTempoEnabled Value=\"false\" />\n",
                "\t\t\t\t<TimeSignatureId Value=\"201\" />\n",
                "\t\t\t\t<IsTimeSignatureEnabled Value=\"false\" />\n",
                "\t\t\t</Scene>\n",
            ),
            s = s,
            tempo = tempo,
        );
    }

    let next_pointee_id = alloc.next;
    format!(
        concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
            "<Ableton MajorVersion=\"5\" MinorVersion=\"11.0_433\" SchemaChangeCount=\"3\" Creator=\"Ableton Live 11.3.10\" Revision=\"\">\n",
            "\t<LiveSet>\n",
            "\t\t<NextPointeeId Value=\"{next_pointee_id}\" />\n",
            "\t\t<OverwriteProtectionNumber Value=\"3072\" />\n",
            "\t\t<LomId Value=\"0\" />\n",
            "\t\t<LomIdView Value=\"0\" />\n",
            "\t\t<Tracks>\n",
            "{tracks_xml}",
            "\t\t</Tracks>\n",
            "\t\t<MasterTrack>\n",
            "\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t<LomIdView Value=\"0\" />\n",
            "\t\t\t<Name>\n",
            "\t\t\t\t<EffectiveName Value=\"Master\" />\n",
            "\t\t\t\t<UserName Value=\"\" />\n",
            "\t\t\t</Name>\n",
            "\t\t\t<Color Value=\"-1\" />\n",
            "\t\t\t<AutomationEnvelopes>\n",
            "\t\t\t\t<Envelopes />\n",
            "\t\t\t</AutomationEnvelopes>\n",
            "\t\t\t<DeviceChain>\n",
            "\t\t\t\t<Mixer>\n",
            "\t\t\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t\t\t<LomIdView Value=\"0\" />\n",
            "\t\t\t\t\t<IsExpanded Value=\"true\" />\n",
            "{master_on}",
            "\t\t\t\t\t<Pointee Id=\"{master_pointee}\" />\n",
            "{master_tempo}",
            "\t\t\t\t\t<TimeSignature>\n",
            "\t\t\t\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t\t\t\t<Manual Value=\"201\" />\n",
            "\t\t\t\t\t\t<AutomationTarget Id=\"{tsig_auto}\">\n",
            "\t\t\t\t\t\t\t<LockEnvelope Value=\"0\" />\n",
            "\t\t\t\t\t\t</AutomationTarget>\n",
            "\t\t\t\t\t</TimeSignature>\n",
            "{master_pan}",
            "{master_vol}",
            "\t\t\t\t</Mixer>\n",
            "\t\t\t\t<DeviceChain>\n",
            "\t\t\t\t\t<Devices />\n",
            "\t\t\t\t\t<SignalModulations />\n",
            "\t\t\t\t</DeviceChain>\n",
            "\t\t\t</DeviceChain>\n",
            "\t\t</MasterTrack>\n",
            "\t\t<PreHearTrack>\n",
            "\t\t\t<LomId Value=\"0\" />\n",
            "\t\t\t<Name>\n",
            "\t\t\t\t<EffectiveName Value=\"Master\" />\n",
            "\t\t\t\t<UserName Value=\"\" />\n",
            "\t\t\t</Name>\n",
            "\t\t\t<DeviceChain>\n",
            "\t\t\t\t<Mixer>\n",
            "\t\t\t\t\t<Pointee Id=\"{prehear_pointee}\" />\n",
            "\t\t\t\t</Mixer>\n",
            "\t\t\t</DeviceChain>\n",
            "\t\t</PreHearTrack>\n",
            "\t\t<SendsPre>\n",
            "{sends_pre}",
            "\t\t</SendsPre>\n",
            "\t\t<Scenes>\n",
            "{scenes}",
            "\t\t</Scenes>\n",
            "\t\t<Transport>\n",
            "\t\t\t<PhaseNudgeTempo Value=\"10\" />\n",
            "\t\t\t<LoopOn Value=\"true\" />\n",
            "\t\t\t<LoopStart Value=\"0\" />\n",
            "\t\t\t<LoopLength Value=\"16\" />\n",
            "\t\t\t<LoopIsSongStart Value=\"false\" />\n",
            "\t\t\t<CurrentTime Value=\"0\" />\n",
            "\t\t\t<PunchIn Value=\"false\" />\n",
            "\t\t\t<PunchOut Value=\"false\" />\n",
            "\t\t\t<MetronomeTickDuration Value=\"0\" />\n",
            "\t\t\t<DrawMode Value=\"false\" />\n",
            "\t\t</Transport>\n",
            "\t\t<ScaleInformation>\n",
            "\t\t\t<RootNote Value=\"{root_note}\" />\n",
            "\t\t\t<Name Value=\"{scale_name}\" />\n",
            "\t\t</ScaleInformation>\n",
            "\t\t<InKey Value=\"false\" />\n",
            "\t</LiveSet>\n",
            "</Ableton>\n",
        ),
        next_pointee_id = next_pointee_id,
        tracks_xml = tracks_xml,
        master_on = render_bool_param("On", true, master_on, "\t\t\t\t\t"),
        master_pointee = master_pointee,
        master_tempo = render_float_param(
            &FloatParam {
                tag: "Tempo",
                manual: tempo,
                min: 20.0,
                max: 999.0,
                auto_id: tempo_auto,
                mod_id: tempo_mod,
            },
            "\t\t\t\t\t"
        ),
        tsig_auto = tsig_auto,
        master_pan = render_float_param(
            &FloatParam {
                tag: "Pan",
                manual: 0.0,
                min: -1.0,
                max: 1.0,
                auto_id: master_pan_auto,
                mod_id: master_pan_mod,
            },
            "\t\t\t\t\t"
        ),
        master_vol = render_float_param(
            &FloatParam {
                tag: "Volume",
                manual: 1.0,
                min: 0.0003162277571,
                max: 1.99526238,
                auto_id: master_vol_auto,
                mod_id: master_vol_mod,
            },
            "\t\t\t\t\t"
        ),
        prehear_pointee = prehear_pointee,
        sends_pre = sends_pre,
        scenes = scenes,
        root_note = root_note,
        scale_name = scale_name,
    )
}

fn return_reverb_track(id: i64, alloc: &mut PointeeAlloc) -> String {
    let (rev, _) = device_reverb(0, 1.0, 2400.0, alloc);
    render_track(
        &TrackBuildSpec {
            kind: TrackKind::Return,
            id,
            name: "A Reverb",
            color: 27,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: rev,
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        alloc,
    )
}

// ============================================================================
// Scenarios 1, 2, 3 (stock-device-only) + Plugin Blob Pass-Through Self-Check
// ============================================================================

struct ScenarioResult {
    filename: String,
    title: String,
    path: PathBuf,
    stats: StitchStats,
    validation: ValidationReport,
}

fn run_scenario_1(out_dir: &Path) -> Result<ScenarioResult, String> {
    // Common base (120 BPM, C Minor): Base Keys (8) + A Reverb (13).
    let mut base_alloc = PointeeAlloc::new(1000);
    let base_keys_notes = vec![
        MidiNoteSpec {
            key: 60,
            time: 0.0,
            duration: 4.0,
            velocity: 90,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 63,
            time: 0.0,
            duration: 4.0,
            velocity: 85,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 67,
            time: 0.0,
            duration: 4.0,
            velocity: 85,
            note_id: 3,
        },
        MidiNoteSpec {
            key: 56,
            time: 4.0,
            duration: 4.0,
            velocity: 90,
            note_id: 4,
        },
        MidiNoteSpec {
            key: 60,
            time: 4.0,
            duration: 4.0,
            velocity: 85,
            note_id: 5,
        },
        MidiNoteSpec {
            key: 63,
            time: 4.0,
            duration: 4.0,
            velocity: 85,
            note_id: 6,
        },
        MidiNoteSpec {
            key: 58,
            time: 8.0,
            duration: 4.0,
            velocity: 90,
            note_id: 7,
        },
        MidiNoteSpec {
            key: 62,
            time: 8.0,
            duration: 4.0,
            velocity: 85,
            note_id: 8,
        },
        MidiNoteSpec {
            key: 65,
            time: 8.0,
            duration: 4.0,
            velocity: 85,
            note_id: 9,
        },
        MidiNoteSpec {
            key: 55,
            time: 12.0,
            duration: 4.0,
            velocity: 90,
            note_id: 10,
        },
        MidiNoteSpec {
            key: 59,
            time: 12.0,
            duration: 4.0,
            velocity: 85,
            note_id: 11,
        },
        MidiNoteSpec {
            key: 62,
            time: 12.0,
            duration: 4.0,
            velocity: 85,
            note_id: 12,
        },
    ];
    let base_keys = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 8,
            name: "Base Keys",
            color: 26,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: device_operator(0, &mut base_alloc),
            arr_clips_xml: render_midi_clip(
                0,
                "C Minor Chords",
                26,
                0.0,
                16.0,
                &base_keys_notes,
                &[],
            ),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut base_alloc,
    );
    let base_ret = return_reverb_track(13, &mut base_alloc);
    let branch_start_pointee = base_alloc.next;
    let base_xml = render_live_set(
        120.0,
        0,
        "Minor",
        4,
        1,
        &format!("{base_keys}{base_ret}"),
        &mut base_alloc,
    );

    // Branch `ours`: adds MidiTrack Id=14 ("Ours Lead") and AudioTrack Id=15 ("Ours Audio Pad").
    let mut ours_alloc = PointeeAlloc::new(branch_start_pointee);
    let ours_lead_notes = vec![
        MidiNoteSpec {
            key: 72,
            time: 0.0,
            duration: 2.0,
            velocity: 105,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 74,
            time: 2.0,
            duration: 2.0,
            velocity: 100,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 75,
            time: 4.0,
            duration: 4.0,
            velocity: 110,
            note_id: 3,
        },
        MidiNoteSpec {
            key: 74,
            time: 8.0,
            duration: 2.0,
            velocity: 100,
            note_id: 4,
        },
        MidiNoteSpec {
            key: 72,
            time: 10.0,
            duration: 2.0,
            velocity: 95,
            note_id: 5,
        },
        MidiNoteSpec {
            key: 71,
            time: 12.0,
            duration: 4.0,
            velocity: 105,
            note_id: 6,
        },
    ];
    let ours_lead = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 14,
            name: "Ours Lead",
            color: 14,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: format!(
                "{}{}",
                device_operator(0, &mut ours_alloc),
                device_eq8(1, 240.0, &mut ours_alloc)
            ),
            arr_clips_xml: render_midi_clip(0, "Lead Melody", 14, 0.0, 16.0, &ours_lead_notes, &[]),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut ours_alloc,
    );
    let (ours_rev, _) = device_reverb(0, 0.35, 2200.0, &mut ours_alloc);
    let ours_audio = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Audio,
            id: 15,
            name: "Ours Audio Pad",
            color: 20,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: format!("{ours_rev}{}", device_utility(1, &mut ours_alloc)),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut ours_alloc,
    );
    let ours_xml = render_live_set(
        120.0,
        0,
        "Minor",
        4,
        1,
        &format!("{base_keys}{ours_lead}{ours_audio}{base_ret}"),
        &mut ours_alloc,
    );

    // Branch `theirs`: independently allocates the EXACT same Track Ids (14, 15), PointeeIds,
    // Device Ids (0, 1), Clip Id (0), and MIDI NoteIds (1..=6).
    let mut theirs_alloc = PointeeAlloc::new(branch_start_pointee);
    let theirs_bass_notes = vec![
        MidiNoteSpec {
            key: 36,
            time: 0.0,
            duration: 3.5,
            velocity: 112,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 44,
            time: 4.0,
            duration: 3.5,
            velocity: 108,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 46,
            time: 8.0,
            duration: 3.5,
            velocity: 110,
            note_id: 3,
        },
        MidiNoteSpec {
            key: 43,
            time: 12.0,
            duration: 3.5,
            velocity: 115,
            note_id: 4,
        },
    ];
    let theirs_bass = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 14,
            name: "Theirs Bass",
            color: 60,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: format!(
                "{}{}",
                device_wavetable(0, &mut theirs_alloc),
                device_eq8(1, 85.0, &mut theirs_alloc)
            ),
            arr_clips_xml: render_midi_clip(
                0,
                "Sub Bassline",
                60,
                0.0,
                16.0,
                &theirs_bass_notes,
                &[],
            ),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut theirs_alloc,
    );
    let (theirs_rev, _) = device_reverb(0, 0.25, 1600.0, &mut theirs_alloc);
    let theirs_audio = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Audio,
            id: 15,
            name: "Theirs FX Audio",
            color: 5,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: format!(
                "{theirs_rev}{}",
                device_compressor(1, None, &mut theirs_alloc)
            ),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut theirs_alloc,
    );
    let theirs_xml = render_live_set(
        120.0,
        0,
        "Minor",
        4,
        1,
        &format!("{base_keys}{theirs_bass}{theirs_audio}{base_ret}"),
        &mut theirs_alloc,
    );

    let stitched = stitch_als(
        base_xml.as_bytes(),
        ours_xml.as_bytes(),
        theirs_xml.as_bytes(),
    )?;
    let als_bytes = Ableton
        .encode(&stitched.merged_xml)
        .map_err(|e| format!("encode scenario 1: {e}"))?;

    let validation = validate_merged_als(
        &als_bytes,
        &ValidationExpectations {
            name: "01-parallel-track-adds",
            expected_tracks: 6,
            expected_regular_tracks: 5,
            expected_midi_clips: 3,
            expected_audio_clips: Some(0),
            expected_automation_envelopes: 0,
            expected_clip_envelopes: 0,
            expected_routing_track_refs: 0,
            require_stock_only: true,
        },
    )?;

    let filename = "01-parallel-track-adds.als".to_string();
    let path = out_dir.join(&filename);
    fs::write(&path, &als_bytes).map_err(|e| format!("write {}: {e}", path.display()))?;

    Ok(ScenarioResult {
        filename,
        title: "Parallel MIDI + Audio Track Additions".to_string(),
        path,
        stats: stitched.stats,
        validation,
    })
}

fn run_scenario_2(out_dir: &Path) -> Result<ScenarioResult, String> {
    // Common base (124 BPM, A Minor): Base Pad (8), Base Perc (9), A Reverb (13).
    let mut base_alloc = PointeeAlloc::new(2000);
    let base_pad_notes = vec![
        MidiNoteSpec {
            key: 57,
            time: 0.0,
            duration: 8.0,
            velocity: 85,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 60,
            time: 0.0,
            duration: 8.0,
            velocity: 80,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 64,
            time: 0.0,
            duration: 8.0,
            velocity: 80,
            note_id: 3,
        },
        MidiNoteSpec {
            key: 53,
            time: 8.0,
            duration: 8.0,
            velocity: 85,
            note_id: 4,
        },
        MidiNoteSpec {
            key: 57,
            time: 8.0,
            duration: 8.0,
            velocity: 80,
            note_id: 5,
        },
        MidiNoteSpec {
            key: 60,
            time: 8.0,
            duration: 8.0,
            velocity: 80,
            note_id: 6,
        },
    ];
    let base_pad = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 8,
            name: "Base Pad",
            color: 26,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: device_operator(0, &mut base_alloc),
            arr_clips_xml: render_midi_clip(0, "A Minor Pad", 26, 0.0, 16.0, &base_pad_notes, &[]),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut base_alloc,
    );
    let base_perc = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Audio,
            id: 9,
            name: "Base Perc",
            color: 20,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: device_eq8(0, 180.0, &mut base_alloc),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut base_alloc,
    );
    let base_ret = return_reverb_track(13, &mut base_alloc);
    let branch_start_pointee = base_alloc.next;
    let base_xml = render_live_set(
        124.0,
        9,
        "Minor",
        4,
        1,
        &format!("{base_pad}{base_perc}{base_ret}"),
        &mut base_alloc,
    );

    // Branch `ours`: moves Base Perc (9) ahead of Base Pad (8), and adds MidiTrack Id=14
    // ("Ours Pluck") with AutoFilter2 Cutoff track automation.
    let mut ours_alloc = PointeeAlloc::new(branch_start_pointee);
    let ours_op = device_operator(0, &mut ours_alloc);
    let (ours_af, ours_cutoff_pid) = device_auto_filter(1, 70.0, 0.35, &mut ours_alloc);
    let ours_pluck_notes = vec![
        MidiNoteSpec {
            key: 69,
            time: 0.0,
            duration: 0.5,
            velocity: 100,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 72,
            time: 1.0,
            duration: 0.5,
            velocity: 95,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 76,
            time: 2.0,
            duration: 0.5,
            velocity: 105,
            note_id: 3,
        },
        MidiNoteSpec {
            key: 72,
            time: 3.0,
            duration: 0.5,
            velocity: 90,
            note_id: 4,
        },
    ];
    let ours_pluck = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 14,
            name: "Ours Pluck",
            color: 14,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: format!("{ours_op}{ours_af}"),
            arr_clips_xml: render_midi_clip(
                0,
                "Pluck Motif",
                14,
                0.0,
                16.0,
                &ours_pluck_notes,
                &[],
            ),
            envelopes: vec![EnvelopeSpec {
                env_id: 0,
                pointee_id: ours_cutoff_pid,
                points: vec![(0.0, 45.0), (8.0, 110.0), (16.0, 55.0)],
            }],
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut ours_alloc,
    );
    // Note moved order: base_perc (9) before base_pad (8).
    let ours_xml = render_live_set(
        124.0,
        9,
        "Minor",
        4,
        1,
        &format!("{base_perc}{base_pad}{ours_pluck}{base_ret}"),
        &mut ours_alloc,
    );

    // Branch `theirs`: independently adds Track Id=14 ("Theirs Filter Sweep") starting at the SAME
    // PointeeId base, so its AutoFilter2 Cutoff, Mixer Volume, and Reverb DryWet PointeeIds ALL
    // collide with `ours`! Includes both track AutomationEnvelopes (appearing BEFORE DeviceChain in
    // XML) AND a ClipEnvelope inside the MidiClip.
    let mut theirs_alloc = PointeeAlloc::new(branch_start_pointee);
    let theirs_op = device_operator(0, &mut theirs_alloc);
    let (theirs_af, theirs_cutoff_pid) = device_auto_filter(1, 60.0, 0.55, &mut theirs_alloc);
    let (theirs_rev, theirs_drywet_pid) = device_reverb(2, 0.25, 2100.0, &mut theirs_alloc);
    let theirs_vol_pid = theirs_alloc.alloc();
    let theirs_arp_notes = vec![
        MidiNoteSpec {
            key: 57,
            time: 0.0,
            duration: 0.5,
            velocity: 100,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 60,
            time: 0.5,
            duration: 0.5,
            velocity: 92,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 64,
            time: 1.0,
            duration: 0.5,
            velocity: 104,
            note_id: 3,
        },
        MidiNoteSpec {
            key: 69,
            time: 1.5,
            duration: 0.5,
            velocity: 96,
            note_id: 4,
        },
        MidiNoteSpec {
            key: 64,
            time: 2.0,
            duration: 0.5,
            velocity: 100,
            note_id: 5,
        },
        MidiNoteSpec {
            key: 60,
            time: 2.5,
            duration: 0.5,
            velocity: 90,
            note_id: 6,
        },
        MidiNoteSpec {
            key: 57,
            time: 3.0,
            duration: 1.0,
            velocity: 108,
            note_id: 7,
        },
    ];
    let clip_env = EnvelopeSpec {
        env_id: 0,
        pointee_id: theirs_drywet_pid,
        points: vec![(0.0, 0.15), (8.0, 0.65), (16.0, 0.2)],
    };
    let theirs_sweep = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 14,
            name: "Theirs Filter Sweep",
            color: 60,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: format!("{theirs_op}{theirs_af}{theirs_rev}"),
            arr_clips_xml: render_midi_clip(
                0,
                "Automated Arp",
                60,
                0.0,
                16.0,
                &theirs_arp_notes,
                &[clip_env],
            ),
            envelopes: vec![
                EnvelopeSpec {
                    env_id: 0,
                    pointee_id: theirs_cutoff_pid,
                    points: vec![(0.0, 32.0), (8.0, 124.0), (16.0, 42.0)],
                },
                EnvelopeSpec {
                    env_id: 1,
                    pointee_id: theirs_vol_pid,
                    points: vec![(0.0, 0.3), (4.0, 0.85), (16.0, 0.85)],
                },
            ],
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: Some(theirs_vol_pid),
        },
        &mut theirs_alloc,
    );
    let theirs_xml = render_live_set(
        124.0,
        9,
        "Minor",
        4,
        1,
        &format!("{base_pad}{base_perc}{theirs_sweep}{base_ret}"),
        &mut theirs_alloc,
    );

    let stitched = stitch_als(
        base_xml.as_bytes(),
        ours_xml.as_bytes(),
        theirs_xml.as_bytes(),
    )?;
    let als_bytes = Ableton
        .encode(&stitched.merged_xml)
        .map_err(|e| format!("encode scenario 2: {e}"))?;

    let validation = validate_merged_als(
        &als_bytes,
        &ValidationExpectations {
            name: "02-automated-param-moved-track",
            expected_tracks: 5,
            expected_regular_tracks: 4,
            expected_midi_clips: 3,
            expected_audio_clips: Some(0),
            expected_automation_envelopes: 3,
            expected_clip_envelopes: 1,
            expected_routing_track_refs: 0,
            require_stock_only: true,
        },
    )?;

    // Verify `ours`'s moved track order was preserved: Base Perc (9) precedes Base Pad (8).
    let names: Vec<&str> = validation
        .meta
        .structure
        .as_ref()
        .unwrap()
        .tracks
        .iter()
        .map(|t| t.name.as_str())
        .collect();
    if names
        != [
            "Base Perc",
            "Base Pad",
            "Ours Pluck",
            "Theirs Filter Sweep",
            "A Reverb",
        ]
    {
        return Err(format!(
            "[02-automated-param-moved-track] unexpected track order: {names:?}"
        ));
    }
    if stitched.stats.envelope_target_remaps < 3 {
        return Err(format!(
            "[02-automated-param-moved-track] expected >= 3 remapped EnvelopeTarget refs, got {}",
            stitched.stats.envelope_target_remaps
        ));
    }

    let filename = "02-automated-param-moved-track.als".to_string();
    let path = out_dir.join(&filename);
    fs::write(&path, &als_bytes).map_err(|e| format!("write {}: {e}", path.display()))?;

    Ok(ScenarioResult {
        filename,
        title: "Automated Device Parameter + Moved Track Order".to_string(),
        path,
        stats: stitched.stats,
        validation,
    })
}

fn run_scenario_3(out_dir: &Path) -> Result<ScenarioResult, String> {
    // Common base (128 BPM, F Minor): Base Reference (8) + A Reverb (13).
    let mut base_alloc = PointeeAlloc::new(3000);
    let base_ref = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Audio,
            id: 8,
            name: "Base Reference",
            color: 20,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: device_utility(0, &mut base_alloc),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut base_alloc,
    );
    let base_ret = return_reverb_track(13, &mut base_alloc);
    let branch_start_pointee = base_alloc.next;
    let base_xml = render_live_set(
        128.0,
        5,
        "Minor",
        4,
        1,
        &format!("{base_ref}{base_ret}"),
        &mut base_alloc,
    );

    // Branch `ours`: adds GroupTrack 14 ("Ours Synths") with members 15 & 16, plus monitor AudioTrack 17
    // tapping GroupTrack 14 via AudioIn/Track.14/PostMixer.
    let mut ours_alloc = PointeeAlloc::new(branch_start_pointee);
    let ours_group = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Group,
            id: 14,
            name: "Ours Synths",
            color: 14,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: device_glue_compressor(0, &mut ours_alloc),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut ours_alloc,
    );
    let ours_chords_notes = vec![
        MidiNoteSpec {
            key: 53,
            time: 0.0,
            duration: 4.0,
            velocity: 90,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 56,
            time: 0.0,
            duration: 4.0,
            velocity: 85,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 60,
            time: 0.0,
            duration: 4.0,
            velocity: 85,
            note_id: 3,
        },
    ];
    let ours_chords = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 15,
            name: "Ours Chords",
            color: 14,
            group_id: 14,
            routing: TrackRouting {
                audio_out: ("AudioOut/GroupTrack", "Group", ""),
                ..TrackRouting::default()
            },
            devices_xml: device_operator(0, &mut ours_alloc),
            arr_clips_xml: render_midi_clip(
                0,
                "F Minor Chords",
                14,
                0.0,
                16.0,
                &ours_chords_notes,
                &[],
            ),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut ours_alloc,
    );
    let ours_arp_notes = vec![
        MidiNoteSpec {
            key: 65,
            time: 0.0,
            duration: 0.5,
            velocity: 95,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 68,
            time: 1.0,
            duration: 0.5,
            velocity: 95,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 72,
            time: 2.0,
            duration: 0.5,
            velocity: 100,
            note_id: 3,
        },
    ];
    let ours_arp = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 16,
            name: "Ours Arp",
            color: 14,
            group_id: 14,
            routing: TrackRouting {
                audio_out: ("AudioOut/GroupTrack", "Group", ""),
                ..TrackRouting::default()
            },
            devices_xml: device_wavetable(0, &mut ours_alloc),
            arr_clips_xml: render_midi_clip(0, "F Minor Arp", 14, 0.0, 16.0, &ours_arp_notes, &[]),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut ours_alloc,
    );
    let ours_mon = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Audio,
            id: 17,
            name: "Ours Bus Tap",
            color: 14,
            group_id: -1,
            routing: TrackRouting {
                audio_in: ("AudioIn/Track.14/PostMixer", "Ours Synths", "Post Mixer"),
                ..TrackRouting::default()
            },
            devices_xml: device_eq8(0, 100.0, &mut ours_alloc),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut ours_alloc,
    );
    let ours_xml = render_live_set(
        128.0,
        5,
        "Minor",
        4,
        1,
        &format!("{base_ref}{ours_group}{ours_chords}{ours_arp}{ours_mon}{base_ret}"),
        &mut ours_alloc,
    );

    // Branch `theirs`: independently adds colliding GroupTrack 14 ("Theirs Bus") with members
    // 15 ("Theirs MIDI Driver" -> MidiOut/Track.16/TrackIn) and 16 ("Theirs Bass Synth" <-
    // MidiIn/Track.15, -> AudioOut/Track.17/TrackIn), plus AudioTrack 17 ("Theirs Resample FX" <-
    // AudioIn/Track.16/PostMixer, plus Compressor2 sidechain AudioIn/Track.14/PostMixer).
    let mut theirs_alloc = PointeeAlloc::new(branch_start_pointee);
    let theirs_group = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Group,
            id: 14,
            name: "Theirs Bus",
            color: 60,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: device_eq8(0, 60.0, &mut theirs_alloc),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut theirs_alloc,
    );
    let theirs_driver_notes = vec![
        MidiNoteSpec {
            key: 41,
            time: 0.0,
            duration: 2.0,
            velocity: 110,
            note_id: 1,
        },
        MidiNoteSpec {
            key: 44,
            time: 4.0,
            duration: 2.0,
            velocity: 105,
            note_id: 2,
        },
        MidiNoteSpec {
            key: 48,
            time: 8.0,
            duration: 2.0,
            velocity: 112,
            note_id: 3,
        },
        MidiNoteSpec {
            key: 46,
            time: 12.0,
            duration: 2.0,
            velocity: 108,
            note_id: 4,
        },
    ];
    let theirs_driver = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 15,
            name: "Theirs MIDI Driver",
            color: 60,
            group_id: 14,
            routing: TrackRouting {
                audio_out: ("AudioOut/GroupTrack", "Group", ""),
                midi_out: ("MidiOut/Track.16/TrackIn", "Theirs Bass Synth", "Track In"),
                ..TrackRouting::default()
            },
            devices_xml: String::new(),
            arr_clips_xml: render_midi_clip(
                0,
                "Driver Notes",
                60,
                0.0,
                16.0,
                &theirs_driver_notes,
                &[],
            ),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut theirs_alloc,
    );
    let theirs_synth = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 16,
            name: "Theirs Bass Synth",
            color: 60,
            group_id: 14,
            routing: TrackRouting {
                midi_in: ("MidiIn/Track.15", "Theirs MIDI Driver", ""),
                audio_out: (
                    "AudioOut/Track.17/TrackIn",
                    "Theirs Resample FX",
                    "Track In",
                ),
                ..TrackRouting::default()
            },
            devices_xml: device_operator(0, &mut theirs_alloc),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut theirs_alloc,
    );
    let (theirs_fx_rev, _) = device_reverb(0, 0.4, 1900.0, &mut theirs_alloc);
    let theirs_fx_comp = device_compressor(
        1,
        Some(("AudioIn/Track.14/PostMixer", "Theirs Bus")),
        &mut theirs_alloc,
    );
    let theirs_fx = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Audio,
            id: 17,
            name: "Theirs Resample FX",
            color: 5,
            group_id: -1,
            routing: TrackRouting {
                audio_in: (
                    "AudioIn/Track.16/PostMixer",
                    "Theirs Bass Synth",
                    "Post Mixer",
                ),
                ..TrackRouting::default()
            },
            devices_xml: format!("{theirs_fx_rev}{theirs_fx_comp}"),
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut theirs_alloc,
    );
    let theirs_xml = render_live_set(
        128.0,
        5,
        "Minor",
        4,
        1,
        &format!("{base_ref}{theirs_group}{theirs_driver}{theirs_synth}{theirs_fx}{base_ret}"),
        &mut theirs_alloc,
    );

    let stitched = stitch_als(
        base_xml.as_bytes(),
        ours_xml.as_bytes(),
        theirs_xml.as_bytes(),
    )?;
    let als_bytes = Ableton
        .encode(&stitched.merged_xml)
        .map_err(|e| format!("encode scenario 3: {e}"))?;

    // 1 base Audio + 1 ours Group + 2 ours MIDI + 1 ours Audio + 1 theirs Group + 2 theirs MIDI
    // + 1 theirs Audio + 1 Return = 10 total tracks; 7 Audio/Midi tracks.
    // Routing refs: 1 on ours (`AudioIn/Track.14/PostMixer`) + 5 on theirs = 6 total.
    let validation = validate_merged_als(
        &als_bytes,
        &ValidationExpectations {
            name: "03-grouped-and-routed-tracks",
            expected_tracks: 10,
            expected_regular_tracks: 7,
            expected_midi_clips: 3,
            expected_audio_clips: Some(0),
            expected_automation_envelopes: 0,
            expected_clip_envelopes: 0,
            expected_routing_track_refs: 6,
            require_stock_only: true,
        },
    )?;

    if stitched.stats.track_group_id_remaps != 2 {
        return Err(format!(
            "[03-grouped-and-routed-tracks] expected 2 TrackGroupId remaps, got {}",
            stitched.stats.track_group_id_remaps
        ));
    }
    if stitched.stats.routing_target_remaps.len() != 5 {
        return Err(format!(
            "[03-grouped-and-routed-tracks] expected 5 routing target remaps, got {}",
            stitched.stats.routing_target_remaps.len()
        ));
    }

    let filename = "03-grouped-and-routed-tracks.als".to_string();
    let path = out_dir.join(&filename);
    fs::write(&path, &als_bytes).map_err(|e| format!("write {}: {e}", path.display()))?;

    Ok(ScenarioResult {
        filename,
        title: "Grouped Tracks + Cross-Track Audio/MIDI Routing".to_string(),
        path,
        stats: stitched.stats,
        validation,
    })
}

/// Automated self-check proving that opaque third-party plugin XML (`<ProcessorState>` and
/// `<ControllerState>` blobs) on BOTH untouched `ours` tracks AND remapped `theirs` tracks pass
/// through byte-for-byte verbatim, even when adversarial XML-like strings appear inside a blob.
fn verify_plugin_blob_passthrough() -> Result<usize, String> {
    let mut base_alloc = PointeeAlloc::new(4000);
    let base_ret = return_reverb_track(13, &mut base_alloc);
    let branch_start = base_alloc.next;
    let base_xml = render_live_set(120.0, 0, "Minor", 4, 1, &base_ret, &mut base_alloc);

    // Adversarial payload embedded inside blob text to confirm Blob leaves are NEVER scanned.
    let ours_proc_blob = "\n\t\t\t\t\t\t\t\t\t\t\t\t567374430000DEADBEEF<Pointee Id=\"4020\" />AudioOut/Track.14\n\t\t\t\t\t\t\t\t\t\t\t";
    let ours_ctrl_blob = "\n\t\t\t\t\t\t\t\t\t\t\t\t4354524C0001CAFEBABE\n\t\t\t\t\t\t\t\t\t\t\t";
    let theirs_proc_blob = "\n\t\t\t\t\t\t\t\t\t\t\t\t56737443FFFF0123456789ABCDEF<AutomationTarget Id=\"4020\" />\n\t\t\t\t\t\t\t\t\t\t\t";
    let theirs_ctrl_blob = "\n\t\t\t\t\t\t\t\t\t\t\t\t4354524C0002FEEDFACE\n\t\t\t\t\t\t\t\t\t\t\t";

    let mut ours_alloc = PointeeAlloc::new(branch_start);
    let ours_plugin = device_test_vst3_plugin(
        0,
        "Test Synth VST3",
        "Test Labs",
        ours_proc_blob,
        ours_ctrl_blob,
        &mut ours_alloc,
    );
    let ours_track = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Midi,
            id: 14,
            name: "Ours Plugin Track",
            color: 14,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: ours_plugin,
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut ours_alloc,
    );
    let ours_xml = render_live_set(
        120.0,
        0,
        "Minor",
        4,
        1,
        &format!("{ours_track}{base_ret}"),
        &mut ours_alloc,
    );

    let mut theirs_alloc = PointeeAlloc::new(branch_start);
    let theirs_plugin = device_test_vst3_plugin(
        0,
        "Test Effect VST3",
        "Test Labs",
        theirs_proc_blob,
        theirs_ctrl_blob,
        &mut theirs_alloc,
    );
    let theirs_track = render_track(
        &TrackBuildSpec {
            kind: TrackKind::Audio,
            id: 14,
            name: "Theirs Plugin Track",
            color: 60,
            group_id: -1,
            routing: TrackRouting::default(),
            devices_xml: theirs_plugin,
            arr_clips_xml: String::new(),
            envelopes: Vec::new(),
            num_scenes: 4,
            num_returns: 1,
            volume_auto_id: None,
        },
        &mut theirs_alloc,
    );
    let theirs_xml = render_live_set(
        120.0,
        0,
        "Minor",
        4,
        1,
        &format!("{theirs_track}{base_ret}"),
        &mut theirs_alloc,
    );

    let stitched = stitch_als(
        base_xml.as_bytes(),
        ours_xml.as_bytes(),
        theirs_xml.as_bytes(),
    )?;
    let merged_tree = Ableton
        .split(&stitched.merged_xml)
        .map_err(|e| format!("split plugin check: {e}"))?;

    let blobs: Vec<(Option<&str>, &[u8])> = merged_tree
        .parts
        .iter()
        .flat_map(|p| &p.leaves)
        .filter(|l| l.kind == LeafKind::Blob)
        .map(|l| (l.tag.as_deref(), l.bytes.as_slice()))
        .collect();

    let expected = vec![
        (Some("ProcessorState"), ours_proc_blob.as_bytes()),
        (Some("ControllerState"), ours_ctrl_blob.as_bytes()),
        (Some("ProcessorState"), theirs_proc_blob.as_bytes()),
        (Some("ControllerState"), theirs_ctrl_blob.as_bytes()),
    ];
    if blobs != expected {
        return Err(format!(
            "plugin blob pass-through mismatch: found {} blobs, expected {}",
            blobs.len(),
            expected.len()
        ));
    }

    // Confirm surrounding IDs still remapped cleanly and full validation passes (with stock-only off).
    let als_bytes = Ableton
        .encode(&stitched.merged_xml)
        .map_err(|e| format!("encode plugin check: {e}"))?;
    let _ = validate_merged_als(
        &als_bytes,
        &ValidationExpectations {
            name: "self-check-plugin-blobs",
            expected_tracks: 3,
            expected_regular_tracks: 2,
            expected_midi_clips: 0,
            expected_audio_clips: Some(0),
            expected_automation_envelopes: 0,
            expected_clip_envelopes: 0,
            expected_routing_track_refs: 0,
            require_stock_only: false,
        },
    )?;

    Ok(blobs.len())
}

// ============================================================================
// REPORT.md generator
// ============================================================================

fn write_report(
    out_dir: &Path,
    scenarios: &[ScenarioResult],
    verified_blob_count: usize,
) -> Result<PathBuf, String> {
    let mut md = String::new();
    md.push_str("# Ableton Live `.als` Stitch Spike Report (Epic 7 / Wave A1)\n\n");
    md.push_str(
        "Generated by `packages/dit/crates/dit-daw-ableton/examples/merge_spike.rs`.\n\
         All three output `.als` files use **stock Ableton Live devices only** (zero third-party plugins) \
         and passed automated XML well-formedness, ID/reference invariant, and `Ableton::{encode,decode,split,mask,unmask,parse}` round-trip validation.\n\n",
    );

    md.push_str("## 1. Discovered XML ID & Reference Invariants (Swarm D Contract)\n\n");
    md.push_str(
        "| ID / Reference Space | Definition Elements | Reference Elements | Scope & Ordering Invariant |\n\
         | --- | --- | --- | --- |\n\
         | **Global Pointee IDs** | `<Pointee Id>`, `*AutomationTarget` (`<AutomationTarget Id>`), `*ModulationTarget` (`<ModulationTarget Id>`, `<VolumeModulationTarget Id>`, `<TranspositionModulationTarget Id>`, `<TransientEnvelopeModulationTarget Id>`, `<GrainSizeModulationTarget Id>`, `<FluxModulationTarget Id>`, `<SampleOffsetModulationTarget Id>`, `<ComplexProFormantsModulationTarget Id>`, `<ComplexProEnvelopeModulationTarget Id>`), and `<ControllerTargets.0..130 Id>` | `<EnvelopeTarget><PointeeId Value>`, `<MacroMapping><PointeeId Value>`, `<TargetId Value>` (value `0` = unset) | Strictly unique across the **entire** `<LiveSet>` (tracks, devices, clips, MainTrack/MasterTrack, PreHearTrack). `<LiveSet><NextPointeeId Value=\"N\" />` MUST satisfy `N > max(all PointeeIds)` and never regress below either branch's `NextPointeeId`. |\n\
         | **Forward References** | `<AutomationTarget Id>` inside `<DeviceChain>` | `<AutomationEnvelopes><Envelopes><AutomationEnvelope>` appearing **earlier** in the track XML | Single-pass streaming rewriters fail on forward refs. Production merge MUST run **2 passes**: collect all definition remaps across all added tracks first, then rewrite definitions + references in Pass 2. |\n\
         | **Transitive Collision Avoidance** | Global remapped ID allocators (`track`, `pointee`) | Any remapped reference | Initialize every global allocator strictly above `max(max_ours_id, max_theirs_id) + 1`. Otherwise remapping `theirs` ID `14 -> 17` can collide with an unmapped `theirs` ID `17`. |\n\
         | **Track IDs & `<Tracks>` Ordering** | Direct children of `<LiveSet><Tracks>`: `AudioTrack`, `MidiTrack`, `GroupTrack`, `ReturnTrack` | Direct-child `<TrackGroupId Value=\"G\" />` (`-1` = top-level) and routing `<Target Value=\"(AudioOut|AudioIn|MidiOut|MidiIn)/Track.N[/.suffix]\" />` | Track `Id`s are unique across `<Tracks>`. Every `<GroupTrack Id=\"G\">` MUST precede its member tracks contiguously (supporting nested groups; no unrelated tracks interleaved). Tracks joining an existing `ours` group splice at the end of that group's contiguous block. All `<ReturnTrack>`s MUST appear after all regular/group tracks. |\n\
         | **Cross-Track & Sidechain Routing** | Track `Id` | `<Target Value>` inside `<AudioOutputRouting>`, `<AudioInputRouting>`, `<MidiOutputRouting>`, `<MidiInputRouting>`, AND `<SideChain><RoutedInput><Routable>` | Remap prefix/suffix-preserving regex `^(AudioOut|AudioIn|MidiOut|MidiIn)/Track\\.([0-9]+)((?:[/.].*)?)$`. Group-relative `AudioOut/GroupTrack`, `AudioOut/Master`, `AudioOut/Main`, and external hardware strings have no numeric track ID and pass through unchanged. Live refreshes `<UpperDisplayString>` from `<Target>` on load. |\n\
         | **Return Track Send & Scene Slot Parity** | `<ReturnTrack>` count and `<Scene>` count | `<Mixer><Sends><TrackSendHolder Id=\"i\">` + `<LiveSet><SendsPre><SendPreBool Id=\"i\">`; `<MainSequencer><ClipSlotList><ClipSlot>` / `<GroupTrack><Slots><GroupTrackSlot>` | Every non-return track's `TrackSendHolder` count and `<SendsPre>` count MUST equal the `<ReturnTrack>` count. Every track's session slot count MUST equal the `<Scenes>` count. |\n\
         | **Container-Local IDs (`Devices`, `Events`, `MidiClip`)** | Direct children of `<Devices>` (`Id`), `<ArrangerAutomation><Events>` clips (`Id`), `<MidiNoteEvent NoteId>` | `<PerNoteEventStore><EventLists><PerNoteEventList NoteId=\"N\">` (MPE) and `<NoteIdGenerator><NextId Value=\"M\" />` | Scoped strictly to their enclosing `<Devices>` (stacked for nested racks), `<Events>`, or `<MidiClip>` container. Live itself reuses e.g. `<PluginDevice Id=\"2\">` across tracks; preserving container-local IDs avoids gratuitous edits and protects device-tap routing. `<NoteIdGenerator><NextId>` MUST be `> max(NoteId)`. |\n\
         | **Automation Anchor Event** | `<FloatEvent Id=\"0\" Time=\"-63072000\" Value=\"...\" />` | `<Automation><Events>` | Live expects an initial sentinel breakpoint at `Time=\"-63072000\"` before beat-0 automation points. |\n\
         | **Opaque Plugin Blobs** | `<ProcessorState>`, `<ControllerState>`, `<Buffer>` (`LeafKind::Blob` from `Ableton::split`) | N/A | Skipping `LeafKind::Blob` leaves completely during both XML scan and span-edit passes guarantees **byte-for-byte verbatim pass-through** (including on remapped tracks) and prevents false matches inside hex/CDATA-like blob payloads. |\n\n",
    );

    md.push_str("## 2. Automated Verification Summary\n\n");
    let _ = writeln!(
        md,
        "- **Plugin `<ProcessorState>` / `<ControllerState>` verbatim pass-through self-check**: PASS ({verified_blob_count} blobs verified byte-for-byte across untouched `ours` + colliding remapped `theirs` tracks, including adversarial embedded `<Pointee Id=...>` / `AudioOut/Track.14` substrings)."
    );
    md.push_str("- **Generated stock-device-only `.als` scenarios**:\n\n");

    md.push_str(
        "| File | Tracks (Total / Reg) | MIDI Clips | Track ID Remaps | PointeeId Remaps | NextPointeeId (Max -> Next) | Env / Routing Remaps |\n\
         | --- | --- | --- | --- | --- | --- | --- |\n",
    );
    for s in scenarios {
        let track_map: String = s
            .stats
            .track_id_remaps
            .iter()
            .map(|(old, new)| format!("{old}->{new}"))
            .collect::<Vec<_>>()
            .join(", ");
        let _ = writeln!(
            md,
            "| `{}` | {} / {} | {} | {} | {} | {} -> {} | {} env, {} group, {} routing |",
            s.filename,
            s.validation
                .meta
                .structure
                .as_ref()
                .map_or(0, |st| st.tracks.len()),
            s.validation.meta.tracks_count.unwrap_or(0),
            s.validation
                .meta
                .structure
                .as_ref()
                .and_then(|st| st.clips.as_ref())
                .map_or(0, |c| c.midi),
            if track_map.is_empty() {
                "-".to_string()
            } else {
                track_map
            },
            s.stats.pointee_id_remaps.len(),
            s.validation.max_pointee_id,
            s.validation.next_pointee_id,
            s.stats.envelope_target_remaps,
            s.stats.track_group_id_remaps,
            s.stats.routing_target_remaps.len(),
        );
    }
    md.push('\n');

    for s in scenarios {
        let _ = writeln!(md, "### `{}` — {}\n", s.filename, s.title);
        let _ = writeln!(md, "- **Path**: `{}`", s.path.display());
        let _ = writeln!(
            md,
            "- **Stitch stats**: {} track(s) stitched from `theirs`, {} device ID remaps, {} arrangement clip ID remaps, {} MIDI NoteId remaps; `NextPointeeId` `{}` -> `{}` (validated `{}` > max `{}`; total unique PointeeIds: {})",
            s.stats.theirs_tracks_added,
            s.stats.device_id_remaps,
            s.stats.clip_id_remaps,
            s.stats.note_id_remaps,
            s.stats.old_next_pointee_id,
            s.stats.new_next_pointee_id,
            s.validation.next_pointee_id,
            s.validation.max_pointee_id,
            s.validation.total_pointees,
        );
        let _ = writeln!(
            md,
            "- **SetMeta & validated refs**: tempo `{} BPM`, time sig `{}`, key `{} {}`, {} track automation envelope(s), {} clip envelope(s), {} cross-track routing ref(s)",
            s.validation.meta.tempo.as_deref().unwrap_or("?"),
            s.validation.meta.time_signature.as_deref().unwrap_or("?"),
            s.validation.meta.root_note.as_deref().unwrap_or("?"),
            s.validation.meta.scale.as_deref().unwrap_or("?"),
            s.validation.automation_envelopes,
            s.validation.clip_envelopes,
            s.validation.routing_track_refs,
        );
        if !s.stats.routing_target_remaps.is_empty() {
            md.push_str("- **Remapped routing targets**:\n");
            for (old, new) in &s.stats.routing_target_remaps {
                let _ = writeln!(md, "  - `{old}` -> `{new}`");
            }
        }
        md.push_str("- **Merged track layout**:\n");
        if let Some(st) = &s.validation.meta.structure {
            for t in &st.tracks {
                let kind = format!("{:?}", t.kind);
                let gid = t
                    .group_id
                    .map_or_else(|| "top-level".to_string(), |g| format!("group {g}"));
                let devs = if t.devices.is_empty() {
                    "(none)".to_string()
                } else {
                    t.devices.join(" -> ")
                };
                let _ = writeln!(
                    md,
                    "  - `{}` (`{kind}`, Id `{}`, {gid}): {devs}",
                    t.name,
                    t.id.map_or_else(|| "?".to_string(), |id| id.to_string()),
                );
            }
        }
        md.push('\n');
    }

    md.push_str("## 3. Manual Ableton Live Verification Checklist (Windows)\n\n");
    md.push_str(
        "Open each file in Ableton Live (Live 11 or Live 12; Live 12 will perform a normal in-memory version upgrade from Live 11 format) and verify:\n\n",
    );
    md.push_str(concat!(
        "### A. `01-parallel-track-adds.als`\n",
        "- [ ] Opens cleanly with **no** \"The document is corrupt\", \"Invalid Pointee Id\", or \"Non-unique list ids\" error dialogs.\n",
        "- [ ] Tempo is **120 BPM** (4/4) and Arrangement View shows all 5 tracks + Return track `A Reverb`:\n",
        "  1. `Base Keys` (Operator, 4-bar C Minor chords clip)\n",
        "  2. `Ours Lead` (Operator + EQ Eight, 4-bar lead melody clip)\n",
        "  3. `Ours Audio Pad` (Reverb + Utility)\n",
        "  4. `Theirs Bass` (Wavetable + EQ Eight, 4-bar bassline clip)\n",
        "  5. `Theirs FX Audio` (Reverb + Compressor)\n",
        "  6. `A Reverb` (Return track at the bottom)\n",
        "- [ ] Press Space to play: all 3 MIDI tracks (`Base Keys`, `Ours Lead`, `Theirs Bass`) play together cleanly in C Minor.\n",
        "- [ ] Save As a copy in Live (to verify Live's own serializer accepts the merged `NextPointeeId` and allocates fresh IDs cleanly on edit/save).\n\n",
    ));
    md.push_str(concat!(
        "### B. `02-automated-param-moved-track.als`\n",
        "- [ ] Opens cleanly at **124 BPM** (4/4) with no error dialogs.\n",
        "- [ ] Track order preserves `ours`'s move: `Base Perc` appears **above** `Base Pad`, followed by `Ours Pluck`, `Theirs Filter Sweep`, and `A Reverb`.\n",
        "- [ ] Press `A` (Automation Mode) in Arrangement View:\n",
        "  - [ ] `Ours Pluck` shows an intact automation curve on **Auto Filter -> Frequency** (`45 -> 110 -> 55`) — unaffected by stitching.\n",
        "  - [ ] `Theirs Filter Sweep` shows intact automation curves on **Auto Filter -> Frequency** (`32 -> 124 -> 42`) AND **Mixer -> Track Volume** (`fade-in`), targeting its **own** Auto Filter / Mixer (NOT crossed onto `Ours Pluck`!).\n",
        "- [ ] Double-click the `Automated Arp` clip on `Theirs Filter Sweep` and open the Envelopes tab: verify the clip envelope targets **Reverb -> Dry/Wet**.\n",
        "- [ ] Press Space and watch the Auto Filter frequency knob move independently on both `Ours Pluck` and `Theirs Filter Sweep`.\n\n",
    ));
    md.push_str(concat!(
        "### C. `03-grouped-and-routed-tracks.als`\n",
        "- [ ] Opens cleanly at **128 BPM** (4/4) with no error dialogs.\n",
        "- [ ] Group hierarchy is intact and non-interleaved:\n",
        "  - [ ] Group `Ours Synths` (Glue Compressor) encloses `Ours Chords` and `Ours Arp` (both routed to `Group`).\n",
        "  - [ ] `Ours Bus Tap` sits outside the group with **Audio From** set to `Ours Synths` (`Post Mixer`).\n",
        "  - [ ] Group `Theirs Bus` (EQ Eight) encloses `Theirs MIDI Driver` and `Theirs Bass Synth`.\n",
        "  - [ ] `Theirs Resample FX` sits outside the group with Reverb + Compressor.\n",
        "- [ ] Enable I/O section (`Ctrl+Alt+I`) and verify remapped cross-track routing:\n",
        "  - [ ] `Theirs MIDI Driver` **MIDI To** points to `Theirs Bass Synth` (NOT `Ours Arp`).\n",
        "  - [ ] `Theirs Bass Synth` **MIDI From** points to `Theirs MIDI Driver` and **Audio To** points to `Theirs Resample FX` (NOT `Ours Bus Tap`).\n",
        "  - [ ] `Theirs Resample FX` **Audio From** points to `Theirs Bass Synth` (`Post Mixer`).\n",
        "  - [ ] On `Theirs Resample FX`, expand the Compressor sidechain section and verify Sidechain **Audio From** points to `Theirs Bus` (NOT `Ours Synths`).\n",
    ));

    let report_path = out_dir.join("REPORT.md");
    fs::write(&report_path, &md).map_err(|e| format!("write {}: {e}", report_path.display()))?;
    Ok(report_path)
}

// ============================================================================
// Real `.als` CLI runner & forced-collision verification
// ============================================================================

#[derive(Debug, Default)]
struct PartSummary {
    audio_clips: i64,
    midi_clips: i64,
    automation_envelopes: usize,
    clip_envelopes: usize,
    routing_track_refs: usize,
}

/// Counts clips, envelopes, and cross-track routing refs in a slice of `Part`s (skipping blobs).
fn summarize_parts(parts: &[&Part]) -> Result<PartSummary, String> {
    let mut summary = PartSummary::default();
    for part in parts {
        let mut stack: Vec<String> = Vec::new();
        let mut in_track_env = false;
        let mut in_clip_env = false;
        for leaf in &part.leaves {
            if leaf.kind == LeafKind::Blob {
                continue;
            }
            scan_xml_tags(&leaf.bytes, |ev| {
                match ev {
                    ScanEvent::Open {
                        name,
                        attrs,
                        self_closing,
                    } => {
                        let in_blob = stack.iter().any(|tag| BLOB_TAGS.contains(&tag.as_str()));
                        if !in_blob {
                            let parent = stack.last().map(String::as_str);
                            if attr_span(&attrs, "Id").is_some() {
                                match name.as_str() {
                                    "AudioClip" => summary.audio_clips += 1,
                                    "MidiClip" => summary.midi_clips += 1,
                                    _ => {}
                                }
                            }
                            if name == "AutomationEnvelope" && !self_closing {
                                in_track_env = true;
                            }
                            if name == "ClipEnvelope" && !self_closing {
                                in_clip_env = true;
                            }
                            if name == "PointeeId"
                                && parent == Some("EnvelopeTarget")
                                && let Some(pid) = attr_span(&attrs, "Value")
                                    .and_then(|a| a.value.parse::<i64>().ok())
                                && pid > 0
                            {
                                if in_clip_env {
                                    summary.clip_envelopes += 1;
                                } else if in_track_env {
                                    summary.automation_envelopes += 1;
                                }
                            }
                            if name == "Target"
                                && parent.is_some_and(|p| ROUTING_PARENT_TAGS.contains(&p))
                                && let Some(span) = attr_span(&attrs, "Value")
                                && ROUTING_TRACK_RE.is_match(&span.value)
                            {
                                summary.routing_track_refs += 1;
                            }
                        }
                        if !self_closing {
                            stack.push(name);
                        }
                    }
                    ScanEvent::Close { name } => {
                        let in_blob = stack
                            .iter()
                            .take(stack.len().saturating_sub(1))
                            .any(|tag| BLOB_TAGS.contains(&tag.as_str()));
                        if !in_blob {
                            if name == "AutomationEnvelope" {
                                in_track_env = false;
                            }
                            if name == "ClipEnvelope" {
                                in_clip_env = false;
                            }
                        }
                        stack.pop();
                    }
                }
                Ok(())
            })?;
        }
    }
    Ok(summary)
}

fn collect_blobs(parts: &[&Part]) -> Vec<(Option<String>, Vec<u8>)> {
    parts
        .iter()
        .flat_map(|p| &p.leaves)
        .filter(|l| l.kind == LeafKind::Blob)
        .map(|l| (l.tag.clone(), l.bytes.clone()))
        .collect()
}

/// Constructs an in-memory copy of `theirs_xml` whose added track IDs and PointeeIds are
/// deliberately shifted to collide with `ours` so we can verify real Live 13 remapping even when
/// two real files happened to allocate disjoint PointeeId ranges.
fn force_theirs_collisions(
    base_xml: &[u8],
    ours_xml: &[u8],
    theirs_xml: &[u8],
) -> Result<Vec<u8>, String> {
    let base_tree = Ableton.split(base_xml).map_err(|e| format!("{e}"))?;
    let ours_tree = Ableton.split(ours_xml).map_err(|e| format!("{e}"))?;
    let mut theirs_tree = Ableton.split(theirs_xml).map_err(|e| format!("{e}"))?;

    let base_keys: HashSet<(Option<String>, Option<String>)> = base_tree
        .parts
        .iter()
        .filter(|p| p.kind == PartKind::Track)
        .map(|p| (p.tag.clone(), p.id.clone()))
        .collect();

    let ours_added: Vec<&Part> = ours_tree
        .parts
        .iter()
        .filter(|p| p.kind == PartKind::Track)
        .filter(|p| !base_keys.contains(&(p.tag.clone(), p.id.clone())))
        .collect();
    let theirs_added_indices: Vec<usize> = theirs_tree
        .parts
        .iter()
        .enumerate()
        .filter(|(_, p)| p.kind == PartKind::Track)
        .filter(|(_, p)| !base_keys.contains(&(p.tag.clone(), p.id.clone())))
        .map(|(i, _)| i)
        .collect();

    if ours_added.is_empty() || theirs_added_indices.is_empty() {
        return Ok(theirs_xml.to_vec());
    }

    let ours_added_owned: Vec<Part> = ours_added.iter().map(|p| (*p).clone()).collect();
    let ours_added_scan = scan_parts_ids(&ours_added_owned, true)?;
    let theirs_added_owned: Vec<Part> = theirs_added_indices
        .iter()
        .map(|&i| theirs_tree.parts[i].clone())
        .collect();
    let theirs_added_scan = scan_parts_ids(&theirs_added_owned, true)?;

    let mut ours_track_ids: Vec<i64> = ours_added_scan.track_ids.into_iter().collect();
    ours_track_ids.sort_unstable();
    // Prefer colliding GroupTracks first so TrackGroupId reference remapping is also exercised.
    let mut theirs_track_ids: Vec<i64> = theirs_added_indices
        .iter()
        .filter_map(|&i| {
            let p = &theirs_tree.parts[i];
            let id = p.id.as_deref()?.parse::<i64>().ok()?;
            Some((p.tag.as_deref() != Some("GroupTrack"), id))
        })
        .collect::<Vec<_>>()
        .into_iter()
        .map(|(_, id)| id)
        .collect();
    theirs_track_ids.sort_by_key(|&id| {
        let is_group = theirs_added_indices.iter().any(|&i| {
            theirs_tree.parts[i].tag.as_deref() == Some("GroupTrack")
                && theirs_tree.parts[i].id.as_deref() == Some(id.to_string().as_str())
        });
        (!is_group, id)
    });

    let mut track_map = BTreeMap::new();
    for (&old_tid, &target_tid) in theirs_track_ids.iter().zip(ours_track_ids.iter()) {
        if old_tid != target_tid {
            track_map.insert(old_tid, target_tid);
        }
    }

    let mut ours_pointees: Vec<i64> = ours_added_scan.pointee_ids.into_iter().collect();
    ours_pointees.sort_unstable();
    let mut theirs_pointees: Vec<i64> = theirs_added_scan.pointee_ids.into_iter().collect();
    theirs_pointees.sort_unstable();

    let mut pointee_map = BTreeMap::new();
    for (&old_pid, &target_pid) in theirs_pointees.iter().zip(ours_pointees.iter()) {
        if old_pid != target_pid {
            pointee_map.insert(old_pid, target_pid);
        }
    }

    let forced_plan = RemapPlan {
        track_id_map: track_map,
        pointee_id_map: pointee_map,
        device_id_maps: vec![Vec::new(); theirs_added_indices.len()],
        arr_clip_id_maps: vec![Vec::new(); theirs_added_indices.len()],
        clip_note_plans: vec![Vec::new(); theirs_added_indices.len()],
        new_next_pointee_id: 0,
        device_id_remaps: 0,
        clip_id_remaps: 0,
        note_id_remaps: 0,
    };

    let mut dummy_stats = StitchStats::default();
    for (idx, &part_idx) in theirs_added_indices.iter().enumerate() {
        let rewritten = rewrite_added_track(
            &theirs_tree.parts[part_idx],
            idx,
            &forced_plan,
            &mut dummy_stats,
        )?;
        theirs_tree.parts[part_idx] = rewritten;
    }

    let new_scan = scan_parts_ids(&theirs_tree.parts, false)?;
    update_next_pointee_id(&mut theirs_tree, new_scan.max_pointee_id + 1)?;
    Ok(join(&theirs_tree))
}

fn run_real_stitch(
    base_path: &Path,
    ours_path: &Path,
    theirs_path: &Path,
    out_path: &Path,
) -> Result<(), String> {
    let base_raw = fs::read(base_path).map_err(|e| format!("read {}: {e}", base_path.display()))?;
    let ours_raw = fs::read(ours_path).map_err(|e| format!("read {}: {e}", ours_path.display()))?;
    let theirs_raw =
        fs::read(theirs_path).map_err(|e| format!("read {}: {e}", theirs_path.display()))?;

    let base_xml = Ableton
        .decode(&base_raw)
        .map_err(|e| format!("decode base: {e}"))?;
    let ours_xml = Ableton
        .decode(&ours_raw)
        .map_err(|e| format!("decode ours: {e}"))?;
    let theirs_xml = Ableton
        .decode(&theirs_raw)
        .map_err(|e| format!("decode theirs: {e}"))?;

    let base_tree = Ableton
        .split(&base_xml)
        .map_err(|e| format!("split base: {e}"))?;
    let ours_tree = Ableton
        .split(&ours_xml)
        .map_err(|e| format!("split ours: {e}"))?;
    let theirs_tree = Ableton
        .split(&theirs_xml)
        .map_err(|e| format!("split theirs: {e}"))?;

    let base_meta = Ableton
        .parse(&base_xml)
        .map_err(|e| format!("parse base: {e}"))?;
    let ours_meta = Ableton
        .parse(&ours_xml)
        .map_err(|e| format!("parse ours: {e}"))?;
    let theirs_meta = Ableton
        .parse(&theirs_xml)
        .map_err(|e| format!("parse theirs: {e}"))?;

    let base_keys: HashSet<(Option<String>, Option<String>)> = base_tree
        .parts
        .iter()
        .filter(|p| p.kind == PartKind::Track)
        .map(|p| (p.tag.clone(), p.id.clone()))
        .collect();

    let ours_tracks: Vec<&Part> = ours_tree
        .parts
        .iter()
        .filter(|p| p.kind == PartKind::Track)
        .collect();
    let theirs_added: Vec<&Part> = theirs_tree
        .parts
        .iter()
        .filter(|p| p.kind == PartKind::Track)
        .filter(|p| !base_keys.contains(&(p.tag.clone(), p.id.clone())))
        .collect();

    let ours_summary = summarize_parts(&ours_tracks)?;
    let theirs_added_summary = summarize_parts(&theirs_added)?;
    let expected_tracks = ours_tracks.len() + theirs_added.len();
    let expected_regular_tracks = ours_tracks
        .iter()
        .chain(theirs_added.iter())
        .filter(|p| matches!(p.tag.as_deref(), Some("AudioTrack" | "MidiTrack")))
        .count() as i64;

    // Collect expected plugin blobs from `ours` (all parts) + `theirs_added` (tracks).
    let ours_all_parts: Vec<&Part> = ours_tree.parts.iter().collect();
    let mut expected_blobs = collect_blobs(&ours_all_parts);
    expected_blobs.extend(collect_blobs(&theirs_added));

    let stitched = stitch_als(&base_raw, &ours_raw, &theirs_raw)?;
    let als_bytes = Ableton
        .encode(&stitched.merged_xml)
        .map_err(|e| format!("encode merged: {e}"))?;

    if let Some(parent) = out_path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|e| format!("mkdir {}: {e}", parent.display()))?;
    }
    fs::write(out_path, &als_bytes).map_err(|e| format!("write {}: {e}", out_path.display()))?;

    let expectations = ValidationExpectations {
        name: "real-merged",
        expected_tracks,
        expected_regular_tracks,
        expected_midi_clips: ours_summary.midi_clips + theirs_added_summary.midi_clips,
        expected_audio_clips: Some(ours_summary.audio_clips + theirs_added_summary.audio_clips),
        expected_automation_envelopes: ours_summary.automation_envelopes
            + theirs_added_summary.automation_envelopes,
        expected_clip_envelopes: ours_summary.clip_envelopes + theirs_added_summary.clip_envelopes,
        expected_routing_track_refs: ours_summary.routing_track_refs
            + theirs_added_summary.routing_track_refs,
        require_stock_only: false,
    };
    let report = validate_merged_als(&als_bytes, &expectations)?;

    // Verify plugin blobs passed through verbatim byte-for-byte (order-independent multiset check
    // in case a track spliced into an existing GroupTrack changed relative order).
    let merged_tree = Ableton
        .split(&stitched.merged_xml)
        .map_err(|e| format!("split merged: {e}"))?;
    let merged_all_parts: Vec<&Part> = merged_tree.parts.iter().collect();
    let mut actual_blobs = collect_blobs(&merged_all_parts);
    expected_blobs.sort();
    actual_blobs.sort();
    if actual_blobs != expected_blobs {
        return Err(format!(
            "[real-merged] blob verbatim mismatch: actual {} vs expected {}",
            actual_blobs.len(),
            expected_blobs.len()
        ));
    }

    // Verify every track added in `ours` AND every track added in `theirs` appears in merged SetMeta.
    let merged_tracks = &report
        .meta
        .structure
        .as_ref()
        .ok_or("merged SetMeta missing structure")?
        .tracks;
    if let Some(ours_st) = &ours_meta.structure {
        for ot in &ours_st.tracks {
            let found = merged_tracks
                .iter()
                .any(|mt| mt.id == ot.id && mt.kind == ot.kind && mt.devices == ot.devices);
            if !found {
                return Err(format!(
                    "[real-merged] missing ours track {:?} ({:?}, devices={:?})",
                    ot.id, ot.name, ot.devices
                ));
            }
        }
    }
    if let Some(theirs_st) = &theirs_meta.structure {
        let base_ids: HashSet<Option<i64>> = base_meta
            .structure
            .as_ref()
            .map(|st| st.tracks.iter().map(|t| t.id).collect())
            .unwrap_or_default();
        for tt in &theirs_st.tracks {
            if base_ids.contains(&tt.id) {
                continue;
            }
            let expected_id = tt
                .id
                .map(|id| *stitched.stats.track_id_remaps.get(&id).unwrap_or(&id));
            let found = merged_tracks
                .iter()
                .any(|mt| mt.id == expected_id && mt.kind == tt.kind && mt.devices == tt.devices);
            if !found {
                return Err(format!(
                    "[real-merged] missing theirs track {:?} -> {:?} ({:?}, devices={:?})",
                    tt.id, expected_id, tt.name, tt.devices
                ));
            }
        }
    }

    println!("Stitched real Ableton Live `.als` successfully!");
    println!(
        "  base:   {} ({:?})",
        base_path.display(),
        base_meta.daw_version
    );
    println!(
        "  ours:   {} ({:?})",
        ours_path.display(),
        ours_meta.daw_version
    );
    println!(
        "  theirs: {} ({:?})",
        theirs_path.display(),
        theirs_meta.daw_version
    );
    println!(
        "  output: {} ({} bytes gz, {} bytes xml)",
        out_path.display(),
        als_bytes.len(),
        stitched.merged_xml.len()
    );
    println!(
        "  stats:  +{} track(s) from theirs, {} track ID remaps {:?}, {} pointee remaps, {} env target remaps, {} group remaps, {} routing remaps",
        stitched.stats.theirs_tracks_added,
        stitched.stats.track_id_remaps.len(),
        stitched.stats.track_id_remaps,
        stitched.stats.pointee_id_remaps.len(),
        stitched.stats.envelope_target_remaps,
        stitched.stats.track_group_id_remaps,
        stitched.stats.routing_target_remaps.len(),
    );
    println!(
        "  audit:  {} unique PointeeIds (max={}, NextPointeeId={}), {} track env(s), {} main env(s), {} clip env(s), {} routing ref(s), {} return(s), {} scene(s), {} blob(s) byte-exact",
        report.total_pointees,
        report.max_pointee_id,
        report.next_pointee_id,
        report.automation_envelopes,
        report.main_envelopes,
        report.clip_envelopes,
        report.routing_track_refs,
        report.return_tracks,
        report.scenes,
        report.blob_count,
    );
    if let Some(st) = &report.meta.structure {
        let clips = st.clips.as_ref();
        println!(
            "  meta:   tempo={} BPM, time_sig={}, key={} {}, clips(audio={}, midi={}), plugins={:?}",
            report.meta.tempo.as_deref().unwrap_or("?"),
            report.meta.time_signature.as_deref().unwrap_or("?"),
            report.meta.root_note.as_deref().unwrap_or("?"),
            report.meta.scale.as_deref().unwrap_or("?"),
            clips.map_or(0, |c| c.audio),
            clips.map_or(0, |c| c.midi),
            st.plugins.as_ref().map(|p| p.keys().collect::<Vec<_>>()),
        );
        for t in &st.tracks {
            println!(
                "    - {:?} Id={:?} group={:?} name={:?} devices={:?}",
                t.kind, t.id, t.group_id, t.name, t.devices
            );
        }
    }

    // In-memory forced-collision stress check on the real Live 13 inputs:
    // proves PointeeId (including *ModulationTarget & ControllerTargets.*), TrackId, TrackGroupId,
    // EnvelopeTarget, and VST3 blob pass-through all hold even when both branches collide head-on.
    let collided_theirs_xml = force_theirs_collisions(&base_xml, &ours_xml, &theirs_xml)?;
    let collided_theirs_raw = Ableton
        .encode(&collided_theirs_xml)
        .map_err(|e| format!("encode forced-collision theirs: {e}"))?;
    let collided_stitched = stitch_als(&base_raw, &ours_raw, &collided_theirs_raw)?;
    let collided_als = Ableton
        .encode(&collided_stitched.merged_xml)
        .map_err(|e| format!("encode forced-collision merged: {e}"))?;
    let collided_report = validate_merged_als(
        &collided_als,
        &ValidationExpectations {
            name: "real-merged-forced-collision",
            ..expectations
        },
    )?;
    println!(
        "[PASS] forced-collision real-XML stress check: {} track remaps {:?}, {} pointee remaps, {} env target remaps, {} group remaps, NextPointeeId={} (max={})",
        collided_stitched.stats.track_id_remaps.len(),
        collided_stitched.stats.track_id_remaps,
        collided_stitched.stats.pointee_id_remaps.len(),
        collided_stitched.stats.envelope_target_remaps,
        collided_stitched.stats.track_group_id_remaps,
        collided_report.next_pointee_id,
        collided_report.max_pointee_id,
    );

    Ok(())
}

fn resolve_output_dir(first_arg: Option<&str>) -> PathBuf {
    if let Some(arg) = first_arg {
        return PathBuf::from(arg);
    }
    if let Ok(env_dir) = env::var("MERGE_SPIKE_OUT")
        && !env_dir.trim().is_empty()
    {
        return PathBuf::from(env_dir);
    }
    PathBuf::from(DEFAULT_OUTPUT_DIR)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.len() == 4 {
        run_real_stitch(
            Path::new(&args[0]),
            Path::new(&args[1]),
            Path::new(&args[2]),
            Path::new(&args[3]),
        )?;
        return Ok(());
    }
    if args.len() > 1 {
        return Err(
            "usage: merge_spike [<out_dir>] | merge_spike <base.als> <ours.als> <theirs.als> <out.als>"
                .into(),
        );
    }

    let out_dir = resolve_output_dir(args.first().map(String::as_str));
    fs::create_dir_all(&out_dir)?;

    println!("Running Ableton Live .als 2-lineage stitch spike...");
    println!("Output directory: {}", out_dir.display());

    // 1. Automated self-check: untouched & remapped plugin XML (<ProcessorState>/<ControllerState>)
    // passes through byte-for-byte verbatim.
    let blob_count = verify_plugin_blob_passthrough()?;
    println!("[PASS] plugin blob verbatim pass-through self-check ({blob_count} blobs byte-exact)");

    // 2. Generate and validate all 3 stock-device-only .als files.
    let scenarios = vec![
        run_scenario_1(&out_dir)?,
        run_scenario_2(&out_dir)?,
        run_scenario_3(&out_dir)?,
    ];
    for s in &scenarios {
        let mut remapped_tracks: BTreeSet<String> = BTreeSet::new();
        for (old, new) in &s.stats.track_id_remaps {
            remapped_tracks.insert(format!("{old}->{new}"));
        }
        println!(
            "[PASS] {} ({} bytes): {} tracks remapped {:?}, {} pointees remapped, NextPointeeId={} (max={}), {} env refs, {} group refs, {} routing refs",
            s.filename,
            fs::metadata(&s.path)?.len(),
            s.stats.track_id_remaps.len(),
            remapped_tracks,
            s.stats.pointee_id_remaps.len(),
            s.validation.next_pointee_id,
            s.validation.max_pointee_id,
            s.stats.envelope_target_remaps,
            s.stats.track_group_id_remaps,
            s.stats.routing_target_remaps.len(),
        );
    }

    // 3. Write REPORT.md with discovered invariants and manual Ableton Live checklist.
    let report_path = write_report(&out_dir, &scenarios, blob_count)?;
    println!("[PASS] wrote {}", report_path.display());

    Ok(())
}
