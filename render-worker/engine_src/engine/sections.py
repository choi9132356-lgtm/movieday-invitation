"""All 8 refined modern editorial wedding chapters, each rendering smoothly to 1080p MP4."""
import json
import math
import os
import subprocess
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from .face_crop import load_rgb, smart_crop_rgb
from .effects import (
    W, H, SCENE_DIR, ParticleField,
    get_font, draw_tracked_text, alpha_composite_rgb,
    apply_wedding_grade, apply_soft_vignette, add_light_leak,
    ken_burns_frame, make_paper_canvas, make_watercolor_wreath_rgba,
    build_polaroid_rgba, composite_into_room, smoothstep, ease_out_cubic
)


class FFmpegPipeWriter:
    """Pipes raw RGB24 1920x1080 frames straight into high-quality intermediate H.264 MP4."""
    def __init__(self, out_path: str, fps: int = 30):
        self.out_path = out_path
        self.fps = fps
        cmd = [
            "ffmpeg", "-y", "-v", "error",
            "-f", "rawvideo", "-vcodec", "rawvideo",
            "-s", f"{W}x{H}", "-pix_fmt", "rgb24", "-r", str(fps),
            "-i", "-",
            "-c:v", "libx264", "-preset", "fast", "-crf", "15",
            "-pix_fmt", "yuv420p", out_path
        ]
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)

    def write(self, frame_rgb: np.ndarray):
        self.proc.stdin.write(frame_rgb.tobytes())

    def close(self):
        self.proc.stdin.close()
        ret = self.proc.wait()
        if ret != 0:
            raise RuntimeError(f"FFmpeg writer failed for {self.out_path} with code {ret}")


# ---------------------------------------------------------------------
# v2 pacing support: per-shot durations, configurable cross-dissolve, and
# optional time-scaling of text reveals for shorter title cards.
# ---------------------------------------------------------------------
_TIME_SCALE = 1.0


def set_time_scale(s: float):
    global _TIME_SCALE
    _TIME_SCALE = float(s) if s else 1.0


def _ts(t: float) -> float:
    """Scale an absolute text-reveal time (seconds) for shorter cards."""
    return t * _TIME_SCALE


def _xfade_frames(cfg: dict, fps: int, default: float) -> int:
    return int(round(float(cfg.get("_xfade_sec", default)) * fps))


def _durs_frames(durs_sec: list, fps: int) -> list:
    return [int(round(d * fps)) for d in durs_sec]


def render_crossfade_sequence_frames(clips_gen_fns: list, frames: list, xf_frames: int, out_path: str, fps: int = 30):
    """Like render_crossfade_sequence but with exact integer frame counts (frame-accurate beat sync)."""
    writer = FFmpegPipeWriter(out_path, fps=fps)
    prev_tail = []
    for idx, (gen_fn, n_frames) in enumerate(zip(clips_gen_fns, frames)):
        is_last = (idx == len(clips_gen_fns) - 1)
        xf = min(xf_frames, n_frames - 1)
        new_tail = []
        for fi in range(n_frames):
            frame = gen_fn(fi, n_frames)
            if idx > 0 and fi < len(prev_tail):
                a = smoothstep(0.0, float(max(1, len(prev_tail) - 1)), float(fi))
                frame = cv2.addWeighted(prev_tail[fi], 1.0 - a, frame, a, 0)
            if not is_last and fi >= n_frames - xf:
                new_tail.append(frame)
            else:
                writer.write(frame)
        prev_tail = new_tail
    writer.close()


def _finish(cfg, gens, durs, default_xf, out_path, fps):
    """Render a chapter; uses frame-exact plan from cfg['_plan'][chapter] when present."""
    ch = cfg.get("_current_chapter")
    plan = (cfg.get("_plan") or {}).get(ch)
    if plan:
        frames = list(plan["frames"])
        assert len(frames) == len(gens), f"{ch}: plan has {len(frames)} shots, renderer built {len(gens)}"
        xf = int(round(float(cfg.get("_xfade_sec", default_xf)) * fps))
        render_crossfade_sequence_frames(gens, frames, xf, out_path, fps=fps)
    else:
        render_crossfade_sequence(gens, durs, default_xf, out_path, fps=fps)


def make_pillar_canvas(photo_rgb: np.ndarray, caption_en: str = "", caption_kr: str = "") -> np.ndarray:
    """Full-height portrait photo, uncropped, centered on a soft blurred + ivory-washed enlargement of itself.
    Used for full-bleed hero slots when the photo is portrait, so nothing is cut off."""
    cw, ch = 2160, 1215
    h, w = photo_rgb.shape[:2]
    scale = max(cw / float(w), ch / float(h))
    bg = cv2.resize(photo_rgb, (int(w * scale) + 1, int(h * scale) + 1), interpolation=cv2.INTER_AREA)
    y0 = (bg.shape[0] - ch) // 2
    x0 = (bg.shape[1] - cw) // 2
    bg = bg[y0:y0 + ch, x0:x0 + cw]
    bg = cv2.GaussianBlur(bg, (0, 0), sigmaX=70, sigmaY=70).astype(np.float32)
    bg = bg * 0.26 + np.array([247, 242, 235], dtype=np.float32) * 0.74
    # blend toward clean ivory paper toward the outer side panels so blurred shapes
    # never read as ghost figures beside the portrait
    paper = make_paper_canvas(cw, ch, tint=(246, 242, 235), seed=5).astype(np.float32)
    xx = np.arange(cw, dtype=np.float32)
    fw_est = ch * w / float(h)
    edge_l = (cw - fw_est) / 2.0
    edge_r = (cw + fw_est) / 2.0
    dl = np.clip((edge_l - xx) / max(1.0, edge_l), 0.0, 1.0)
    dr = np.clip((xx - edge_r) / max(1.0, cw - edge_r), 0.0, 1.0)
    side = np.maximum(dl, dr)
    side = side * side * (3.0 - 2.0 * side)
    wgt = (0.15 + 0.85 * side)[None, :, None]
    bg = bg * (1.0 - wgt) + paper * wgt
    fh = ch
    fw = int(round(w * fh / float(h)))
    fg = apply_wedding_grade(cv2.resize(photo_rgb, (fw, fh), interpolation=cv2.INTER_LANCZOS4), 0.85).astype(np.float32)
    x = (cw - fw) // 2
    f = 90
    mask = np.ones((fh, fw), dtype=np.float32)
    ramp = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, f))
    mask[:, :f] *= ramp
    mask[:, -f:] *= ramp[::-1]
    m = mask[:, :, None]
    bg[:, x:x + fw] = bg[:, x:x + fw] * (1.0 - m) + fg * m
    out = np.clip(bg, 0, 255).astype(np.uint8)
    if caption_en or caption_kr:
        # place captions in the right ivory side panel, vertically centered
        pil = Image.fromarray(cv2.resize(out, (W, H), interpolation=cv2.INTER_AREA)).convert("RGBA")
        d = ImageDraw.Draw(pil)
        panel_l = int((x + fw) * W / cw)
        cx = (panel_l + W) // 2
        if caption_en:
            draw_tracked_text(d, caption_en, (cx, H // 2 - 26), get_font("script", 50), fill=(118, 96, 86, 235))
        if caption_kr:
            draw_tracked_text(d, caption_kr, (cx, H // 2 + 34), get_font("serif_kr", 26), fill=(100, 90, 82, 225), tracking=3)
        out = cv2.resize(np.array(pil.convert("RGB")), (cw, ch), interpolation=cv2.INTER_LANCZOS4)
    return out


def render_crossfade_sequence(clips_gen_fns: list, durations: list, xfade_sec: float, out_path: str, fps: int = 30):
    """Stream multiple shot generators with silky smooth cross-dissolves directly to MP4."""
    writer = FFmpegPipeWriter(out_path, fps=fps)
    xf_frames = int(round(xfade_sec * fps))
    prev_tail = []

    for idx, (gen_fn, dur) in enumerate(zip(clips_gen_fns, durations)):
        n_frames = int(round(dur * fps))
        is_last = (idx == len(clips_gen_fns) - 1)
        new_tail = []

        for fi in range(n_frames):
            frame = gen_fn(fi, n_frames)
            if idx > 0 and fi < len(prev_tail):
                a = smoothstep(0.0, float(len(prev_tail) - 1), float(fi))
                frame = cv2.addWeighted(prev_tail[fi], 1.0 - a, frame, a, 0)

            if not is_last and fi >= n_frames - xf_frames:
                new_tail.append(frame)
            else:
                writer.write(frame)

        prev_tail = new_tail

    writer.close()


def _make_editorial_portrait_canvas(photo_rgb: np.ndarray, photo_key: str,
                                    caption_en: str, caption_kr: str, chapter_num: str,
                                    layout: str = "right", date_str: str = "") -> np.ndarray:
    """Luxury Kinfolk/Vogue-style fine-art portrait presentation on warm ivory linen canvas (2160x1215)."""
    cw, ch = 2160, 1215
    canvas = make_paper_canvas(cw, ch, tint=(246, 242, 236), seed=abs(hash(photo_key)) % 1000)

    if layout == "center_mono":
        # Centered fine-art framed portrait with thin gallery border
        pw, ph = 780, 990
        cropped = smart_crop_rgb(photo_rgb, pw, ph, cache_key=photo_key, headroom=0.26)
        graded = apply_wedding_grade(cropped, 0.78)
        x0 = (cw - pw) // 2
        y0 = (ch - ph) // 2 - 12
        # Soft drop shadow + crisp cream matte
        pil = Image.fromarray(canvas).convert("RGBA")
        sh = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sh)
        sd.rectangle([x0 - 14 + 8, y0 - 14 + 14, x0 + pw + 14 + 8, y0 + ph + 14 + 14], fill=(40, 34, 28, 55))
        sh = sh.filter(ImageFilter.GaussianBlur(radius=22))
        pil = Image.alpha_composite(pil, sh)
        d = ImageDraw.Draw(pil)
        d.rectangle([x0 - 16, y0 - 16, x0 + pw + 16, y0 + ph + 16], fill=(254, 252, 249, 255), outline=(222, 215, 206, 255), width=2)
        pil.paste(Image.fromarray(graded), (x0, y0))
        # Subtle editorial captions on left & right margins
        f_en = get_font("serif_en", 30)
        f_kr = get_font("serif_kr", 26)
        draw_tracked_text(d, chapter_num, (320, ch // 2 - 42), f_en, fill=(140, 128, 116, 200), tracking=6)
        d.line([(260, ch // 2 - 8), (380, ch // 2 - 8)], fill=(195, 182, 166, 180), width=1)
        draw_tracked_text(d, caption_kr, (320, ch // 2 + 28), f_kr, fill=(98, 88, 80, 215), tracking=3)
        if date_str:
            draw_tracked_text(d, date_str, (cw - 320, ch // 2), f_en, fill=(145, 132, 120, 190), tracking=5)
        return np.array(pil.convert("RGB"))

    if layout == "atmospheric":
        # Full-bleed softly blurred warm background + feathered sharp portrait center-right
        bg = smart_crop_rgb(photo_rgb, cw, ch, cache_key=photo_key + "_bg", headroom=0.35)
        bg = cv2.GaussianBlur(bg, (0, 0), sigmaX=48, sigmaY=48)
        bg = apply_wedding_grade(bg, 0.9)
        bg = cv2.addWeighted(bg, 0.72, np.full_like(bg, (245, 238, 230)), 0.28, 0)

        pw, ph = 860, 1110
        fg = apply_wedding_grade(smart_crop_rgb(photo_rgb, pw, ph, cache_key=photo_key, headroom=0.25), 0.85)
        # Feathered alpha mask on left/right edges for dreamy wedding blend
        yy, xx = np.mgrid[0:ph, 0:pw].astype(np.float32)
        fx = np.minimum(xx / 110.0, (pw - 1 - xx) / 110.0)
        fy = np.minimum(yy / 70.0, (ph - 1 - yy) / 70.0)
        mask = np.clip(np.minimum(fx, fy), 0.0, 1.0)
        mask = (mask * mask * (3.0 - 2.0 * mask))[:, :, None]

        x0 = (cw - pw) // 2 + 120
        y0 = (ch - ph) // 2
        roi = bg[y0:y0 + ph, x0:x0 + pw].astype(np.float32)
        bg[y0:y0 + ph, x0:x0 + pw] = np.clip(roi * (1.0 - mask) + fg.astype(np.float32) * mask, 0, 255).astype(np.uint8)

        # Delicate watercolor wreath + clean minimal text on left
        pil = Image.fromarray(bg).convert("RGBA")
        wreath = make_watercolor_wreath_rgba(250)
        pil.alpha_composite(wreath, (215, ch // 2 - 155))
        d = ImageDraw.Draw(pil)
        draw_tracked_text(d, caption_en, (340, ch // 2 - 35), get_font("script", 42), fill=(118, 96, 86, 230))
        draw_tracked_text(d, caption_kr, (340, ch // 2 + 22), get_font("serif_kr", 22), fill=(102, 90, 82, 220), tracking=2)
        return np.array(pil.convert("RGB"))

    # Default "right" or "left": Kinfolk split editorial gallery
    pw, ph = 900, 1060
    graded = apply_wedding_grade(smart_crop_rgb(photo_rgb, pw, ph, cache_key=photo_key, headroom=0.25), 0.85)
    x0 = cw - pw - 160 if layout == "right" else 160
    y0 = (ch - ph) // 2
    tx = 530 if layout == "right" else cw - 530

    pil = Image.fromarray(canvas).convert("RGBA")
    sh = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rectangle([x0 + 10, y0 + 14, x0 + pw + 10, y0 + ph + 14], fill=(48, 40, 32, 48))
    sh = sh.filter(ImageFilter.GaussianBlur(radius=24))
    pil = Image.alpha_composite(pil, sh)
    d = ImageDraw.Draw(pil)
    d.rectangle([x0 - 12, y0 - 12, x0 + pw + 12, y0 + ph + 12], fill=(254, 252, 249, 255), outline=(228, 220, 210, 255), width=2)
    pil.paste(Image.fromarray(graded), (x0, y0))

    # Minimal refined editorial typography on opposite side
    draw_tracked_text(d, chapter_num, (tx, ch // 2 - 120), get_font("serif_en", 32), fill=(168, 152, 134, 220), tracking=8)
    d.line([(tx - 48, ch // 2 - 78), (tx + 48, ch // 2 - 78)], fill=(198, 182, 162, 210), width=2)
    draw_tracked_text(d, caption_en, (tx, ch // 2 - 18), get_font("script", 64), fill=(96, 82, 74, 235))
    draw_tracked_text(d, caption_kr, (tx, ch // 2 + 64), get_font("serif_kr", 30), fill=(104, 92, 84, 225), tracking=4)
    if date_str:
        draw_tracked_text(d, date_str, (tx, ch // 2 + 132), get_font("serif_en", 26), fill=(154, 140, 128, 200), tracking=6)
    return np.array(pil.convert("RGB"))


# =====================================================================
# CHAPTER 1: Editorial Luxury Opening Title Sequence (14s)
# =====================================================================
def render_ch1_opening(cfg: dict, out_path: str, fps: int = 30, dur: float = 14.0):
    set_time_scale(float((cfg.get("_time_scale") or {}).get("ch1", 1.0)))
    bg_hi = make_paper_canvas(2160, 1215, tint=(247, 243, 237), seed=11)
    # Subtle warm ivory center glow
    yy, xx = np.mgrid[0:1215, 0:2160].astype(np.float32)
    glow = np.exp(-(((xx / 2160 - 0.5) / 0.45) ** 2 + ((yy / 1215 - 0.5) / 0.45) ** 2))
    bg_hi = np.clip(bg_hi.astype(np.float32) + glow[:, :, None] * 10.0, 0, 255).astype(np.uint8)

    wreath = make_watercolor_wreath_rgba(320)
    particles = ParticleField(n_dust=32, n_petals=8, seed=101)

    groom = cfg["groom"]
    bride = cfg["bride"]
    date_spaced = cfg["date"].replace(".", " . ")
    names_en = cfg.get("names_en", f"{groom} & {bride}")
    opening_sub = cfg.get("opening_subtitle", "두 사람의 계절이 하나가 되는 날")

    # Pre-render staggered typography layers at 1920x1080 RGBA
    def mk_layer(draw_fn):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        draw_fn(ImageDraw.Draw(im), im)
        return im

    l_frame = mk_layer(lambda d, im: (
        d.rectangle([72, 56, W - 72, H - 56], outline=(196, 180, 160, 175), width=2),
        d.rectangle([82, 66, W - 82, H - 66], outline=(212, 198, 180, 120), width=1),
        im.alpha_composite(wreath, (W // 2 - 160, 100))
    ))
    l_kicker = mk_layer(lambda d, im: draw_tracked_text(
        d, "OUR WEDDING STORY", (W // 2, 445), get_font("serif_en", 32), fill=(124, 106, 90, 245), tracking=11
    ))
    l_names = mk_layer(lambda d, im: (
        draw_tracked_text(d, f"{groom}  ♥  {bride}", (W // 2, 565), get_font("serif_kr_bold", 82), fill=(58, 49, 44, 250), tracking=14),
        draw_tracked_text(d, names_en, (W // 2, 658), get_font("script", 58), fill=(142, 108, 92, 238))
    ))
    l_date = mk_layer(lambda d, im: (
        d.line([(W // 2 - 100, 725), (W // 2 + 100, 725)], fill=(184, 164, 144, 220), width=2),
        draw_tracked_text(d, date_spaced, (W // 2, 778), get_font("serif_en", 36), fill=(96, 84, 74, 242), tracking=9),
        draw_tracked_text(d, opening_sub, (W // 2, 856), get_font("serif_kr", 30), fill=(92, 82, 74, 232), tracking=5)
    ))

    def gen(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        frame = ken_burns_frame(bg_hi, tn, 1.0, 1.045)
        frame = alpha_composite_rgb(frame, l_frame, smoothstep(_ts(0.3), _ts(2.2), t))
        frame = alpha_composite_rgb(frame, l_kicker, smoothstep(_ts(1.2), _ts(3.0), t))
        frame = alpha_composite_rgb(frame, l_names, smoothstep(_ts(2.6), _ts(4.8), t))
        frame = alpha_composite_rgb(frame, l_date, smoothstep(_ts(4.6), _ts(6.8), t))
        frame = add_light_leak(frame, 0.14 * (0.5 + 0.5 * math.sin(t * 0.4)))
        frame = particles.draw(frame, t, mode="petals", opacity=0.42)
        # Gentle fade-in from warm cream at start
        if t < 1.2:
            a = smoothstep(0.0, 1.2, t)
            cream = np.full_like(frame, (248, 244, 238))
            frame = cv2.addWeighted(cream, 1.0 - a, frame, a, 0)
        return frame

    _finish(cfg, [gen], [dur], 0.0, out_path, fps)


# =====================================================================
# CHAPTER 2 & 6: Full-Bleed & Editorial Cinema Showcases (30s each)
# =====================================================================
def render_cinema_showcase(cfg: dict, items: list, interlude_title: str, out_path: str, fps: int = 30, shot_dur: float = 7.4):
    particles = ParticleField(n_dust=30, n_petals=6, seed=202 if interlude_title else 606)
    gens = []
    durs = []
    date_spaced = cfg["date"].replace(".", " . ")

    for idx, item in enumerate(items):
        # Insert refined dark romantic "Marry Me" interlude card between shot 2 and shot 3
        if idx == 2 and interlude_title:
            bg_dark = np.zeros((1215, 2160, 3), dtype=np.uint8)
            bg_dark[:, :] = (22, 24, 34)
            # Soft radial navy-indigo vignette
            yy, xx = np.mgrid[0:1215, 0:2160].astype(np.float32)
            rad = np.exp(-(((xx / 2160 - 0.5) / 0.52) ** 2 + ((yy / 1215 - 0.5) / 0.52) ** 2))
            bg_dark = np.clip(bg_dark.astype(np.float32) + rad[:, :, None] * np.array([18, 18, 26]), 0, 255).astype(np.uint8)

            wreath = make_watercolor_wreath_rgba(520)
            ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            ov.alpha_composite(wreath, (W // 2 - 260, H // 2 - 260))
            d = ImageDraw.Draw(ov)
            accent = (242, 186, 172, 248) if interlude_title == "rose" else (238, 212, 152, 248)
            draw_tracked_text(d, "Marry Me", (W // 2, H // 2 - 18), get_font("script", 76), fill=accent)
            draw_tracked_text(d, f"{cfg['groom']}  &  {cfg['bride']}", (W // 2, H // 2 + 52), get_font("serif_kr", 26), fill=(232, 224, 216, 228), tracking=7)

            def make_inter(bg_d=bg_dark, ov_d=ov):
                def _g(fi, nf):
                    t = fi / float(fps)
                    tn = fi / float(max(1, nf - 1))
                    fr = ken_burns_frame(bg_d, tn, 1.0, 1.05)
                    fr = alpha_composite_rgb(fr, ov_d, smoothstep(0.3, 1.5, t))
                    fr = particles.draw(fr, t + 10.0, mode="warm", opacity=0.4)
                    return fr
                return _g
            gens.append(make_inter())
            durs.append(4.2)

        path = os.path.join(cfg["input_dir"], item["file"])
        rgb = load_rgb(path)
        mode = item.get("mode", "fullbleed")

        if mode == "fullbleed" and rgb.shape[0] > rgb.shape[1] and item.get("portrait_layout", cfg.get("portrait_fullbleed", "crop")) == "pillar":
            mode = "pillar"
        if mode == "pillar":
            hi = make_pillar_canvas(rgb, item.get("caption_en", ""), item.get("caption_kr", ""))
            ov = None
        elif mode == "fullbleed":
            hi = smart_crop_rgb(rgb, 2160, 1215, cache_key=item["file"], headroom=0.34)
            hi = apply_wedding_grade(hi, 0.85)
            # Subtle bottom editorial subtitle overlay
            ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            if item.get("caption_kr") or item.get("caption_en"):
                d = ImageDraw.Draw(ov)
                # Soft gentle bottom gradient for readability
                for y in range(H - 180, H):
                    a = int(75 * ((y - (H - 180)) / 180.0) ** 1.4)
                    d.line([(0, y), (W, y)], fill=(20, 18, 16, a))
                if item.get("caption_en"):
                    draw_tracked_text(d, item["caption_en"], (W // 2, H - 102), get_font("script", 46), fill=(252, 248, 242, 235), shadow=(1, 2, (0, 0, 0, 90)))
                if item.get("caption_kr"):
                    draw_tracked_text(d, item["caption_kr"], (W // 2, H - 54), get_font("serif_kr", 24), fill=(246, 242, 236, 225), tracking=5, shadow=(1, 1, (0, 0, 0, 90)))
        else:
            hi = _make_editorial_portrait_canvas(
                rgb, item["file"],
                caption_en=item.get("caption_en", "Our Story"),
                caption_kr=item.get("caption_kr", ""),
                chapter_num=item.get("chapter_num", ""),
                layout=mode,
                date_str=date_spaced if item.get("show_date") else ""
            )
            ov = None

        z0, z1 = (1.0, 1.065) if idx % 2 == 0 else (1.06, 1.0)
        px = (-0.012, 0.012) if idx % 2 == 0 else (0.012, -0.012)

        def make_shot(src=hi, overlay=ov, zs=z0, ze=z1, pan=px, is_fb=(mode in ("fullbleed", "pillar")), seed_off=idx * 7.0):
            def _g(fi, nf):
                t = fi / float(fps)
                tn = fi / float(max(1, nf - 1))
                fr = ken_burns_frame(src, tn, zs, ze, pan_x=pan)
                if is_fb:
                    fr = apply_soft_vignette(fr, warm_cream=True)
                # Subtle organic sunlit pulse
                leak_amt = 0.16 * (0.4 + 0.6 * math.sin(math.pi * tn))
                fr = add_light_leak(fr, leak_amt)
                if overlay is not None:
                    fr = alpha_composite_rgb(fr, overlay, smoothstep(0.4, 1.6, t))
                fr = particles.draw(fr, t + seed_off, mode="warm", opacity=0.35)
                return fr
            return _g

        gens.append(make_shot())
        durs.append(shot_dur)

    _finish(cfg, gens, durs, 1.2, out_path, fps)


# =====================================================================
# CHAPTER 3: Tactile Polaroid Memories on Fine-Art Paper (28s)
# =====================================================================
def render_ch3_polaroids(cfg: dict, items: list, out_path: str, fps: int = 30):
    particles = ParticleField(n_dust=24, n_petals=6, seed=303)
    gens = []
    durs = []

    # Preload all 4 memory photos for blurred collage background
    loaded = [load_rgb(os.path.join(cfg["input_dir"], it["file"])) for it in items]

    def build_polaroid_stage(idx: int, item: dict, photo_rgb: np.ndarray, secondary_rgb: np.ndarray):
        cw, ch = 2160, 1215
        paper = make_paper_canvas(cw, ch, tint=(245, 240, 232), seed=30 + idx)

        # Soft dreamy blurred photo collage floating subtly in the background
        bg_photo = smart_crop_rgb(secondary_rgb, cw, ch, cache_key=f"pol_bg_{idx}")
        bg_photo = cv2.GaussianBlur(bg_photo, (0, 0), sigmaX=36, sigmaY=36)
        bg_photo = apply_wedding_grade(bg_photo, 0.9)
        canvas = cv2.addWeighted(paper, 0.72, bg_photo, 0.28, 0)
        pil = Image.fromarray(canvas).convert("RGBA")

        # Main foreground Polaroid
        is_land = photo_rgb.shape[1] > photo_rgb.shape[0]
        iw, ih = (760, 580) if is_land else (580, 720)
        crop = smart_crop_rgb(photo_rgb, iw, ih, cache_key=item["file"] + "_pol", headroom=0.25)
        ang = -3.5 if idx % 2 == 0 else 3.2
        pol = build_polaroid_rgba(crop, iw, ih, caption=item.get("caption_kr", ""), angle=ang)

        # Secondary subtle tilted Polaroid peeking softly behind on opposite side
        s_crop = smart_crop_rgb(secondary_rgb, 420, 510, cache_key=f"pol_sec_{idx}", headroom=0.26)
        s_pol = build_polaroid_rgba(s_crop, 420, 510, caption="", angle=6.5 if idx % 2 == 0 else -6.5)
        s_pol = s_pol.filter(ImageFilter.GaussianBlur(radius=3.5))
        sx = 180 if idx % 2 == 0 else cw - s_pol.width - 180
        sy = (ch - s_pol.height) // 2 + 40
        pil.alpha_composite(s_pol, (sx, sy))

        # Place main Polaroid slightly off-center for editorial balance
        px = (cw - pol.width) // 2 + (120 if idx % 2 == 0 else -120)
        py = (ch - pol.height) // 2 - 20
        pil.alpha_composite(pol, (px, py))

        # Clean editorial bottom caption bar (inspired by reference 57s-72s)
        d = ImageDraw.Draw(pil)
        d.rectangle([0, ch - 82, cw, ch], fill=(250, 247, 242, 235))
        d.line([(0, ch - 82), (cw, ch - 82)], fill=(224, 216, 206, 200), width=2)
        draw_tracked_text(
            d, f"OUR MEMORIES   ·   {item.get('caption_en', 'PRECIOUS MOMENTS')}",
            (cw // 2, ch - 42), get_font("serif_en", 26), fill=(122, 110, 98, 225), tracking=7
        )
        return np.array(pil.convert("RGB"))

    for i, item in enumerate(items):
        # Insert a 4.0s dreamy pastel watercolor breathing card halfway through (between photo 2 & 3)
        if i == 2:
            wash = make_paper_canvas(2160, 1215, tint=(236, 245, 248), seed=88)
            yy, xx = np.mgrid[0:1215, 0:2160].astype(np.float32)
            bloom = np.exp(-(((xx / 2160 - 0.5) / 0.45) ** 2 + ((yy / 1215 - 0.5) / 0.45) ** 2))
            wash = np.clip(wash.astype(np.float32) + bloom[:, :, None] * np.array([18, 10, 6]), 0, 255).astype(np.uint8)
            ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            d = ImageDraw.Draw(ov)
            draw_tracked_text(d, "함께한 모든 순간이 선물이었습니다", (W // 2, H // 2 - 16), get_font("serif_kr", 42), fill=(86, 98, 106, 230), tracking=6)
            draw_tracked_text(d, "Every moment with you was a gift", (W // 2, H // 2 + 46), get_font("script", 46), fill=(124, 138, 146, 210))

            def make_wash(w_hi=wash, o_im=ov):
                def _g(fi, nf):
                    t = fi / float(fps)
                    tn = fi / float(max(1, nf - 1))
                    fr = ken_burns_frame(w_hi, tn, 1.0, 1.04)
                    fr = alpha_composite_rgb(fr, o_im, smoothstep(0.3, 1.3, t))
                    return particles.draw(fr, t + 20.0, mode="petals", opacity=0.35)
                return _g
            gens.append(make_wash())
            durs.append(4.4)

        sec_rgb = loaded[(i + 1) % len(loaded)]
        stage = build_polaroid_stage(i, item, loaded[i], sec_rgb)
        pan = (-0.015, 0.015) if i % 2 == 0 else (0.015, -0.015)

        def make_pol_shot(st=stage, p=pan, s_off=i * 5.0):
            def _g(fi, nf):
                t = fi / float(fps)
                tn = fi / float(max(1, nf - 1))
                fr = ken_burns_frame(st, tn, 1.01, 1.065, pan_x=p)
                fr = add_light_leak(fr, 0.12 * math.sin(math.pi * tn))
                return particles.draw(fr, t + s_off, mode="warm", opacity=0.32)
            return _g

        gens.append(make_pol_shot())
        durs.append(6.6)

    _finish(cfg, gens, durs, 1.1, out_path, fps)


# =====================================================================
# CHAPTER 4 & 7: Photorealistic White-Frame Bridal Galleries + Diptych
# =====================================================================
def render_gallery_chapter(cfg: dict, screens: list, out_path: str, fps: int = 30, shot_dur: float = 7.4):
    with open(os.path.join(SCENE_DIR, "frame_coords.json")) as fp:
        coords = json.load(fp)
    particles = ParticleField(n_dust=28, n_petals=5, seed=404)
    gens = []
    durs = []

    for idx, scr in enumerate(screens):
        kind = scr.get("kind", "room")

        if kind == "diptych":
            # Luxury 2-up fine-art bridal diptych on warm cotton linen
            cw, ch = 2160, 1215
            canvas = make_paper_canvas(cw, ch, tint=(247, 243, 237), seed=77)
            pil = Image.fromarray(canvas).convert("RGBA")
            pw, ph = 720, 920
            gap = 76
            x_left = (cw - (pw * 2 + gap)) // 2
            y0 = (ch - ph) // 2 - 18

            for pi, fname in enumerate(scr["photos"]):
                rgb = load_rgb(os.path.join(cfg["input_dir"], fname))
                crop = apply_wedding_grade(smart_crop_rgb(rgb, pw, ph, cache_key=fname + "_dip", headroom=0.25), 0.85)
                x = x_left + pi * (pw + gap)
                sh = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
                ImageDraw.Draw(sh).rectangle([x + 8, y0 + 12, x + pw + 8, y0 + ph + 12], fill=(42, 34, 28, 48))
                sh = sh.filter(ImageFilter.GaussianBlur(radius=20))
                pil = Image.alpha_composite(pil, sh)
                d = ImageDraw.Draw(pil)
                d.rectangle([x - 10, y0 - 10, x + pw + 10, y0 + ph + 10], fill=(254, 252, 249, 255), outline=(226, 218, 208, 255), width=2)
                pil.paste(Image.fromarray(crop), (x, y0))

            d = ImageDraw.Draw(pil)
            draw_tracked_text(
                d, scr.get("caption_kr", "영원히 함께할 우리의 약속"),
                (cw // 2, ch - 68), get_font("serif_kr", 28), fill=(104, 94, 86, 225), tracking=6
            )
            hi = np.array(pil.convert("RGB"))
        else:
            room_name = scr["room"]
            room_path = os.path.join(SCENE_DIR, room_name)
            quads = coords[room_name]["frames"]
            photos_cropped = []
            for q, fname in zip(quads, scr["photos"]):
                pts = np.array(q, dtype=np.float32)
                fw = int(round(max(np.linalg.norm(pts[1] - pts[0]), np.linalg.norm(pts[2] - pts[3])) * 2.0))
                fh = int(round(max(np.linalg.norm(pts[3] - pts[0]), np.linalg.norm(pts[2] - pts[1])) * 2.0))
                rgb = load_rgb(os.path.join(cfg["input_dir"], fname))
                photos_cropped.append(smart_crop_rgb(rgb, max(128, fw), max(128, fh), cache_key=f"{room_name}_{fname}", headroom=0.25))

            hi = composite_into_room(room_path, quads, photos_cropped, upscale=1.75)
            hi = apply_wedding_grade(hi, 0.55)  # Room is already softly bridal-lit

        # Silky slow camera push / gentle pan
        pan = scr.get("pan", (-0.018, 0.018) if idx % 2 == 0 else (0.018, -0.018))
        z0, z1 = scr.get("zoom", (1.01, 1.075))

        def make_gal(src=hi, p=pan, zs=z0, ze=z1, s_off=idx * 6.0):
            def _g(fi, nf):
                t = fi / float(fps)
                tn = fi / float(max(1, nf - 1))
                fr = ken_burns_frame(src, tn, zs, ze, pan_x=p)
                fr = add_light_leak(fr, 0.11 * (0.4 + 0.6 * math.sin(math.pi * tn)))
                return particles.draw(fr, t + s_off, mode="warm", opacity=0.30)
            return _g

        gens.append(make_gal())
        durs.append(scr.get("dur", shot_dur))

    _finish(cfg, gens, durs, 1.2, out_path, fps)


# =====================================================================
# CHAPTER 5: Poetic Interlude — Golden Intertwined Hands (14s)
# =====================================================================
def render_ch5_interlude(cfg: dict, out_path: str, fps: int = 30, dur: float = 14.0):
    set_time_scale(float((cfg.get("_time_scale") or {}).get("ch5", 1.0)))
    bg = cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_2_hands.jpg")), cv2.COLOR_BGR2RGB)
    bg_hi = cv2.resize(bg, (2160, 1215), interpolation=cv2.INTER_LANCZOS4)
    particles = ParticleField(n_dust=42, n_petals=0, seed=505)

    def mk(fn):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        fn(ImageDraw.Draw(im))
        return im

    l1 = mk(lambda d: draw_tracked_text(
        d, "서로의 손을 잡고 걸어온 시간", (1280, 440), get_font("serif_kr", 44), fill=(248, 236, 214, 240), tracking=5
    ))
    l2 = mk(lambda d: (
        d.line([(1140, 505), (1420, 505)], fill=(224, 192, 138, 175), width=2),
        draw_tracked_text(d, "I'll love you with every beat of my heart.", (1280, 565), get_font("script", 54), fill=(238, 206, 152, 235))
    ))
    l3 = mk(lambda d: draw_tracked_text(
        d, f"{cfg['groom']}  ♥  {cfg['bride']}", (1280, 645), get_font("serif_kr", 28), fill=(224, 214, 200, 210), tracking=8
    ))

    def gen(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(bg_hi, tn, 1.0, 1.06, pan_x=(-0.01, 0.01))
        fr = alpha_composite_rgb(fr, l1, smoothstep(_ts(1.2), _ts(3.2), t))
        fr = alpha_composite_rgb(fr, l2, smoothstep(_ts(3.2), _ts(5.4), t))
        fr = alpha_composite_rgb(fr, l3, smoothstep(_ts(5.4), _ts(7.2), t))
        return particles.draw(fr, t, mode="warm", opacity=0.45)

    _finish(cfg, [gen], [dur], 0.0, out_path, fps)


# =====================================================================
# CHAPTER 8: Moonlit Promise & Watercolor Sky Ending (32s)
# =====================================================================
def render_ch8_ending(cfg: dict, out_path: str, fps: int = 30):
    set_time_scale(float((cfg.get("_time_scale") or {}).get("ch8", 1.0)))
    particles = ParticleField(n_dust=40, n_petals=12, seed=808)
    groom = cfg["groom"]
    bride = cfg["bride"]
    date_spaced = cfg["date"].replace(".", " . ")

    # Part A: Moonlit couple promise (14s)
    moon = cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_3_moon.jpg")), cv2.COLOR_BGR2RGB)
    moon_hi = cv2.resize(moon, (2160, 1215), interpolation=cv2.INTER_LANCZOS4)

    def mk(fn):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        fn(ImageDraw.Draw(im))
        return im

    m1 = mk(lambda d: draw_tracked_text(
        d, "그대와 함께하는 매일이", (420, 480), get_font("serif_kr", 40), fill=(248, 234, 224, 238), tracking=5
    ))
    m2 = mk(lambda d: draw_tracked_text(
        d, "내겐 전부인 사람", (1500, 480), get_font("serif_kr", 40), fill=(248, 226, 214, 238), tracking=5
    ))
    m3 = mk(lambda d: draw_tracked_text(
        d, "Forever & Always", (W // 2, 955), get_font("script", 46), fill=(244, 206, 192, 220)
    ))

    def gen_moon(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(moon_hi, tn, 1.0, 1.055)
        fr = alpha_composite_rgb(fr, m1, smoothstep(_ts(1.2), _ts(3.4), t))
        fr = alpha_composite_rgb(fr, m2, smoothstep(_ts(3.8), _ts(6.0), t))
        fr = alpha_composite_rgb(fr, m3, smoothstep(_ts(6.2), _ts(8.2), t))
        return particles.draw(fr, t, mode="warm", opacity=0.45)

    # Part B: Dreamy Watercolor Sky Finale (18s)
    sky = cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "ending_sky_watercolor.jpg")), cv2.COLOR_BGR2RGB)
    sky_hi = cv2.resize(sky, (2160, 1215), interpolation=cv2.INTER_LANCZOS4)

    e_title = mk(lambda d: draw_tracked_text(
        d, "Marry me", (W // 2, 268), get_font("script", 146),
        fill=(214, 116, 102, 250), shadow=(2, 4, (255, 250, 246, 190))
    ))
    e_kr = mk(lambda d: draw_tracked_text(
        d, "나와 결혼해 줄래요?", (W // 2, 392), get_font("serif_kr", 44),
        fill=(64, 72, 82, 245), tracking=6, shadow=(1, 2, (255, 255, 255, 180))
    ))
    e_names = mk(lambda d: (
        d.line([(W // 2 - 96, 456), (W // 2 + 96, 456)], fill=(142, 152, 160, 210), width=2),
        draw_tracked_text(d, f"{groom}  ♥  {bride}", (W // 2, 518), get_font("serif_kr_bold", 56), fill=(52, 58, 66, 250), tracking=10),
        draw_tracked_text(d, date_spaced, (W // 2, 586), get_font("serif_en", 34), fill=(84, 92, 100, 242), tracking=8),
        draw_tracked_text(d, "HAPPY WEDDING DAY", (W // 2, 642), get_font("serif_en", 28), fill=(102, 110, 118, 232), tracking=10)
    ))

    def gen_sky(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(sky_hi, tn, 1.05, 1.0)
        fr = alpha_composite_rgb(fr, e_title, smoothstep(_ts(0.8), _ts(3.0), t))
        fr = alpha_composite_rgb(fr, e_kr, smoothstep(_ts(2.8), _ts(4.8), t))
        fr = alpha_composite_rgb(fr, e_names, smoothstep(_ts(4.6), _ts(6.8), t))
        fr = particles.draw(fr, t + 30.0, mode="petals", opacity=0.45)
        # Graceful fade-out to warm soft ivory-white at very end (last 2.8s)
        rem = (nf - 1 - fi) / float(fps)
        if rem < 2.8:
            a = smoothstep(0.0, 2.8, rem)
            white = np.full_like(fr, (250, 248, 245))
            fr = cv2.addWeighted(white, 1.0 - a, fr, a, 0)
        return fr

    _finish(cfg, [gen_moon, gen_sky], [14.0, 18.0], 1.4, out_path, fps)
