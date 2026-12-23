//! Forward and inverse real FFTs of a power-of-two length, planned once per
//! size for the whole module and shared by every object that transforms at
//! that size.
//!
//! An iterative radix-2 transform rather than `rustfft`: every size this crate
//! transforms at is a power of two, and `rustfft`'s planner compiles an
//! algorithm for every length (prime-size butterflies, Bluestein's method)
//! into the module, which was the larger part of its size. The conventions
//! match `realfft`'s: the forward transform returns `len / 2 + 1` bins,
//! unnormalised, and the inverse returns `len` times the signal.

use std::cell::RefCell;
use std::sync::Arc;

/// A complex number, as the transforms read and write their bins.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Complex {
    pub re: f32,
    pub im: f32,
}

impl Complex {
    pub const fn new(re: f32, im: f32) -> Self {
        Self { re, im }
    }

    #[inline]
    pub fn from_polar(magnitude: f32, phase: f32) -> Self {
        let (sin, cos) = phase.sin_cos();
        Self::new(magnitude * cos, magnitude * sin)
    }

    #[inline]
    pub fn norm(self) -> f32 {
        (self.re * self.re + self.im * self.im).sqrt()
    }

    /// Magnitude and phase in (−π, π].
    #[inline]
    pub fn to_polar(self) -> (f32, f32) {
        (self.norm(), self.im.atan2(self.re))
    }
}

/// A buffer whose length does not match the plan it was handed to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LengthMismatch;

/// The tables one real-FFT size's forward and inverse transforms share.
///
/// For `len >= 4`, the real transform packs `len` real samples into `len / 2`
/// complex values, runs a half-size complex FFT, and unpacks via one linear
/// butterfly pass — halving both butterfly work and scratch memory.
struct Tables {
    len: usize,
    /// Bit-reversal permutation for the `half = len / 2` complex transform.
    reversed: Vec<u32>,
    /// `cos(2πk / half)` and `sin(2πk / half)` for `k < half / 2`.
    half_cos: Vec<f32>,
    half_sin: Vec<f32>,
    /// `cos(2πk / len)` and `sin(2πk / len)` for `k < len / 2` (pack/unpack twiddles).
    full_cos: Vec<f32>,
    full_sin: Vec<f32>,
}

impl Tables {
    fn new(len: usize) -> Self {
        assert!(
            len >= 2 && len.is_power_of_two(),
            "an FFT length is a power of two of at least 2, not {len}"
        );
        let half = len / 2;
        let bits = half.trailing_zeros();
        let reversed = if half <= 1 {
            vec![0]
        } else {
            (0..half as u32)
                .map(|i| i.reverse_bits() >> (u32::BITS - bits))
                .collect()
        };
        let half_angle = |k: usize| std::f64::consts::TAU * k as f64 / half as f64;
        let full_angle = |k: usize| std::f64::consts::TAU * k as f64 / len as f64;
        Self {
            len,
            reversed,
            half_cos: (0..half / 2).map(|k| half_angle(k).cos() as f32).collect(),
            half_sin: (0..half / 2).map(|k| half_angle(k).sin() as f32).collect(),
            full_cos: (0..half).map(|k| full_angle(k).cos() as f32).collect(),
            full_sin: (0..half).map(|k| full_angle(k).sin() as f32).collect(),
        }
    }

    /// Transforms `buffer` of length `len / 2` in place: `Σ x[n]·e^(sign·2πikn/half)`.
    fn transform_half(&self, buffer: &mut [Complex], sign: f32) {
        let half_len = self.len / 2;
        for (i, &j) in self.reversed.iter().enumerate() {
            let j = j as usize;
            if i < j {
                buffer.swap(i, j);
            }
        }
        let cos_table = &self.half_cos;
        let sin_table = &self.half_sin;
        let mut size = 2;
        while size <= half_len {
            let step = size / 2;
            let stride = half_len / size;
            for block in buffer.chunks_exact_mut(size) {
                let (low, high) = block.split_at_mut(step);
                for (k, (a, b)) in low.iter_mut().zip(high.iter_mut()).enumerate() {
                    let idx = k * stride;
                    let cos = cos_table[idx];
                    let sin = sign * sin_table[idx];
                    let t_re = cos * b.re - sin * b.im;
                    let t_im = cos * b.im + sin * b.re;
                    *b = Complex::new(a.re - t_re, a.im - t_im);
                    *a = Complex::new(a.re + t_re, a.im + t_im);
                }
            }
            size *= 2;
        }
    }
}

/// The forward (real to complex) transform of one length.
pub struct ForwardFft(Arc<Tables>);

impl ForwardFft {
    /// Complex bins of `scratch` the transform works in.
    pub fn get_scratch_len(&self) -> usize {
        self.0.len / 2
    }

    pub fn make_output_vec(&self) -> Vec<Complex> {
        vec![Complex::default(); self.0.len / 2 + 1]
    }

    /// Transforms `input` (`len` samples) into `output` (`len / 2 + 1` bins),
    /// working in `scratch`; allocates nothing.
    pub fn process_with_scratch(
        &self,
        input: &mut [f32],
        output: &mut [Complex],
        scratch: &mut [Complex],
    ) -> Result<(), LengthMismatch> {
        let len = self.0.len;
        let half = len / 2;
        if input.len() != len || output.len() != half + 1 || scratch.len() < half {
            return Err(LengthMismatch);
        }
        if len == 2 {
            output[0] = Complex::new(input[0] + input[1], 0.0);
            output[1] = Complex::new(input[0] - input[1], 0.0);
            return Ok(());
        }
        let work = &mut scratch[..half];
        for (bin, pair) in work.iter_mut().zip(input.chunks_exact(2)) {
            *bin = Complex::new(pair[0], pair[1]);
        }
        self.0.transform_half(work, -1.0);

        let z0 = work[0];
        output[0] = Complex::new(z0.re + z0.im, 0.0);
        output[half] = Complex::new(z0.re - z0.im, 0.0);

        let quarter = half / 2;
        let cos_table = &self.0.full_cos;
        let sin_table = &self.0.full_sin;
        for k in 1..quarter {
            let z1 = work[k];
            let z2 = work[half - k];
            let even_re = 0.5 * (z1.re + z2.re);
            let even_im = 0.5 * (z1.im - z2.im);
            let odd_re = 0.5 * (z1.im + z2.im);
            let odd_im = 0.5 * (z2.re - z1.re);
            let tw_re = cos_table[k];
            let tw_im = -sin_table[k];
            let t_re = tw_re * odd_re - tw_im * odd_im;
            let t_im = tw_re * odd_im + tw_im * odd_re;
            output[k] = Complex::new(even_re + t_re, even_im + t_im);
            output[half - k] = Complex::new(even_re - t_re, -(even_im - t_im));
        }
        if quarter > 0 {
            let zq = work[quarter];
            output[quarter] = Complex::new(zq.re, -zq.im);
        }
        Ok(())
    }

    pub fn process(&self, input: &mut [f32], output: &mut [Complex]) -> Result<(), LengthMismatch> {
        let mut scratch = vec![Complex::default(); self.get_scratch_len()];
        self.process_with_scratch(input, output, &mut scratch)
    }
}

/// The inverse (complex to real) transform of one length.
pub struct InverseFft(Arc<Tables>);

impl InverseFft {
    /// Complex bins of `scratch` the transform works in.
    pub fn get_scratch_len(&self) -> usize {
        self.0.len / 2
    }

    pub fn make_output_vec(&self) -> Vec<f32> {
        vec![0.0; self.0.len]
    }

    /// Transforms `input` (`len / 2 + 1` bins, the spectrum of a real signal)
    /// into `output` (`len` samples, `len` times that signal), working in
    /// `scratch`; allocates nothing.
    pub fn process_with_scratch(
        &self,
        input: &mut [Complex],
        output: &mut [f32],
        scratch: &mut [Complex],
    ) -> Result<(), LengthMismatch> {
        let len = self.0.len;
        let half = len / 2;
        if input.len() != half + 1 || output.len() != len || scratch.len() < half {
            return Err(LengthMismatch);
        }
        if len == 2 {
            output[0] = input[0].re + input[1].re;
            output[1] = input[0].re - input[1].re;
            return Ok(());
        }
        let work = &mut scratch[..half];
        work[0] = Complex::new(input[0].re + input[half].re, input[0].re - input[half].re);

        let cos_table = &self.0.full_cos;
        let sin_table = &self.0.full_sin;
        for k in 1..half {
            let a = input[k];
            let b_raw = input[half - k];
            let b_re = b_raw.re;
            let b_im = -b_raw.im;
            let sum_re = a.re + b_re;
            let sum_im = a.im + b_im;
            let diff_re = a.re - b_re;
            let diff_im = a.im - b_im;
            let tw_re = cos_table[k];
            let tw_im = sin_table[k];
            let odd_re = tw_re * diff_re - tw_im * diff_im;
            let odd_im = tw_re * diff_im + tw_im * diff_re;
            work[k] = Complex::new(sum_re - odd_im, sum_im + odd_re);
        }
        self.0.transform_half(work, 1.0);
        for (pair, bin) in output.chunks_exact_mut(2).zip(work.iter()) {
            pair[0] = bin.re;
            pair[1] = bin.im;
        }
        Ok(())
    }

    pub fn process(&self, input: &mut [Complex], output: &mut [f32]) -> Result<(), LengthMismatch> {
        let mut scratch = vec![Complex::default(); self.get_scratch_len()];
        self.process_with_scratch(input, output, &mut scratch)
    }
}

/// Largest transform length retained in the thread-local `PLANS` cache.
/// Longer one-off transforms (such as aligning long mixes) allocate fresh
/// twiddle tables that are dropped when the caller finishes.
const MAX_CACHED_LEN: usize = 65_536;

thread_local! {
    // A handful of sizes at most, so a list is the per-size cache.
    static PLANS: RefCell<Vec<(Arc<ForwardFft>, Arc<InverseFft>)>> = const { RefCell::new(Vec::new()) };
}

fn make_plans(len: usize) -> (Arc<ForwardFft>, Arc<InverseFft>) {
    let tables = Arc::new(Tables::new(len));
    (
        Arc::new(ForwardFft(tables.clone())),
        Arc::new(InverseFft(tables)),
    )
}

fn plans(len: usize) -> (Arc<ForwardFft>, Arc<InverseFft>) {
    if len > MAX_CACHED_LEN {
        return make_plans(len);
    }
    PLANS.with_borrow_mut(|plans| {
        if let Some(found) = plans.iter().find(|(forward, _)| forward.0.len == len) {
            return found.clone();
        }
        let made = make_plans(len);
        plans.push(made.clone());
        made
    })
}

/// The forward transform of `len` samples, a power of two. The output has
/// `len / 2 + 1` bins and is not normalised.
pub fn forward(len: usize) -> Arc<ForwardFft> {
    plans(len).0
}

/// The inverse transform of `len` samples, a power of two. Its output is
/// `len` times the signal a forward transform started from.
pub fn inverse(len: usize) -> Arc<InverseFft> {
    plans(len).1
}

/// Both directions at one size, for an object that analyses and resynthesises.
#[derive(Clone)]
pub struct FftPair {
    pub forward: Arc<ForwardFft>,
    pub inverse: Arc<InverseFft>,
}

impl FftPair {
    pub fn new(len: usize) -> Self {
        let (forward, inverse) = plans(len);
        Self { forward, inverse }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_size_shares_one_plan() {
        assert!(Arc::ptr_eq(&forward(256), &forward(256)));
        assert!(Arc::ptr_eq(&inverse(256), &inverse(256)));
        assert!(!Arc::ptr_eq(&forward(256), &forward(512)));
    }

    #[test]
    fn oversized_plans_are_not_retained_in_cache() {
        let len = MAX_CACHED_LEN * 2;
        assert!(!Arc::ptr_eq(&forward(len), &forward(len)));
        assert!(!Arc::ptr_eq(&inverse(len), &inverse(len)));
    }

    #[test]
    fn forward_then_inverse_restores_the_signal() {
        let len = 1024;
        let pair = FftPair::new(len);
        let signal: Vec<f32> = (0..len)
            .map(|i| ((i * 7919) % 97) as f32 / 97.0 - 0.5)
            .collect();

        let mut input = signal.clone();
        let mut spectrum = pair.forward.make_output_vec();
        pair.forward.process(&mut input, &mut spectrum).unwrap();
        let mut output = pair.inverse.make_output_vec();
        pair.inverse.process(&mut spectrum, &mut output).unwrap();

        for (restored, original) in output.iter().zip(&signal) {
            assert!((restored / len as f32 - original).abs() < 1e-5);
        }
    }

    #[test]
    fn a_sine_on_a_bin_centre_lands_in_that_bin() {
        let len = 512;
        let bin = 37;
        let plan = forward(len);
        let mut input: Vec<f32> = (0..len)
            .map(|i| (2.0 * std::f32::consts::PI * bin as f32 * i as f32 / len as f32).sin())
            .collect();
        let mut spectrum = plan.make_output_vec();
        plan.process(&mut input, &mut spectrum).unwrap();

        let loudest = (0..spectrum.len())
            .max_by(|&a, &b| spectrum[a].norm().total_cmp(&spectrum[b].norm()))
            .unwrap();
        assert_eq!(loudest, bin);
        // A unit sine's bin holds half the frame's length in magnitude.
        assert!((spectrum[bin].norm() - len as f32 / 2.0).abs() < 1e-2);
    }

    #[test]
    fn every_bin_matches_the_textbook_sum() {
        let len = 64;
        let signal: Vec<f32> = (0..len)
            .map(|i| ((i * 31) % 17) as f32 / 17.0 - 0.4)
            .collect();
        let mut input = signal.clone();
        let plan = forward(len);
        let mut spectrum = plan.make_output_vec();
        plan.process(&mut input, &mut spectrum).unwrap();

        for (k, bin) in spectrum.iter().enumerate() {
            let (mut re, mut im) = (0.0f64, 0.0f64);
            for (n, &x) in signal.iter().enumerate() {
                let angle = -std::f64::consts::TAU * k as f64 * n as f64 / len as f64;
                re += f64::from(x) * angle.cos();
                im += f64::from(x) * angle.sin();
            }
            assert!((f64::from(bin.re) - re).abs() < 1e-4, "bin {k} re");
            assert!((f64::from(bin.im) - im).abs() < 1e-4, "bin {k} im");
        }
    }

    #[test]
    fn a_length_mismatch_is_an_error() {
        let plan = forward(16);
        let mut short = vec![0.0; 8];
        let mut spectrum = plan.make_output_vec();
        assert_eq!(plan.process(&mut short, &mut spectrum), Err(LengthMismatch));
    }
}
