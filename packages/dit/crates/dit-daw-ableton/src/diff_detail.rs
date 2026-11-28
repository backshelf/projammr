//! Compact, human-readable diff of a single Ableton Live track or section part's masked XML.
//!
//! Reads two versions of one part (with `Blob` leaves substituted by `blob:<object-id>` markers) into
//! lightweight snapshots — mixer, devices, clips, automation, routing — and reports concrete musical changes
//! without dumping raw XML.

use std::collections::{BTreeMap, HashMap};

use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};

use crate::parse::device_element_name;

/// The most named parameter changes shown per device before falling back to a count.
const MAX_NAMED_PARAMS: usize = 3;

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

#[derive(Clone)]
struct ClipSnapshot {
    kind: ClipKind,
    id: String,
    name: String,
    start: Option<String>,
    end: Option<String>,
    disabled: Option<bool>,
    content_hash: u64,
}

#[derive(Default)]
struct PartSnapshot {
    mixer: MixerSnapshot,
    frozen: Option<bool>,
    routing_in: Option<String>,
    routing_out: Option<String>,
    devices: Vec<DeviceSnapshot>,
    clips: Vec<ClipSnapshot>,
    automation_hash: u64,
    has_automation: bool,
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
    let mut automation_hasher = Hasher::default();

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
                    &mut automation_hasher,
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
                    &mut automation_hasher,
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
                    &automation_hasher,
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
                    &automation_hasher,
                );
                stack.pop();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    if out.has_automation {
        out.automation_hash = automation_hasher.finish();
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
    automation_hasher: &mut Hasher,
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

    // Track automation envelopes (outside clips).
    if open_clip.is_none() && automation_depth.is_none() && name == "AutomationEnvelopes" {
        *automation_depth = Some(depth);
        out.has_automation = true;
    } else if automation_depth.is_some()
        && matches!(
            name,
            "AutomationEnvelope"
                | "PointeeId"
                | "FloatEvent"
                | "BoolEvent"
                | "EnumEvent"
                | "IntEvent"
        )
    {
        automation_hasher.tag(name);
        for item in e.attributes().flatten() {
            let key = item.key.as_ref();
            if key == "Id" {
                continue;
            }
            if let Ok(val) = item.normalized_value(XmlVersion::default()) {
                automation_hasher.kv(key, &val);
            }
        }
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
        if let Some(hasher) = dev.rack_hasher.as_mut() {
            // Hash parameter values and blob markers inside racks.
            if matches!(name, "Manual" | "ProcessorState" | "ControllerState") {
                hasher.tag(parent.unwrap_or(name));
                if let Some(val) = attr(e, "Value") {
                    hasher.kv("V", &val);
                }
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
            && name == "Name"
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
                start: None,
                end: None,
                disabled: None,
                content_hash: 0,
            },
            hasher: Hasher::default(),
            in_notes: None,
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
                "CurrentStart" => clip.snapshot.start = attr(e, "Value"),
                "CurrentEnd" => clip.snapshot.end = attr(e, "Value"),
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
            && matches!(name, "WarpMarker" | "RelativePath" | "Path")
        {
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
    _automation_hasher: &Hasher,
) {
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
        if clip.in_notes == Some(depth) {
            clip.in_notes = None;
        }
        if clip.depth == depth {
            let mut clip = open_clip.take().unwrap();
            clip.snapshot.content_hash = clip.hasher.finish();
            out.clips.push(clip.snapshot);
        }
    }
}

/// Relative path from the device element to the parameter owning `<Manual>`, e.g. `Threshold` or `Bands.0/Freq`.
fn device_param_key(stack: &[String], device_depth: usize) -> Option<String> {
    // stack[device_depth - 1] is the device element; stack.last() is "Manual".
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

/// Formats a linear Ableton mixer volume (`0.0..=2.0`, unity = `1.0`) as dB.
fn format_db(linear: f64) -> String {
    if linear <= 0.00032 {
        "-inf dB".to_string()
    } else {
        let db = 20.0 * linear.log10();
        if db.abs() < 0.05 {
            "0.0 dB".to_string()
        } else {
            format!("{db:+.1} dB")
        }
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

/// Compares two snapshots of one Ableton Track or Section part and returns compact, human-readable details.
pub(crate) fn describe(tag: Option<&str>, before: &[u8], after: &[u8]) -> Vec<String> {
    let a = parse_part(before);
    let b = parse_part(after);
    let mut out = Vec::new();

    // Mute / freeze / routing.
    match (a.mixer.speaker, b.mixer.speaker) {
        (Some(true), Some(false)) => out.push("muted".to_string()),
        (Some(false), Some(true)) => out.push("unmuted".to_string()),
        _ => {}
    }
    match (a.frozen, b.frozen) {
        (Some(false), Some(true)) => out.push("froze track".to_string()),
        (Some(true), Some(false)) => out.push("unfroze track".to_string()),
        _ => {}
    }
    if a.routing_in != b.routing_in || a.routing_out != b.routing_out {
        out.push("changed routing".to_string());
    }

    // Mixer volume / pan / sends.
    if let (Some(va), Some(vb)) = (a.mixer.volume, b.mixer.volume) {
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
        if (db_a - db_b).abs() >= 0.2 {
            out.push(format!("volume {} -> {}", format_db(va), format_db(vb)));
        }
    }
    if let (Some(pa), Some(pb)) = (a.mixer.pan, b.mixer.pan)
        && (pa - pb).abs() >= 0.02
    {
        out.push(format!("pan {} -> {}", format_pan(pa), format_pan(pb)));
    }
    if a.mixer.sends.len() != b.mixer.sends.len()
        || a.mixer.sends.iter().any(|(k, va)| {
            b.mixer
                .sends
                .get(k)
                .is_none_or(|vb| (*va - *vb).abs() >= 0.01)
        })
    {
        out.push("adjusted sends".to_string());
    }

    // Devices: pair by (tag, id), reporting master adds/removes plus bypass & parameter/state tweaks.
    let is_master = matches!(tag, Some("MainTrack" | "MasterTrack"));
    let mut a_by_key: HashMap<(&str, &str), &DeviceSnapshot> = HashMap::new();
    for dev in &a.devices {
        a_by_key.insert((dev.tag.as_str(), dev.id.as_str()), dev);
    }
    let mut b_keys: HashMap<(&str, &str), &DeviceSnapshot> = HashMap::new();
    for dev in &b.devices {
        b_keys.insert((dev.tag.as_str(), dev.id.as_str()), dev);
    }
    if is_master {
        for dev in &b.devices {
            if !a_by_key.contains_key(&(dev.tag.as_str(), dev.id.as_str())) {
                out.push(format!("+{}", dev.name));
            }
        }
        for dev in &a.devices {
            if !b_keys.contains_key(&(dev.tag.as_str(), dev.id.as_str())) {
                out.push(format!("\u{2212}{}", dev.name));
            }
        }
    }
    for dev in &b.devices {
        let Some(earlier) = a_by_key.get(&(dev.tag.as_str(), dev.id.as_str())) else {
            continue;
        };
        match (earlier.on, dev.on) {
            (Some(true), Some(false)) => out.push(format!("bypassed {}", dev.name)),
            (Some(false), Some(true)) => out.push(format!("enabled {}", dev.name)),
            _ => {}
        }
        let mut changed_params: Vec<String> = Vec::new();
        for (k, v) in &dev.params {
            if earlier.params.get(k) != Some(v) {
                changed_params.push(clean_param_name(k));
            }
        }
        for k in earlier.params.keys() {
            if !dev.params.contains_key(k) {
                changed_params.push(clean_param_name(k));
            }
        }
        if !changed_params.is_empty() {
            if changed_params.len() <= MAX_NAMED_PARAMS {
                out.push(format!(
                    "tweaked {} ({})",
                    dev.name,
                    changed_params.join(", ")
                ));
            } else {
                out.push(format!(
                    "tweaked {} ({} params)",
                    dev.name,
                    changed_params.len()
                ));
            }
        } else if earlier.blobs != dev.blobs || earlier.rack_hash != dev.rack_hash {
            out.push(format!("tweaked {}", dev.name));
        }
    }

    // Clips.
    describe_clips(&a.clips, &b.clips, &mut out);

    // Automation.
    if (a.has_automation || b.has_automation) && a.automation_hash != b.automation_hash {
        out.push("edited automation".to_string());
    }

    out
}

fn describe_clips(before: &[ClipSnapshot], after: &[ClipSnapshot], out: &mut Vec<String>) {
    let a_map: HashMap<(ClipKind, &str), &ClipSnapshot> = before
        .iter()
        .map(|c| ((c.kind, c.id.as_str()), c))
        .collect();
    let b_map: HashMap<(ClipKind, &str), &ClipSnapshot> =
        after.iter().map(|c| ((c.kind, c.id.as_str()), c)).collect();

    let (mut added_audio, mut added_midi) = (0usize, 0usize);
    let (mut removed_audio, mut removed_midi) = (0usize, 0usize);
    let mut edited_midi_clips: Vec<&str> = Vec::new();
    let mut edited_audio = 0usize;
    let mut rearranged = false;

    for clip in after {
        match a_map.get(&(clip.kind, clip.id.as_str())) {
            None => match clip.kind {
                ClipKind::Audio => added_audio += 1,
                ClipKind::Midi => added_midi += 1,
            },
            Some(earlier) => {
                if earlier.content_hash != clip.content_hash {
                    match clip.kind {
                        ClipKind::Midi => edited_midi_clips.push(&clip.name),
                        ClipKind::Audio => edited_audio += 1,
                    }
                }
                if earlier.start != clip.start
                    || earlier.end != clip.end
                    || earlier.disabled != clip.disabled
                {
                    rearranged = true;
                }
            }
        }
    }
    for clip in before {
        if !b_map.contains_key(&(clip.kind, clip.id.as_str())) {
            match clip.kind {
                ClipKind::Audio => removed_audio += 1,
                ClipKind::Midi => removed_midi += 1,
            }
        }
    }

    if added_audio > 0 {
        out.push(clip_count("added", added_audio, "audio clip"));
    }
    if added_midi > 0 {
        out.push(clip_count("added", added_midi, "MIDI clip"));
    }
    if removed_audio > 0 {
        out.push(clip_count("removed", removed_audio, "audio clip"));
    }
    if removed_midi > 0 {
        out.push(clip_count("removed", removed_midi, "MIDI clip"));
    }
    if !edited_midi_clips.is_empty() {
        if edited_midi_clips.len() == 1 && !edited_midi_clips[0].is_empty() {
            out.push(format!("edited MIDI notes in \"{}\"", edited_midi_clips[0]));
        } else {
            out.push("edited MIDI notes".to_string());
        }
    }
    if edited_audio > 0 {
        out.push(if edited_audio == 1 {
            "edited audio clip".to_string()
        } else {
            "edited audio clips".to_string()
        });
    }
    if rearranged {
        out.push("rearranged clips".to_string());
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
    fn reports_mixer_volume_pan_mute_and_send_changes() {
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

        let details = describe(Some("AudioTrack"), before, after);
        assert_eq!(
            details,
            vec![
                "muted",
                "volume 0.0 dB -> -6.0 dB",
                "pan C -> 25R",
                "adjusted sends",
            ]
        );
    }

    #[test]
    fn reports_stock_device_bypass_and_parameter_tweaks() {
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

        let details = describe(Some("AudioTrack"), before, after);
        assert_eq!(
            details,
            vec![
                "tweaked Glue Compressor (Makeup, Threshold)",
                "bypassed EQ Eight",
            ]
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

        let details = describe(Some("MidiTrack"), before, after);
        assert_eq!(details, vec!["tweaked Serum 2"]);
    }

    #[test]
    fn reports_midi_note_edits_clip_additions_and_automation() {
        let before = br#"<MidiTrack Id="3">
            <AutomationEnvelopes><Envelopes><AutomationEnvelope Id="0"><Automation><Events>
                <FloatEvent Id="0" Time="0" Value="0.5" />
            </Events></Automation></AutomationEnvelope></Envelopes></AutomationEnvelopes>
            <DeviceChain><MainSequencer><ClipSlotList><ClipSlot Id="0"><Value>
                <MidiClip Id="1"><Name Value="Chorus Chords" /><Notes><KeyTracks><KeyTrack Id="0">
                    <Notes><MidiNoteEvent Time="0" Duration="1" Velocity="100" /></Notes>
                    <MidiKey Value="60" />
                </KeyTrack></KeyTracks></Notes></MidiClip>
            </Value></ClipSlot></ClipSlotList></MainSequencer></DeviceChain>
        </MidiTrack>"#;
        let after = br#"<MidiTrack Id="3">
            <AutomationEnvelopes><Envelopes><AutomationEnvelope Id="0"><Automation><Events>
                <FloatEvent Id="0" Time="0" Value="0.8" />
            </Events></Automation></AutomationEnvelope></Envelopes></AutomationEnvelopes>
            <DeviceChain><MainSequencer><ClipSlotList><ClipSlot Id="0"><Value>
                <MidiClip Id="1"><Name Value="Chorus Chords" /><Notes><KeyTracks><KeyTrack Id="0">
                    <Notes><MidiNoteEvent Time="0" Duration="2" Velocity="110" /></Notes>
                    <MidiKey Value="60" />
                </KeyTrack></KeyTracks></Notes></MidiClip>
            </Value></ClipSlot><ClipSlot Id="1"><Value>
                <MidiClip Id="2"><Name Value="Bridge" /></MidiClip>
            </Value></ClipSlot></ClipSlotList></MainSequencer></DeviceChain>
        </MidiTrack>"#;

        let details = describe(Some("MidiTrack"), before, after);
        assert_eq!(
            details,
            vec![
                "added 1 MIDI clip",
                "edited MIDI notes in \"Chorus Chords\"",
                "edited automation",
            ]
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

        let details = describe(Some("MainTrack"), before, after);
        assert_eq!(details, vec!["+Limiter", "\u{2212}EQ Eight"]);
    }
}
