//! 纯算法实时音乐律动 DSP 分析模块（零 Windows COM / WASAPI / Tauri 依赖）。
//!
//! 职责：
//! - 多频段二阶 IIR 双二阶滤波器（低频底鼓 / 中频瞬态 / 高频能量）
//! - 3.5 秒 ODF 自相关梳状滤波周期估计 + 120 BPM 瑞利先验倍频折叠至 [76, 164] BPM
//! - 律动置信度 `grooveConfidence` 与打击乐占比 `percussiveRatio`，平滑驱动 `chill`/`rock` 双档听歌视频与变速

use serde::Serialize;
use std::collections::VecDeque;
use std::time::{Duration, Instant};

// 双档曲风强回差迟滞与最小驻留锁
const ROCK_UPGRADE_DURATION: Duration = Duration::from_millis(2500);
const CHILL_DOWNGRADE_DURATION: Duration = Duration::from_millis(4000);
const TIER_MIN_HOLD_DURATION: Duration = Duration::from_secs(12);

// 近 3.5 秒 ODF 瞬态包络缓冲（50Hz × 175 点 = 3.5s），用于自相关梳状滤波周期估计
const ODF_SAMPLE_HZ: f32 = 50.0;
const ODF_BUF_LEN: usize = 175;

// 瑞利分布倍频折叠区间与中心 BPM
pub const COMFORT_BPM_MIN: f32 = 76.0;
pub const COMFORT_BPM_MAX: f32 = 164.0;
const RAYLEIGH_CENTER_BPM: f32 = 120.0;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AudioBeatPayload {
    pub is_playing: bool,
    pub raw_active: bool,
    pub rms_energy: f32,
    pub high_energy: f32,
    pub beat_density_bpm: f32,
    pub bpm: f32,
    pub intensity_tier: String, // "chill" | "rock"
    pub groove_confidence: f32,
    pub percussive_ratio: f32,
}

impl AudioBeatPayload {
    pub fn silent() -> Self {
        Self {
            is_playing: false,
            raw_active: false,
            rms_energy: 0.0,
            high_energy: 0.0,
            beat_density_bpm: 0.0,
            bpm: 0.0,
            intensity_tier: "chill".to_string(),
            groove_confidence: 0.0,
            percussive_ratio: 0.0,
        }
    }
}

/// 轻量二阶 IIR 双二阶滤波器（Direct Form II Transposed）
#[derive(Clone, Copy)]
pub struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    pub fn bandpass(sample_rate: f32, fc: f32, q: f32) -> Self {
        let sr = sample_rate.max(8000.0);
        let w0 = std::f32::consts::TAU * (fc / sr).clamp(0.001, 0.45);
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let cos_w0 = w0.cos();
        let a0 = 1.0 + alpha;
        Self {
            b0: alpha / a0,
            b1: 0.0,
            b2: -alpha / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn highpass(sample_rate: f32, fc: f32, q: f32) -> Self {
        let sr = sample_rate.max(8000.0);
        let w0 = std::f32::consts::TAU * (fc / sr).clamp(0.001, 0.45);
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let cos_w0 = w0.cos();
        let a0 = 1.0 + alpha;
        let b0 = (1.0 + cos_w0) * 0.5;
        let b1 = -(1.0 + cos_w0);
        let b2 = (1.0 + cos_w0) * 0.5;
        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    pub fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}

/// 瑞利分布周期权重：峰值在 RAYLEIGH_CENTER_BPM (~120 BPM)，抑制过快倍频与过慢半频。
#[inline]
pub fn rayleigh_bpm_weight(bpm: f32) -> f32 {
    if !bpm.is_finite() || bpm <= 10.0 {
        return 0.0;
    }
    let tau = 60.0 / bpm;
    let sigma = 60.0 / RAYLEIGH_CENTER_BPM;
    let ratio = tau / sigma;
    (ratio * (-0.5 * (ratio * ratio - 1.0)).exp()).clamp(0.0, 1.0)
}

/// 将任意 BPM 候选值经倍频折叠归一化至舒适律动区间 [76, 164] BPM。
pub fn fold_comfort_bpm(raw: f32) -> f32 {
    if !raw.is_finite() || raw <= 10.0 {
        return 0.0;
    }
    let mut bpm = raw;
    while bpm > COMFORT_BPM_MAX {
        bpm *= 0.5;
    }
    while bpm < COMFORT_BPM_MIN {
        bpm *= 2.0;
    }
    bpm.clamp(COMFORT_BPM_MIN, COMFORT_BPM_MAX)
}

/// 实时音乐律动与双档曲风分析器
pub struct BeatAnalyzer {
    low_filter: Biquad,
    mid_filter: Biquad,
    high_filter: Biquad,

    low_avg: f32,
    mid_avg: f32,
    prev_low_rms: f32,
    prev_mid_rms: f32,

    rms_energy: f32,
    high_energy: f32,

    last_kick: Instant,
    last_mid: Instant,
    last_odf_push: Instant,
    last_bpm_estimate: Instant,
    cached_tactus: (f32, f32),

    odf_ring: VecDeque<f32>,
    low_odf_ring: VecDeque<f32>,
    kick_times: VecDeque<Instant>,
    percussive_hits: VecDeque<(Instant, f32)>,

    percussive_ratio: f32,
    groove_confidence: f32,

    is_rock: bool,
    last_tier_switch_at: Instant,
    rock_streak_since: Option<Instant>,
    chill_streak_since: Option<Instant>,
    smooth_bpm: f32,
}

impl BeatAnalyzer {
    pub fn new(sample_rate: f32) -> Self {
        let now = Instant::now();
        Self {
            low_filter: Biquad::bandpass(sample_rate, 82.0, 0.78),
            mid_filter: Biquad::bandpass(sample_rate, 670.0, 0.42),
            high_filter: Biquad::highpass(sample_rate, 3500.0, 0.707),

            low_avg: 0.0,
            mid_avg: 0.0,
            prev_low_rms: 0.0,
            prev_mid_rms: 0.0,

            rms_energy: 0.0,
            high_energy: 0.0,

            last_kick: now - Duration::from_secs(2),
            last_mid: now - Duration::from_secs(2),
            last_odf_push: now,
            last_bpm_estimate: now,
            cached_tactus: (0.0, 0.0),

            odf_ring: VecDeque::with_capacity(ODF_BUF_LEN),
            low_odf_ring: VecDeque::with_capacity(ODF_BUF_LEN),
            kick_times: VecDeque::with_capacity(32),
            percussive_hits: VecDeque::with_capacity(64),

            percussive_ratio: 0.0,
            groove_confidence: 0.0,

            is_rock: false,
            last_tier_switch_at: now - TIER_MIN_HOLD_DURATION,
            rock_streak_since: None,
            chill_streak_since: None,
            smooth_bpm: 0.0,
        }
    }

    pub fn reset(&mut self) {
        let now = Instant::now();
        self.low_filter.reset();
        self.mid_filter.reset();
        self.high_filter.reset();
        self.low_avg = 0.0;
        self.mid_avg = 0.0;
        self.prev_low_rms = 0.0;
        self.prev_mid_rms = 0.0;
        self.rms_energy = 0.0;
        self.high_energy = 0.0;
        self.last_kick = now - Duration::from_secs(2);
        self.last_mid = now - Duration::from_secs(2);
        self.last_odf_push = now;
        self.last_bpm_estimate = now;
        self.cached_tactus = (0.0, 0.0);
        self.odf_ring.clear();
        self.low_odf_ring.clear();
        self.kick_times.clear();
        self.percussive_hits.clear();
        self.percussive_ratio = 0.0;
        self.groove_confidence = 0.0;
        self.is_rock = false;
        self.last_tier_switch_at = now - TIER_MIN_HOLD_DURATION;
        self.rock_streak_since = None;
        self.chill_streak_since = None;
        self.smooth_bpm = 0.0;
    }

    /// 计算归一化自相关在指定 lag 处的得分（[-1, 1]）。
    fn autocorr_at(ring: &VecDeque<f32>, mean: f32, lag: usize) -> f32 {
        let n = ring.len();
        if lag == 0 || lag >= n {
            return 0.0;
        }
        let count = n - lag;
        let mut num = 0.0f32;
        let mut denom = 0.0f32;
        for i in 0..count {
            let a = ring[i] - mean;
            let b = ring[i + lag] - mean;
            num += a * b;
            denom += a * a;
        }
        if denom > 1e-6 {
            (num / denom).clamp(-1.0, 1.0)
        } else {
            0.0
        }
    }

    /// 3.5 秒 ODF 自相关梳状滤波 + 120 BPM 瑞利先验倍频折叠至 [76, 164] BPM。
    fn estimate_tactus_bpm(&self) -> (f32, f32) {
        let n = self.odf_ring.len();
        let mut comb_bpm = 0.0f32;
        let mut raw_peak_ac = 0.0f32;

        if n >= 75 {
            let mean: f32 = self.odf_ring.iter().copied().sum::<f32>() / n as f32;
            let low_mean: f32 = if self.low_odf_ring.len() == n {
                self.low_odf_ring.iter().copied().sum::<f32>() / n as f32
            } else {
                0.0
            };

            let min_lag = (ODF_SAMPLE_HZ * 60.0 / COMFORT_BPM_MAX).floor() as usize;
            let max_lag = ((ODF_SAMPLE_HZ * 60.0 / COMFORT_BPM_MIN).ceil() as usize).min(n / 2);

            let mut best_weighted = 0.0f32;
            let mut best_lag = 0usize;

            for lag in min_lag..=max_lag {
                let bpm = 60.0 * ODF_SAMPLE_HZ / lag as f32;
                let r1 = Self::autocorr_at(&self.odf_ring, mean, lag).max(0.0);
                let r2 = if lag * 2 < n {
                    Self::autocorr_at(&self.odf_ring, mean, lag * 2).max(0.0)
                } else {
                    r1
                };
                let r3 = if lag * 3 < n {
                    Self::autocorr_at(&self.odf_ring, mean, lag * 3).max(0.0)
                } else {
                    r2
                };
                let low_r1 = if self.low_odf_ring.len() == n {
                    Self::autocorr_at(&self.low_odf_ring, low_mean, lag).max(0.0)
                } else {
                    0.0
                };

                let comb_score = r1 * 0.48 + r2 * 0.24 + r3 * 0.10 + low_r1 * 0.18;
                let weighted = comb_score * (0.45 + 0.55 * rayleigh_bpm_weight(bpm));
                if weighted > best_weighted {
                    best_weighted = weighted;
                    raw_peak_ac = comb_score;
                    best_lag = lag;
                }
            }

            if best_lag > 0 && raw_peak_ac > 0.14 {
                let mut refined_lag = best_lag as f32;
                if best_lag > min_lag && best_lag < max_lag {
                    let s_l = Self::autocorr_at(&self.odf_ring, mean, best_lag - 1).max(0.0);
                    let s_c = Self::autocorr_at(&self.odf_ring, mean, best_lag).max(0.0);
                    let s_r = Self::autocorr_at(&self.odf_ring, mean, best_lag + 1).max(0.0);
                    let denom = s_l - 2.0 * s_c + s_r;
                    if denom.abs() > 1e-5 {
                        let shift = (0.5 * (s_l - s_r) / denom).clamp(-0.5, 0.5);
                        refined_lag += shift;
                    }
                }
                comb_bpm = fold_comfort_bpm(60.0 * ODF_SAMPLE_HZ / refined_lag);
            }
        }

        let mut ioi_bpm = 0.0f32;
        if self.kick_times.len() >= 3 {
            let mut intervals_ms: Vec<f32> = Vec::with_capacity(self.kick_times.len());
            for pair in self.kick_times.iter().zip(self.kick_times.iter().skip(1)) {
                let dt_ms = pair.1.duration_since(*pair.0).as_secs_f32() * 1000.0;
                if (180.0..=1500.0).contains(&dt_ms) {
                    intervals_ms.push(dt_ms);
                }
            }
            if intervals_ms.len() >= 2 {
                intervals_ms.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let med_ms = intervals_ms[intervals_ms.len() / 2];
                ioi_bpm = fold_comfort_bpm(60_000.0 / med_ms);
            }
        }

        let final_bpm = if comb_bpm > 0.0 && ioi_bpm > 0.0 {
            let mut aligned_ioi = ioi_bpm;
            if aligned_ioi > comb_bpm * 1.55 {
                aligned_ioi *= 0.5;
            } else if comb_bpm > aligned_ioi * 1.55 {
                aligned_ioi *= 2.0;
            }
            fold_comfort_bpm(comb_bpm * 0.72 + aligned_ioi * 0.28)
        } else if comb_bpm > 0.0 {
            comb_bpm
        } else if ioi_bpm > 0.0 {
            ioi_bpm
        } else {
            self.smooth_bpm
        };

        (final_bpm, raw_peak_ac.clamp(0.0, 1.0))
    }

    pub fn decay(&mut self, now: Instant) {
        let kick_cutoff = Duration::from_secs(5);
        while let Some(&t) = self.kick_times.front() {
            if now.duration_since(t) > kick_cutoff {
                self.kick_times.pop_front();
            } else {
                break;
            }
        }
        let perc_cutoff = Duration::from_secs(4);
        while let Some(&(t, _)) = self.percussive_hits.front() {
            if now.duration_since(t) > perc_cutoff {
                self.percussive_hits.pop_front();
            } else {
                break;
            }
        }

        let hit_count = self.percussive_hits.len() as f32;
        let avg_crest = if hit_count > 0.0 {
            self.percussive_hits.iter().map(|(_, c)| *c).sum::<f32>() / hit_count
        } else {
            0.0
        };
        let density_norm = (hit_count / 6.0).clamp(0.0, 1.0);
        let crest_norm = ((avg_crest - 1.55) / 2.2).clamp(0.0, 1.0);
        let target_perc = density_norm * 0.65 + crest_norm * 0.35;
        self.percussive_ratio = self.percussive_ratio * 0.88 + target_perc * 0.12;
    }
}

mod processing;
#[cfg(test)]
mod tests;
