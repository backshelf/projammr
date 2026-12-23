//! Shared centred Hann STFT runner for offline analysers: 10 ms hops, power
//! scaled so a full-scale sine's bin reads 1, and zero-padded leading/trailing
//! tails so hop `t` is centred at sample `t · hop`.

use std::sync::Arc;

use crate::util::fft::{self, Complex, ForwardFft};
use crate::util::window;

/// The analysis frame at `rate`: `base` samples at 48 kHz, scaled and rounded
/// up to the power of two the FFT needs.
pub fn frame_len(rate: u32, base: usize) -> usize {
    (rate as usize * base)
        .div_ceil(48_000)
        .next_power_of_two()
        .max(2)
}

/// 10 ms of samples at `rate`, 480 at 48 kHz.
pub fn hop_len(rate: u32) -> usize {
    ((f64::from(rate) / 100.0).round() as usize).max(1)
}

/// Pull-based centred Hann STFT runner. Callers feed chunks through [`step`]
/// and flush the zero-padded tail through [`finish_step`], reading [`power`]
/// after each hop.
pub struct CenteredStft {
    hop: usize,
    window: Vec<f32>,
    fft: Arc<ForwardFft>,
    frame: Vec<f32>,
    bins: Vec<Complex>,
    scratch: Vec<Complex>,
    power: Vec<f32>,
    /// Scales `|X|²` so a full-scale sine's bin reads 1: a Hann window
    /// gives that bin a magnitude of `n / 4`.
    power_scale: f32,
    /// Mono samples of the frame being filled.
    pending: Vec<f32>,
    fed: u64,
    hops: u64,
}

impl CenteredStft {
    pub fn new(rate: u32, base_frame_len: usize) -> Self {
        let n = frame_len(rate, base_frame_len);
        let fft = fft::forward(n);
        let mut pending = Vec::with_capacity(n);
        pending.resize(n / 2, 0.0);
        Self {
            hop: hop_len(rate),
            window: window::hann(n),
            bins: fft.make_output_vec(),
            scratch: vec![Complex::default(); fft.get_scratch_len()],
            fft,
            frame: vec![0.0; n],
            power: vec![0.0; n / 2 + 1],
            power_scale: 16.0 / (n as f32 * n as f32),
            pending,
            fed: 0,
            hops: 0,
        }
    }

    /// Consumes samples from `rest` until one full frame is ready, computes its
    /// power spectrum, and returns the hop's centre sample index. Returns
    /// `None` once `rest` is exhausted without completing another frame.
    pub fn step(&mut self, rest: &mut &[f32]) -> Option<u64> {
        let n = self.window.len();
        while !rest.is_empty() {
            let take = (n - self.pending.len()).min(rest.len());
            self.pending.extend_from_slice(&rest[..take]);
            *rest = &rest[take..];
            self.fed += take as u64;
            if self.pending.len() == n {
                return Some(self.compute_hop());
            }
        }
        None
    }

    /// Zero-pads `pending` to a full frame and computes the next tail hop whose
    /// centre falls inside the fed stream, returning its centre sample index.
    pub fn finish_step(&mut self) -> Option<u64> {
        if self.hops >= self.fed.div_ceil(self.hop as u64) {
            return None;
        }
        let n = self.window.len();
        self.pending.resize(n, 0.0);
        Some(self.compute_hop())
    }

    /// Power spectrum of the most recently computed hop, scaled so a full-scale
    /// bin-centred sine reads 1.
    pub fn power(&self) -> &[f32] {
        &self.power
    }

    pub fn frame_len(&self) -> usize {
        self.window.len()
    }

    pub fn hop_len(&self) -> usize {
        self.hop
    }

    fn compute_hop(&mut self) -> u64 {
        for ((out, &sample), &w) in self.frame.iter_mut().zip(&self.pending).zip(&self.window) {
            *out = sample * w;
        }
        self.pending.drain(..self.hop.min(self.pending.len()));
        // The buffers are sized for the plan, so this cannot fail.
        let _ = self
            .fft
            .process_with_scratch(&mut self.frame, &mut self.bins, &mut self.scratch);
        for (p, bin) in self.power.iter_mut().zip(&self.bins) {
            *p = (bin.re * bin.re + bin.im * bin.im) * self.power_scale;
        }
        let centre = self.hops * self.hop as u64;
        self.hops += 1;
        centre
    }
}

#[cfg(test)]
mod tests {
    use std::f32::consts::TAU;

    use super::*;

    #[test]
    fn frame_and_hop_lengths_scale_with_sample_rate() {
        assert_eq!((frame_len(48_000, 2048), hop_len(48_000)), (2048, 480));
        assert_eq!((frame_len(44_100, 2048), hop_len(44_100)), (2048, 441));
        assert_eq!((frame_len(96_000, 2048), hop_len(96_000)), (4096, 960));
        assert_eq!((frame_len(22_050, 2048), hop_len(22_050)), (1024, 221));

        assert_eq!(frame_len(48_000, 4096), 4096);
        assert_eq!(frame_len(44_100, 4096), 4096);
        assert_eq!(frame_len(96_000, 4096), 8192);
        assert_eq!(frame_len(22_050, 4096), 2048);
    }

    #[test]
    fn centered_hop_indices_and_tail_flushing_match_stream_length() {
        for &(rate, base, len) in &[
            (48_000u32, 2048usize, 48_000 * 3 + 100),
            (44_100, 2048, 44_100 + 1),
            (96_000, 4096, 96_000 / 2 + 17),
            (48_000, 4096, 1),
        ] {
            let mut stft = CenteredStft::new(rate, base);
            let hop = stft.hop_len() as u64;
            let signal = vec![0.0; len];
            let mut centres = Vec::new();

            for chunk in signal.chunks(137) {
                let mut rest = chunk;
                while let Some(centre) = stft.step(&mut rest) {
                    centres.push(centre);
                }
                assert!(rest.is_empty());
            }
            let streamed = centres.len();
            while let Some(centre) = stft.finish_step() {
                centres.push(centre);
            }
            assert!(stft.finish_step().is_none());

            let expected = (len as u64).div_ceil(hop) as usize;
            assert_eq!(centres.len(), expected, "rate={rate} base={base} len={len}");
            assert!(
                centres.len() > streamed,
                "tail flushing should emit remaining hops"
            );
            for (i, &centre) in centres.iter().enumerate() {
                assert_eq!(centre, i as u64 * hop);
            }
        }
    }

    #[test]
    fn empty_stream_emits_no_hops() {
        let mut stft = CenteredStft::new(48_000, 2048);
        let mut rest: &[f32] = &[];
        assert!(stft.step(&mut rest).is_none());
        assert!(stft.finish_step().is_none());
    }

    #[test]
    fn full_scale_sine_peaks_near_unity_power_at_bin_centre() {
        let rate = 48_000u32;
        let mut stft = CenteredStft::new(rate, 2048);
        let n = stft.frame_len();
        let bin = 42usize;
        let hz = bin as f32 * rate as f32 / n as f32;
        let signal: Vec<f32> = (0..n * 2)
            .map(|i| (TAU * hz * i as f32 / rate as f32).sin())
            .collect();

        let mut peak = 0.0f32;
        let mut rest = signal.as_slice();
        while let Some(centre) = stft.step(&mut rest) {
            if centre >= (n / 2) as u64 {
                peak = peak.max(stft.power()[bin]);
            }
        }
        assert!((peak - 1.0).abs() < 1e-4, "expected ~1.0, got {peak}");
    }

    #[test]
    fn streaming_in_small_chunks_matches_single_chunk_power() {
        let rate = 44_100u32;
        let signal: Vec<f32> = (0..5000)
            .map(|i| (TAU * 440.0 * i as f32 / rate as f32).sin())
            .collect();

        let run = |chunk_size: usize| -> Vec<(u64, Vec<f32>)> {
            let mut stft = CenteredStft::new(rate, 2048);
            let mut out = Vec::new();
            for chunk in signal.chunks(chunk_size) {
                let mut rest = chunk;
                while let Some(centre) = stft.step(&mut rest) {
                    out.push((centre, stft.power().to_vec()));
                }
            }
            while let Some(centre) = stft.finish_step() {
                out.push((centre, stft.power().to_vec()));
            }
            out
        };

        assert_eq!(run(signal.len()), run(17));
    }
}
