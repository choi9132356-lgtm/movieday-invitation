"""Beat-synced timeline planner (v2 pacing).

Builds a frame-exact plan so that every transition's MID-POINT lands on a musical beat
(preferably a bar downbeat), photo shots last ~4-5 s, and the video ends exactly when the
music edit ends.
"""
import numpy as np

from .beats import analyze

FPS_DEFAULT = 30


def enumerate_shots(cfg: dict) -> list:
    """Return ordered shot descriptors [(chapter, kind, ref)] matching what sections.py renders."""
    ch = cfg["chapters"]
    shots = [("ch1", "opening", None)]
    for idx, item in enumerate(ch["cinema_1"]):
        if idx == 2:
            shots.append(("ch2", "marryme", "cinema_1"))
        shots.append(("ch2", "photo", f"cinema_1[{idx}]"))
    for i, item in enumerate(ch["polaroids"]):
        if i == 2:
            shots.append(("ch3", "wash", None))
        shots.append(("ch3", "polaroid", f"polaroids[{i}]"))
    for j, scr in enumerate(ch["gallery_1"]):
        shots.append(("ch4", "gallery", f"gallery_1[{j}]"))
    shots.append(("ch5", "hands", None))
    for idx, item in enumerate(ch["cinema_2"]):
        if idx == 2:
            shots.append(("ch6", "marryme", "cinema_2"))
        shots.append(("ch6", "photo", f"cinema_2[{idx}]"))
    for j, scr in enumerate(ch["gallery_2"]):
        shots.append(("ch7", "gallery", f"gallery_2[{j}]"))
    shots.append(("ch8", "moon", None))
    shots.append(("ch8", "sky", None))
    return shots


def _downbeat_phase(beats: np.ndarray, info: dict, meter: int = 4) -> int:
    env, fps = info["env"], info["fps"]
    best, best_s = 0, -1.0
    for ph in range(meter):
        s = 0.0
        for b in beats[ph::meter]:
            i = int(round(b * fps))
            s += float(env[max(0, i - 2): i + 3].max()) if i < len(env) else 0.0
        if s > best_s:
            best, best_s = ph, s
    return best


def plan_timeline(cfg: dict, fps: int = FPS_DEFAULT) -> dict:
    pacing = cfg.get("pacing", {})
    music = cfg["music_path"]
    info = analyze(music, bpm_hint=pacing.get("bpm_hint"))
    beats = np.asarray(info["beats"], dtype=float)
    bpm = info["bpm"]
    beat_len = 60.0 / bpm
    meter = int(pacing.get("meter", 4))
    phase = _downbeat_phase(beats, info, meter)

    # music end: explicit, else where the track falls silent / file end
    music_end = float(pacing.get("music_end") or info["duration"])
    end_frame = int(round(music_end * fps))

    shots = enumerate_shots(cfg)
    n = len(shots)
    weights = []
    for chp, kind, ref in shots:
        if kind in ("photo", "polaroid", "gallery"):
            weights.append(float(pacing.get("photo_weight", 1.0)))
        else:
            weights.append(float(pacing.get("card_weights", {}).get(kind, 1.6)))
    weights = np.array(weights)

    # Candidate cut points: bar downbeats (fallback: every beat). Boundaries are chosen by
    # dynamic programming so each shot length stays close to its target beat count.
    downbeats = beats[phase::meter]
    grid = beats if pacing.get("cut_grid", "downbeat") == "beat" else downbeats
    cands = [float(c) for c in (grid if len(grid) >= n + 2 else beats) if c > 0.2]
    beat_targets = pacing.get("beat_targets", {})
    defaults = {"photo": 8, "polaroid": 8, "gallery": 8, "opening": 16, "marryme": 8,
                "wash": 8, "hands": 16, "moon": 16, "sky": 24}
    targets = []
    for chp, kind, ref in shots:
        tb = float(beat_targets.get(kind, defaults.get(kind, 8)))
        targets.append(tb * beat_len)
    # scale targets so they sum to the music length
    scale = (music_end - 0.0) / sum(targets)
    targets = [t * scale for t in targets]

    m = len(cands)
    INF = float("inf")
    # dp[k][j]: min cost of placing boundary k (after shot k-1) at candidate j
    dp = [[INF] * m for _ in range(n)]
    bk = [[-1] * m for _ in range(n)]
    for j in range(m):
        L = cands[j] - 0.0
        dp[1][j] = ((L - targets[0]) / beat_len) ** 2
    min_sep = float(pacing.get("min_shot_sec", 2.4))
    for k in range(2, n):
        for j in range(m):
            best, arg = INF, -1
            for i in range(j):
                if dp[k - 1][i] == INF:
                    continue
                L = cands[j] - cands[i]
                if L < min_sep:
                    continue
                c = dp[k - 1][i] + ((L - targets[k - 1]) / beat_len) ** 2
                if c < best:
                    best, arg = c, i
            dp[k][j] = best
            bk[k][j] = arg
    best, arg = INF, -1
    for i in range(m):
        if dp[n - 1][i] == INF:
            continue
        L = music_end - cands[i]
        if L < min_sep:
            continue
        c = dp[n - 1][i] + ((L - targets[n - 1]) / beat_len) ** 2
        if c < best:
            best, arg = c, i
    if arg < 0:
        raise RuntimeError("Could not place beat-synced cuts; check music length vs shot count")
    idx_chain = [arg]
    for k in range(n - 1, 1, -1):
        idx_chain.append(bk[k][idx_chain[-1]])
    idx_chain = idx_chain[::-1]
    bounds = [0.0] + [cands[i] for i in idx_chain] + [music_end]

    # convert boundaries (transition mid-points) to frames
    bf = [int(round(b * fps)) for b in bounds]
    bf[0] = 0
    bf[-1] = end_frame
    xf = int(round(float(pacing.get("xfade_sec", 0.65)) * fps))

    # per-shot clip frames: slot + xf/2 at each internal side
    half_a = xf // 2
    half_b = xf - half_a
    clip_frames = []
    for k in range(n):
        f = bf[k + 1] - bf[k]
        if k > 0:
            f += half_a
        if k < n - 1:
            f += half_b
        clip_frames.append(int(f))

    # group by chapter
    plan = {}
    chapters = []
    for (chp, kind, ref), fr, k in zip(shots, clip_frames, range(n)):
        if chp not in plan:
            plan[chp] = {"frames": [], "shots": []}
            chapters.append(chp)
        plan[chp]["frames"].append(fr)
        plan[chp]["shots"].append({"kind": kind, "ref": ref, "start": bf[k] / fps, "end": bf[k + 1] / fps})

    # chapter file frames and assembly offsets
    chapter_frames = {}
    for chp in chapters:
        fr = plan[chp]["frames"]
        chapter_frames[chp] = int(sum(fr) - xf * (len(fr) - 1))

    # time-scale for text reveals on cards
    time_scale = {}
    for chp, base in (("ch1", 14.0), ("ch5", 14.0)):
        d = chapter_frames[chp] / fps
        time_scale[chp] = round(min(1.0, max(0.6, d / base)), 3)
    # ch8: moon+sky
    d8 = chapter_frames["ch8"] / fps
    time_scale["ch8"] = round(min(1.0, max(0.6, d8 / 30.6)), 3)

    return {
        "bpm": bpm,
        "beat_len": beat_len,
        "downbeat_phase": phase,
        "beats": beats.tolist(),
        "xfade_frames": xf,
        "end_frame": end_frame,
        "boundaries": [b / fps for b in bf],
        "boundary_beats": bounds,
        "plan": plan,
        "chapters": chapters,
        "chapter_frames": chapter_frames,
        "time_scale": time_scale,
        "shots": [
            {"chapter": s[0], "kind": s[1], "ref": s[2], "start": bf[k] / fps, "end": bf[k + 1] / fps,
             "len": (bf[k + 1] - bf[k]) / fps}
            for k, s in enumerate(shots)
        ],
    }
