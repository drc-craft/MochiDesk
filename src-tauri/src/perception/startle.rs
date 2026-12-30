//! Milliseconds from a monotonic clock. No samples or device identifiers are retained.
#[derive(Default)]
pub(super) struct Startle {
    quiet_since: Option<u64>,
    onset: Option<u64>,
    floor: f32,
    pending: Option<u64>,
    ready: u64,
    last: Option<u64>,
}

impl Startle {
    pub(super) fn tracking(&self) -> bool {
        self.onset.is_some() || self.pending.is_some()
    }
    pub(super) fn sample(&mut self, ms: u64, rms: f32, blocked: bool) -> bool {
        let gap = self
            .last
            .replace(ms)
            .is_some_and(|prev| ms.saturating_sub(prev) > 500);
        if blocked || gap || !rms.is_finite() {
            self.quiet_since = None;
            self.pending = None;
            self.onset = None;
            self.floor = 0.;
            return false;
        }
        if rms <= 0.012 {
            self.floor += (rms - self.floor) * 0.08;
            self.onset = None;
            self.quiet_since.get_or_insert(ms);
        } else {
            if self
                .quiet_since
                .take()
                .is_some_and(|start| ms - start >= 3000)
            {
                self.onset = Some(ms);
            }
            if self.onset.is_some_and(|at| ms - at > 64) {
                self.onset = None;
            }
            if ms >= self.ready
                && self.onset.is_some_and(|at| ms - at <= 64)
                && rms >= 0.22
                && rms >= self.floor * 6.
            {
                self.onset = None;
                self.pending = Some(ms);
            }
        }
        // Confirm a short impulse rather than the beginning of sustained playback.
        if let Some(at) = self.pending {
            if ms - at > 350 {
                self.pending = None;
            } else if self.quiet_since.is_some_and(|since| ms - since >= 80) {
                self.pending = None;
                self.ready = ms + 300_000;
                return true;
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quiet(s: &mut Startle, from: u64, to: u64) {
        for ms in (from..=to).step_by(100) {
            assert!(!s.sample(ms, 0.001, false));
        }
    }

    #[test]
    fn eight_ms_attack_and_sustained_music() {
        for sustained in [true, false] {
            let mut s = Startle::default();
            let mut hits = 0;
            for ms in (0..4500).step_by(8) {
                let level = match ms {
                    0..3000 => 0.,
                    3000..3048 => 0.02 + (ms - 3000) as f32 / 240.,
                    3048..3080 => 0.33,
                    _ if sustained => 0.3,
                    _ => 0.,
                };
                hits += s.sample(ms, level, false) as usize;
            }
            assert_eq!(hits, usize::from(!sustained));
        }
    }

    #[test]
    fn isolated_pulse_after_quiet() {
        let mut s = Startle::default();
        quiet(&mut s, 0, 2900);
        assert!(!s.sample(3000, 0.22, false));
        assert!(!s.sample(3100, 0., false));
        assert!(s.sample(3200, 0., false));
    }

    #[test]
    fn sustained_music_and_blocked_sources_never_startle() {
        let mut s = Startle::default();
        quiet(&mut s, 0, 3000);
        for ms in (3100..4000).step_by(100) {
            assert!(!s.sample(ms, 0.35, false));
        }
        quiet(&mut s, 4000, 7500);
        assert!(!s.sample(7600, 0.5, true));
        quiet(&mut s, 7700, 8000);
        assert!(!s.sample(8100, 0.6, false));
        quiet(&mut s, 8200, 8500);
    }

    #[test]
    fn hard_cooldown_survives_capture_reset() {
        let mut s = Startle::default();
        for (offset, expected) in [(0, true), (5000, false), (305000, true)] {
            s.sample(offset, 0., true);
            quiet(&mut s, offset + 100, offset + 3100);
            assert!(!s.sample(offset + 3200, 0.3, false));
            assert!(!s.sample(offset + 3300, 0., false));
            assert_eq!(s.sample(offset + 3400, 0., false), expected);
        }
    }
}
