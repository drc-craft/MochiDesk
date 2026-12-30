use super::*;

/// 合成带脉冲衰减的 80Hz 周期节拍流
fn synth_beat_stream(sr: f32, duration_secs: f32, bpm: f32) -> Vec<f32> {
    let total = (sr * duration_secs) as usize;
    let period = 60.0 / bpm;
    let mut out = vec![0.0f32; total];
    let mut t_beat = 0.05f32;
    while t_beat < duration_secs {
        let start = (t_beat * sr) as usize;
        let len = (0.09 * sr) as usize;
        for i in 0..len {
            if start + i >= total {
                break;
            }
            let dt = i as f32 / sr;
            let env = (-dt / 0.018).exp();
            out[start + i] += 0.65 * env * (std::f32::consts::TAU * 82.0 * dt).sin();
        }
        t_beat += period;
    }
    out
}

#[test]
fn fold_comfort_bpm_keeps_range() {
    assert!((fold_comfort_bpm(220.0) - 110.0).abs() < 0.01);
    assert!((fold_comfort_bpm(120.0) - 120.0).abs() < 0.01);
    assert!((fold_comfort_bpm(55.0) - 110.0).abs() < 0.01);
    assert!((fold_comfort_bpm(300.0) - 150.0).abs() < 0.01);
}

#[test]
fn tracks_120_bpm_groove() {
    let sr = 48_000.0;
    let samples = synth_beat_stream(sr, 6.0, 120.0);
    let mut analyzer = BeatAnalyzer::new(sr);
    let chunk = 480;
    let t0 = Instant::now();

    for (idx, frame) in samples.chunks(chunk).enumerate() {
        let now = t0 + Duration::from_millis((idx * 10) as u64);
        analyzer.process_mono_chunk(frame, now, 110.0, "auto");
        let _ = analyzer.take_snapshot(true, true);
    }
    let final_snap = analyzer.take_snapshot(true, true);
    assert!(
        (final_snap.bpm - 120.0).abs() <= 5.0,
        "期望 BPM ≈ 120, 实际: {}",
        final_snap.bpm
    );
    assert!(
        final_snap.groove_confidence > 0.25,
        "期望稳定节拍具有较高律动置信度, 实际: {}",
        final_snap.groove_confidence
    );
}

#[test]
fn folds_220_bpm_double_time_to_110_bpm() {
    let sr = 48_000.0;
    let samples = synth_beat_stream(sr, 6.0, 220.0);
    let mut analyzer = BeatAnalyzer::new(sr);
    let chunk = 480;
    let t0 = Instant::now();

    for (idx, frame) in samples.chunks(chunk).enumerate() {
        let now = t0 + Duration::from_millis((idx * 10) as u64);
        analyzer.process_mono_chunk(frame, now, 100.0, "auto");
        let _ = analyzer.take_snapshot(true, true);
    }
    let snap = analyzer.take_snapshot(true, true);
    assert!(
        snap.bpm >= COMFORT_BPM_MIN && snap.bpm <= COMFORT_BPM_MAX,
        "BPM 必须折叠在舒适区间 [76, 164], 实际: {}",
        snap.bpm
    );
    assert!(
        (snap.bpm - 110.0).abs() <= 7.0,
        "220 BPM 应自动二分频锁在 ~110 BPM, 实际: {}",
        snap.bpm
    );
}
