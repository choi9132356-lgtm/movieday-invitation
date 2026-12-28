"""Assembly helpers expected by render_v3.py.

The uploaded engine archive referenced this module but did not include it.
These functions rebuild the chapter files with ffmpeg so the worker can finish
a render once fonts, stock overlays, and music are present.
"""
import os
import subprocess


def ffprobe_frames(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_frames",
         "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", path],
        check=True, capture_output=True, text=True,
    )
    text = (result.stdout or "").strip()
    if text.isdigit():
        return int(text)
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=nb_frames", "-of", "csv=p=0", path],
        check=True, capture_output=True, text=True,
    )
    frames = (probe.stdout or "").strip()
    return int(frames) if frames.isdigit() else 0


def assemble_frames(paths, frames, music_path, output, fps, xfade_frames, end_frame, fade_in=1.5, fade_out=3.5):
    if not paths:
        raise RuntimeError("no chapter files to assemble")
    work = os.path.dirname(os.path.abspath(output))
    listing = os.path.join(work, "concat.txt")
    with open(listing, "w", encoding="utf-8") as handle:
        for path in paths:
            handle.write("file '" + os.path.abspath(path).replace("'", "'\\''") + "'\n")
    silent = os.path.join(work, "silent.mp4")
    subprocess.run(
        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", listing, "-c", "copy", silent],
        check=True,
    )
    duration = max(1.0, end_frame / float(fps))
    fade_out_start = max(0.0, duration - fade_out)
    subprocess.run(
        [
            "ffmpeg", "-y", "-i", silent, "-i", music_path,
            "-filter_complex",
            f"[1:a]afade=t=in:st=0:d={fade_in},afade=t=out:st={fade_out_start}:d={fade_out}[a]",
            "-map", "0:v", "-map", "[a]", "-t", f"{duration:.3f}",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
            output,
        ],
        check=True,
    )
    return duration


def build_contact_sheet(video_path, sheet_path):
    subprocess.run(
        ["ffmpeg", "-y", "-i", video_path, "-vf", "fps=1/12,scale=320:-1,tile=4x3", "-frames:v", "1", sheet_path],
        check=True,
    )
