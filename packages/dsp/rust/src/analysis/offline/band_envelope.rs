//! Five-band visualiser envelope per 50 ms frame (20 Hz), derived directly
//! from [`super::onsets::FrontEnd`]'s 10 ms power spectra.
//!
//! Band boundaries mirror the live Web Audio `AnalyserNode` ranges in the
//! client (`sub`, `low-mid`, `mid`, `high-mid`, `treble`) over `−90..0 dBFS`
//! quantised to `0..255`, so touch devices that keep `<audio>` unrouted for
//! lock-screen playback drive `LavaField` and `MastheadDither` with genuine
//! frequency-band dynamics at zero Web Audio cost.

use std::ops::Range;

/// Five musical bands: sub, low-mid, mid, high-mid, treble.
pub const BAND_ENVELOPE_BANDS: usize = 5;

/// Five 10 ms front-end hops per output frame = 50 ms (20 Hz).
const HOPS_PER_FRAME: u32 = 5;

/// Matches Web Audio `AnalyserNode` `minDecibels = -90`, `maxDecibels = 0`.
const FLOOR_DB: f32 = -90.0;
const DB_RANGE: f32 = 90.0;
const POWER_FLOOR: f32 = 1e-9; // -90 dBFS

/// Frequency edges in Hz: sub (0–172), low-mid (172–517), mid (517–2070),
/// high-mid (2070–6030), treble (6030–20000).
const BAND_EDGES_HZ: [(f64, f64); BAND_ENVELOPE_BANDS] = [
    (0.0, 172.0),
    (172.0, 517.0),
    (517.0, 2_070.0),
    (2_070.0, 6_030.0),
    (6_030.0, 20_000.0),
];

pub struct BandEnvelope {
    ranges: [Range<usize>; BAND_ENVELOPE_BANDS],
    accum: [f64; BAND_ENVELOPE_BANDS],
    hops: u32,
    bytes: Vec<u8>,
}

impl BandEnvelope {
    pub fn new(rate: u32, fft_len: usize) -> Self {
        let bin_count = fft_len / 2 + 1;
        let bin_hz = f64::from(rate) / fft_len as f64;
        let ranges = BAND_EDGES_HZ.map(|(lo, hi)| {
            let from = (lo / bin_hz).floor() as usize;
            let to = (hi / bin_hz).ceil() as usize;
            let start = from.min(bin_count.saturating_sub(1));
            let end = to.max(start + 1).min(bin_count);
            start..end
        });
        Self {
            ranges,
            accum: [0.0; BAND_ENVELOPE_BANDS],
            hops: 0,
            bytes: Vec::new(),
        }
    }

    /// Feeds one 10 ms power spectrum (`|X|² * power_scale`, 0 dBFS = 1.0).
    /// Sums band energy in the power domain before taking `10·log10`, so wide
    /// treble bands (hundreds of FFT bins) and narrow sub bands (a handful of
    /// bins) measure true band energy on the same `−90..0 dBFS` scale.
    pub fn push_power(&mut self, power: &[f32]) {
        for (slot, range) in self.accum.iter_mut().zip(&self.ranges) {
            let slice = &power[range.start..range.end.min(power.len())];
            if slice.is_empty() {
                continue;
            }
            let total: f64 = slice.iter().map(|&p| f64::from(p)).sum();
            // A Hann-windowed sine spreads ~1.5x its peak bin power across
            // adjacent bins; normalise so a 0 dBFS tone reads ~0 dBFS.
            let energy = total / 1.5;
            let db = if energy > f64::from(POWER_FLOOR) {
                10.0 * energy.log10()
            } else {
                f64::from(FLOOR_DB)
            };
            let norm = ((db - f64::from(FLOOR_DB)) / f64::from(DB_RANGE)).clamp(0.0, 1.0);
            *slot += norm;
        }
        self.hops += 1;
        if self.hops == HOPS_PER_FRAME {
            self.flush_frame();
        }
    }

    pub fn finish(&mut self) {
        if self.hops > 0 {
            self.flush_frame();
        }
    }

    /// Packed `[sub, lowMid, mid, highMid, treble]` bytes per 50 ms frame.
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    fn flush_frame(&mut self) {
        let hops = f64::from(self.hops);
        for sum in &mut self.accum {
            let mean = (*sum / hops).clamp(0.0, 1.0);
            self.bytes.push((mean * 255.0).round() as u8);
            *sum = 0.0;
        }
        self.hops = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::offline::onsets::FrontEnd;
    use crate::analysis::offline::test_signals::{RATE, sine};

    fn run(signal: &[f32]) -> Vec<u8> {
        let mut front = FrontEnd::new(RATE, false, true);
        for chunk in signal.chunks(4096) {
            front.push(chunk);
        }
        front.finish();
        front.band_envelope().to_vec()
    }

    #[test]
    fn emits_five_bytes_per_fifty_milliseconds() {
        let bytes = run(&vec![0.0; RATE as usize * 2]);
        assert_eq!(bytes.len() % BAND_ENVELOPE_BANDS, 0);
        // 2 seconds at 20 Hz = 40 frames (200 bytes).
        assert_eq!(bytes.len() / BAND_ENVELOPE_BANDS, 40);
        assert!(bytes.iter().all(|&b| b == 0));
    }

    #[test]
    fn routes_sub_mid_and_treble_sines_into_their_bands() {
        let mid_frame = |signal: &[f32]| -> [u8; 5] {
            let bytes = run(signal);
            let frame = (bytes.len() / BAND_ENVELOPE_BANDS) / 2;
            bytes[frame * 5..(frame + 1) * 5].try_into().unwrap()
        };

        let sub = mid_frame(&sine(80.0, 0.8, 1.0));
        assert!(sub[0] > sub[2] && sub[0] > sub[4], "sub={sub:?}");

        let mid = mid_frame(&sine(1000.0, 0.8, 1.0));
        assert!(mid[2] > mid[0] && mid[2] > mid[4], "mid={mid:?}");

        let treble = mid_frame(&sine(10_000.0, 0.8, 1.0));
        assert!(
            treble[4] > treble[0] && treble[4] > treble[2],
            "treble={treble:?}"
        );
    }
}
