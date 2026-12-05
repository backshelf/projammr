//! Compact, human-readable diff of a single Ableton Live track or section part's masked XML.
//!
//! Reads two versions of one part (with `Blob` leaves substituted by `blob:<object-id>` markers) into
//! lightweight snapshots — mixer, named sends, devices with parameter values, clips with sample names and
//! MIDI note shape, resolved automation targets, routing — and reports concrete musical changes without
//! dumping raw XML.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use dit_core::{
    DeepAutomationDiff, DeepChangeStatus, DeepClipDiff, DeepClipKind, DeepDeviceDiff,
    DeepDeviceParamDiff, DeepMidiSummary, DeepMixerDiff, DeepPartDiff, DeepRoutingDiff,
    DeepSendDiff, DeepValueChange, MAX_DEEP_PARAMS_PER_DEVICE, PartDiff, PartDiffContext,
};
use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};

use crate::parse::device_element_name;

/// The most named parameter changes shown per device before falling back to a count.
const MAX_NAMED_PARAMS: usize = 3;

/// The most named automation targets shown per track before falling back to a count.
const MAX_AUTOMATION_TARGETS: usize = 3;

/// Elements whose direct `<Devices>` children are not walked into: rack branches hold nested chains whose
/// combined changes are summarized at the rack level instead.
const RACKS: [&str; 4] = [
    "InstrumentGroupDevice",
    "AudioEffectGroupDevice",
    "MidiEffectGroupDevice",
    "DrumGroupDevice",
];

/// Third-party plugin host elements whose display name lives in a nested `*PluginInfo/Name`.
const PLUGIN_HOSTS: [&str; 3] = ["PluginDevice", "AuPluginDevice", "VstPluginDevice"];

/// Parameter tags inside a device that are bookkeeping/view metadata rather than musical controls.
const IGNORED_PARAMS: [&str; 12] = [
    "On",
    "LomId",
    "LomIdView",
    "IsExpanded",
    "IsFolded",
    "ViewStateSesstionTrackWidth",
    "AutomationTarget",
    "ModulationTarget",
    "MidiControllerRange",
    "Manual",
    "OverwriteProtectionNumber",
    "LastPresetRef",
];

const NOTE_NAMES: [&str; 12] = [
    "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];

/// Deterministic 64-bit FNV-1a hasher for comparing XML subtrees (MIDI notes, audio clip edits, automation, racks).
#[derive(Clone, Copy)]
struct Hasher(u64);

impl Default for Hasher {
    fn default() -> Self {
        Hasher(0xcbf2_9ce4_8422_2325)
    }
}

impl Hasher {
    fn write(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            self.0 ^= u64::from(byte);
            self.0 = self.0.wrapping_mul(0x0100_0000_01b3);
        }
    }

    fn tag(&mut self, tag: &str) {
        self.write(&[0xff]);
        self.write(tag.as_bytes());
    }

    fn kv(&mut self, k: &str, v: &str) {
        self.write(&[0xfe]);
        self.write(k.as_bytes());
        self.write(b"=");
        self.write(v.as_bytes());
    }

    fn finish(self) -> u64 {
        self.0
    }
}

#[derive(Default)]
struct MixerSnapshot {
    volume: Option<f64>,
    pan: Option<f64>,
    speaker: Option<bool>,
    sends: BTreeMap<String, f64>,
}

#[derive(Clone, PartialEq, Eq)]
struct DeviceSnapshot {
    id: String,
    tag: String,
    name: String,
    is_plugin: bool,
    on: Option<bool>,
    params: BTreeMap<String, String>,
    blobs: Vec<String>,
    rack_hash: Option<u64>,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum ClipKind {
    Audio,
    Midi,
}

#[derive(Clone, Default)]
struct MidiSummary {
    note_count: usize,
    min_key: Option<u8>,
    max_key: Option<u8>,
    max_polyphony: usize,
}

#[derive(Clone)]
struct ClipSnapshot {
    kind: ClipKind,
    id: String,
    name: String,
    sample_name: Option<String>,
    start: Option<f64>,
    end: Option<f64>,
    disabled: Option<bool>,
    content_hash: u64,
    midi: MidiSummary,
}

#[derive(Default)]
struct PartSnapshot {
    mixer: MixerSnapshot,
    frozen: Option<bool>,
    routing_in: Option<String>,
    routing_out: Option<String>,
    devices: Vec<DeviceSnapshot>,
    clips: Vec<ClipSnapshot>,
    /// Automation envelopes keyed by `PointeeId`, holding a hash of their event points.
    envelopes: BTreeMap<String, u64>,
    /// Mapping from `AutomationTarget Id` to a human-readable parameter label (e.g. `Volume`, `Auto Filter Frequency`).
    automation_targets: HashMap<String, String>,
}

struct OpenDevice {
    depth: usize,
    snapshot: DeviceSnapshot,
    is_plugin: bool,
    in_plugin_info: Option<usize>,
    rack_hasher: Option<Hasher>,
    /// Inside `<PluginFloatParameter>`: its human-readable parameter name.
    plugin_param_name: Option<String>,
    plugin_param_depth: Option<usize>,
    /// Inside a device blob element (`ProcessorState`, `ControllerState`, `Buffer`).
    in_blob: bool,
}

struct OpenClip {
    depth: usize,
    snapshot: ClipSnapshot,
    hasher: Hasher,
    in_notes: Option<usize>,
    /// Inside `<SourceContext>` within an `<AudioClip>` — skipped so stale browser/origin paths
    /// do not shadow the clip's own `<SampleRef><FileRef>`.
    in_source_context: Option<usize>,
    current_key: Option<u8>,
    /// Pending note onset buckets within the current `<KeyTrack>` (since `<MidiKey>` often follows `<Notes>`).
    pending_key_onsets: Vec<i64>,
    /// All quantized onset buckets across the clip (`bucket -> simultaneous note count`).
    onset_counts: HashMap<i64, usize>,
}

struct OpenEnvelope {
    depth: usize,
    pointee_id: Option<String>,
    hasher: Hasher,
}

fn attr(e: &BytesStart<'_>, wanted: &str) -> Option<String> {
    for item in e.attributes().flatten() {
        if item.key.as_ref() == wanted {
            return item
                .normalized_value(XmlVersion::default())
                .ok()
                .map(std::borrow::Cow::into_owned);
        }
    }
    None
}

fn parse_bool(s: &str) -> Option<bool> {
    match s {
        "true" => Some(true),
        "false" => Some(false),
        _ => None,
    }
}

fn file_name_only(path: &str) -> Option<String> {
    let normalized = path.replace('\\', "/");
    Path::new(&normalized)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.is_empty())
}

/// Extracts arrangement locators `(beat_time, name)` from non-track/non-section gap XML bytes.
pub(crate) fn extract_locators(gap_xml: &[u8]) -> Vec<(f64, String)> {
    let mut reader = Reader::from_reader(gap_xml);
    let mut buf = Vec::new();
    let mut in_locator = false;
    let mut time: Option<f64> = None;
    let mut name: Option<String> = None;
    let mut locators = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                if e.name().as_ref() == "Locator" {
                    in_locator = true;
                    time = None;
                    name = None;
                } else if in_locator {
                    match e.name().as_ref() {
                        "Time" => time = attr(&e, "Value").and_then(|v| v.parse::<f64>().ok()),
                        "Name" => name = attr(&e, "Value"),
                        _ => {}
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                if in_locator {
                    match e.name().as_ref() {
                        "Time" => time = attr(&e, "Value").and_then(|v| v.parse::<f64>().ok()),
                        "Name" => name = attr(&e, "Value"),
                        _ => {}
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.name().as_ref() == "Locator" && in_locator {
                    if let (Some(t), Some(n)) = (time.take(), name.take()) {
                        let trimmed = n.trim();
                        if !trimmed.is_empty() {
                            locators.push((t, trimmed.to_string()));
                        }
                    }
                    in_locator = false;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    locators.sort_by(|a, b| a.0.total_cmp(&b.0));
    locators
}

fn parse_part(xml: &[u8]) -> PartSnapshot {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut stack: Vec<String> = Vec::new();
    let mut out = PartSnapshot::default();

    let mut mixer_depth: Option<usize> = None;
    let mut send_holder: Option<(usize, String)> = None;
    let mut devices_depth: Option<usize> = None;
    let mut open_device: Option<OpenDevice> = None;
    let mut open_clip: Option<OpenClip> = None;
    let mut automation_depth: Option<usize> = None;
    let mut open_envelope: Option<OpenEnvelope> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = e.name().as_ref().to_owned();
                stack.push(name.clone());
                let depth = stack.len();
                handle_open(
                    &name,
                    &e,
                    depth,
                    &stack,
                    &mut out,
                    &mut mixer_depth,
                    &mut send_holder,
                    &mut devices_depth,
                    &mut open_device,
                    &mut open_clip,
                    &mut automation_depth,
                    &mut open_envelope,
                );
            }
            Ok(Event::Empty(e)) => {
                let name = e.name().as_ref().to_owned();
                stack.push(name.clone());
                let depth = stack.len();
                handle_open(
                    &name,
                    &e,
                    depth,
                    &stack,
                    &mut out,
                    &mut mixer_depth,
                    &mut send_holder,
                    &mut devices_depth,
                    &mut open_device,
                    &mut open_clip,
                    &mut automation_depth,
                    &mut open_envelope,
                );
                handle_close(
                    &name,
                    depth,
                    &mut out,
                    &mut mixer_depth,
                    &mut send_holder,
                    &mut devices_depth,
                    &mut open_device,
                    &mut open_clip,
                    &mut automation_depth,
                    &mut open_envelope,
                );
                stack.pop();
            }
            Ok(Event::Text(e)) => {
                if let Some(dev) = open_device.as_mut()
                    && dev.in_blob
                {
                    let trimmed = e.as_ref().trim();
                    if !trimmed.is_empty() {
                        dev.snapshot.blobs.push(trimmed.to_owned());
                    }
                }
            }
            Ok(Event::End(e)) => {
                let name = e.name().as_ref().to_owned();
                let depth = stack.len();
                handle_close(
                    &name,
                    depth,
                    &mut out,
                    &mut mixer_depth,
                    &mut send_holder,
                    &mut devices_depth,
                    &mut open_device,
                    &mut open_clip,
                    &mut automation_depth,
                    &mut open_envelope,
                );
                stack.pop();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    out
}

#[allow(clippy::too_many_arguments)]
fn handle_open(
    name: &str,
    e: &BytesStart<'_>,
    depth: usize,
    stack: &[String],
    out: &mut PartSnapshot,
    mixer_depth: &mut Option<usize>,
    send_holder: &mut Option<(usize, String)>,
    devices_depth: &mut Option<usize>,
    open_device: &mut Option<OpenDevice>,
    open_clip: &mut Option<OpenClip>,
    automation_depth: &mut Option<usize>,
    open_envelope: &mut Option<OpenEnvelope>,
) {
    let parent = stack
        .len()
        .checked_sub(2)
        .and_then(|idx| stack.get(idx))
        .map(String::as_str);

    // Track-level freeze and routing.
    if depth == 2 && name == "Freeze" {
        out.frozen = attr(e, "Value").as_deref().and_then(parse_bool);
    }
    if depth == 3 && name == "Target" {
        match parent {
            Some("AudioInputRouting" | "MidiInputRouting") => {
                out.routing_in = attr(e, "Value");
            }
            Some("AudioOutputRouting" | "MidiOutputRouting") => {
                out.routing_out = attr(e, "Value");
            }
            _ => {}
        }
    }

    // Track automation envelopes (outside clips), keyed by PointeeId.
    if open_clip.is_none() && automation_depth.is_none() && name == "AutomationEnvelopes" {
        *automation_depth = Some(depth);
    } else if automation_depth.is_some() {
        if open_envelope.is_none() && name == "AutomationEnvelope" {
            *open_envelope = Some(OpenEnvelope {
                depth,
                pointee_id: None,
                hasher: Hasher::default(),
            });
        } else if let Some(env) = open_envelope.as_mut() {
            if name == "PointeeId" {
                env.pointee_id = attr(e, "Value");
            } else if matches!(name, "FloatEvent" | "BoolEvent" | "EnumEvent" | "IntEvent") {
                env.hasher.tag(name);
                for item in e.attributes().flatten() {
                    let key = item.key.as_ref();
                    if key == "Id" {
                        continue;
                    }
                    if let Ok(val) = item.normalized_value(XmlVersion::default()) {
                        env.hasher.kv(key, &val);
                    }
                }
            }
        }
    }

    // Record AutomationTarget Ids inside the mixer or devices so changed envelopes resolve to readable names.
    if name == "AutomationTarget"
        && let Some(target_id) = attr(e, "Id")
        && let Some(label) = automation_target_label(
            stack,
            *mixer_depth,
            send_holder.as_ref(),
            open_device.as_ref(),
        )
    {
        out.automation_targets.insert(target_id, label);
    }

    // Mixer (only the track's own Mixer, never one inside a rack).
    if open_device.is_none() && mixer_depth.is_none() && name == "Mixer" {
        *mixer_depth = Some(depth);
    } else if let Some(md) = *mixer_depth {
        if name == "TrackSendHolder" && send_holder.is_none() {
            if let Some(id) = attr(e, "Id") {
                *send_holder = Some((depth, id));
            }
        } else if name == "Manual"
            && let Some(val) = attr(e, "Value")
        {
            if let Some((_, send_id)) = send_holder.as_ref()
                && parent == Some("Send")
            {
                if let Ok(v) = val.parse::<f64>() {
                    out.mixer.sends.insert(send_id.clone(), v);
                }
            } else if depth == md + 2 {
                match parent {
                    Some("Volume") => out.mixer.volume = val.parse::<f64>().ok(),
                    Some("Pan") => out.mixer.pan = val.parse::<f64>().ok(),
                    Some("Speaker") => out.mixer.speaker = parse_bool(&val),
                    _ => {}
                }
            }
        }
    }

    // Top-level device chain.
    if open_device.is_none() && devices_depth.is_none() && name == "Devices" {
        *devices_depth = Some(depth);
    } else if let Some(dd) = *devices_depth
        && open_device.is_none()
        && depth == dd + 1
        && let Some(id) = attr(e, "Id")
    {
        let is_plugin = PLUGIN_HOSTS.contains(&name);
        let is_rack = RACKS.contains(&name);
        let display = if is_plugin {
            String::new()
        } else {
            device_element_name(name)
        };
        *open_device = Some(OpenDevice {
            depth,
            snapshot: DeviceSnapshot {
                id,
                tag: name.to_owned(),
                name: display,
                is_plugin,
                on: None,
                params: BTreeMap::new(),
                blobs: Vec::new(),
                rack_hash: None,
            },
            is_plugin,
            in_plugin_info: None,
            rack_hasher: is_rack.then(Hasher::default),
            plugin_param_name: None,
            plugin_param_depth: None,
            in_blob: false,
        });
    } else if let Some(dev) = open_device.as_mut() {
        if let Some(hasher) = dev.rack_hasher.as_mut()
            && matches!(name, "Manual" | "ProcessorState" | "ControllerState")
        {
            hasher.tag(parent.unwrap_or(name));
            if let Some(val) = attr(e, "Value") {
                hasher.kv("V", &val);
            }
        }
        if matches!(name, "ProcessorState" | "ControllerState" | "Buffer") {
            dev.in_blob = true;
        }
        if dev.is_plugin
            && dev.in_plugin_info.is_none()
            && matches!(name, "Vst3PluginInfo" | "VstPluginInfo" | "AuPluginInfo")
        {
            dev.in_plugin_info = Some(depth);
        } else if dev.in_plugin_info.is_some_and(|d| depth == d + 1)
            && matches!(name, "Name" | "PlugName")
            && let Some(val) = attr(e, "Value")
            && !val.is_empty()
        {
            dev.snapshot.name = val;
        }

        if name == "PluginFloatParameter" && dev.plugin_param_depth.is_none() {
            dev.plugin_param_depth = Some(depth);
            dev.plugin_param_name = None;
        } else if dev.plugin_param_depth.is_some()
            && name == "ParameterName"
            && let Some(val) = attr(e, "Value")
        {
            dev.plugin_param_name = Some(val);
        }

        if name == "Manual"
            && let Some(val) = attr(e, "Value")
        {
            if depth == dev.depth + 2 && parent == Some("On") {
                dev.snapshot.on = parse_bool(&val);
            } else if dev.plugin_param_depth.is_some() && parent == Some("ParameterValue") {
                if let Some(pname) = dev.plugin_param_name.as_ref()
                    && !pname.is_empty()
                {
                    dev.snapshot.params.insert(pname.clone(), val);
                }
            } else if dev.rack_hasher.is_none()
                && let Some(param_key) = device_param_key(stack, dev.depth)
            {
                dev.snapshot.params.insert(param_key, val);
            }
        }
    }

    // Clips (both arrangement and session slots).
    if open_clip.is_none()
        && matches!(name, "AudioClip" | "MidiClip")
        && let Some(id) = attr(e, "Id")
    {
        let kind = if name == "AudioClip" {
            ClipKind::Audio
        } else {
            ClipKind::Midi
        };
        *open_clip = Some(OpenClip {
            depth,
            snapshot: ClipSnapshot {
                kind,
                id,
                name: String::new(),
                sample_name: None,
                start: None,
                end: None,
                disabled: None,
                content_hash: 0,
                midi: MidiSummary::default(),
            },
            hasher: Hasher::default(),
            in_notes: None,
            in_source_context: None,
            current_key: None,
            pending_key_onsets: Vec::new(),
            onset_counts: HashMap::new(),
        });
    } else if let Some(clip) = open_clip.as_mut() {
        let rel = depth.saturating_sub(clip.depth);
        if rel == 1 {
            match name {
                "Name" => {
                    if let Some(val) = attr(e, "Value") {
                        clip.snapshot.name = val;
                    }
                }
                "CurrentStart" => {
                    clip.snapshot.start = attr(e, "Value").and_then(|v| v.parse::<f64>().ok());
                }
                "CurrentEnd" => {
                    clip.snapshot.end = attr(e, "Value").and_then(|v| v.parse::<f64>().ok());
                }
                "Disabled" => {
                    clip.snapshot.disabled = attr(e, "Value").as_deref().and_then(parse_bool);
                }
                "Notes" => clip.in_notes = Some(depth),
                "PitchCoarse" | "PitchFine" | "SampleVolume" | "IsWarped" | "WarpMode" => {
                    if let Some(val) = attr(e, "Value") {
                        clip.hasher.kv(name, &val);
                    }
                }
                _ => {}
            }
        } else if clip.in_notes.is_some()
            && matches!(name, "KeyTrack" | "MidiKey" | "MidiNoteEvent")
        {
            clip.hasher.tag(name);
            if name == "KeyTrack" {
                clip.current_key = None;
                clip.pending_key_onsets.clear();
            } else if name == "MidiKey" {
                clip.current_key = attr(e, "Value").and_then(|v| v.parse::<u8>().ok());
            } else if name == "MidiNoteEvent" && attr(e, "IsEnabled").as_deref() != Some("false") {
                let bucket = attr(e, "Time")
                    .and_then(|v| v.parse::<f64>().ok())
                    .map(|t| (t * 16.0).round() as i64)
                    .unwrap_or(0);
                clip.pending_key_onsets.push(bucket);
            }
            for item in e.attributes().flatten() {
                let key = item.key.as_ref();
                if matches!(key, "Id" | "NoteId") {
                    continue;
                }
                if let Ok(val) = item.normalized_value(XmlVersion::default()) {
                    clip.hasher.kv(key, &val);
                }
            }
        } else if clip.snapshot.kind == ClipKind::Audio
            && name == "SourceContext"
            && clip.in_source_context.is_none()
        {
            clip.in_source_context = Some(depth);
        } else if clip.snapshot.kind == ClipKind::Audio
            && (name == "WarpMarker"
                || (clip.in_source_context.is_none() && matches!(name, "RelativePath" | "Path")))
        {
            if matches!(name, "RelativePath" | "Path")
                && clip.snapshot.sample_name.is_none()
                && let Some(val) = attr(e, "Value")
            {
                clip.snapshot.sample_name = file_name_only(&val);
            }
            clip.hasher.tag(name);
            for item in e.attributes().flatten() {
                let key = item.key.as_ref();
                if key == "Id" {
                    continue;
                }
                if let Ok(val) = item.normalized_value(XmlVersion::default()) {
                    clip.hasher.kv(key, &val);
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn handle_close(
    name: &str,
    depth: usize,
    out: &mut PartSnapshot,
    mixer_depth: &mut Option<usize>,
    send_holder: &mut Option<(usize, String)>,
    devices_depth: &mut Option<usize>,
    open_device: &mut Option<OpenDevice>,
    open_clip: &mut Option<OpenClip>,
    automation_depth: &mut Option<usize>,
    open_envelope: &mut Option<OpenEnvelope>,
) {
    if open_envelope.as_ref().is_some_and(|env| env.depth == depth) {
        let env = open_envelope.take().unwrap();
        if let Some(pointee) = env.pointee_id {
            out.envelopes.insert(pointee, env.hasher.finish());
        }
    }
    if *automation_depth == Some(depth) {
        *automation_depth = None;
    }
    if send_holder.as_ref().is_some_and(|(d, _)| *d == depth) {
        *send_holder = None;
    }
    if *mixer_depth == Some(depth) {
        *mixer_depth = None;
    }
    if let Some(dev) = open_device.as_mut() {
        if matches!(name, "ProcessorState" | "ControllerState" | "Buffer") {
            dev.in_blob = false;
        }
        if dev.in_plugin_info == Some(depth) {
            dev.in_plugin_info = None;
        }
        if dev.plugin_param_depth == Some(depth) {
            dev.plugin_param_depth = None;
            dev.plugin_param_name = None;
        }
        if dev.depth == depth {
            let mut dev = open_device.take().unwrap();
            if dev.snapshot.name.is_empty() {
                dev.snapshot.name = device_element_name(&dev.snapshot.tag);
            }
            if let Some(hasher) = dev.rack_hasher {
                dev.snapshot.rack_hash = Some(hasher.finish());
            }
            out.devices.push(dev.snapshot);
        }
    }
    if *devices_depth == Some(depth) {
        *devices_depth = None;
    }
    if let Some(clip) = open_clip.as_mut() {
        if clip.in_notes.is_some() && name == "KeyTrack" {
            if !clip.pending_key_onsets.is_empty() {
                clip.snapshot.midi.note_count += clip.pending_key_onsets.len();
                if let Some(key) = clip.current_key {
                    clip.snapshot.midi.min_key =
                        Some(clip.snapshot.midi.min_key.map_or(key, |m| m.min(key)));
                    clip.snapshot.midi.max_key =
                        Some(clip.snapshot.midi.max_key.map_or(key, |m| m.max(key)));
                }
                for bucket in clip.pending_key_onsets.drain(..) {
                    let count = clip.onset_counts.entry(bucket).or_default();
                    *count += 1;
                    clip.snapshot.midi.max_polyphony = clip.snapshot.midi.max_polyphony.max(*count);
                }
            }
            clip.current_key = None;
        }
        if clip.in_notes == Some(depth) {
            clip.in_notes = None;
        }
        if clip.in_source_context == Some(depth) {
            clip.in_source_context = None;
        }
        if clip.depth == depth {
            let mut clip = open_clip.take().unwrap();
            clip.snapshot.content_hash = clip.hasher.finish();
            out.clips.push(clip.snapshot);
        }
    }
}

fn automation_target_label(
    stack: &[String],
    mixer_depth: Option<usize>,
    send_holder: Option<&(usize, String)>,
    open_device: Option<&OpenDevice>,
) -> Option<String> {
    let parent = stack
        .len()
        .checked_sub(2)
        .and_then(|idx| stack.get(idx))
        .map(String::as_str)?;
    if let Some(dev) = open_device {
        let dev_name = if dev.snapshot.name.is_empty() {
            device_element_name(&dev.snapshot.tag)
        } else {
            dev.snapshot.name.clone()
        };
        if let Some(pname) = dev.plugin_param_name.as_deref()
            && !pname.is_empty()
        {
            return Some(format!("{dev_name} {pname}"));
        }
        if parent == "On" {
            return Some(format!("{dev_name} On"));
        }
        if let Some(key) = device_param_key(stack, dev.depth) {
            return Some(format!("{dev_name} {}", clean_param_name(&key)));
        }
        return Some(dev_name);
    }
    if mixer_depth.is_some() {
        if let Some((_, send_id)) = send_holder
            && parent == "Send"
        {
            return Some(format!("Send:{send_id}"));
        }
        if matches!(parent, "Volume" | "Pan" | "Speaker" | "Tempo") {
            return Some(if parent == "Speaker" {
                "Mute".to_string()
            } else {
                parent.to_string()
            });
        }
    }
    None
}

/// Relative path from the device element to the parameter owning `<Manual>` or `<AutomationTarget>`,
/// e.g. `Threshold` or `Bands.0/Freq`.
fn device_param_key(stack: &[String], device_depth: usize) -> Option<String> {
    let slice = stack.get(device_depth..stack.len().saturating_sub(1))?;
    if slice.is_empty() || slice.len() > 3 {
        return None;
    }
    let leaf = slice.last()?.as_str();
    if IGNORED_PARAMS.contains(&leaf) {
        return None;
    }
    Some(slice.join("/"))
}

fn round_1(value: f64) -> f64 {
    let r = (value * 10.0).round() / 10.0;
    if r == 0.0 { 0.0 } else { r }
}

fn round_2(value: f64) -> f64 {
    let r = (value * 100.0).round() / 100.0;
    if r == 0.0 { 0.0 } else { r }
}

fn round_3(value: f64) -> f64 {
    let r = (value * 1000.0).round() / 1000.0;
    if r == 0.0 { 0.0 } else { r }
}

/// Converts a linear Ableton mixer gain (`0.0..=2.0`, unity = `1.0`) to dB, returning `None` for `-inf dB`.
fn linear_to_db(linear: f64) -> Option<f64> {
    if !linear.is_finite() || linear <= 0.00032 {
        None
    } else {
        Some(round_1(20.0 * linear.log10()))
    }
}

/// Formats an optional dB value (`None` = `-inf dB`) as a compact display string.
fn format_db_opt(db: Option<f64>) -> String {
    match db {
        None => "-inf dB".to_string(),
        Some(db) if db.abs() < 0.05 => "0.0 dB".to_string(),
        Some(db) => format!("{db:+.1} dB"),
    }
}

/// Formats an Ableton pan value (`-1.0..=1.0`) as `25L`, `C`, or `30R`.
fn format_pan(pan: f64) -> String {
    let pct = (pan * 50.0).round() as i32;
    if pct == 0 {
        "C".to_string()
    } else if pct < 0 {
        format!("{}L", -pct)
    } else {
        format!("{pct}R")
    }
}

/// Formats a compact parameter value (stripping noisy float precision).
fn format_param_value(raw: &str) -> String {
    if let Ok(n) = raw.parse::<f64>()
        && n.is_finite()
    {
        if (n - n.round()).abs() < 1e-4 {
            return format!("{}", n.round() as i64);
        }
        let rounded = format!("{n:.2}");
        return rounded
            .trim_end_matches('0')
            .trim_end_matches('.')
            .to_string();
    }
    raw.to_string()
}

/// Ableton note name (C3 = MIDI 60).
fn midi_note_name(key: u8) -> String {
    let note = NOTE_NAMES[(key % 12) as usize];
    let octave = (key as i32 / 12) - 2;
    format!("{note}{octave}")
}

/// Cleans an Ableton XML parameter path (`Bands.0/Freq`, `DryWet`) into a concise readable label.
fn clean_param_name(raw: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    for segment in raw.split('/') {
        if let Some((prefix, idx)) = segment.split_once('.')
            && let Ok(n) = idx.parse::<usize>()
        {
            let singular = prefix.strip_suffix('s').unwrap_or(prefix);
            parts.push(format!("{singular} {}", n + 1));
        } else if segment != "ParameterA" && segment != "ParameterB" {
            parts.push(segment.to_string());
        }
    }
    parts.join(" ")
}

fn send_label(send_id: &str, return_names: &[String]) -> Option<String> {
    let idx = send_id.parse::<usize>().ok()?;
    return_names.get(idx).cloned()
}

fn locator_for_beat(beat: Option<f64>, locators: &[(f64, String)]) -> Option<&str> {
    let beat = beat?;
    locators
        .iter()
        .rev()
        .find(|(time, _)| *time <= beat + 1e-3)
        .map(|(_, name)| name.as_str())
}

fn bar_range(start: Option<f64>, end: Option<f64>, beats_per_bar: f64) -> Option<[f64; 2]> {
    let (s, e) = (start?, end?);
    if !s.is_finite() || !e.is_finite() || s < 0.0 || e <= s {
        return None;
    }
    let bpb = if beats_per_bar.is_finite() && beats_per_bar > 0.0 {
        beats_per_bar
    } else {
        4.0
    };
    Some([round_2(s / bpb + 1.0), round_2(e / bpb + 1.0)])
}

fn deep_clip_kind(kind: ClipKind) -> DeepClipKind {
    match kind {
        ClipKind::Audio => DeepClipKind::Audio,
        ClipKind::Midi => DeepClipKind::Midi,
    }
}

/// Compares two snapshots of one Ableton Track or Section part and returns a structured [`DeepPartDiff`].
pub(crate) fn diff_part(
    _tag: Option<&str>,
    before: &[u8],
    after: &[u8],
    context: &PartDiffContext,
) -> DeepPartDiff {
    let a = parse_part(before);
    let b = parse_part(after);
    let beats_per_bar = context.beats_per_bar.unwrap_or(4.0);

    // Mixer: mute (inverted Ableton Speaker), volume dB, pan, sends.
    let muted = match (a.mixer.speaker, b.mixer.speaker) {
        (Some(sa), Some(sb)) if sa != sb => Some(DeepValueChange {
            from: Some(!sa),
            to: Some(!sb),
        }),
        _ => None,
    };
    let volume_db = if let (Some(va), Some(vb)) = (a.mixer.volume, b.mixer.volume) {
        let db_a = if va <= 0.00032 {
            -70.0
        } else {
            20.0 * va.log10()
        };
        let db_b = if vb <= 0.00032 {
            -70.0
        } else {
            20.0 * vb.log10()
        };
        ((db_a - db_b).abs() >= 0.2).then(|| DeepValueChange {
            from: linear_to_db(va),
            to: linear_to_db(vb),
        })
    } else {
        None
    };
    let pan = if let (Some(pa), Some(pb)) = (a.mixer.pan, b.mixer.pan)
        && (pa - pb).abs() >= 0.02
    {
        Some(DeepValueChange {
            from: Some(round_3(pa)),
            to: Some(round_3(pb)),
        })
    } else {
        None
    };
    let sends = diff_sends(&a.mixer.sends, &b.mixer.sends, &context.return_names);
    let mixer_raw = DeepMixerDiff {
        volume_db,
        pan,
        muted,
        sends,
    };
    let mixer = (!mixer_raw.is_empty()).then_some(mixer_raw);

    // Freeze and routing.
    let frozen = match (a.frozen, b.frozen) {
        (Some(fa), Some(fb)) if fa != fb => Some(DeepValueChange {
            from: Some(fa),
            to: Some(fb),
        }),
        _ => None,
    };
    let routing_raw = DeepRoutingDiff {
        input: (a.routing_in != b.routing_in).then(|| DeepValueChange {
            from: a.routing_in.clone(),
            to: b.routing_in.clone(),
        }),
        output: (a.routing_out != b.routing_out).then(|| DeepValueChange {
            from: a.routing_out.clone(),
            to: b.routing_out.clone(),
        }),
    };
    let routing = (!routing_raw.is_empty()).then_some(routing_raw);

    let devices = diff_devices(&a.devices, &b.devices);
    let clips = diff_clips(&a.clips, &b.clips, &context.locators, beats_per_bar);
    let automation = diff_automation(&a, &b, &context.return_names);

    DeepPartDiff {
        mixer,
        routing,
        frozen,
        devices,
        clips,
        automation,
        details: Vec::new(),
    }
}

fn diff_sends(
    before: &BTreeMap<String, f64>,
    after: &BTreeMap<String, f64>,
    return_names: &[String],
) -> Vec<DeepSendDiff> {
    let mut keys: Vec<&str> = before
        .keys()
        .chain(after.keys())
        .map(String::as_str)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    keys.sort_by(|a, b| match (a.parse::<usize>(), b.parse::<usize>()) {
        (Ok(na), Ok(nb)) => na.cmp(&nb),
        _ => a.cmp(b),
    });

    let mut sends = Vec::new();
    for id in keys {
        let va = before.get(id).copied().unwrap_or(0.0);
        let vb = after.get(id).copied().unwrap_or(0.0);
        if (va - vb).abs() < 0.01 {
            continue;
        }
        let target = send_label(id, return_names).unwrap_or_else(|| format!("Send {id}"));
        sends.push(DeepSendDiff {
            target,
            from_db: linear_to_db(va),
            to_db: linear_to_db(vb),
        });
    }
    sends
}

fn keyed_devices(devices: &[DeviceSnapshot]) -> Vec<((&str, &str, usize), &DeviceSnapshot)> {
    let mut seen: HashMap<(&str, &str), usize> = HashMap::new();
    devices
        .iter()
        .map(|dev| {
            let count = seen.entry((dev.tag.as_str(), dev.id.as_str())).or_default();
            let key = (dev.tag.as_str(), dev.id.as_str(), *count);
            *count += 1;
            (key, dev)
        })
        .collect()
}

fn diff_devices(before: &[DeviceSnapshot], after: &[DeviceSnapshot]) -> Vec<DeepDeviceDiff> {
    let a_keyed = keyed_devices(before);
    let b_keyed = keyed_devices(after);
    let a_map: HashMap<(&str, &str, usize), &DeviceSnapshot> = a_keyed.iter().copied().collect();
    let b_map: HashMap<(&str, &str, usize), &DeviceSnapshot> = b_keyed.iter().copied().collect();

    let mut out = Vec::new();
    for (key, dev) in &b_keyed {
        match a_map.get(key) {
            None => out.push(DeepDeviceDiff {
                name: dev.name.clone(),
                tag: dev.tag.clone(),
                status: DeepChangeStatus::Added,
                is_plugin: dev.is_plugin,
                bypassed: None,
                params: Vec::new(),
                more_params_count: None,
                blob_changed: false,
                rack_changed: false,
            }),
            Some(earlier) => {
                let bypassed = match (earlier.on, dev.on) {
                    (Some(a_on), Some(b_on)) if a_on != b_on => Some(DeepValueChange {
                        from: Some(!a_on),
                        to: Some(!b_on),
                    }),
                    _ => None,
                };
                let mut changed_params: Vec<DeepDeviceParamDiff> = Vec::new();
                for (k, v) in &dev.params {
                    let prev = earlier.params.get(k);
                    if prev != Some(v) {
                        changed_params.push(DeepDeviceParamDiff {
                            name: clean_param_name(k),
                            from: prev.map(|p| format_param_value(p)),
                            to: Some(format_param_value(v)),
                        });
                    }
                }
                for (k, prev) in &earlier.params {
                    if !dev.params.contains_key(k) {
                        changed_params.push(DeepDeviceParamDiff {
                            name: clean_param_name(k),
                            from: Some(format_param_value(prev)),
                            to: None,
                        });
                    }
                }
                let more_params_count = if changed_params.len() > MAX_DEEP_PARAMS_PER_DEVICE {
                    let extra = changed_params.len() - MAX_DEEP_PARAMS_PER_DEVICE;
                    changed_params.truncate(MAX_DEEP_PARAMS_PER_DEVICE);
                    Some(extra)
                } else {
                    None
                };
                let blob_changed = earlier.blobs != dev.blobs;
                let rack_changed = earlier.rack_hash != dev.rack_hash;
                if bypassed.is_some() || !changed_params.is_empty() || blob_changed || rack_changed
                {
                    out.push(DeepDeviceDiff {
                        name: dev.name.clone(),
                        tag: dev.tag.clone(),
                        status: DeepChangeStatus::Changed,
                        is_plugin: dev.is_plugin,
                        bypassed,
                        params: changed_params,
                        more_params_count,
                        blob_changed,
                        rack_changed,
                    });
                }
            }
        }
    }
    for (key, dev) in &a_keyed {
        if !b_map.contains_key(key) {
            out.push(DeepDeviceDiff {
                name: dev.name.clone(),
                tag: dev.tag.clone(),
                status: DeepChangeStatus::Removed,
                is_plugin: dev.is_plugin,
                bypassed: None,
                params: Vec::new(),
                more_params_count: None,
                blob_changed: false,
                rack_changed: false,
            });
        }
    }
    out
}

fn keyed_clips(clips: &[ClipSnapshot]) -> Vec<((ClipKind, &str, usize), &ClipSnapshot)> {
    let mut seen: HashMap<(ClipKind, &str), usize> = HashMap::new();
    clips
        .iter()
        .map(|clip| {
            let count = seen.entry((clip.kind, clip.id.as_str())).or_default();
            let key = (clip.kind, clip.id.as_str(), *count);
            *count += 1;
            (key, clip)
        })
        .collect()
}

fn diff_clips(
    before: &[ClipSnapshot],
    after: &[ClipSnapshot],
    locators: &[(f64, String)],
    beats_per_bar: f64,
) -> Vec<DeepClipDiff> {
    let a_keyed = keyed_clips(before);
    let b_keyed = keyed_clips(after);
    let a_map: HashMap<(ClipKind, &str, usize), &ClipSnapshot> = a_keyed.iter().copied().collect();
    let b_map: HashMap<(ClipKind, &str, usize), &ClipSnapshot> = b_keyed.iter().copied().collect();

    let mut out = Vec::new();
    for (key, clip) in &b_keyed {
        match a_map.get(key) {
            None => out.push(DeepClipDiff {
                kind: deep_clip_kind(clip.kind),
                name: clip.name.clone(),
                status: DeepChangeStatus::Added,
                sample_name: clip.sample_name.clone(),
                bar_range: bar_range(clip.start, clip.end, beats_per_bar),
                locator: locator_for_beat(clip.start, locators).map(str::to_owned),
                disabled: None,
                content_changed: false,
                midi_summary: (clip.kind == ClipKind::Midi).then_some(DeepMidiSummary {
                    note_count_before: 0,
                    note_count_after: clip.midi.note_count,
                    min_key: clip.midi.min_key,
                    max_key: clip.midi.max_key,
                    max_polyphony: clip.midi.max_polyphony,
                }),
            }),
            Some(earlier) => {
                let content_changed = earlier.content_hash != clip.content_hash;
                let range_changed = earlier.start != clip.start || earlier.end != clip.end;
                let disabled = (earlier.disabled != clip.disabled).then_some(DeepValueChange {
                    from: earlier.disabled,
                    to: clip.disabled,
                });
                if content_changed || range_changed || disabled.is_some() {
                    out.push(DeepClipDiff {
                        kind: deep_clip_kind(clip.kind),
                        name: clip.name.clone(),
                        status: DeepChangeStatus::Changed,
                        sample_name: clip.sample_name.clone(),
                        bar_range: bar_range(clip.start, clip.end, beats_per_bar),
                        locator: locator_for_beat(clip.start, locators).map(str::to_owned),
                        disabled,
                        content_changed,
                        midi_summary: (clip.kind == ClipKind::Midi).then_some(DeepMidiSummary {
                            note_count_before: earlier.midi.note_count,
                            note_count_after: clip.midi.note_count,
                            min_key: clip.midi.min_key,
                            max_key: clip.midi.max_key,
                            max_polyphony: clip.midi.max_polyphony,
                        }),
                    });
                }
            }
        }
    }
    for (key, clip) in &a_keyed {
        if !b_map.contains_key(key) {
            out.push(DeepClipDiff {
                kind: deep_clip_kind(clip.kind),
                name: clip.name.clone(),
                status: DeepChangeStatus::Removed,
                sample_name: clip.sample_name.clone(),
                bar_range: bar_range(clip.start, clip.end, beats_per_bar),
                locator: locator_for_beat(clip.start, locators).map(str::to_owned),
                disabled: None,
                content_changed: false,
                midi_summary: (clip.kind == ClipKind::Midi).then_some(DeepMidiSummary {
                    note_count_before: clip.midi.note_count,
                    note_count_after: 0,
                    min_key: clip.midi.min_key,
                    max_key: clip.midi.max_key,
                    max_polyphony: clip.midi.max_polyphony,
                }),
            });
        }
    }
    out
}

const UNRESOLVED_PARAM_PREFIX: &str = "Parameter #";

fn diff_automation(
    before: &PartSnapshot,
    after: &PartSnapshot,
    return_names: &[String],
) -> Vec<DeepAutomationDiff> {
    let mut changed: Vec<(&str, DeepChangeStatus)> = Vec::new();
    for (id, hash) in &after.envelopes {
        match before.envelopes.get(id) {
            None => changed.push((id.as_str(), DeepChangeStatus::Added)),
            Some(prev) if prev != hash => changed.push((id.as_str(), DeepChangeStatus::Changed)),
            Some(_) => {}
        }
    }
    for id in before.envelopes.keys() {
        if !after.envelopes.contains_key(id) {
            changed.push((id.as_str(), DeepChangeStatus::Removed));
        }
    }

    let mut out: Vec<DeepAutomationDiff> = Vec::new();
    for (id, status) in changed {
        let raw = after
            .automation_targets
            .get(id)
            .or_else(|| before.automation_targets.get(id));
        let target = match raw {
            Some(raw) => {
                if let Some(send_id) = raw.strip_prefix("Send:") {
                    send_label(send_id, return_names).map_or_else(
                        || format!("Send {send_id}"),
                        |name| format!("send to {name}"),
                    )
                } else {
                    raw.clone()
                }
            }
            None => format!("{UNRESOLVED_PARAM_PREFIX}{id}"),
        };
        if !out.iter().any(|item| item.target == target) {
            out.push(DeepAutomationDiff { target, status });
        }
    }
    out
}

/// Compares two snapshots of one Ableton Track or Section part and returns compact, human-readable details
/// separated into confirmed XML edits and opaque plugin blob-only diffs, derived directly from [`diff_part`].
pub(crate) fn describe(
    tag: Option<&str>,
    before: &[u8],
    after: &[u8],
    context: &PartDiffContext,
) -> PartDiff {
    let structured = diff_part(tag, before, after, context);
    format_part_diff(tag, &structured, context)
}

/// Renders compact LLM prompt lines directly from a structured [`DeepPartDiff`], separating
/// confirmed XML/parameter edits from opaque blob-only plugin changes.
fn format_part_diff(tag: Option<&str>, part: &DeepPartDiff, context: &PartDiffContext) -> PartDiff {
    let mut out = Vec::new();
    let mut blob_only_plugins = Vec::new();

    // Mute / freeze / routing.
    if let Some(mixer) = &part.mixer {
        match &mixer.muted {
            Some(DeepValueChange {
                from: Some(false),
                to: Some(true),
            }) => out.push("muted".to_string()),
            Some(DeepValueChange {
                from: Some(true),
                to: Some(false),
            }) => out.push("unmuted".to_string()),
            _ => {}
        }
    }
    match &part.frozen {
        Some(DeepValueChange {
            from: Some(false),
            to: Some(true),
        }) => out.push("froze track".to_string()),
        Some(DeepValueChange {
            from: Some(true),
            to: Some(false),
        }) => out.push("unfroze track".to_string()),
        _ => {}
    }
    if part.routing.is_some() {
        out.push("changed routing".to_string());
    }

    // Mixer volume / pan / named sends.
    if let Some(mixer) = &part.mixer {
        if let Some(vol) = &mixer.volume_db {
            out.push(format!(
                "volume {} -> {}",
                format_db_opt(vol.from),
                format_db_opt(vol.to)
            ));
        }
        if let Some(DeepValueChange {
            from: Some(pa),
            to: Some(pb),
        }) = &mixer.pan
        {
            out.push(format!("pan {} -> {}", format_pan(*pa), format_pan(*pb)));
        }
        format_sends(&mixer.sends, &context.return_names, &mut out);
    }

    // Devices: master tracks emit adds/removes here (regular tracks report them from SetMeta);
    // all tracks emit bypass and parameter/blob/rack tweaks.
    let is_master = matches!(tag, Some("MainTrack" | "MasterTrack"));
    if is_master {
        for dev in &part.devices {
            if dev.status == DeepChangeStatus::Added {
                out.push(format!("+{}", dev.name));
            }
        }
        for dev in &part.devices {
            if dev.status == DeepChangeStatus::Removed {
                out.push(format!("\u{2212}{}", dev.name));
            }
        }
    }
    for dev in &part.devices {
        if dev.status != DeepChangeStatus::Changed {
            continue;
        }
        match &dev.bypassed {
            Some(DeepValueChange {
                from: Some(false),
                to: Some(true),
            }) => out.push(format!("bypassed {}", dev.name)),
            Some(DeepValueChange {
                from: Some(true),
                to: Some(false),
            }) => out.push(format!("enabled {}", dev.name)),
            _ => {}
        }
        let total_params = dev.params.len() + dev.more_params_count.unwrap_or(0);
        if total_params > 0 {
            if total_params <= MAX_NAMED_PARAMS {
                let formatted: Vec<String> = dev
                    .params
                    .iter()
                    .map(|p| match (&p.from, &p.to) {
                        (Some(f), Some(t)) => format!("{}: {f} -> {t}", p.name),
                        _ => p.name.clone(),
                    })
                    .collect();
                out.push(format!("tweaked {} ({})", dev.name, formatted.join(", ")));
            } else {
                out.push(format!("tweaked {} ({total_params} params)", dev.name));
            }
        } else if dev.rack_changed {
            out.push(format!("tweaked {}", dev.name));
        } else if dev.blob_changed && dev.bypassed.is_none() {
            blob_only_plugins.push(dev.name.clone());
        }
    }

    // Clips.
    format_clips(&part.clips, &mut out);

    // Automation.
    format_automation(&part.automation, &mut out);

    out.extend(part.details.iter().cloned());
    PartDiff {
        details: out,
        blob_only_plugins,
    }
}

fn format_sends(sends: &[DeepSendDiff], return_names: &[String], out: &mut Vec<String>) {
    let mut named_changes = Vec::new();
    let mut unnamed = false;
    for send in sends {
        if return_names.iter().any(|name| name == &send.target) {
            let from = send.from_db.unwrap_or(-70.0);
            let to = send.to_db.unwrap_or(-70.0);
            let dir = if to > from { "increased" } else { "lowered" };
            named_changes.push(format!("{dir} send to {}", send.target));
        } else {
            unnamed = true;
        }
    }
    if !named_changes.is_empty() {
        for change in named_changes.into_iter().take(2) {
            out.push(change);
        }
    } else if unnamed {
        out.push("adjusted sends".to_string());
    }
}

fn format_automation(automation: &[DeepAutomationDiff], out: &mut Vec<String>) {
    if automation.is_empty() {
        return;
    }
    let labels: Vec<&str> = automation
        .iter()
        .map(|a| a.target.as_str())
        .filter(|target| !target.starts_with(UNRESOLVED_PARAM_PREFIX))
        .collect();
    if labels.is_empty() {
        out.push("edited automation".to_string());
    } else if labels.len() <= MAX_AUTOMATION_TARGETS {
        out.push(format!("automated {}", labels.join(", ")));
    } else {
        out.push(format!("automated {} params", labels.len()));
    }
}

fn describe_midi_shape(
    is_edit: bool,
    summary: &DeepMidiSummary,
    section: Option<&str>,
) -> Option<String> {
    let mut notes = Vec::new();
    if is_edit {
        let delta = summary.note_count_after as i64 - summary.note_count_before as i64;
        if delta > 0 {
            notes.push(format!("+{delta} notes"));
        } else if delta < 0 {
            notes.push(format!("\u{2212}{} notes", -delta));
        }
    } else if summary.note_count_after > 0 {
        notes.push(format!("{} notes", summary.note_count_after));
    }
    if summary.note_count_after > 0 {
        if summary.max_polyphony >= 3 {
            notes.push("polyphonic chords".to_string());
        } else if summary.max_polyphony == 1 && summary.max_key.is_some_and(|k| k <= 52) {
            notes.push("monophonic bassline".to_string());
        } else if summary.max_polyphony == 1 {
            notes.push("monophonic line".to_string());
        }
        if let (Some(lo), Some(hi)) = (summary.min_key, summary.max_key) {
            if lo == hi {
                notes.push(midi_note_name(lo));
            } else {
                notes.push(format!("{}-{}", midi_note_name(lo), midi_note_name(hi)));
            }
        }
    }
    if let Some(sec) = section {
        notes.push(format!("in {sec}"));
    }
    (!notes.is_empty()).then(|| notes.join(", "))
}

fn format_clips(clips: &[DeepClipDiff], out: &mut Vec<String>) {
    let mut added_audio: Vec<&DeepClipDiff> = Vec::new();
    let mut added_midi: Vec<&DeepClipDiff> = Vec::new();
    let (mut removed_audio, mut removed_midi) = (0usize, 0usize);
    let mut edited_midi: Vec<&DeepClipDiff> = Vec::new();
    let mut edited_audio: Vec<&DeepClipDiff> = Vec::new();
    let mut rearranged_sections: Vec<&str> = Vec::new();
    let mut rearranged = false;

    for clip in clips {
        match clip.status {
            DeepChangeStatus::Added => match clip.kind {
                DeepClipKind::Audio => added_audio.push(clip),
                DeepClipKind::Midi => added_midi.push(clip),
            },
            DeepChangeStatus::Removed => match clip.kind {
                DeepClipKind::Audio => removed_audio += 1,
                DeepClipKind::Midi => removed_midi += 1,
            },
            DeepChangeStatus::Changed => {
                if clip.content_changed {
                    match clip.kind {
                        DeepClipKind::Midi => edited_midi.push(clip),
                        DeepClipKind::Audio => edited_audio.push(clip),
                    }
                }
                if !clip.content_changed || clip.disabled.is_some() {
                    rearranged = true;
                    if let Some(sec) = clip.locator.as_deref()
                        && !rearranged_sections.contains(&sec)
                    {
                        rearranged_sections.push(sec);
                    }
                }
            }
        }
    }

    if !added_audio.is_empty() {
        if added_audio.len() == 1 {
            let clip = added_audio[0];
            let label = clip
                .sample_name
                .as_deref()
                .or((!clip.name.is_empty()).then_some(clip.name.as_str()));
            let sec = clip.locator.as_deref();
            match (label, sec) {
                (Some(l), Some(s)) => out.push(format!("added audio clip \"{l}\" (in {s})")),
                (Some(l), None) => out.push(format!("added audio clip \"{l}\"")),
                (None, Some(s)) => out.push(format!("added 1 audio clip (in {s})")),
                (None, None) => out.push("added 1 audio clip".to_string()),
            }
        } else {
            out.push(clip_count("added", added_audio.len(), "audio clip"));
        }
    }
    if !added_midi.is_empty() {
        if added_midi.len() == 1 {
            let clip = added_midi[0];
            let shape = clip
                .midi_summary
                .as_ref()
                .and_then(|s| describe_midi_shape(false, s, clip.locator.as_deref()));
            let named = (!clip.name.is_empty()).then_some(clip.name.as_str());
            match (named, shape) {
                (Some(n), Some(sh)) => out.push(format!("added MIDI clip \"{n}\" ({sh})")),
                (Some(n), None) => out.push(format!("added MIDI clip \"{n}\"")),
                (None, Some(sh)) => out.push(format!("added 1 MIDI clip ({sh})")),
                (None, None) => out.push("added 1 MIDI clip".to_string()),
            }
        } else {
            out.push(clip_count("added", added_midi.len(), "MIDI clip"));
        }
    }
    if removed_audio > 0 {
        out.push(clip_count("removed", removed_audio, "audio clip"));
    }
    if removed_midi > 0 {
        out.push(clip_count("removed", removed_midi, "MIDI clip"));
    }
    if !edited_midi.is_empty() {
        if edited_midi.len() == 1 {
            let clip = edited_midi[0];
            let shape = clip
                .midi_summary
                .as_ref()
                .and_then(|s| describe_midi_shape(true, s, clip.locator.as_deref()));
            let named = (!clip.name.is_empty()).then_some(clip.name.as_str());
            match (named, shape) {
                (Some(n), Some(sh)) => out.push(format!("edited MIDI notes in \"{n}\" ({sh})")),
                (Some(n), None) => out.push(format!("edited MIDI notes in \"{n}\"")),
                (None, Some(sh)) => out.push(format!("edited MIDI notes ({sh})")),
                (None, None) => out.push("edited MIDI notes".to_string()),
            }
        } else {
            let combined = DeepMidiSummary {
                note_count_before: edited_midi
                    .iter()
                    .filter_map(|c| c.midi_summary.as_ref())
                    .map(|s| s.note_count_before)
                    .sum(),
                note_count_after: edited_midi
                    .iter()
                    .filter_map(|c| c.midi_summary.as_ref())
                    .map(|s| s.note_count_after)
                    .sum(),
                min_key: edited_midi
                    .iter()
                    .filter_map(|c| c.midi_summary.as_ref()?.min_key)
                    .min(),
                max_key: edited_midi
                    .iter()
                    .filter_map(|c| c.midi_summary.as_ref()?.max_key)
                    .max(),
                max_polyphony: edited_midi
                    .iter()
                    .filter_map(|c| c.midi_summary.as_ref())
                    .map(|s| s.max_polyphony)
                    .max()
                    .unwrap_or(0),
            };
            match describe_midi_shape(true, &combined, None) {
                Some(sh) => out.push(format!("edited MIDI notes ({sh})")),
                None => out.push("edited MIDI notes".to_string()),
            }
        }
    }
    if !edited_audio.is_empty() {
        if edited_audio.len() == 1 {
            let clip = edited_audio[0];
            let label = clip
                .sample_name
                .as_deref()
                .or((!clip.name.is_empty()).then_some(clip.name.as_str()));
            match label {
                Some(l) => out.push(format!("edited audio clip \"{l}\"")),
                None => out.push("edited audio clip".to_string()),
            }
        } else {
            out.push("edited audio clips".to_string());
        }
    }
    if rearranged {
        if rearranged_sections.len() == 1 {
            out.push(format!("rearranged clips (in {})", rearranged_sections[0]));
        } else {
            out.push("rearranged clips".to_string());
        }
    }
}

fn clip_count(verb: &str, count: usize, noun: &str) -> String {
    let plural = if count == 1 { "" } else { "s" };
    format!("{verb} {count} {noun}{plural}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_mixer_volume_pan_mute_and_named_send_changes() {
        let before = br#"<AudioTrack Id="1"><DeviceChain><Mixer>
            <Speaker><Manual Value="true" /></Speaker>
            <Volume><Manual Value="1.0" /></Volume>
            <Pan><Manual Value="0.0" /></Pan>
            <Sends><TrackSendHolder Id="0"><Send><Manual Value="0.0" /></Send></TrackSendHolder></Sends>
        </Mixer></DeviceChain></AudioTrack>"#;
        let after = br#"<AudioTrack Id="1"><DeviceChain><Mixer>
            <Speaker><Manual Value="false" /></Speaker>
            <Volume><Manual Value="0.501187" /></Volume>
            <Pan><Manual Value="0.5" /></Pan>
            <Sends><TrackSendHolder Id="0"><Send><Manual Value="0.4" /></Send></TrackSendHolder></Sends>
        </Mixer></DeviceChain></AudioTrack>"#;

        let ctx = PartDiffContext {
            return_names: vec!["A Reverb".to_string()],
            locators: vec![],
            beats_per_bar: None,
        };
        let part = describe(Some("AudioTrack"), before, after, &ctx);
        assert_eq!(
            part.details,
            vec![
                "muted",
                "volume 0.0 dB -> -6.0 dB",
                "pan C -> 25R",
                "increased send to A Reverb",
            ]
        );
        assert!(part.blob_only_plugins.is_empty());

        let structured = diff_part(Some("AudioTrack"), before, after, &ctx);
        let mixer = structured.mixer.expect("mixer diff");
        assert_eq!(
            mixer.muted,
            Some(DeepValueChange {
                from: Some(false),
                to: Some(true),
            })
        );
        assert_eq!(
            mixer.volume_db,
            Some(DeepValueChange {
                from: Some(0.0),
                to: Some(-6.0),
            })
        );
        assert_eq!(
            mixer.pan,
            Some(DeepValueChange {
                from: Some(0.0),
                to: Some(0.5),
            })
        );
        assert_eq!(
            mixer.sends,
            vec![DeepSendDiff {
                target: "A Reverb".to_string(),
                from_db: None,
                to_db: Some(-8.0),
            }]
        );
    }

    #[test]
    fn reports_stock_device_bypass_and_parameter_values() {
        let before = br#"<AudioTrack Id="1"><DeviceChain><Devices>
            <GlueCompressor Id="1">
                <On><Manual Value="true" /></On>
                <Threshold><Manual Value="-10" /></Threshold>
                <Makeup><Manual Value="0" /></Makeup>
            </GlueCompressor>
            <Eq8 Id="2">
                <On><Manual Value="true" /></On>
                <Bands.0><Freq><Manual Value="100" /></Freq></Bands.0>
            </Eq8>
        </Devices></DeviceChain></AudioTrack>"#;
        let after = br#"<AudioTrack Id="1"><DeviceChain><Devices>
            <GlueCompressor Id="1">
                <On><Manual Value="true" /></On>
                <Threshold><Manual Value="-18" /></Threshold>
                <Makeup><Manual Value="3.5" /></Makeup>
            </GlueCompressor>
            <Eq8 Id="2">
                <On><Manual Value="false" /></On>
                <Bands.0><Freq><Manual Value="100" /></Freq></Bands.0>
            </Eq8>
        </Devices></DeviceChain></AudioTrack>"#;

        let part = describe(
            Some("AudioTrack"),
            before,
            after,
            &PartDiffContext::default(),
        );
        assert_eq!(
            part.details,
            vec![
                "tweaked Glue Compressor (Makeup: 0 -> 3.5, Threshold: -10 -> -18)",
                "bypassed EQ Eight",
            ]
        );
        assert!(part.blob_only_plugins.is_empty());

        let structured = diff_part(
            Some("AudioTrack"),
            before,
            after,
            &PartDiffContext::default(),
        );
        assert_eq!(structured.devices.len(), 2);
        assert_eq!(structured.devices[0].name, "Glue Compressor");
        assert_eq!(structured.devices[0].tag, "GlueCompressor");
        assert!(!structured.devices[0].is_plugin);
        assert_eq!(structured.devices[0].params.len(), 2);
        assert_eq!(structured.devices[1].name, "EQ Eight");
        assert_eq!(
            structured.devices[1].bypassed,
            Some(DeepValueChange {
                from: Some(false),
                to: Some(true),
            })
        );
    }

    #[test]
    fn reports_third_party_plugin_blob_change_by_plugin_name() {
        let before = br#"<MidiTrack Id="2"><DeviceChain><Devices>
            <PluginDevice Id="1"><PluginDesc><Vst3PluginInfo Id="0"><Name Value="Serum 2" />
                <Preset><Vst3Preset Id=""><ProcessorState>blob:aaa</ProcessorState></Vst3Preset></Preset>
            </Vst3PluginInfo></PluginDesc></PluginDevice>
            <PluginDevice Id="2"><PluginDesc><Vst3PluginInfo Id="0"><Name Value="Kontakt 8" />
                <Preset><Vst3Preset Id=""><ProcessorState>blob:bbb</ProcessorState></Vst3Preset></Preset>
            </Vst3PluginInfo></PluginDesc></PluginDevice>
        </Devices></DeviceChain></MidiTrack>"#;
        let after = br#"<MidiTrack Id="2"><DeviceChain><Devices>
            <PluginDevice Id="1"><PluginDesc><Vst3PluginInfo Id="0"><Name Value="Serum 2" />
                <Preset><Vst3Preset Id=""><ProcessorState>blob:ccc</ProcessorState></Vst3Preset></Preset>
            </Vst3PluginInfo></PluginDesc></PluginDevice>
            <PluginDevice Id="2"><PluginDesc><Vst3PluginInfo Id="0"><Name Value="Kontakt 8" />
                <Preset><Vst3Preset Id=""><ProcessorState>blob:bbb</ProcessorState></Vst3Preset></Preset>
            </Vst3PluginInfo></PluginDesc></PluginDevice>
        </Devices></DeviceChain></MidiTrack>"#;

        let part = describe(
            Some("MidiTrack"),
            before,
            after,
            &PartDiffContext::default(),
        );
        assert!(part.details.is_empty());
        assert_eq!(part.blob_only_plugins, vec!["Serum 2"]);

        let structured = diff_part(
            Some("MidiTrack"),
            before,
            after,
            &PartDiffContext::default(),
        );
        assert_eq!(structured.devices.len(), 1);
        assert_eq!(structured.devices[0].name, "Serum 2");
        assert!(structured.devices[0].is_plugin);
        assert!(structured.devices[0].blob_changed);
        assert!(!structured.devices[0].rack_changed);
    }

    #[test]
    fn reports_midi_chord_shape_locators_and_resolved_automation_targets() {
        let before = br#"<MidiTrack Id="3">
            <AutomationEnvelopes><Envelopes><AutomationEnvelope Id="0">
                <EnvelopeTarget><PointeeId Value="42" /></EnvelopeTarget>
                <Automation><Events><FloatEvent Id="0" Time="0" Value="0.5" /></Events></Automation>
            </AutomationEnvelope></Envelopes></AutomationEnvelopes>
            <DeviceChain>
                <Mixer><Volume><AutomationTarget Id="42" /><Manual Value="1.0" /></Volume></Mixer>
                <MainSequencer><ClipSlotList><ClipSlot Id="0"><Value>
                    <MidiClip Id="1"><Name Value="Chorus Chords" /><CurrentStart Value="64" /><CurrentEnd Value="80" />
                        <Notes><KeyTracks>
                            <KeyTrack Id="0"><Notes><MidiNoteEvent Time="0" Duration="1" Velocity="100" /></Notes><MidiKey Value="60" /></KeyTrack>
                        </KeyTracks></Notes>
                    </MidiClip>
                </Value></ClipSlot></ClipSlotList></MainSequencer>
            </DeviceChain>
        </MidiTrack>"#;
        let after = br#"<MidiTrack Id="3">
            <AutomationEnvelopes><Envelopes><AutomationEnvelope Id="0">
                <EnvelopeTarget><PointeeId Value="42" /></EnvelopeTarget>
                <Automation><Events><FloatEvent Id="0" Time="0" Value="0.8" /></Events></Automation>
            </AutomationEnvelope></Envelopes></AutomationEnvelopes>
            <DeviceChain>
                <Mixer><Volume><AutomationTarget Id="42" /><Manual Value="1.0" /></Volume></Mixer>
                <MainSequencer><ClipSlotList><ClipSlot Id="0"><Value>
                    <MidiClip Id="1"><Name Value="Chorus Chords" /><CurrentStart Value="64" /><CurrentEnd Value="80" />
                        <Notes><KeyTracks>
                            <KeyTrack Id="0"><Notes><MidiNoteEvent Time="0" Duration="2" Velocity="100" /></Notes><MidiKey Value="60" /></KeyTrack>
                            <KeyTrack Id="1"><Notes><MidiNoteEvent Time="0" Duration="2" Velocity="100" /></Notes><MidiKey Value="64" /></KeyTrack>
                            <KeyTrack Id="2"><Notes><MidiNoteEvent Time="0" Duration="2" Velocity="100" /></Notes><MidiKey Value="67" /></KeyTrack>
                        </KeyTracks></Notes>
                    </MidiClip>
                </Value></ClipSlot></ClipSlotList></MainSequencer>
            </DeviceChain>
        </MidiTrack>"#;

        let ctx = PartDiffContext {
            return_names: vec![],
            locators: vec![(0.0, "Intro".to_string()), (64.0, "Chorus".to_string())],
            beats_per_bar: Some(4.0),
        };
        let part = describe(Some("MidiTrack"), before, after, &ctx);
        assert_eq!(
            part.details,
            vec![
                "edited MIDI notes in \"Chorus Chords\" (+2 notes, polyphonic chords, C3-G3, in Chorus)",
                "automated Volume",
            ]
        );
        assert!(part.blob_only_plugins.is_empty());

        let structured = diff_part(Some("MidiTrack"), before, after, &ctx);
        assert_eq!(structured.clips.len(), 1);
        let clip = &structured.clips[0];
        assert_eq!(clip.kind, DeepClipKind::Midi);
        assert_eq!(clip.name, "Chorus Chords");
        assert_eq!(clip.status, DeepChangeStatus::Changed);
        assert_eq!(clip.bar_range, Some([17.0, 21.0]));
        assert_eq!(clip.locator.as_deref(), Some("Chorus"));
        assert!(clip.content_changed);
        assert_eq!(
            clip.midi_summary,
            Some(DeepMidiSummary {
                note_count_before: 1,
                note_count_after: 3,
                min_key: Some(60),
                max_key: Some(67),
                max_polyphony: 3,
            })
        );
        assert_eq!(
            structured.automation,
            vec![DeepAutomationDiff {
                target: "Volume".to_string(),
                status: DeepChangeStatus::Changed,
            }]
        );
    }

    #[test]
    fn extracts_arrangement_locators_sorted_by_beat() {
        let gap = br#"<LiveSet><Locators><Locators>
            <Locator Id="1"><Time Value="64" /><Name Value="Chorus" /></Locator>
            <Locator Id="0"><Time Value="0" /><Name Value="Intro" /></Locator>
        </Locators></Locators></LiveSet>"#;
        assert_eq!(
            extract_locators(gap),
            vec![(0.0, "Intro".to_string()), (64.0, "Chorus".to_string())]
        );
    }

    #[test]
    fn reports_master_device_additions_and_removals() {
        let before = br#"<MainTrack><DeviceChain><Devices>
            <Eq8 Id="1"><On><Manual Value="true" /></On></Eq8>
        </Devices></DeviceChain></MainTrack>"#;
        let after = br#"<MainTrack><DeviceChain><Devices>
            <Limiter Id="2"><On><Manual Value="true" /></On></Limiter>
        </Devices></DeviceChain></MainTrack>"#;

        let part = describe(
            Some("MainTrack"),
            before,
            after,
            &PartDiffContext::default(),
        );
        assert_eq!(part.details, vec!["+Limiter", "\u{2212}EQ Eight"]);
        assert!(part.blob_only_plugins.is_empty());

        let structured = diff_part(
            Some("MainTrack"),
            before,
            after,
            &PartDiffContext::default(),
        );
        assert_eq!(structured.devices.len(), 2);
        assert_eq!(structured.devices[0].name, "Limiter");
        assert_eq!(structured.devices[0].status, DeepChangeStatus::Added);
        assert_eq!(structured.devices[1].name, "EQ Eight");
        assert_eq!(structured.devices[1].status, DeepChangeStatus::Removed);
    }

    #[test]
    fn caps_device_params_with_more_params_count_and_preserves_total_in_prompt_text() {
        let mut before = String::from(
            r#"<AudioTrack Id="1"><Freeze Value="false" /><AudioInputRouting><Target Value="Ext. In" /></AudioInputRouting><DeviceChain><Devices><Eq8 Id="1">"#,
        );
        let mut after = String::from(
            r#"<AudioTrack Id="1"><Freeze Value="true" /><AudioInputRouting><Target Value="Resampling" /></AudioInputRouting><DeviceChain><Devices><Eq8 Id="1">"#,
        );
        let total = MAX_DEEP_PARAMS_PER_DEVICE + 3;
        for i in 0..total {
            before.push_str(&format!(
                r#"<Param{i:02}><Manual Value="0" /></Param{i:02}>"#
            ));
            after.push_str(&format!(
                r#"<Param{i:02}><Manual Value="1" /></Param{i:02}>"#
            ));
        }
        before.push_str("</Eq8></Devices></DeviceChain></AudioTrack>");
        after.push_str("</Eq8></Devices></DeviceChain></AudioTrack>");

        let structured = diff_part(
            Some("AudioTrack"),
            before.as_bytes(),
            after.as_bytes(),
            &PartDiffContext::default(),
        );
        assert_eq!(
            structured.frozen,
            Some(DeepValueChange {
                from: Some(false),
                to: Some(true),
            })
        );
        assert_eq!(
            structured.routing,
            Some(DeepRoutingDiff {
                input: Some(DeepValueChange {
                    from: Some("Ext. In".into()),
                    to: Some("Resampling".into()),
                }),
                output: None,
            })
        );
        assert_eq!(structured.devices.len(), 1);
        assert_eq!(
            structured.devices[0].params.len(),
            MAX_DEEP_PARAMS_PER_DEVICE
        );
        assert_eq!(structured.devices[0].more_params_count, Some(3));

        let part = describe(
            Some("AudioTrack"),
            before.as_bytes(),
            after.as_bytes(),
            &PartDiffContext::default(),
        );
        assert_eq!(
            part.details,
            vec![
                "froze track",
                "changed routing",
                &format!("tweaked EQ Eight ({total} params)"),
            ]
        );
        assert!(part.blob_only_plugins.is_empty());
    }

    #[test]
    fn extracts_vst2_plug_name_and_skips_source_context_for_audio_clip_sample_name() {
        let before = br#"<AudioTrack Id="1"><DeviceChain><Devices /></DeviceChain><MainSequencer><Sample><ArrangerAutomation><Events /></ArrangerAutomation></Sample></MainSequencer></AudioTrack>"#;
        let after = br#"<AudioTrack Id="1">
            <DeviceChain><Devices>
                <PluginDevice Id="10">
                    <PluginDesc>
                        <VstPluginInfo>
                            <PlugName Value="Serum" />
                        </VstPluginInfo>
                    </PluginDesc>
                </PluginDevice>
            </Devices></DeviceChain>
            <MainSequencer><Sample><ArrangerAutomation><Events>
                <AudioClip Id="20">
                    <Name Value="Kick" />
                    <CurrentStart Value="0" />
                    <CurrentEnd Value="4" />
                    <SampleRef>
                        <SourceContext>
                            <SourceContext>
                                <OriginalFileRef>
                                    <FileRef>
                                        <RelativePath Value="Samples/Stale/old-browser.wav" />
                                    </FileRef>
                                </OriginalFileRef>
                            </SourceContext>
                        </SourceContext>
                        <FileRef>
                            <RelativePath Value="Samples/Imported/real-kick.wav" />
                        </FileRef>
                    </SampleRef>
                </AudioClip>
            </Events></ArrangerAutomation></Sample></MainSequencer>
        </AudioTrack>"#;

        let structured = diff_part(
            Some("AudioTrack"),
            before,
            after,
            &PartDiffContext::default(),
        );
        assert_eq!(structured.devices.len(), 1);
        assert_eq!(structured.devices[0].name, "Serum");
        assert_eq!(structured.clips.len(), 1);
        assert_eq!(
            structured.clips[0].sample_name.as_deref(),
            Some("real-kick.wav")
        );
    }
}
