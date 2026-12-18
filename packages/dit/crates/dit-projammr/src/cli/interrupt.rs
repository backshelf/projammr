//! Ctrl-C during `dit backfill`: the run pauses after the step it is in, and its state file keeps its place, instead of
//! the process ending in the middle of a push.

use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use crate::daemon::backfill::BackfillControl;

/// Set by the signal/console handler, read by [`watch`].
static INTERRUPTED: AtomicBool = AtomicBool::new(false);

/// How often [`watch`] looks for an interrupt.
const POLL: Duration = Duration::from_millis(50);

#[cfg(windows)]
unsafe extern "system" fn console_handler(ctrl_type: u32) -> windows_sys::core::BOOL {
    use windows_sys::Win32::System::Console::{CTRL_BREAK_EVENT, CTRL_C_EVENT};

    if matches!(ctrl_type, CTRL_C_EVENT | CTRL_BREAK_EVENT) {
        INTERRUPTED.store(true, Ordering::SeqCst);
        1
    } else {
        0
    }
}

/// While it lives, Ctrl-C is noted for [`watch`] and does not end the process. Dropping it restores
/// the previous signal disposition instead of clobbering a host handler.
pub struct Catching {
    #[cfg(unix)]
    previous: libc::sighandler_t,
}

impl Catching {
    pub fn start() -> Self {
        INTERRUPTED.store(false, Ordering::SeqCst);
        #[cfg(unix)]
        {
            extern "C" fn note(_: libc::c_int) {
                INTERRUPTED.store(true, Ordering::SeqCst);
            }
            // SAFETY: `note` only stores to an atomic, which a signal handler may do.
            let previous =
                unsafe { libc::signal(libc::SIGINT, note as *const () as libc::sighandler_t) };
            Catching { previous }
        }
        #[cfg(windows)]
        {
            // SAFETY: `console_handler` only writes an atomic bool and returns a Win32 BOOL.
            unsafe {
                windows_sys::Win32::System::Console::SetConsoleCtrlHandler(
                    Some(console_handler),
                    1,
                );
            }
            Catching {}
        }
    }
}

impl Drop for Catching {
    fn drop(&mut self) {
        #[cfg(unix)]
        // SAFETY: restoring the prior disposition saved by `Catching::start`.
        unsafe {
            libc::signal(libc::SIGINT, self.previous);
        }
        #[cfg(windows)]
        // SAFETY: unregisters the handler installed by `Catching::start`.
        unsafe {
            windows_sys::Win32::System::Console::SetConsoleCtrlHandler(Some(console_handler), 0);
        }
    }
}

/// Pauses `control` when Ctrl-C is noted, until `finished` is set.
pub fn watch(control: &dyn BackfillControl, finished: &AtomicBool) {
    while !finished.load(Ordering::SeqCst) {
        if INTERRUPTED.swap(false, Ordering::SeqCst) {
            control.pause();
        }
        thread::sleep(POLL);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::sync::atomic::AtomicUsize;

    use crate::daemon::backfill::{BackfillError, Event, Plan, RunStatus, Summary};

    use super::*;

    /// Serializes tests that touch the process-global `INTERRUPTED` flag.
    static TEST_LOCK: Mutex<()> = Mutex::new(());

    #[derive(Default)]
    struct Counting(AtomicUsize);

    impl BackfillControl for Counting {
        fn start(&self, _: Plan, _: &mut dyn FnMut(Event)) -> Result<Summary, BackfillError> {
            unreachable!()
        }
        fn status(&self) -> Result<Option<RunStatus>, BackfillError> {
            Ok(None)
        }
        fn pause(&self) {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }

    #[test]
    fn a_noted_interrupt_pauses_the_run_once_and_the_watcher_ends_when_finished() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let control = Counting::default();
        let finished = AtomicBool::new(false);
        INTERRUPTED.store(true, Ordering::SeqCst);

        thread::scope(|scope| {
            scope.spawn(|| watch(&control, &finished));
            while control.0.load(Ordering::SeqCst) == 0 {
                thread::sleep(Duration::from_millis(10));
            }
            finished.store(true, Ordering::SeqCst);
        });

        assert_eq!(control.0.load(Ordering::SeqCst), 1);
        assert!(!INTERRUPTED.load(Ordering::SeqCst));
    }

    #[cfg(windows)]
    #[test]
    fn windows_console_handler_catches_ctrl_c_and_ctrl_break_only() {
        use windows_sys::Win32::System::Console::{
            CTRL_BREAK_EVENT, CTRL_C_EVENT, CTRL_CLOSE_EVENT,
        };

        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let _catching = Catching::start();
        assert!(!INTERRUPTED.load(Ordering::SeqCst));

        // SAFETY: invoking the Win32 handler routine directly with documented event constants.
        assert_eq!(unsafe { console_handler(CTRL_CLOSE_EVENT) }, 0);
        assert!(!INTERRUPTED.load(Ordering::SeqCst));

        assert_eq!(unsafe { console_handler(CTRL_C_EVENT) }, 1);
        assert!(INTERRUPTED.swap(false, Ordering::SeqCst));

        assert_eq!(unsafe { console_handler(CTRL_BREAK_EVENT) }, 1);
        assert!(INTERRUPTED.swap(false, Ordering::SeqCst));
    }
}
