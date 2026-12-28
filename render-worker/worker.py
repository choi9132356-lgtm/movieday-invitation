#!/usr/bin/env python3
"""Poll the invitation site for photo-ceremony render jobs."""
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.request

BASE = os.environ.get("RENDER_APP_URL", "http://127.0.0.1:8080").rstrip("/")
SECRET = os.environ.get("RENDER_WORKER_SECRET", "")
MODE = os.environ.get("RENDER_MODE", "auto")
ENGINE = os.environ.get("WEDDING_ENGINE_ROOT", os.path.join(os.path.dirname(__file__), "engine_src"))
POLL = int(os.environ.get("RENDER_POLL_SECONDS", "8"))


def request(path, method="GET", data=None, headers=None, timeout=120):
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Authorization", "Bearer " + SECRET)
    for key, value in (headers or {}).items():
        req.add_header(key, value)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return response.read(), response.headers.get_content_type()


def claim():
    body, _ = request("/api/render-worker/claim", method="POST", data=b"")
    return json.loads(body.decode("utf-8")).get("job")


def download(url, dest):
    body, _ = request(url, timeout=180)
    with open(dest, "wb") as handle:
        handle.write(body)


def assets_ready():
    needed = [
        os.path.join(ENGINE, "assets", "fonts"),
        os.path.join(ENGINE, "assets", "stock"),
        os.path.join(ENGINE, "assets", "music", "Dreamer.mp3"),
        os.path.join(ENGINE, "assets", "scenes", "frame_coords.json"),
    ]
    return all(os.path.exists(path) for path in needed)


def write_stub(output, title):
    subprocess.run([
        "ffmpeg", "-y", "-f", "lavfi", "-i", "color=c=0x243830:s=1280x720:d=4",
        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
        "-vf", "drawtext=text='%s':fontcolor=white:fontsize=36:x=(w-text_w)/2:y=(h-text_h)/2" % title.replace("'", ""),
        "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", output,
    ], check=True)


def render_full(job, work):
    config = job["config"]
    engine = config["engine"]
    input_dir = os.path.join(work, "input")
    os.makedirs(input_dir, exist_ok=True)
    for photo in job["photos"]:
        download(photo["url"], os.path.join(input_dir, photo["name"]))
    song = config.get("music_file") or "Dreamer.mp3"
    engine["input_dir"] = input_dir
    engine["music_path"] = os.path.join(ENGINE, "assets", "music", song)
    config_path = os.path.join(work, "config.json")
    with open(config_path, "w", encoding="utf-8") as handle:
        json.dump(engine, handle, ensure_ascii=False, indent=2)
    output = os.path.join(work, "out.mp4")
    env = os.environ.copy()
    env["WEDDING_ENGINE_ROOT"] = ENGINE
    subprocess.run(
        ["python3", os.path.join(ENGINE, "render_v3.py"), "--config", config_path, "--output", output],
        check=True, cwd=ENGINE, env=env,
    )
    return output


def upload(job_id, video_path):
    boundary = "moviedayrender"
    with open(video_path, "rb") as handle:
        video = handle.read()
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"video\"; filename=\"photo-ceremony.mp4\"\r\n"
        "Content-Type: video/mp4\r\n\r\n"
    ).encode("utf-8") + video + f"\r\n--{boundary}--\r\n".encode("utf-8")
    request(
        "/api/render-worker/jobs/" + job_id + "/complete",
        method="POST",
        data=body,
        headers={"Content-Type": "multipart/form-data; boundary=" + boundary},
        timeout=300,
    )


def fail(job_id, note):
    request(
        "/api/render-worker/jobs/" + job_id + "/fail",
        method="POST",
        data=json.dumps({"note": note}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )


def run_job(job):
    work = tempfile.mkdtemp(prefix="photo-render-")
    try:
        use_full = MODE == "full" or (MODE == "auto" and assets_ready())
        if use_full:
            output = render_full(job, work)
        else:
            output = os.path.join(work, "stub.mp4")
            write_stub(output, job.get("number") or "TEST")
        upload(job["id"], output)
    except Exception as error:
        fail(job["id"], str(error)[:280])
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main():
    if not SECRET:
        raise SystemExit("RENDER_WORKER_SECRET is required")
    while True:
        try:
            job = claim()
            if job:
                run_job(job)
            else:
                time.sleep(POLL)
        except Exception as error:
            print("worker loop:", error, flush=True)
            time.sleep(POLL)


if __name__ == "__main__":
    main()
