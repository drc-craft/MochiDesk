use super::*;

impl BeatAnalyzer {
    /// 喂入一段单声道音频块，更新频谱通量、3.5s 梳状自相关 BPM 与 `chill`/`rock` 曲风换挡。
    pub fn process_mono_chunk(
        &mut self,
        samples: &[f32],
        now: Instant,
        bpm_threshold: f32,
        music_mode: &str,
    ) -> f32 {
        if samples.is_empty() {
            return 0.0;
        }

        let mut sum_sq = 0.0f32;
        let mut low_sq = 0.0f32;
        let mut mid_sq = 0.0f32;
        let mut high_sq = 0.0f32;
        let mut wide_peak = 0.0f32;

        for &x in samples {
            let ax = x.abs();
            if ax > wide_peak {
                wide_peak = ax;
            }
            sum_sq += x * x;

            let lo = self.low_filter.process(x);
            low_sq += lo * lo;

            let mi = self.mid_filter.process(x);
            mid_sq += mi * mi;

            let hi = self.high_filter.process(x);
            high_sq += hi * hi;
        }

        let inv_n = 1.0 / samples.len() as f32;
        let rms = (sum_sq * inv_n).sqrt();
        let low_rms = (low_sq * inv_n).sqrt();
        let mid_rms = (mid_sq * inv_n).sqrt();
        let high_rms = (high_sq * inv_n).sqrt();
        let wide_crest = wide_peak / rms.max(1e-6);

        let low_flux = (low_rms - self.prev_low_rms).max(0.0);
        let mid_flux = (mid_rms - self.prev_mid_rms).max(0.0);
        self.prev_low_rms = low_rms;
        self.prev_mid_rms = mid_rms;

        let target_rms = (rms * 5.2).sqrt().clamp(0.0, 1.0);
        let target_high = (high_rms * 8.0).sqrt().clamp(0.0, 1.0);
        let bass_norm = (low_rms * 6.5).sqrt().clamp(0.0, 1.0);
        self.rms_energy = self.rms_energy * 0.55 + target_rms * 0.45;
        self.high_energy = self.high_energy * 0.50 + target_high * 0.50;

        if now.duration_since(self.last_odf_push) >= Duration::from_millis(20) {
            self.last_odf_push = now;
            let low_odf = low_flux * 5.0 + (low_rms - self.low_avg).max(0.0) * 3.0;
            let mid_odf = mid_flux * 2.5 + (mid_rms - self.mid_avg).max(0.0) * 1.4;
            let combined_odf = low_odf * 0.72 + mid_odf * 0.28;

            if self.odf_ring.len() >= ODF_BUF_LEN {
                self.odf_ring.pop_front();
            }
            self.odf_ring.push_back(combined_odf);

            if self.low_odf_ring.len() >= ODF_BUF_LEN {
                self.low_odf_ring.pop_front();
            }
            self.low_odf_ring.push_back(low_odf);
        }

        let kick_hit = (low_rms > (self.low_avg * 1.42).max(0.012)
            || low_flux > (self.low_avg * 0.55).max(0.008))
            && wide_crest >= 1.65
            && now.duration_since(self.last_kick) >= Duration::from_millis(180);
        if kick_hit {
            self.last_kick = now;
            self.kick_times.push_back(now);
            self.percussive_hits.push_back((now, wide_crest));
        }
        self.low_avg = self.low_avg * 0.94 + low_rms * 0.06;

        let mid_hit = mid_flux > (self.mid_avg * 0.72).max(0.010)
            && mid_rms > (self.mid_avg * 1.40).max(0.014)
            && wide_crest >= 2.60
            && now.duration_since(self.last_mid) >= Duration::from_millis(165);
        if mid_hit {
            self.last_mid = now;
            self.percussive_hits.push_back((now, wide_crest));
        }
        self.mid_avg = self.mid_avg * 0.93 + mid_rms * 0.07;

        self.decay(now);

        if now.duration_since(self.last_bpm_estimate) >= Duration::from_millis(100) {
            self.last_bpm_estimate = now;
            self.cached_tactus = self.estimate_tactus_bpm();
        }
        let (est_bpm, conf) = self.cached_tactus;
        self.groove_confidence = self.groove_confidence * 0.86 + conf * 0.14;
        if est_bpm > 0.0 {
            if self.smooth_bpm <= 1.0 {
                self.smooth_bpm = est_bpm;
            } else {
                let alpha = if (est_bpm - self.smooth_bpm).abs() > 28.0 {
                    0.30
                } else {
                    0.12
                };
                self.smooth_bpm = self.smooth_bpm * (1.0 - alpha) + est_bpm * alpha;
            }
            self.smooth_bpm = self.smooth_bpm.clamp(COMFORT_BPM_MIN, COMFORT_BPM_MAX);
        }

        if music_mode == "chill_only" {
            self.is_rock = false;
            self.rock_streak_since = None;
            self.chill_streak_since = None;
        } else {
            let can_switch =
                now.duration_since(self.last_tier_switch_at) >= TIER_MIN_HOLD_DURATION;
            let drive = self.rms_energy * 0.36 + self.high_energy * 0.30 + bass_norm * 0.34;
            let t = bpm_threshold.clamp(85.0, COMFORT_BPM_MAX);
            let high_thresh = t.min(COMFORT_BPM_MAX);
            let low_thresh = (t - 15.0).max(COMFORT_BPM_MIN);

            let is_high_frame = self.smooth_bpm >= high_thresh
                && drive >= 0.28
                && self.percussive_ratio >= 0.32
                && self.groove_confidence >= 0.24;
            let is_low_frame = self.smooth_bpm < low_thresh
                || drive < 0.20
                || self.percussive_ratio < 0.18
                || self.groove_confidence < 0.15;

            if !self.is_rock {
                if is_high_frame && can_switch {
                    let since = *self.rock_streak_since.get_or_insert(now);
                    if now.duration_since(since) >= ROCK_UPGRADE_DURATION {
                        self.is_rock = true;
                        self.last_tier_switch_at = now;
                        self.chill_streak_since = None;
                        self.rock_streak_since = None;
                    }
                } else {
                    self.rock_streak_since = None;
                }
            } else if is_low_frame && can_switch {
                let since = *self.chill_streak_since.get_or_insert(now);
                if now.duration_since(since) >= CHILL_DOWNGRADE_DURATION {
                    self.is_rock = false;
                    self.last_tier_switch_at = now;
                    self.rock_streak_since = None;
                    self.chill_streak_since = None;
                }
            } else {
                self.chill_streak_since = None;
            }
        }

        rms
    }

    pub fn take_snapshot(&mut self, is_playing: bool, raw_active: bool) -> AudioBeatPayload {
        let bpm = if self.smooth_bpm >= 1.0 {
            self.smooth_bpm.clamp(COMFORT_BPM_MIN, COMFORT_BPM_MAX)
        } else {
            0.0
        };

        AudioBeatPayload {
            is_playing,
            raw_active,
            rms_energy: self.rms_energy,
            high_energy: self.high_energy,
            beat_density_bpm: bpm,
            bpm,
            intensity_tier: if self.is_rock {
                "rock".to_string()
            } else {
                "chill".to_string()
            },
            groove_confidence: self.groove_confidence.clamp(0.0, 1.0),
            percussive_ratio: self.percussive_ratio.clamp(0.0, 1.0),
        }
    }
}
