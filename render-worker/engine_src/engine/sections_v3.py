"""CapCut-faithful dynamic 9-section Korean wedding film renderer (v3).

Key v3 upgrades:
- Follows the user's CapCut reference (13s-225s) structure & motifs closely:
  Chalkboard 1 -> Soft Photos 1 (+ Marry Me wreath) -> Parallax Polaroid Collage (+ aqua/peach watercolor washes)
  -> Interior White Frame Mockups 1 -> Chalkboard 2 (streetlamp, hands, couple+hearts) -> Soft Photos 2 (+ gold laurel)
  -> Interior White Frame Mockups 2 -> Starry Quote + Chalkboard 3 (hug, wreath, moon) -> Watercolor Sky Ending.
- Zero static lingering: every 2.5-5.0s has continuous camera motion, layered parallax, animated chalk stroke reveals,
  rising hearts, blooming/rotating floral wreaths, and real free Mixkit stock video overlays (bokeh, sparkles, light leaks).
"""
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
    build_polaroid_rgba, composite_into_room, smoothstep, ease_in_out_sine
)
from .sections import render_crossfade_sequence_frames

STOCK_DIR = os.path.join(os.environ.get("WEDDING_ENGINE_ROOT", "/workspace/wedding_engine"), "assets", "stock")


class StockOverlay:
    """Loads a short free stock video overlay (dark background) into memory for fast looping screen-blend.

    v5: overlays are softened so large bokeh discs and light leaks stay subtle and ambient.
    - aspect-preserving cover crop to 16:9 (v3/v4 squashed the portrait bokeh clip, stretching discs)
    - temporal smoothing of the overlay clip (removes flicker / brightness pulses)
    - half-speed playback (slower drift)
    - bokeh: large discs are flattened toward the local average and the clip is softened
    - opacity scaled down per overlay type
    """
    TUNING = {
        # filename substring: dict(opacity_scale, temporal_radius, speed, flatten_large, blur_sigma)
        "bokeh": dict(opacity_scale=0.30, temporal_radius=6, speed=0.5, flatten_large=0.72, blur_sigma=7.0),
        "sparkle": dict(opacity_scale=0.45, temporal_radius=4, speed=0.6, flatten_large=0.25, blur_sigma=1.2),
        "lightleak": dict(opacity_scale=0.40, temporal_radius=8, speed=0.5, flatten_large=0.35, blur_sigma=6.0),
    }

    def __init__(self, filename: str, max_frames: int = 180, scale_w: int = 640, scale_h: int = 360):
        path = os.path.join(STOCK_DIR, filename)
        self.frames = []
        self.filename = filename
        key = "bokeh" if "bokeh" in filename else ("sparkle" if "sparkle" in filename else "lightleak")
        self.tune = self.TUNING[key]
        if not os.path.exists(path):
            return
        cap = cv2.VideoCapture(path)
        raw = []
        while len(raw) < max_frames:
            ok, bgr = cap.read()
            if not ok:
                break
            h, w = bgr.shape[:2]
            target_ar = scale_w / float(scale_h)
            if w / float(h) > target_ar:
                cw = int(round(h * target_ar)); x0 = (w - cw) // 2
                bgr = bgr[:, x0:x0 + cw]
            elif w / float(h) < target_ar:
                ch = int(round(w / target_ar)); y0 = (h - ch) // 2
                bgr = bgr[y0:y0 + ch, :]
            rgb = cv2.cvtColor(cv2.resize(bgr, (scale_w, scale_h), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
            raw.append(rgb.astype(np.float32))
        cap.release()
        if not raw:
            return
        arr = np.stack(raw)
        # Temporal smoothing (reflect edges) removes frame-to-frame flicker in the overlay itself
        r = int(self.tune["temporal_radius"])
        if r > 0 and len(arr) > 2:
            pad = np.concatenate([arr[r:0:-1], arr, arr[-2:-r - 2:-1]], axis=0)
            k = np.ones(2 * r + 1, dtype=np.float32) / float(2 * r + 1)
            sm = np.empty_like(arr)
            for c in range(3):
                for y in range(arr.shape[1]):
                    pass
            # separable temporal box filter via cumulative sums
            cs = np.concatenate([np.zeros_like(pad[:1]), np.cumsum(pad, axis=0)], axis=0)
            sm = (cs[2 * r + 1:] - cs[:-(2 * r + 1)]) / float(2 * r + 1)
            sm = sm[:len(arr)]
            arr = sm
        sig = float(self.tune["blur_sigma"])
        flat = float(self.tune["flatten_large"])
        out = []
        for f in arr:
            if sig > 0:
                f = cv2.GaussianBlur(f, (0, 0), sigmaX=sig, sigmaY=sig)
            if flat > 0:
                # Large-scale component = big discs / broad glows. Pull it toward its own mean.
                low = cv2.GaussianBlur(f, (0, 0), sigmaX=28, sigmaY=28)
                mean = low.reshape(-1, 3).mean(axis=0)[None, None, :]
                f = f - flat * (low - mean)
            out.append(np.clip(f, 0, 255).astype(np.uint8))
        self.frames = out

    def blend(self, frame_rgb: np.ndarray, fi: int, opacity: float = 0.35, offset: int = 0) -> np.ndarray:
        if not self.frames or opacity <= 0.005:
            return frame_rgb
        opacity = opacity * float(self.tune["opacity_scale"])
        n = len(self.frames)
        # Ping-pong loop so there is NEVER a visible loop jump; slower playback
        pos = (fi + offset) * float(self.tune["speed"])
        period = max(1, 2 * n - 2)
        p = pos % period
        i0 = int(np.floor(p))
        frac = p - i0
        def _idx(i):
            i = i % period
            return period - i if i >= n else i
        a = self.frames[_idx(i0)].astype(np.float32)
        b = self.frames[_idx(i0 + 1)].astype(np.float32)
        ov = cv2.resize(a * (1.0 - frac) + b * frac, (W, H), interpolation=cv2.INTER_LINEAR)
        base = frame_rgb.astype(np.float32)
        # Screen blend: 1 - (1 - base)*(1 - ov*opacity)
        screen = 255.0 - (255.0 - base) * (1.0 - (ov / 255.0) * opacity)
        return np.clip(screen, 0, 255).astype(np.uint8)


def _draw_rising_hearts(rgb: np.ndarray, t: float, color=(248, 178, 172), count: int = 16, seed: int = 77) -> np.ndarray:
    """Animate delicate floating chalk hearts rising continuously upward."""
    rng = np.random.default_rng(seed)
    xs = rng.uniform(120, W - 120, count)
    y0s = rng.uniform(0, H, count)
    spds = rng.uniform(55, 115, count)
    szs = rng.uniform(12, 26, count)
    ph = rng.uniform(0, 2 * math.pi, count)

    ov = rgb.copy()
    for i in range(count):
        x = int(xs[i] + 32.0 * math.sin(t * 1.3 + ph[i]))
        y = int((y0s[i] - t * spds[i]) % (H + 80) - 40)
        s = int(szs[i])
        # Simple clean heart made of 2 circles + triangle
        r = max(4, s // 2)
        cv2.circle(ov, (x - r // 2, y), r // 2 + 1, color, 2 if i % 2 == 0 else -1, lineType=cv2.LINE_AA)
        cv2.circle(ov, (x + r // 2, y), r // 2 + 1, color, 2 if i % 2 == 0 else -1, lineType=cv2.LINE_AA)
        pts = np.array([[x - r - 1, y + 1], [x + r + 1, y + 1], [x, y + int(r * 1.45)]], np.int32)
        if i % 2 == 0:
            cv2.polylines(ov, [pts], False, color, 2, lineType=cv2.LINE_AA)
        else:
            cv2.fillConvexPoly(ov, pts, color, lineType=cv2.LINE_AA)
    return cv2.addWeighted(rgb, 0.55, ov, 0.45, 0)


def _make_chalk_base(seed: int = 1) -> np.ndarray:
    """Matte dark charcoal chalkboard texture at 2160x1215."""
    rng = np.random.default_rng(seed)
    base = np.zeros((1215, 2160, 3), dtype=np.float32)
    base[:, :] = (36, 36, 38)
    noise = rng.normal(0.0, 4.5, (1215, 2160, 1)).astype(np.float32)
    yy, xx = np.mgrid[0:1215, 0:2160].astype(np.float32)
    vig = 12.0 * np.exp(-(((xx / 2160 - 0.5) / 0.55) ** 2 + ((yy / 1215 - 0.5) / 0.55) ** 2))
    return np.clip(base + noise + vig[:, :, None], 0, 255).astype(np.uint8)


def _render_parallax_photo(photo_rgb: np.ndarray, photo_key: str,
                           wreath_rgba: Image.Image, badge_text: str,
                           stock_ov: StockOverlay, particles: ParticleField,
                           fps: int, mode: str = "portrait_feathered", seed_off: float = 0.0):
    """Build a dynamic layered-parallax generator for a romantic photo (never static!)."""
    h, w = photo_rgb.shape[:2]
    is_portrait = h > w

    if mode == "fullbleed_wide" and not is_portrait:
        hi = apply_wedding_grade(smart_crop_rgb(photo_rgb, 2160, 1215, cache_key=photo_key, headroom=0.32), 0.85)
        def _gen(fi, nf):
            t = fi / float(fps)
            tn = fi / float(max(1, nf - 1))
            fr = ken_burns_frame(hi, tn, 1.0, 1.11, pan_x=(-0.02, 0.02))
            fr = apply_soft_vignette(fr, warm_cream=True)
            fr = stock_ov.blend(fr, fi, opacity=0.28, offset=int(seed_off * 15))
            fr = add_light_leak(fr, 0.06 * (0.7 + 0.3 * math.sin(math.pi * tn)))
            fr = particles.draw(fr, t + seed_off, mode="petals", opacity=0.45)
            return fr
        return _gen

    if mode == "fullbleed_crop":
        hi = apply_wedding_grade(smart_crop_rgb(photo_rgb, 2160, 1215, cache_key=photo_key, headroom=0.34), 0.85)
        def _gen(fi, nf):
            t = fi / float(fps)
            tn = fi / float(max(1, nf - 1))
            fr = ken_burns_frame(hi, tn, 1.0, 1.11, pan_x=(0.02, -0.02))
            fr = apply_soft_vignette(fr, warm_cream=True)
            fr = stock_ov.blend(fr, fi, opacity=0.26, offset=int(seed_off * 17))
            fr = particles.draw(fr, t + seed_off, mode="petals", opacity=0.42)
            return fr
        return _gen

    # Layered parallax feathered portrait (matches ref 35s, 51s, 127s, 147s — heads NEVER cut off!)
    bg_hi = apply_wedding_grade(smart_crop_rgb(photo_rgb, 2160, 1215, cache_key=photo_key + "_bg"), 0.88)
    bg_hi = cv2.GaussianBlur(bg_hi, (0, 0), sigmaX=52, sigmaY=52)
    bg_hi = cv2.addWeighted(bg_hi, 0.58, np.full_like(bg_hi, (248, 242, 234)), 0.42, 0)

    # Fit full portrait height with generous headroom
    fh = 1140
    fw = min(1320, int(round(w * fh / float(h))))
    fg_hi = apply_wedding_grade(cv2.resize(photo_rgb, (fw, fh), interpolation=cv2.INTER_LANCZOS4), 0.85)

    # Soft feathered mask on left & right edges
    yy, xx = np.mgrid[0:fh, 0:fw].astype(np.float32)
    edge = 95.0
    mx = np.minimum(xx / edge, (fw - 1 - xx) / edge)
    my = np.minimum(yy / 40.0, (fh - 1 - yy) / 40.0)
    mask = np.clip(np.minimum(mx, my), 0.0, 1.0)
    mask = (mask * mask * (3.0 - 2.0 * mask))[:, :, None]

    # Pre-render badge text on wreath if provided
    wreath_base = wreath_rgba.copy()
    if badge_text:
        d = ImageDraw.Draw(wreath_base)
        wsz = wreath_base.width
        lines = badge_text.split("\n")
        for li, line in enumerate(lines):
            y_off = wsz // 2 + (li - (len(lines) - 1) / 2.0) * 30
            draw_tracked_text(d, line, (wsz // 2, int(y_off)), get_font("serif_kr", 22), fill=(116, 86, 82, 235), tracking=2)

    def _gen(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        e = ease_in_out_sine(tn)
        # Background moves faster & opposite direction -> genuine 3D parallax!
        bg = ken_burns_frame(bg_hi, tn, 1.02, 1.14, pan_x=(-0.025, 0.025))
        # Foreground portrait glides smoothly with subtle zoom (1.0 -> 1.065)
        scale = 1.0 + 0.065 * e
        sw = int(round(fw * scale))
        sh = int(round(fh * scale))
        fg_s = cv2.resize(fg_hi, (sw, sh), interpolation=cv2.INTER_LINEAR)
        m_s = cv2.resize(mask[:, :, 0], (sw, sh), interpolation=cv2.INTER_LINEAR)[:, :, None]

        # Shift slightly right of center to balance floral wreath on left
        cx = int(W * 0.54 + (e - 0.5) * 28.0)
        cy = H // 2
        x0 = cx - sw // 2
        y0 = cy - sh // 2

        # Safe ROI composite
        bx0, by0 = max(0, x0), max(0, y0)
        bx1, by1 = min(W, x0 + sw), min(H, y0 + sh)
        fx0, fy0 = bx0 - x0, by0 - y0
        fx1, fy1 = fx0 + (bx1 - bx0), fy0 + (by1 - by0)
        roi = bg[by0:by1, bx0:bx1].astype(np.float32)
        bg[by0:by1, bx0:bx1] = np.clip(
            roi * (1.0 - m_s[fy0:fy1, fx0:fx1]) + fg_s[fy0:fy1, fx0:fx1].astype(np.float32) * m_s[fy0:fy1, fx0:fx1],
            0, 255
        ).astype(np.uint8)

        # Animated blooming & gently rotating watercolor floral wreath on left (matching ref 35s, 51s, 129s, 149s)
        w_alpha = smoothstep(0.15, 0.95, t)
        if w_alpha > 0.01:
            w_scale = 0.82 + 0.18 * smoothstep(0.15, 1.1, t) + 0.03 * math.sin(t * 1.4)
            rot = -8.0 + 16.0 * e
            wsz = int(round(wreath_base.width * w_scale))
            wr = wreath_base.resize((wsz, wsz), Image.Resampling.BILINEAR).rotate(rot, resample=Image.Resampling.BICUBIC, expand=True)
            wx = 260 - wr.width // 2
            wy = H // 2 - wr.height // 2 + int(10.0 * math.sin(t * 1.1))
            ov_im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            ov_im.alpha_composite(wr, (max(0, wx), max(0, wy)))
            bg = alpha_composite_rgb(bg, ov_im, w_alpha * 0.92)

        bg = stock_ov.blend(bg, fi, opacity=0.26, offset=int(seed_off * 19))
        bg = add_light_leak(bg, 0.05 * (0.7 + 0.3 * math.sin(math.pi * tn)))
        bg = particles.draw(bg, t + seed_off, mode="petals", opacity=0.48)
        return bg

    return _gen


# =====================================================================
# SECTION 1: Animated Chalkboard 1 (Ref 13-28s: Ribbon+Heart, Bride Swing, Groom Hill)
# =====================================================================
def render_v3_ch1_chalkboard(cfg: dict, frames_list: list, xf: int, out_path: str, fps: int = 30):
    sparkles = StockOverlay("sparkles_mixkit.mp4", max_frames=160)
    particles = ParticleField(n_dust=40, n_petals=0, seed=111)
    chalk_base = _make_chalk_base(10)
    swing = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_1_swing.jpg")), cv2.COLOR_BGR2RGB), (2160, 1215))
    groom_bg = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_1_groom.jpg")), cv2.COLOR_BGR2RGB), (2160, 1215))

    groom = cfg["groom"]
    bride = cfg["bride"]
    date_str = cfg["date"]

    # 1A: Progressive chalk heart + ribbon banner drawing on!
    def mk_txt(fn):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        fn(ImageDraw.Draw(im))
        return im

    t1a = mk_txt(lambda d: (
        draw_tracked_text(d, "Our Wedding Story", (W // 2, H // 2 - 14), get_font("script", 92), fill=(178, 224, 214, 248)),
        draw_tracked_text(d, date_str.replace(".", " . "), (W // 2, H // 2 + 56), get_font("serif_en", 36), fill=(226, 224, 218, 232), tracking=8)
    ))

    # Precompute heart curve points for progressive stroke draw-on
    ts = np.linspace(0, 2 * math.pi, 220)
    hx = 16 * (np.sin(ts) ** 3)
    hy = -(13 * np.cos(ts) - 5 * np.cos(2 * ts) - 2 * np.cos(3 * ts) - np.cos(4 * ts))
    heart_pts = np.stack([W * 0.5 + hx * 19.5, H * 0.5 + hy * 19.5], axis=1).astype(np.int32)

    def gen_1a(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(chalk_base, tn, 1.0, 1.07)
        # Progressive chalk ribbon horizontal draw + heart draw
        p_rib = smoothstep(0.05, 0.55, tn)
        p_hrt = smoothstep(0.25, 0.85, tn)
        ov = fr.copy()
        # Horizontal wavy chalk lines extending outward from center
        span = int(680 * p_rib)
        cv2.line(ov, (W // 2 - span, H // 2 - 68), (W // 2 + span, H // 2 - 68), (168, 206, 198), 2, cv2.LINE_AA)
        cv2.line(ov, (W // 2 - span, H // 2 + 95), (W // 2 + span, H // 2 + 95), (168, 206, 198), 2, cv2.LINE_AA)
        # Progressive chalk heart
        n_pts = max(2, int(len(heart_pts) * p_hrt))
        cv2.polylines(ov, [heart_pts[:n_pts]], False, (210, 220, 218), 3, cv2.LINE_AA)
        fr = cv2.addWeighted(fr, 0.25, ov, 0.75, 0)
        fr = alpha_composite_rgb(fr, t1a, smoothstep(0.1, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.35, offset=0)
        fr = particles.draw(fr, t, mode="warm", opacity=0.35)
        if t < 0.7:
            a = smoothstep(0.0, 0.7, t)
            fr = (fr.astype(np.float32) * a).astype(np.uint8)
        return fr

    # 1B: Bride on swing (ref 19-23s)
    t1b = mk_txt(lambda d: (
        draw_tracked_text(d, "BRIDE", (520, 460), get_font("serif_en", 36), fill=(172, 226, 218, 235), tracking=12),
        draw_tracked_text(d, bride, (520, 560), get_font("serif_kr_bold", 96), fill=(242, 248, 246, 248), tracking=14),
        draw_tracked_text(d, cfg.get("bride_en", "Shinwon"), (520, 650), get_font("script", 58), fill=(172, 226, 218, 235))
    ))

    def gen_1b(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(swing, tn, 1.0, 1.10, pan_x=(-0.025, 0.02))
        fr = alpha_composite_rgb(fr, t1b, smoothstep(0.1, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.40, offset=40)
        return particles.draw(fr, t + 5.0, mode="warm", opacity=0.40)

    # 1C: Groom on pastel pink hill (ref 25-27s)
    t1c = mk_txt(lambda d: (
        draw_tracked_text(d, "GROOM", (1380, 460), get_font("serif_en", 36), fill=(244, 186, 206, 235), tracking=12),
        draw_tracked_text(d, groom, (1380, 560), get_font("serif_kr_bold", 96), fill=(250, 242, 246, 248), tracking=14),
        draw_tracked_text(d, cfg.get("groom_en", "Bongjun"), (1380, 650), get_font("script", 58), fill=(244, 186, 206, 235))
    ))

    def gen_1c(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(groom_bg, tn, 1.0, 1.10, pan_x=(0.025, -0.02))
        fr = alpha_composite_rgb(fr, t1c, smoothstep(0.1, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.42, offset=80)
        return particles.draw(fr, t + 10.0, mode="warm", opacity=0.40)

    render_crossfade_sequence_frames([gen_1a, gen_1b, gen_1c], frames_list, xf, out_path, fps=fps)


# =====================================================================
# SECTION 2 & 6: Soft-Edge Romantic Photos + Short Animated "Marry Me" Wreath
# =====================================================================
def render_v3_photos_section(cfg: dict, items: list, wreath_style: str, frames_list: list, xf: int, out_path: str, fps: int = 30):
    bokeh = StockOverlay("bokeh2_mixkit.mp4", max_frames=160)
    leak = StockOverlay("lightleak_mixkit.mp4", max_frames=160)
    sparkles = StockOverlay("sparkles_mixkit.mp4", max_frames=160)
    particles = ParticleField(n_dust=34, n_petals=14, seed=222 if wreath_style == "rose" else 666)
    wreath_rgba = make_watercolor_wreath_rgba(260)

    gens = []
    for idx, item in enumerate(items):
        if idx == 2:
            # Animated short dark "Marry Me" card (ref 39-41s or 137-139s)
            if wreath_style == "gold":
                gold_im = cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "golden_laurel_wreath.jpg")), cv2.COLOR_BGR2RGB)
                bg_card = np.zeros((1215, 2160, 3), dtype=np.uint8)
                bg_card[:, :] = (16, 22, 42)
                gsz = 780
                g_rs = cv2.resize(gold_im, (gsz, gsz), interpolation=cv2.INTER_LANCZOS4)
                x0, y0 = (2160 - gsz) // 2, (1215 - gsz) // 2
                # Smooth radial mask so square edges blend seamlessly into navy
                yy, xx = np.mgrid[0:gsz, 0:gsz].astype(np.float32)
                r = np.sqrt(((xx - gsz/2)/(gsz*0.48))**2 + ((yy - gsz/2)/(gsz*0.48))**2)
                m = np.clip((1.0 - r) * 5.0, 0.0, 1.0)[:, :, None]
                bg_card[y0:y0+gsz, x0:x0+gsz] = (bg_card[y0:y0+gsz, x0:x0+gsz]*(1-m) + g_rs*m).astype(np.uint8)
                accent = (240, 214, 148, 250)
            else:
                bg_card = np.zeros((1215, 2160, 3), dtype=np.uint8)
                bg_card[:, :] = (20, 22, 34)
                accent = (242, 178, 166, 250)

            wr_big = make_watercolor_wreath_rgba(540)
            txt_ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            d = ImageDraw.Draw(txt_ov)
            draw_tracked_text(d, "Marry Me", (W // 2, H // 2 - 14), get_font("script", 88), fill=accent)
            draw_tracked_text(d, f"{cfg['groom']}  ♥  {cfg['bride']}", (W // 2, H // 2 + 56), get_font("serif_kr", 26), fill=(234, 226, 218, 232), tracking=8)

            def make_inter(bg_c=bg_card, is_gold=(wreath_style == "gold"), ov_t=txt_ov, wr=wr_big):
                def _g(fi, nf):
                    t = fi / float(fps)
                    tn = fi / float(max(1, nf - 1))
                    # Dynamic zoom-in & blur-to-sharp reveal (matching ref 39s->41s!)
                    fr = ken_burns_frame(bg_c, tn, 0.94, 1.10)
                    if not is_gold:
                        sc = 0.85 + 0.20 * ease_in_out_sine(tn)
                        rot = -10.0 + 20.0 * ease_in_out_sine(tn)
                        sz = int(round(wr.width * sc))
                        w_rot = wr.resize((sz, sz), Image.Resampling.BILINEAR).rotate(rot, resample=Image.Resampling.BICUBIC, expand=True)
                        tmp = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                        tmp.alpha_composite(w_rot, (W // 2 - w_rot.width // 2, H // 2 - w_rot.height // 2))
                        fr = alpha_composite_rgb(fr, tmp, smoothstep(0.0, 0.35, tn))
                    fr = alpha_composite_rgb(fr, ov_t, smoothstep(0.15, 0.55, tn))
                    # Blur-to-sharp settle in first 0.5s
                    if tn < 0.22:
                        sig = max(0.5, (1.0 - tn / 0.22) * 8.0)
                        fr = cv2.GaussianBlur(fr, (0, 0), sigmaX=sig, sigmaY=sig)
                    fr = sparkles.blend(fr, fi, opacity=0.42, offset=30)
                    return particles.draw(fr, t + 12.0, mode="warm", opacity=0.35)
                return _g
            gens.append(make_inter())

        rgb = load_rgb(os.path.join(cfg["input_dir"], item["file"]))
        ov_stock = leak if idx % 2 == 0 else bokeh
        badge = item.get("badge", f"{cfg['groom']} ♥ {cfg['bride']}\n{cfg['date']}" if idx == 0 else "")
        gens.append(_render_parallax_photo(
            rgb, item["file"], wreath_rgba, badge, ov_stock, particles,
            fps=fps, mode=item.get("mode", "portrait_feathered"), seed_off=idx * 11.0
        ))

    render_crossfade_sequence_frames(gens, frames_list, xf, out_path, fps=fps)


# =====================================================================
# SECTION 3: Parallax Polaroid Collage + Aqua & Peach Watercolor Washes (Ref 55-83s)
# =====================================================================
def render_v3_polaroids(cfg: dict, items: list, frames_list: list, xf: int, out_path: str, fps: int = 30):
    bokeh = StockOverlay("bokeh2_mixkit.mp4", max_frames=160)
    particles = ParticleField(n_dust=28, n_petals=10, seed=333)
    loaded = [load_rgb(os.path.join(cfg["input_dir"], it["file"])) for it in items]

    def make_wash_gen(tint, accent, text_kr, text_en, seed):
        wash = make_paper_canvas(2160, 1215, tint=tint, seed=seed)
        yy, xx = np.mgrid[0:1215, 0:2160].astype(np.float32)
        b1 = np.exp(-(((xx / 2160 - 0.35) / 0.42) ** 2 + ((yy / 1215 - 0.4) / 0.45) ** 2))
        b2 = np.exp(-(((xx / 2160 - 0.72) / 0.38) ** 2 + ((yy / 1215 - 0.65) / 0.42) ** 2))
        wash = np.clip(wash.astype(np.float32) + (b1 + b2)[:, :, None] * np.array(accent, dtype=np.float32), 0, 255).astype(np.uint8)
        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        draw_tracked_text(d, text_kr, (W // 2, H // 2 - 20), get_font("serif_kr", 46), fill=(76, 86, 94, 240), tracking=8)
        draw_tracked_text(d, text_en, (W // 2, H // 2 + 44), get_font("script", 50), fill=(118, 126, 134, 220))
        def _g(fi, nf):
            t = fi / float(fps)
            tn = fi / float(max(1, nf - 1))
            fr = ken_burns_frame(wash, tn, 1.0, 1.09, pan_x=(-0.025, 0.025))
            fr = alpha_composite_rgb(fr, ov, smoothstep(0.12, 0.45, tn))
            return particles.draw(fr, t + seed, mode="petals", opacity=0.45)
        return _g

    gens = []
    for i, item in enumerate(items):
        if i == 2:
            gens.append(make_wash_gen((218, 242, 248), (22, 12, 4), "소중한 우리의 추억", "Our Precious Memories", 66))

        rgb = loaded[i]
        # v4: optional explicit, distinct secondary-polaroid and blurred-background photos.
        # Without these keys the original v3 behaviour (next item, wrapping) is kept.
        if item.get("secondary"):
            sec = load_rgb(os.path.join(cfg["input_dir"], item["secondary"]))
        else:
            sec = loaded[(i + 1) % len(loaded)]
        if item.get("background"):
            bg_src = load_rgb(os.path.join(cfg["input_dir"], item["background"]))
        else:
            bg_src = sec
        # Build background blurred collage canvas (moves at 0.5x speed)
        bg_p = apply_wedding_grade(smart_crop_rgb(bg_src, 2160, 1215, cache_key=f"p3_bg_{i}"), 0.88)
        bg_p = cv2.GaussianBlur(bg_p, (0, 0), sigmaX=28, sigmaY=28)
        paper = make_paper_canvas(2160, 1215, tint=(246, 240, 230), seed=35 + i)
        bg_hi = cv2.addWeighted(paper, 0.62, bg_p, 0.38, 0)

        # Build foreground sharp Polaroid + secondary Polaroid (gliding independently for parallax!)
        is_land = rgb.shape[1] > rgb.shape[0]
        iw, ih = (680, 520) if is_land else (520, 650)
        pol_main = build_polaroid_rgba(smart_crop_rgb(rgb, iw, ih, cache_key=f"p3_m_{i}", headroom=0.25), iw, ih, caption=item.get("caption_kr", ""), angle=-4.0 if i % 2 == 0 else 4.0)
        pol_sec = build_polaroid_rgba(smart_crop_rgb(sec, 380, 460, cache_key=f"p3_s_{i}", headroom=0.25), 380, 460, caption="", angle=7.5 if i % 2 == 0 else -7.5)
        pol_sec = pol_sec.filter(ImageFilter.GaussianBlur(radius=2.5))

        cap_bar = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(cap_bar)
        d.rectangle([0, H - 72, W, H], fill=(252, 248, 242, 238))
        draw_tracked_text(d, f"OUR MEMORIES  ·  {item.get('caption_en', 'PRECIOUS MOMENTS')}", (W // 2, H - 36), get_font("serif_en", 24), fill=(116, 102, 90, 235), tracking=7)

        def make_pol(bg_s=bg_hi, pm=pol_main, ps=pol_sec, bar=cap_bar, idx=i):
            def _g(fi, nf):
                t = fi / float(fps)
                tn = fi / float(max(1, nf - 1))
                e = ease_in_out_sine(tn)
                dir_x = 1.0 if idx % 2 == 0 else -1.0
                # Background glides one way
                fr = ken_burns_frame(bg_s, tn, 1.02, 1.12, pan_x=(-0.03 * dir_x, 0.03 * dir_x))
                ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                # Secondary Polaroid drifts gently
                sx = int((240 if idx % 2 == 0 else W - ps.width - 240) - dir_x * (e - 0.5) * 90)
                sy = int((H - ps.height) // 2 + 20 + (e - 0.5) * 30)
                ov.alpha_composite(ps, (max(0, min(W - 10, sx)), max(0, min(H - 10, sy))))
                # Main Polaroid glides smoothly across center + subtle scale-in
                sc = 0.94 + 0.09 * e
                mw, mh = int(pm.width * sc), int(pm.height * sc)
                pm_s = pm.resize((mw, mh), Image.Resampling.BILINEAR)
                mx = int(W // 2 - mw // 2 + dir_x * (e - 0.5) * 140)
                my = int((H - 60) // 2 - mh // 2 - (e - 0.5) * 24)
                ov.alpha_composite(pm_s, (max(0, min(W - 10, mx)), max(0, min(H - 10, my))))
                fr = alpha_composite_rgb(fr, ov, 1.0)
                fr = alpha_composite_rgb(fr, bar, 1.0)
                fr = bokeh.blend(fr, fi, opacity=0.28, offset=idx * 25)
                return particles.draw(fr, t + idx * 7.0, mode="warm", opacity=0.35)
            return _g
        gens.append(make_pol())

    # Ending peach watercolor wash (ref 79-83s)
    gens.append(make_wash_gen((248, 226, 208), (16, 10, 6), "함께 걸어온 계절", "Every Season With You", 81))
    render_crossfade_sequence_frames(gens, frames_list, xf, out_path, fps=fps)


# =====================================================================
# SECTION 4 & 7: Interior White Frame Mockups + Quick "Marry me" Reveal (Ref 83-111s, 153-183s)
# =====================================================================
def render_v3_interior_gallery(cfg: dict, screens: list, frames_list: list, xf: int, out_path: str, fps: int = 30):
    with open(os.path.join(SCENE_DIR, "frame_coords.json")) as fp:
        coords = json.load(fp)
    leak = StockOverlay("lightleak_mixkit.mp4", max_frames=160)
    sparkles = StockOverlay("sparkles_mixkit.mp4", max_frames=160)
    particles = ParticleField(n_dust=30, n_petals=8, seed=444)

    # Quick 2.5s "Marry me" coral title reveal on dreamy white bridal bokeh (ref 85-87s, 153-157s)
    bg_t = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, screens[0]["room"])), cv2.COLOR_BGR2RGB), (2160, 1215))
    bg_t = cv2.GaussianBlur(bg_t, (0, 0), sigmaX=28, sigmaY=28)
    bg_t = cv2.addWeighted(bg_t, 0.75, np.full_like(bg_t, (252, 248, 244)), 0.25, 0)
    t_ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    td = ImageDraw.Draw(t_ov)
    draw_tracked_text(td, "Marry me", (W // 2, H // 2 - 10), get_font("script", 118), fill=(224, 124, 108, 248), shadow=(2, 3, (255, 255, 255, 190)))
    draw_tracked_text(td, f"{cfg['groom']}  ♥  {cfg['bride']}   ·   {cfg['date']}", (W // 2, H // 2 + 72), get_font("serif_kr", 26), fill=(112, 98, 90, 232), tracking=5)

    def gen_title(fi, nf):
        t = fi / float(fps)
        tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(bg_t, tn, 1.0, 1.12, pan_x=(-0.02, 0.02))
        fr = alpha_composite_rgb(fr, t_ov, smoothstep(0.08, 0.42, tn))
        fr = sparkles.blend(fr, fi, opacity=0.30, offset=15)
        return particles.draw(fr, t, mode="petals", opacity=0.40)

    gens = [gen_title]

    # Right-edge subtle editorial wedding border (matching ref 89-107s, 165-179s)
    border_ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(border_ov)
    bd.line([(W - 76, 90), (W - 76, H - 90)], fill=(192, 180, 166, 155), width=2)
    draw_tracked_text(bd, cfg["date"], (W - 115, H - 62), get_font("serif_en", 22), fill=(124, 112, 100, 210), tracking=5, align="right")

    for idx, scr in enumerate(screens):
        if scr.get("kind") == "diptych":
            cw, ch = 2160, 1215
            canvas = make_paper_canvas(cw, ch, tint=(247, 243, 237), seed=77)
            pil = Image.fromarray(canvas).convert("RGBA")
            pw, ph = 720, 920
            gap = 76
            x_left = (cw - (pw * 2 + gap)) // 2
            y0 = (ch - ph) // 2 - 18
            for pi, fname in enumerate(scr["photos"]):
                rgb = load_rgb(os.path.join(cfg["input_dir"], fname))
                crop = apply_wedding_grade(smart_crop_rgb(rgb, pw, ph, cache_key=fname + "_dip3", headroom=0.25), 0.85)
                x = x_left + pi * (pw + gap)
                sh = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
                ImageDraw.Draw(sh).rectangle([x + 8, y0 + 12, x + pw + 8, y0 + ph + 12], fill=(42, 34, 28, 48))
                sh = sh.filter(ImageFilter.GaussianBlur(radius=20))
                pil = Image.alpha_composite(pil, sh)
                d = ImageDraw.Draw(pil)
                d.rectangle([x - 10, y0 - 10, x + pw + 10, y0 + ph + 10], fill=(254, 252, 249, 255), outline=(226, 218, 208, 255), width=2)
                pil.paste(Image.fromarray(crop), (x, y0))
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
                photos_cropped.append(smart_crop_rgb(rgb, max(128, fw), max(128, fh), cache_key=f"v3_{room_name}_{fname}", headroom=0.25))
            hi = composite_into_room(room_path, quads, photos_cropped, upscale=1.75)
            hi = apply_wedding_grade(hi, 0.55)

        pan = scr.get("pan", (-0.03, 0.03) if idx % 2 == 0 else (0.03, -0.03))
        z0, z1 = scr.get("zoom", (1.01, 1.12))

        def make_g(src=hi, p=pan, zs=z0, ze=z1, s_off=idx * 9.0):
            def _g(fi, nf):
                t = fi / float(fps)
                tn = fi / float(max(1, nf - 1))
                fr = ken_burns_frame(src, tn, zs, ze, pan_x=p)
                fr = alpha_composite_rgb(fr, border_ov, 0.85)
                fr = leak.blend(fr, fi, opacity=0.24, offset=int(s_off * 13))
                return particles.draw(fr, t + s_off, mode="warm", opacity=0.34)
            return _g
        gens.append(make_g())

    render_crossfade_sequence_frames(gens, frames_list, xf, out_path, fps=fps)


# =====================================================================
# SECTION 5: Animated Chalkboard 2 (Ref 111-126s: Streetlamp, Golden Hands, Couple+Hearts)
# =====================================================================
def render_v3_ch5_chalkboard2(cfg: dict, frames_list: list, xf: int, out_path: str, fps: int = 30):
    sparkles = StockOverlay("sparkles_mixkit.mp4", max_frames=160)
    particles = ParticleField(n_dust=42, n_petals=0, seed=555)
    lamp = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_2_streetlamp.jpg")), cv2.COLOR_BGR2RGB), (2160, 1215))
    hands = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_2_hands.jpg")), cv2.COLOR_BGR2RGB), (2160, 1215))
    couple = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_2_couple_hearts.jpg")), cv2.COLOR_BGR2RGB), (2160, 1215))

    def mk(fn):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        fn(ImageDraw.Draw(im))
        return im

    t5a = mk(lambda d: (
        draw_tracked_text(d, "우리의 만남", (460, 490), get_font("serif_kr", 52), fill=(182, 232, 232, 245), tracking=8),
        draw_tracked_text(d, "First Meeting", (460, 565), get_font("script", 48), fill=(214, 236, 236, 220))
    ))
    t5b = mk(lambda d: (
        draw_tracked_text(d, "서로의 손을 잡고", (1360, 490), get_font("serif_kr", 50), fill=(248, 224, 174, 245), tracking=7),
        draw_tracked_text(d, "Hand in Hand", (1360, 565), get_font("script", 50), fill=(244, 212, 152, 225))
    ))
    t5c = mk(lambda d: (
        draw_tracked_text(d, "사랑의 약속", (390, 620), get_font("serif_kr", 48), fill=(248, 210, 206, 245), tracking=8),
        draw_tracked_text(d, "Promise of Love", (390, 690), get_font("script", 46), fill=(244, 198, 194, 225))
    ))

    def gen_5a(fi, nf):
        t = fi / float(fps); tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(lamp, tn, 1.0, 1.11, pan_x=(-0.025, 0.02))
        fr = alpha_composite_rgb(fr, t5a, smoothstep(0.10, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.38, offset=10)
        return particles.draw(fr, t, mode="warm", opacity=0.35)

    def gen_5b(fi, nf):
        t = fi / float(fps); tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(hands, tn, 1.0, 1.11, pan_x=(0.025, -0.02))
        fr = alpha_composite_rgb(fr, t5b, smoothstep(0.10, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.42, offset=50)
        return particles.draw(fr, t + 5.0, mode="warm", opacity=0.38)

    def gen_5c(fi, nf):
        t = fi / float(fps); tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(couple, tn, 1.0, 1.10, pan_x=(-0.015, 0.015))
        fr = _draw_rising_hearts(fr, t, color=(248, 182, 178), count=18, seed=53)
        fr = alpha_composite_rgb(fr, t5c, smoothstep(0.10, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.36, offset=90)
        return fr

    render_crossfade_sequence_frames([gen_5a, gen_5b, gen_5c], frames_list, xf, out_path, fps=fps)


# =====================================================================
# SECTION 8: Starry Quote + Chalkboard 3 (Ref 183-212s: Starry, Hug, Wreath, Moon)
# =====================================================================
def render_v3_ch8_chalkboard3(cfg: dict, frames_list: list, xf: int, out_path: str, fps: int = 30):
    sparkles = StockOverlay("sparkles_mixkit.mp4", max_frames=160)
    particles = ParticleField(n_dust=44, n_petals=0, seed=888)
    hug = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_3_hug.jpg")), cv2.COLOR_BGR2RGB), (2160, 1215))
    chalk_base = _make_chalk_base(83)
    moon = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "chalk_bg_3_moon.jpg")), cv2.COLOR_BGR2RGB), (2160, 1215))

    # Deep starry indigo sky (ref 183s)
    starry = np.zeros((1215, 2160, 3), dtype=np.uint8)
    starry[:, :] = (24, 34, 62)
    rng = np.random.default_rng(183)
    for _ in range(380):
        sx, sy = int(rng.uniform(0, 2160)), int(rng.uniform(0, 1215))
        sr = int(rng.choice([1, 1, 2, 2, 3]))
        col = (245, 224, 198) if rng.random() > 0.4 else (200, 220, 250)
        cv2.circle(starry, (sx, sy), sr, col, -1, cv2.LINE_AA)

    def mk(fn):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        fn(ImageDraw.Draw(im))
        return im

    t8a = mk(lambda d: (
        draw_tracked_text(d, "WITH ALL MY HEART", (W // 2, H // 2 - 58), get_font("serif_en", 26), fill=(224, 210, 198, 220), tracking=10),
        draw_tracked_text(d, "I'll love you with every beat of my heart.", (W // 2, H // 2 + 12), get_font("script", 72), fill=(246, 196, 182, 248))
    ))
    t8b = mk(lambda d: (
        draw_tracked_text(d, "행복한 모든 순간을", (1340, 470), get_font("serif_kr", 48), fill=(248, 228, 196, 245), tracking=6),
        draw_tracked_text(d, "함께 걸어가겠습니다", (1340, 548), get_font("serif_kr", 48), fill=(248, 220, 188, 245), tracking=6)
    ))
    t8c = mk(lambda d: draw_tracked_text(
        d, "그대와 함께하는 매일이", (W // 2, H // 2), get_font("serif_kr", 48), fill=(246, 238, 230, 248), tracking=6
    ))
    t8d = mk(lambda d: (
        draw_tracked_text(d, "내겐 전부인 사람", (410, 490), get_font("serif_kr", 46), fill=(248, 232, 222, 245), tracking=6),
        draw_tracked_text(d, "Forever & Always", (1500, 490), get_font("script", 54), fill=(246, 210, 198, 238))
    ))

    def gen_8a(fi, nf):
        t = fi / float(fps); tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(starry, tn, 1.0, 1.11)
        fr = alpha_composite_rgb(fr, t8a, smoothstep(0.08, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.45, offset=20)
        return particles.draw(fr, t, mode="warm", opacity=0.40)

    def gen_8b(fi, nf):
        t = fi / float(fps); tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(hug, tn, 1.0, 1.11, pan_x=(-0.02, 0.02))
        fr = _draw_rising_hearts(fr, t, color=(248, 214, 152), count=16, seed=82)
        fr = alpha_composite_rgb(fr, t8b, smoothstep(0.10, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.38, offset=60)
        return fr

    # 8C: Progressive circular chalk wreath drawing itself around Korean text (ref 201-203s)
    ang_pts = np.linspace(-math.pi/2, 1.5*math.pi, 180)
    circ_pts = np.stack([W * 0.5 + np.cos(ang_pts) * 320, H * 0.5 + np.sin(ang_pts) * 320], axis=1).astype(np.int32)
    circ_pts2 = np.stack([W * 0.5 + np.cos(ang_pts) * 336, H * 0.5 + np.sin(ang_pts) * 336], axis=1).astype(np.int32)

    def gen_8c(fi, nf):
        t = fi / float(fps); tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(chalk_base, tn, 1.0, 1.09)
        p = smoothstep(0.05, 0.80, tn)
        ov = fr.copy()
        n = max(2, int(len(circ_pts) * p))
        cv2.polylines(ov, [circ_pts[:n]], False, (226, 224, 218), 3, cv2.LINE_AA)
        cv2.polylines(ov, [circ_pts2[:n]], False, (238, 198, 192), 2, cv2.LINE_AA)
        # Small chalk leaves along drawn arc
        for k in range(0, n, 10):
            px, py = int(circ_pts[k, 0]), int(circ_pts[k, 1])
            cv2.circle(ov, (px, py), 5, (234, 218, 210), -1, cv2.LINE_AA)
        fr = cv2.addWeighted(fr, 0.25, ov, 0.75, 0)
        fr = alpha_composite_rgb(fr, t8c, smoothstep(0.15, 0.50, tn))
        fr = sparkles.blend(fr, fi, opacity=0.40, offset=100)
        return particles.draw(fr, t + 15.0, mode="warm", opacity=0.35)

    def gen_8d(fi, nf):
        t = fi / float(fps); tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(moon, tn, 1.0, 1.11, pan_y=(0.025, -0.025))
        fr = alpha_composite_rgb(fr, t8d, smoothstep(0.10, 0.45, tn))
        fr = sparkles.blend(fr, fi, opacity=0.42, offset=140)
        return particles.draw(fr, t + 20.0, mode="warm", opacity=0.42)

    render_crossfade_sequence_frames([gen_8a, gen_8b, gen_8c, gen_8d], frames_list, xf, out_path, fps=fps)


# =====================================================================
# SECTION 9: Animated Watercolor Sky Ending (Ref 212-225s)
# =====================================================================
def render_v3_ch9_ending(cfg: dict, frames_list: list, xf: int, out_path: str, fps: int = 30):
    sparkles = StockOverlay("sparkles_mixkit.mp4", max_frames=160)
    particles = ParticleField(n_dust=36, n_petals=18, seed=999)
    sky_hi = cv2.resize(cv2.cvtColor(cv2.imread(os.path.join(SCENE_DIR, "ending_sky_watercolor.jpg")), cv2.COLOR_BGR2RGB), (2160, 1215))

    groom, bride = cfg["groom"], cfg["bride"]
    date_spaced = cfg["date"].replace(".", " . ")

    def mk(fn):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        fn(ImageDraw.Draw(im))
        return im

    e_title = mk(lambda d: draw_tracked_text(
        d, "Marry me", (W // 2, 268), get_font("script", 148),
        fill=(216, 114, 100, 250), shadow=(2, 4, (255, 250, 246, 195))
    ))
    e_kr = mk(lambda d: draw_tracked_text(
        d, "나와 결혼해 줄래요?", (W // 2, 392), get_font("serif_kr", 44),
        fill=(62, 70, 80, 248), tracking=6, shadow=(1, 2, (255, 255, 255, 185))
    ))
    e_names = mk(lambda d: (
        d.line([(W // 2 - 100, 456), (W // 2 + 100, 456)], fill=(138, 150, 158, 215), width=2),
        draw_tracked_text(d, f"{groom}  ♥  {bride}", (W // 2, 518), get_font("serif_kr_bold", 58), fill=(48, 54, 62, 250), tracking=10),
        draw_tracked_text(d, date_spaced, (W // 2, 586), get_font("serif_en", 34), fill=(80, 88, 96, 244), tracking=8),
        draw_tracked_text(d, "HAPPY WEDDING DAY", (W // 2, 642), get_font("serif_en", 28), fill=(98, 108, 116, 236), tracking=10)
    ))

    def gen_sky(fi, nf):
        t = fi / float(fps); tn = fi / float(max(1, nf - 1))
        fr = ken_burns_frame(sky_hi, tn, 1.10, 1.0, pan_y=(-0.015, 0.015))
        fr = alpha_composite_rgb(fr, e_title, smoothstep(0.05, 0.25, tn))
        fr = alpha_composite_rgb(fr, e_kr, smoothstep(0.18, 0.38, tn))
        fr = alpha_composite_rgb(fr, e_names, smoothstep(0.32, 0.54, tn))
        fr = sparkles.blend(fr, fi, opacity=0.22, offset=30)
        fr = particles.draw(fr, t + 30.0, mode="petals", opacity=0.52)
        rem = (nf - 1 - fi) / float(fps)
        if rem < 2.2:
            a = smoothstep(0.0, 2.2, rem)
            white = np.full_like(fr, (250, 248, 245))
            fr = cv2.addWeighted(white, 1.0 - a, fr, a, 0)
        return fr

    render_crossfade_sequence_frames([gen_sky], frames_list, xf, out_path, fps=fps)
