"""Lightweight audio beat & tempo analyzer using ffmpeg + scipy (no librosa required)."""
import subprocess
import numpy as np
from scipy.signal import butter, filtfilt, find_peaks


def analyze_beats(audio_path: str, max_sec: float = 240.0):
    """Return estimated BPM and array of beat timestamps (seconds)."""
    sr = 11025
    cmd = [
        "ffmpeg", "-v", "error", "-i", audio_path,
        "-t", str(max_sec), "-ac", "1", "-ar", str(sr),
        "-f", "f32le", "pipe:1"
    ]
    raw = subprocess.check_output(cmd)
    y = np.frombuffer(raw, dtype=np.float32)
    if len(y) < sr * 5:
        return 70.0, np.arange(0.0, max_sec, 60.0 / 70.0)

    # Low-pass / mid-band envelope for piano/ballad onset strength
    hop = 256
    n_frames = len(y) // hop
    frames = y[:n_frames * hop].reshape(n_frames, hop)
    rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-10)
    # Positive onset flux
    flux = np.maximum(0.0, np.diff(rms, prepend=rms[0]))
    # Smooth slightly
    fps = sr / hop
    b, a = butter(2, 4.0 / (fps * 0.5), btype="low")
    env = filtfilt(b, a, flux)
    env = np.maximum(0.0, env)

    # Estimate BPM via autocorrelation in 55..95 BPM (ballad range)
    ac = np.correlate(env - env.mean(), env - env.mean(), mode="full")[len(env)-1:]
    min_lag = int(round(fps * 60.0 / 95.0))
    max_lag = int(round(fps * 60.0 / 55.0))
    if max_lag < len(ac):
        best_lag = min_lag + int(np.argmax(ac[min_lag:max_lag]))
        bpm = 60.0 * fps / best_lag
    else:
        bpm = 70.0

    # Find strong musical phrase beats
    min_dist = int(round(fps * (60.0 / bpm) * 0.75))
    peaks, _ = find_peaks(env, distance=max(1, min_dist), prominence=np.percentile(env, 65) * 0.35)
    beat_times = peaks / fps
    return float(round(bpm, 1)), beat_times


def snap_duration_to_beat(target_sec: float, beat_times: np.ndarray, current_t: float, tol: float = 0.65) -> float:
    """Snap (current_t + target_sec) to the nearest detected beat within +/- tol seconds."""
    if beat_times is None or len(beat_times) == 0:
        return target_sec
    desired_end = current_t + target_sec
    idx = int(np.argmin(np.abs(beat_times - desired_end)))
    if abs(beat_times[idx] - desired_end) <= tol:
        return float(max(2.5, beat_times[idx] - current_t))
    return target_sec
