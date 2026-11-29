//! Linux wake observation: detects system resume from suspend by noticing when wall-clock time jumps ahead of
//! monotonic time (`CLOCK_MONOTONIC` stops advancing during suspend on Linux).

use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use tauri::{AppHandle, Manager};

use crate::core::Core;

const POLL_EVERY: Duration = Duration::from_secs(5);
/// Minimum jump between wall clock and monotonic clock that indicates a system suspend/resume rather than NTP drift.
const WAKE_GAP: Duration = Duration::from_secs(30);

fn is_wake_gap(wall_delta: Option<Duration>, mono_delta: Duration) -> bool {
    let Some(wall) = wall_delta else {
        return false;
    };
    wall.saturating_sub(mono_delta) >= WAKE_GAP
}

pub fn observe(app: &AppHandle) {
    let handle = app.clone();
    let _ = thread::Builder::new()
        .name("dit-wake".to_string())
        .spawn(move || {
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
                    && let Some(core) = handle.try_state::<Arc<Core>>()
                {
                    core.wake();
                }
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
}
