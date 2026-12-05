//! Linux sleep and wake observation: subscribes to `systemd-logind`'s `PrepareForSleep` D-Bus signal (pausing active
//! backfills before suspend and beating to the hub on resume), with a monotonic-vs-wall-clock jump monitor as fallback
//! when `dbus-monitor` is unavailable.

use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use tauri::{AppHandle, Manager};

use crate::core::Core;

const POLL_EVERY: Duration = Duration::from_secs(5);
/// Minimum jump between wall clock and monotonic clock that indicates a system suspend/resume rather than NTP drift.
const WAKE_GAP: Duration = Duration::from_secs(30);

const LOGIND_FILTER: &str =
    "type='signal',interface='org.freedesktop.login1.Manager',member='PrepareForSleep'";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PowerEvent {
    Sleep,
    Wake,
}

fn is_wake_gap(wall_delta: Option<Duration>, mono_delta: Duration) -> bool {
    let Some(wall) = wall_delta else {
        return false;
    };
    wall.saturating_sub(mono_delta) >= WAKE_GAP
}

/// Parses one line of `dbus-monitor` output for `org.freedesktop.login1.Manager.PrepareForSleep`.
/// `boolean true` signals entering suspend; `boolean false` signals resuming from suspend.
fn parse_prepare_for_sleep_line(line: &str) -> Option<PowerEvent> {
    match line.trim() {
        "boolean true" => Some(PowerEvent::Sleep),
        "boolean false" => Some(PowerEvent::Wake),
        _ => None,
    }
}

/// Streams `PrepareForSleep` events from `logind` via `dbus-monitor`; returns `true` if `dbus-monitor` started and
/// ran until EOF, or `false` if unavailable so the caller falls back to clock-jump polling.
fn observe_logind(app: &AppHandle) -> bool {
    let Ok(mut child) = Command::new("dbus-monitor")
        .args(["--system", LOGIND_FILTER])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return false;
    };
    let reader = BufReader::new(stdout);
    let mut awaiting_bool = false;
    for line in reader.lines().map_while(Result::ok) {
        if line.contains("member=PrepareForSleep") {
            awaiting_bool = true;
            continue;
        }
        if awaiting_bool && let Some(event) = parse_prepare_for_sleep_line(&line) {
            awaiting_bool = false;
            if let Some(core) = app.try_state::<Arc<Core>>() {
                match event {
                    PowerEvent::Sleep => core.sleep(),
                    PowerEvent::Wake => core.wake(),
                }
            }
        }
    }
    let _ = child.wait();
    true
}

fn observe_clock_jump(app: &AppHandle) {
    let mut last_wall = SystemTime::now();
    let mut last_mono = Instant::now();
    loop {
        thread::sleep(POLL_EVERY);
        let now_wall = SystemTime::now();
        let now_mono = Instant::now();
        let wall_delta = now_wall.duration_since(last_wall).ok();
        let mono_delta = now_mono.saturating_duration_since(last_mono);
        last_wall = now_wall;
        last_mono = now_mono;
        if is_wake_gap(wall_delta, mono_delta)
            && let Some(core) = app.try_state::<Arc<Core>>()
        {
            core.wake();
        }
    }
}

pub fn observe(app: &AppHandle) {
    let handle = app.clone();
    let _ = thread::Builder::new()
        .name("dit-wake".to_string())
        .spawn(move || {
            if !observe_logind(&handle) {
                observe_clock_jump(&handle);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_wall_clock_jump_past_monotonic_elapsed_as_wake() {
        assert!(!is_wake_gap(
            Some(Duration::from_secs(5)),
            Duration::from_secs(5)
        ));
        assert!(!is_wake_gap(
            Some(Duration::from_secs(20)),
            Duration::from_secs(5)
        ));
        assert!(!is_wake_gap(None, Duration::from_secs(5)));
        assert!(is_wake_gap(
            Some(Duration::from_secs(90)),
            Duration::from_secs(5)
        ));
    }

    #[test]
    fn classifies_logind_prepare_for_sleep_boolean_payloads() {
        assert_eq!(
            parse_prepare_for_sleep_line("   boolean true"),
            Some(PowerEvent::Sleep)
        );
        assert_eq!(
            parse_prepare_for_sleep_line("   boolean false"),
            Some(PowerEvent::Wake)
        );
        assert_eq!(
            parse_prepare_for_sleep_line("signal time=1.0 member=PrepareForSleep"),
            None
        );
    }
}
