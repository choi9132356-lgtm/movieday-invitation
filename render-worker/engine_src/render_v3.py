#!/usr/bin/env python3
"""
CapCut-faithful dynamic 9-section wedding video renderer (v3).
Usage:
  /workspace/wedding_engine/pyvenv/bin/python /workspace/wedding_engine/render_v3.py \
      --config /workspace/wedding_engine/config_v3.json \
      --output /workspace/wedding_engine/out_sample/sample_v3.mp4
"""
import argparse
import concurrent.futures
import json
import os
import subprocess
import time
import numpy as np

from engine.beats import analyze
from engine.sections_v3 import (
    render_v3_ch1_chalkboard,
    render_v3_photos_section,
    render_v3_polaroids,
    render_v3_interior_gallery,
    render_v3_ch5_chalkboard2,
    render_v3_ch8_chalkboard3,
    render_v3_ch9_ending,
)
from render import assemble_frames, build_contact_sheet, ffprobe_frames


def plan_v3_beats(cfg: dict, fps: int = 30):
    """Build a frame-exact beat-synced timeline across all 9 CapCut-faithful dynamic chapters."""
    info = analyze(cfg["music_path"], bpm_hint=cfg.get("pacing", {}).get("bpm_hint"))
    beats = np.asarray(info["beats"], dtype=float)
    bpm = info["bpm"]
    beat_len = 60.0 / bpm
    xf = int(round(float(cfg.get("pacing", {}).get("xfade_sec", 0.60)) * fps))

    # Exact shot list matching each chapter renderer in sections_v3.py:
    # (chapter_id, target_beats, label)
    ch = cfg["chapters"]
    shots = [
        ("ch1", 6, "chalk1_ribbon"),
        ("ch1", 6, "chalk1_bride"),
        ("ch1", 6, "chalk1_groom"),
    ]
    for i, _ in enumerate(ch["photos_1"]):
        if i == 2:
            shots.append(("ch2", 5, "marryme_rose"))
        shots.append(("ch2", 8, f"photos1_{i}"))
    for i, _ in enumerate(ch["polaroids"]):
        if i == 2:
            shots.append(("ch3", 4, "wash_aqua"))
        shots.append(("ch3", 7, f"polaroid_{i}"))
    shots.append(("ch3", 4, "wash_peach"))

    shots.append(("ch4", 4, "title_marryme_1"))
    for i, _ in enumerate(ch["interior_1"]):
        shots.append(("ch4", 8, f"interior1_{i}"))

    shots += [
        ("ch5", 6, "chalk2_streetlamp"),
        ("ch5", 6, "chalk2_hands"),
        ("ch5", 6, "chalk2_hearts"),
    ]
    for i, _ in enumerate(ch["photos_2"]):
        if i == 2:
            shots.append(("ch6", 5, "marryme_gold"))
        shots.append(("ch6", 8, f"photos2_{i}"))

    shots.append(("ch7", 4, "title_marryme_2"))
    for i, _ in enumerate(ch["interior_2"]):
        shots.append(("ch7", 8, f"interior2_{i}"))

    shots += [
        ("ch8", 6, "starry_quote"),
        ("ch8", 7, "chalk3_hug"),
        ("ch8", 6, "chalk3_wreath"),
        ("ch8", 7, "chalk3_moon"),
        ("ch9", 18, "ending_sky"),
    ]

    # Snap each cumulative beat boundary to nearest real detected beat
    cum_beats = 0
    bounds = [0.0]
    for _, tb, _ in shots:
        cum_beats += tb
        target_t = cum_beats * beat_len
        idx = int(np.argmin(np.abs(beats - target_t)))
        t_snap = float(beats[idx]) if abs(beats[idx] - target_t) < 0.8 else target_t
        if t_snap <= bounds[-1] + 1.8:
            t_snap = bounds[-1] + max(2.2, tb * beat_len)
        bounds.append(min(info["duration"] - 0.5, t_snap))

    bf = [int(round(t * fps)) for t in bounds]
    bf[0] = 0
    end_frame = bf[-1]

    half_a = xf // 2
    half_b = xf - half_a
    plan = {}
    chapters = []
    shot_rows = []
    for k, (chp, tb, label) in enumerate(shots):
        f = bf[k + 1] - bf[k]
        if k > 0:
            f += half_a
        if k < len(shots) - 1:
            f += half_b
        if chp not in plan:
            plan[chp] = []
            chapters.append(chp)
        plan[chp].append(int(f))
        shot_rows.append({
            "chapter": chp, "label": label,
            "start": round(bf[k] / fps, 3), "end": round(bf[k + 1] / fps, 3),
            "len": round((bf[k + 1] - bf[k]) / fps, 3)
        })

    return {
        "bpm": bpm, "xfade_frames": xf, "end_frame": end_frame,
        "chapters": chapters, "plan": plan, "shots": shot_rows,
        "boundaries": [b / fps for b in bf]
    }


def _run_v3_chapter(task):
    idx, kind, cfg, frames_list, xf, out_path, fps = task
    t0 = time.time()
    ch = cfg["chapters"]
    if kind == "ch1":
        render_v3_ch1_chalkboard(cfg, frames_list, xf, out_path, fps=fps)
    elif kind == "ch2":
        render_v3_photos_section(cfg, ch["photos_1"], "rose", frames_list, xf, out_path, fps=fps)
    elif kind == "ch3":
        render_v3_polaroids(cfg, ch["polaroids"], frames_list, xf, out_path, fps=fps)
    elif kind == "ch4":
        render_v3_interior_gallery(cfg, ch["interior_1"], frames_list, xf, out_path, fps=fps)
    elif kind == "ch5":
        render_v3_ch5_chalkboard2(cfg, frames_list, xf, out_path, fps=fps)
    elif kind == "ch6":
        render_v3_photos_section(cfg, ch["photos_2"], "gold", frames_list, xf, out_path, fps=fps)
    elif kind == "ch7":
        render_v3_interior_gallery(cfg, ch["interior_2"], frames_list, xf, out_path, fps=fps)
    elif kind == "ch8":
        render_v3_ch8_chalkboard3(cfg, frames_list, xf, out_path, fps=fps)
    elif kind == "ch9":
        render_v3_ch9_ending(cfg, frames_list, xf, out_path, fps=fps)
    return idx, kind, out_path, ffprobe_frames(out_path), time.time() - t0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--sheet", default="")
    args = parser.parse_args()

    t_start = time.time()
    with open(args.config) as fp:
        cfg = json.load(fp)

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    stem = os.path.splitext(os.path.basename(args.output))[0]
    work_dir = os.path.join(os.path.dirname(os.path.abspath(args.output)), f"_chapters_{stem}")
    os.makedirs(work_dir, exist_ok=True)

    tl = plan_v3_beats(cfg, fps=args.fps)
    print(f"[v3 Plan] {os.path.basename(cfg['music_path'])} | {tl['bpm']} BPM | {len(tl['shots'])} dynamic beats | "
          f"xfade {tl['xfade_frames']}f | target {tl['end_frame']/args.fps:.2f}s")

    tasks = [
        (i, k, cfg, tl["plan"][k], tl["xfade_frames"], os.path.join(work_dir, f"{i:02d}_{k}.mp4"), args.fps)
        for i, k in enumerate(tl["chapters"])
    ]
    results = []
    with concurrent.futures.ProcessPoolExecutor(max_workers=8) as ex:
        for res in ex.map(_run_v3_chapter, tasks):
            idx, k, p, nf, el = res
            print(f"[Rendered] {k}: {nf}f ({nf/args.fps:.2f}s) in {el:.1f}s")
            results.append(res)

    results.sort(key=lambda x: x[0])
    paths = [r[2] for r in results]
    frames = [r[3] for r in results]
    pc = cfg.get("pacing", {})

    total_dur = assemble_frames(
        paths, frames, cfg["music_path"], args.output, args.fps,
        tl["xfade_frames"], tl["end_frame"],
        fade_in=float(pc.get("audio_fade_in", 1.5)),
        fade_out=float(pc.get("audio_fade_out", 3.5))
    )
    with open(os.path.splitext(args.output)[0] + "_timeline.json", "w") as fp:
        json.dump(tl, fp, ensure_ascii=False, indent=2)

    sheet = args.sheet or args.output.replace(".mp4", "_sheet.jpg")
    build_contact_sheet(args.output, sheet)
    size_mb = os.path.getsize(args.output) / (1024 * 1024)
    print(f"[Done] {args.output} | {total_dur:.2f}s ({int(total_dur//60)}:{int(total_dur%60):02d}) | {size_mb:.1f} MB | elapsed {time.time()-t_start:.1f}s")


if __name__ == "__main__":
    main()
