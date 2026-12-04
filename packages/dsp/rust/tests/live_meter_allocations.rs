//! Live loudness + spectrum metering allocates once when the session is
//! configured and never while quanta stream through it.

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

use projammr_dsp::{
    analysis_free, analysis_new, analysis_push, analysis_spectrum_layout, analysis_take_loudness,
    analysis_take_spectrum,
};

const FLAG_SPECTRUM: u32 = 1 << 2;
const FLAG_LIVE: u32 = 1 << 3;

struct Counting;

static ALLOCATIONS: AtomicUsize = AtomicUsize::new(0);

// SAFETY: every call forwards to the system allocator unchanged.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.fetch_add(1, Ordering::SeqCst);
        // SAFETY: the caller upholds `alloc`'s contract, passed on as is.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: the caller upholds `dealloc`'s contract, passed on as is.
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        ALLOCATIONS.fetch_add(1, Ordering::SeqCst);
        // SAFETY: the caller upholds `realloc`'s contract, passed on as is.
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static GLOBAL: Counting = Counting;

#[test]
fn live_metering_never_allocates_during_streaming() {
    let rate = 48_000;
    let quantum: Vec<f32> = (0..128)
        .flat_map(|i| {
            let v = (i as f32 * 0.05).sin() * 0.4;
            [v, -v]
        })
        .collect();

    let handle = analysis_new(rate, 2, FLAG_SPECTRUM | FLAG_LIVE);
    assert_ne!(handle, 0);
    assert_eq!(
        analysis_spectrum_layout(handle, 96, 20.0, 20_000.0, 8192, 4.5, -120.0),
        0
    );

    let before = ALLOCATIONS.load(Ordering::SeqCst);
    let mut loudness_hops = 0;
    let mut spectrum_hops = 0;
    for _ in 0..200 {
        // SAFETY: `quantum` holds 128 stereo frames (256 f32s).
        assert_eq!(unsafe { analysis_push(handle, quantum.as_ptr(), 128) }, 0);
        if !analysis_take_loudness(handle).is_null() {
            loudness_hops += 1;
        }
        if !analysis_take_spectrum(handle).is_null() {
            spectrum_hops += 1;
        }
    }
    let allocated = ALLOCATIONS.load(Ordering::SeqCst) - before;
    assert_eq!(analysis_free(handle), 0);
    assert!(loudness_hops > 0);
    assert!(spectrum_hops > 0);
    assert_eq!(allocated, 0, "live metering allocated {allocated} times");
}
