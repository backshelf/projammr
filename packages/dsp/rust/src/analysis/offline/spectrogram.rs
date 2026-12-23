//! The spectrogram tile (E5): 160 log-spaced bands (20 Hz – 20 kHz), one
//! column per 50 ms over a 4096-pt Hann STFT at 10 ms hops with +4.0 dB/oct
//! spectral tilt around 1 kHz, peak-weighted hop aggregation
//! (`0.65 * max + 0.35 * mean`), clamped to [−80, 0] dB and quantised to `u8`.

use super::stft::CenteredStft;

pub const SPECTROGRAM_BANDS: usize = 160;
pub const SPECTROGRAM_LOW_HZ: f64 = 20.0;
pub const SPECTROGRAM_HIGH_HZ: f64 = 20_000.0;
pub const SPECTROGRAM_TILT_DB_PER_OCTAVE: f64 = 4.0;
pub const SPECTROGRAM_FLOOR_DB: f64 = -80.0;
pub const SPECTROGRAM_CEIL_DB: f64 = 0.0;

pub struct Spectrogram {
    rate: u32,
    stft: CenteredStft,
    first: [usize; SPECTROGRAM_BANDS],
    last: [usize; SPECTROGRAM_BANDS],
    tilt_gain: [f64; SPECTROGRAM_BANDS],
    sum: [f64; SPECTROGRAM_BANDS],
    max: [f64; SPECTROGRAM_BANDS],
    hops_in_col: u32,
    column: u64,
    bytes: Vec<u8>,
}

impl Spectrogram {
    /// 160 log-spaced bands from 20 Hz to 20 kHz over a 4096-pt Hann STFT.
    pub fn new(rate: u32) -> Self {
        let stft = CenteredStft::new(rate, 4096);
        let n = stft.frame_len();
        let half = n >> 1;

        let ratio =
            (SPECTROGRAM_HIGH_HZ / SPECTROGRAM_LOW_HZ).powf(1.0 / (SPECTROGRAM_BANDS as f64 - 1.0));
        let edge = ratio.sqrt();
        let nyquist = f64::from(rate) / 2.0;

        let mut first = [1usize; SPECTROGRAM_BANDS];
        let mut last = [0usize; SPECTROGRAM_BANDS];
        let mut tilt_gain = [1.0f64; SPECTROGRAM_BANDS];

        for b in 0..SPECTROGRAM_BANDS {
            let fc = SPECTROGRAM_LOW_HZ * ratio.powi(b as i32);
            let low = fc / edge;
            if low > nyquist {
                // Leave last[b] < first[b] so bands past Nyquist read at the floor.
                continue;
            }
            let high = fc * edge;
            let mut k0 = (low * n as f64 / f64::from(rate)).ceil();
            let mut k1 = (high * n as f64 / f64::from(rate)).floor();
            if k1 < k0 {
                let k = (fc * n as f64 / f64::from(rate)).round();
                k0 = k;
                k1 = k;
            }
            let k0 = (k0 as i64).clamp(1, half as i64) as usize;
            let k1 = (k1 as i64).max(k0 as i64).min(half as i64) as usize;
            first[b] = k0;
            last[b] = k1;
            let tilt_db = SPECTROGRAM_TILT_DB_PER_OCTAVE * (fc / 1000.0).log2();
            tilt_gain[b] = 10f64.powf(tilt_db / 10.0);
        }

        Self {
            rate,
            stft,
            first,
            last,
            tilt_gain,
            sum: [0.0; SPECTROGRAM_BANDS],
            max: [0.0; SPECTROGRAM_BANDS],
            hops_in_col: 0,
            column: 0,
            bytes: Vec::new(),
        }
    }

    pub fn push(&mut self, mono: &[f32]) {
        let mut rest = mono;
        while let Some(centre) = self.stft.step(&mut rest) {
            self.analyse_hop(centre);
        }
    }

    pub fn finish(&mut self) {
        while let Some(centre) = self.stft.finish_step() {
            self.analyse_hop(centre);
        }
        self.close();
    }

    /// Column-major: `SPECTROGRAM_BANDS` bytes per 50 ms column, lowest band
    /// first; 0 is −80 dB and below, 255 is 0 dB and above.
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    fn analyse_hop(&mut self, centre: u64) {
        let column = centre * 20 / u64::from(self.rate);
        if column != self.column {
            self.close();
            self.column = column;
        }

        let power = self.stft.power();
        for b in 0..SPECTROGRAM_BANDS {
            let k0 = self.first[b];
            let k1 = self.last[b];
            let tilted = if k1 < k0 {
                0.0
            } else {
                let bin_count = (k1 - k0 + 1) as f64;
                let total: f64 = power[k0..=k1].iter().map(|&p| f64::from(p)).sum();
                (total / bin_count) * self.tilt_gain[b]
            };
            self.sum[b] += tilted;
            if tilted > self.max[b] {
                self.max[b] = tilted;
            }
        }
        self.hops_in_col += 1;
    }

    fn close(&mut self) {
        if self.hops_in_col == 0 {
            return;
        }
        let hops = f64::from(self.hops_in_col);
        let span = SPECTROGRAM_CEIL_DB - SPECTROGRAM_FLOOR_DB;
        for b in 0..SPECTROGRAM_BANDS {
            let mean = self.sum[b] / hops;
            let agg = 0.65 * self.max[b] + 0.35 * mean;
            let db =
                (10.0 * agg.max(1e-12).log10()).clamp(SPECTROGRAM_FLOOR_DB, SPECTROGRAM_CEIL_DB);
            self.bytes
                .push(((db - SPECTROGRAM_FLOOR_DB) / span * 255.0).round() as u8);
            self.sum[b] = 0.0;
            self.max[b] = 0.0;
        }
        self.hops_in_col = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::offline::test_signals::{RATE, noise, sine};

    fn run(signal: &[f32]) -> Spectrogram {
        let mut spec = Spectrogram::new(RATE);
        for chunk in signal.chunks(4096) {
            spec.push(chunk);
        }
        spec.finish();
        spec
    }

    #[test]
    fn emits_160_bands_per_50_ms_column() {
        let spec = run(&vec![0.0; RATE as usize * 3 + 100]);
        assert_eq!(spec.bytes().len() % SPECTROGRAM_BANDS, 0);
        assert_eq!(spec.bytes().len() / SPECTROGRAM_BANDS, 61);
        assert!(spec.bytes().iter().all(|&b| b == 0));
    }

    #[test]
    fn white_noise_follows_the_configured_spectral_tilt() {
        let spec = run(&noise(2.0, 0.2, 42));
        let cols = spec.bytes().len() / SPECTROGRAM_BANDS;
        let ratio =
            (SPECTROGRAM_HIGH_HZ / SPECTROGRAM_LOW_HZ).powf(1.0 / (SPECTROGRAM_BANDS as f64 - 1.0));
        let db_of = |byte: u8| {
            SPECTROGRAM_FLOOR_DB
                + (f64::from(byte) / 255.0) * (SPECTROGRAM_CEIL_DB - SPECTROGRAM_FLOOR_DB)
        };

        let mut n = 0.0;
        let (mut sx, mut sy, mut sxy, mut sxx) = (0.0, 0.0, 0.0, 0.0);
        for b in 0..SPECTROGRAM_BANDS {
            let hz = SPECTROGRAM_LOW_HZ * ratio.powi(b as i32);
            if !(100.0..=10_000.0).contains(&hz) {
                continue;
            }
            let mean_db: f64 = (4..cols - 4)
                .map(|c| db_of(spec.bytes()[c * SPECTROGRAM_BANDS + b]))
                .sum::<f64>()
                / (cols - 8) as f64;
            let x = hz.log2();
            n += 1.0;
            sx += x;
            sy += mean_db;
            sxy += x * mean_db;
            sxx += x * x;
        }
        let slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
        assert!(
            (slope - SPECTROGRAM_TILT_DB_PER_OCTAVE).abs() <= 0.5,
            "slope={slope}"
        );
    }

    #[test]
    fn peak_weighted_hops_preserve_short_transients() {
        let mut signal = vec![0.0; RATE as usize];
        // A 10 ms 2 kHz burst inside the column at 0.50 s
        let burst_start = RATE as usize / 2;
        let burst_len = RATE as usize / 100;
        let burst = sine(2000.0, 0.8, 0.01);
        signal[burst_start..burst_start + burst_len].copy_from_slice(&burst[..burst_len]);

        let spec = run(&signal);
        let col_idx = 10; // 0.50 s at 50 ms/col
        let col = &spec.bytes()[col_idx * SPECTROGRAM_BANDS..(col_idx + 1) * SPECTROGRAM_BANDS];
        let peak = *col.iter().max().unwrap();
        assert!(peak >= 190, "transient peak washed out: {peak}");
    }
}
