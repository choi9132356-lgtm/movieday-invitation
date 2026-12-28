
"""Beat tracking: spectral-flux onset envelope + tempo (comb autocorr) + Ellis dynamic-programming beat tracker."""
import subprocess
import numpy as np
from scipy.signal import find_peaks


def load_mono(path: str, sr: int = 22050, max_sec: float = None) -> np.ndarray:
    cmd = ["ffmpeg", "-v", "error", "-i", path]
    if max_sec:
        cmd += ["-t", str(max_sec)]
    cmd += ["-ac", "1", "-ar", str(sr), "-f", "f32le", "pipe:1"]
    return np.frombuffer(subprocess.check_output(cmd), np.float32).astype(np.float64)


def onset_envelope(y: np.ndarray, sr: int, n: int = 2048, hop: int = 256):
    win = np.hanning(n)
    nfr = 1 + (len(y) - n) // hop
    idx = np.arange(n)[None, :] + hop * np.arange(nfr)[:, None]
    S = np.abs(np.fft.rfft(y[idx] * win, axis=1))
    L = np.log1p(100.0 * S)
    d = np.maximum(0.0, np.diff(L, axis=0)).sum(axis=1)
    d = np.concatenate([[0.0], d])
    # local mean subtraction
    k = 32
    d = d - np.convolve(d, np.ones(k) / k, mode="same")
    d = np.maximum(d, 0.0)
    if d.max() > 0:
        d = d / d.max()
    return d, sr / float(hop)


def estimate_tempo(env: np.ndarray, fps: float, bpm_min: float = 60.0, bpm_max: float = 190.0) -> float:
    e = env - env.mean()
    ac = np.correlate(e, e, mode="full")[len(e) - 1:]
    ac = ac / max(ac[0], 1e-12)

    def aci(l):
        i = int(np.floor(l)); f = l - i
        if i + 1 >= len(ac):
            return 0.0
        return ac[i] * (1 - f) + ac[i + 1] * f

    best = (-1e9, 120.0)
    for bpm10 in range(int(bpm_min * 10), int(bpm_max * 10) + 1, 2):
        bpm = bpm10 / 10.0
        lag = fps * 60.0 / bpm
        sc = aci(lag) + 0.5 * aci(2 * lag)
        if 4 * lag < len(ac) - 2:
            sc += 0.25 * aci(4 * lag)
        # mild prior around 120
        sc *= np.exp(-0.5 * (np.log2(bpm / 120.0) / 0.9) ** 2)
        if sc > best[0]:
            best = (sc, bpm)
    return float(best[1])


def track_beats(env: np.ndarray, fps: float, bpm: float, tightness: float = 100.0) -> np.ndarray:
    period = fps * 60.0 / bpm
    local = np.convolve(env, np.hanning(int(round(period)) | 1), mode="same")
    n = len(env)
    cumscore = np.zeros(n)
    backlink = np.full(n, -1, dtype=int)
    txwt = -tightness * (np.log(np.arange(1, int(round(2 * period)) + 1) / period) ** 2)
    lo, hi = int(round(period / 2)), int(round(2 * period))
    txwt = -tightness * (np.log(np.arange(lo, hi + 1) / period) ** 2)
    for i in range(n):
        best_score, best_j = -1e18, -1
        for k, w in enumerate(txwt):
            j = i - (lo + k)
            if j < 0:
                break
            s = cumscore[j] + w
            if s > best_score:
                best_score, best_j = s, j
        cumscore[i] = local[i] + (best_score if best_j >= 0 else 0.0)
        backlink[i] = best_j
    # start backtrace from strong end
    tail = cumscore[int(n * 0.5):]
    thr = 0.5 * tail.max()
    ends = np.where(cumscore >= thr)[0]
    i = int(ends[-1]) if len(ends) else int(np.argmax(cumscore))
    beats = []
    while i >= 0:
        beats.append(i)
        i = backlink[i]
    beats = np.array(beats[::-1])
    return beats / fps


def analyze(path: str, bpm_hint: float = None):
    y = load_mono(path)
    sr = 22050
    env, fps = onset_envelope(y, sr)
    bpm = float(bpm_hint) if bpm_hint else estimate_tempo(env, fps)
    beats = track_beats(env, fps, bpm)
    if len(beats) > 4:
        ibi = np.diff(beats)
        bpm_refined = 60.0 / float(np.median(ibi))
    else:
        bpm_refined = bpm
    return {"bpm": round(bpm_refined, 2), "beats": beats, "duration": len(y) / sr, "env": env, "fps": fps}


def beat_strength_at(info, t):
    i = int(round(t * info["fps"]))
    env = info["env"]
    return float(env[max(0, i - 2): i + 3].max()) if i < len(env) else 0.0
