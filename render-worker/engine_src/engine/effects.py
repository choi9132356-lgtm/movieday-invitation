"""Visual effects, luxury typography, color grading, polaroids, and interior frame compositing."""
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1920, 1080
_ENGINE_ROOT = os.environ.get("WEDDING_ENGINE_ROOT", "/workspace/wedding_engine")
FONT_DIR = os.path.join(_ENGINE_ROOT, "assets", "fonts")
SCENE_DIR = os.path.join(_ENGINE_ROOT, "assets", "scenes")

FONTS = {
    "script": os.path.join(FONT_DIR, "GreatVibes-Regular.ttf"),
    "serif_en": os.path.join(FONT_DIR, "CormorantGaramond-Italic.ttf"),
    "serif_kr": os.path.join(FONT_DIR, "GowunBatang-Regular.ttf"),
    "serif_kr_bold": os.path.join(FONT_DIR, "GowunBatang-Bold.ttf"),
    "hand_kr": os.path.join(FONT_DIR, "NanumPenScript-Regular.ttf"),
}

_FONT_CACHE = {}


def get_font(key: str, size: int) -> ImageFont.FreeTypeFont:
    k = (key, size)
    if k not in _FONT_CACHE:
        _FONT_CACHE[k] = ImageFont.truetype(FONTS[key], size)
    return _FONT_CACHE[k]


def ease_in_out_sine(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 0.5 - 0.5 * math.cos(math.pi * t)


def ease_out_cubic(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 1.0 - (1.0 - t) ** 3


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 <= edge0:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


# Precompute warm Korean wedding film grade LUT (low-contrast lifted blacks, warm ivory highlights)
def _build_film_luts():
    x = np.arange(256, dtype=np.float32) / 255.0
    # Gentle S-curve with lifted matte blacks (+0.032) and creamy soft highlight roll-off
    base = 0.032 + 0.945 * (0.5 * x + 0.5 * (x * x * (3.0 - 2.0 * x)))
    lut_r = np.clip((base * 1.028 + 0.008) * 255.0, 0, 255).astype(np.uint8)
    lut_g = np.clip((base * 1.006 + 0.004) * 255.0, 0, 255).astype(np.uint8)
    lut_b = np.clip((base * 0.968 + 0.006) * 255.0, 0, 255).astype(np.uint8)
    return lut_r, lut_g, lut_b


_LUT_R, _LUT_G, _LUT_B = _build_film_luts()


def apply_wedding_grade(rgb: np.ndarray, strength: float = 0.85) -> np.ndarray:
    """Apply subtle warm low-contrast Korean bridal film color grade."""
    graded = np.empty_like(rgb)
    graded[:, :, 0] = _LUT_R[rgb[:, :, 0]]
    graded[:, :, 1] = _LUT_G[rgb[:, :, 1]]
    graded[:, :, 2] = _LUT_B[rgb[:, :, 2]]
    # Slight desaturation (93%) for refined editorial cohesion
    gray = cv2.cvtColor(graded, cv2.COLOR_RGB2GRAY)
    graded = cv2.addWeighted(graded, 0.93, cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB), 0.07, 0)
    if strength < 0.99:
        return cv2.addWeighted(rgb, 1.0 - strength, graded, strength, 0)
    return graded


# Precompute soft vignette mask (1920x1080)
def _build_vignette_mask(w=W, h=H):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx - w * 0.5) / (w * 0.5)
    ny = (yy - h * 0.5) / (h * 0.5)
    r2 = nx * nx * 0.85 + ny * ny * 1.05
    vig = np.clip(1.0 - 0.22 * np.maximum(0.0, r2 - 0.35), 0.72, 1.0)
    return vig[:, :, None].astype(np.float32)


_VIG_MASK = _build_vignette_mask()


def apply_soft_vignette(rgb: np.ndarray, warm_cream: bool = True) -> np.ndarray:
    """Apply subtle refined vignette (warm creamy or soft dark)."""
    if warm_cream:
        out = rgb.astype(np.float32) * (0.35 + 0.65 * _VIG_MASK) + (1.0 - _VIG_MASK) * np.array([250, 244, 236], dtype=np.float32) * 0.35
        return np.clip(out, 0, 255).astype(np.uint8)
    return np.clip(rgb.astype(np.float32) * _VIG_MASK, 0, 255).astype(np.uint8)


# Precompute warm organic light leak texture (1920x1080 float32)
def _build_light_leak(w=W, h=H):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    # Warm golden-peach glow in upper-left & soft blush in lower-right
    d1 = np.exp(-(((xx / w - 0.12) / 0.32) ** 2 + ((yy / h - 0.18) / 0.42) ** 2))
    d2 = np.exp(-(((xx / w - 0.88) / 0.28) ** 2 + ((yy / h - 0.82) / 0.38) ** 2))
    leak = np.zeros((h, w, 3), dtype=np.float32)
    leak[:, :, 0] = 255.0 * (0.85 * d1 + 0.65 * d2)
    leak[:, :, 1] = 210.0 * (0.78 * d1 + 0.55 * d2)
    leak[:, :, 2] = 160.0 * (0.55 * d1 + 0.50 * d2)
    return leak


_LIGHT_LEAK = _build_light_leak()


def add_light_leak(rgb: np.ndarray, intensity: float = 0.18) -> np.ndarray:
    """Screen-blend subtle warm sunlit light leak."""
    if intensity <= 0.005:
        return rgb
    out = rgb.astype(np.float32) + _LIGHT_LEAK * intensity * (1.0 - rgb.astype(np.float32) / 255.0)
    return np.clip(out, 0, 255).astype(np.uint8)


# Deterministic floating dust motes & soft luminous petals
class ParticleField:
    def __init__(self, n_dust: int = 38, n_petals: int = 10, seed: int = 42):
        rng = np.random.default_rng(seed)
        self.dust_x = rng.uniform(0, W, n_dust)
        self.dust_y = rng.uniform(0, H, n_dust)
        self.dust_r = rng.uniform(1.8, 4.8, n_dust)
        self.dust_vx = rng.uniform(-12, 16, n_dust)
        self.dust_vy = rng.uniform(-18, -6, n_dust)
        self.dust_phase = rng.uniform(0, 2 * math.pi, n_dust)

        self.pet_x = rng.uniform(0, W, n_petals)
        self.pet_y = rng.uniform(0, H, n_petals)
        self.pet_vx = rng.uniform(14, 34, n_petals)
        self.pet_vy = rng.uniform(18, 36, n_petals)
        self.pet_sz = rng.uniform(6, 12, n_petals)
        self.pet_phase = rng.uniform(0, 2 * math.pi, n_petals)

    def draw(self, rgb: np.ndarray, t: float, mode: str = "warm", opacity: float = 0.45) -> np.ndarray:
        """Render subtle soft-focus dust motes (and optional petals) onto rgb."""
        overlay = rgb.copy()
        # Dust motes
        color_dust = (255, 248, 232) if mode == "warm" else (245, 248, 255)
        for i in range(len(self.dust_x)):
            x = int((self.dust_x[i] + self.dust_vx[i] * t + 14.0 * math.sin(t * 0.7 + self.dust_phase[i])) % W)
            y = int((self.dust_y[i] + self.dust_vy[i] * t) % H)
            twinkle = 0.45 + 0.55 * math.sin(t * 1.4 + self.dust_phase[i])
            if twinkle < 0.2:
                continue
            r = int(round(self.dust_r[i]))
            cv2.circle(overlay, (x, y), r, color_dust, -1, lineType=cv2.LINE_AA)

        # Delicate soft blush/ivory petals
        if mode == "petals":
            for i in range(len(self.pet_x)):
                x = int((self.pet_x[i] + self.pet_vx[i] * t + 28.0 * math.sin(t * 0.9 + self.pet_phase[i])) % W)
                y = int((self.pet_y[i] + self.pet_vy[i] * t) % H)
                ang = (t * 32.0 + self.pet_phase[i] * 57.0) % 360.0
                ax = int(self.pet_sz[i])
                ay = max(3, int(self.pet_sz[i] * 0.48))
                cv2.ellipse(overlay, (x, y), (ax, ay), ang, 0, 360, (255, 236, 238), -1, lineType=cv2.LINE_AA)

        return cv2.addWeighted(rgb, 1.0 - opacity * 0.55, overlay, opacity * 0.55, 0)


def ken_burns_frame(src_hi: np.ndarray, t_norm: float, zoom_start: float = 1.0, zoom_end: float = 1.07,
                    pan_x: tuple = (0.0, 0.0), pan_y: tuple = (0.0, 0.0), out_w: int = W, out_h: int = H) -> np.ndarray:
    """Sub-pixel smooth Ken Burns zoom/pan using continuous float warpAffine (ZERO jitter)."""
    e = ease_in_out_sine(t_norm)
    sh, sw = src_hi.shape[:2]
    zoom = zoom_start + (zoom_end - zoom_start) * e
    px = pan_x[0] + (pan_x[1] - pan_x[0]) * e
    py = pan_y[0] + (pan_y[1] - pan_y[0]) * e

    # Base scale so src_hi covers out_w x out_h at zoom=1.0
    base_scale = max(out_w / float(sw), out_h / float(sh))
    scale = base_scale * zoom

    cx_src = sw * (0.5 + px)
    cy_src = sh * (0.5 + py)
    tx = out_w * 0.5 - cx_src * scale
    ty = out_h * 0.5 - cy_src * scale

    M = np.array([[scale, 0.0, tx], [0.0, scale, ty]], dtype=np.float32)
    return cv2.warpAffine(src_hi, M, (out_w, out_h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT101)


def draw_tracked_text(draw: ImageDraw.ImageDraw, text: str, center_xy: tuple, font: ImageFont.FreeTypeFont,
                      fill: tuple, tracking: float = 0.0, align: str = "center", shadow: tuple = None):
    """Draw crisp text with optional letter-spacing (tracking) and soft shadow."""
    if tracking == 0.0:
        bbox = draw.textbbox((0, 0), text, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        x = center_xy[0] - tw / 2.0 if align == "center" else (center_xy[0] - tw if align == "right" else center_xy[0])
        y = center_xy[1] - th / 2.0 - bbox[1]
        if shadow:
            draw.text((x + shadow[0], y + shadow[1]), text, font=font, fill=shadow[2])
        draw.text((x, y), text, font=font, fill=fill)
        return

    widths = [draw.textlength(ch, font=font) for ch in text]
    total_w = sum(widths) + tracking * max(0, len(text) - 1)
    bbox = draw.textbbox((0, 0), text, font=font)
    th = bbox[3] - bbox[1]
    x = center_xy[0] - total_w / 2.0 if align == "center" else (center_xy[0] - total_w if align == "right" else center_xy[0])
    y = center_xy[1] - th / 2.0 - bbox[1]
    cur_x = x
    for ch, cw in zip(text, widths):
        if shadow:
            draw.text((cur_x + shadow[0], y + shadow[1]), ch, font=font, fill=shadow[2])
        draw.text((cur_x, y), ch, font=font, fill=fill)
        cur_x += cw + tracking


def alpha_composite_rgb(bg_rgb: np.ndarray, fg_rgba: Image.Image, opacity: float = 1.0) -> np.ndarray:
    """Fast numpy alpha blend of PIL RGBA overlay onto RGB frame."""
    if opacity <= 0.005:
        return bg_rgb
    arr = np.array(fg_rgba, dtype=np.float32)
    alpha = (arr[:, :, 3:4] / 255.0) * opacity
    out = bg_rgb.astype(np.float32) * (1.0 - alpha) + arr[:, :, :3] * alpha
    return np.clip(out, 0, 255).astype(np.uint8)


def make_paper_canvas(w: int = 2160, h: int = 1215, tint=(246, 242, 235), seed: int = 7) -> np.ndarray:
    """Generate a tactile fine-art warm cotton/linen paper background."""
    rng = np.random.default_rng(seed)
    base = np.zeros((h, w, 3), dtype=np.float32)
    base[:, :] = np.array(tint, dtype=np.float32)
    # Fine paper fiber grain
    noise = rng.normal(0.0, 2.8, (h, w, 1)).astype(np.float32)
    # Subtle soft warm radial paper variation
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    grad = -8.0 * (((xx / w - 0.5) ** 2 + (yy / h - 0.5) ** 2) * 2.0)
    out = base + noise + grad[:, :, None]
    return np.clip(out, 0, 255).astype(np.uint8)


def make_watercolor_wreath_rgba(size: int = 220) -> Image.Image:
    """Load the generated watercolor wreath and convert pure white background to smooth alpha."""
    p = os.path.join(SCENE_DIR, "watercolor_wreath_floral.jpg")
    im = Image.open(p).convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
    arr = np.array(im, dtype=np.float32)
    # Luminance-based alpha: pure white (250+) -> alpha 0, colored petals -> opaque
    dist_from_white = np.sqrt(np.mean((255.0 - arr) ** 2, axis=2))
    alpha = np.clip((dist_from_white - 8.0) * 5.2, 0, 255).astype(np.uint8)
    rgba = np.dstack([arr.astype(np.uint8), alpha])
    return Image.fromarray(rgba, mode="RGBA")


def build_polaroid_rgba(photo_rgb: np.ndarray, inner_w: int, inner_h: int, caption: str = "", angle: float = 0.0) -> Image.Image:
    """Build an authentic tilted Polaroid print with warm cream border, subtle shadow, and handwritten chin note."""
    pad_side = int(inner_w * 0.068)
    pad_top = int(inner_w * 0.068)
    pad_bot = int(inner_w * 0.22)
    pw = inner_w + pad_side * 2
    ph = inner_h + pad_top + pad_bot

    card = Image.new("RGBA", (pw, ph), (252, 250, 246, 255))
    # Subtle warm hairline border around the photo opening
    draw = ImageDraw.Draw(card)
    draw.rectangle([pad_side - 2, pad_top - 2, pad_side + inner_w + 1, pad_top + inner_h + 1], outline=(228, 222, 214, 255), width=2)
    p_im = Image.fromarray(apply_wedding_grade(photo_rgb, 0.75)).resize((inner_w, inner_h), Image.Resampling.LANCZOS)
    card.paste(p_im, (pad_side, pad_top))

    if caption:
        f = get_font("hand_kr", max(26, int(inner_w * 0.095)))
        draw_tracked_text(draw, caption, (pw // 2, pad_top + inner_h + pad_bot // 2 - 2), f, fill=(92, 82, 74, 235))

    # Add generous margin for rotation + soft realistic drop shadow
    margin = 80
    big = Image.new("RGBA", (pw + margin * 2, ph + margin * 2), (0, 0, 0, 0))
    # Shadow layer
    shadow = Image.new("RGBA", big.size, (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow)
    sdraw.rectangle([margin + 8, margin + 14, margin + pw + 8, margin + ph + 14], fill=(42, 34, 28, 95))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=18))
    big.paste(card, (margin, margin))

    rot_shadow = shadow.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    rot_card = big.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    return Image.alpha_composite(rot_shadow, rot_card)


def composite_into_room(room_path: str, quads: list, photos_rgb: list, upscale: float = 1.75) -> np.ndarray:
    """Perspective-warp photos into empty white picture frames with inner bevel shadow & soft glass sheen."""
    room = cv2.cvtColor(cv2.imread(room_path), cv2.COLOR_BGR2RGB)
    rh, rw = room.shape[:2]
    uw, uh = int(round(rw * upscale)), int(round(rh * upscale))
    canvas = cv2.resize(room, (uw, uh), interpolation=cv2.INTER_LANCZOS4).astype(np.float32)

    for q, photo in zip(quads, photos_rgb):
        dst_pts = np.array(q, dtype=np.float32) * upscale
        # Compute target frame dimensions from quad edges
        w_top = np.linalg.norm(dst_pts[1] - dst_pts[0])
        w_bot = np.linalg.norm(dst_pts[2] - dst_pts[3])
        h_left = np.linalg.norm(dst_pts[3] - dst_pts[0])
        h_right = np.linalg.norm(dst_pts[2] - dst_pts[1])
        fw = max(64, int(round(max(w_top, w_bot))))
        fh = max(64, int(round(max(h_left, h_right))))

        # Graded photo sized to fw x fh
        graded = apply_wedding_grade(cv2.resize(photo, (fw, fh), interpolation=cv2.INTER_LANCZOS4), 0.85).astype(np.float32)

        # Realistic inner bevel shadow along top and left edges of the picture frame
        yy, xx = np.mgrid[0:fh, 0:fw].astype(np.float32)
        sh_top = 1.0 - 0.24 * np.exp(-yy / max(8.0, fh * 0.032))
        sh_left = 1.0 - 0.20 * np.exp(-xx / max(8.0, fw * 0.032))
        sh_bot = 1.0 - 0.08 * np.exp(-(fh - 1 - yy) / max(6.0, fh * 0.02))
        sh_right = 1.0 - 0.08 * np.exp(-(fw - 1 - xx) / max(6.0, fw * 0.02))
        bevel = (sh_top * sh_left * sh_bot * sh_right)[:, :, None]
        graded = graded * bevel

        # Subtle diagonal glass sheen (4% soft highlight)
        sheen = np.exp(-(((xx / fw + yy / fh) - 0.72) / 0.22) ** 2) * 11.0
        graded = np.clip(graded + sheen[:, :, None], 0, 255)

        src_pts = np.array([[0, 0], [fw - 1, 0], [fw - 1, fh - 1], [0, fh - 1]], dtype=np.float32)
        H_mat = cv2.getPerspectiveTransform(src_pts, dst_pts)
        warped = cv2.warpPerspective(graded, H_mat, (uw, uh), flags=cv2.INTER_LANCZOS4)

        # Soft antialiased mask for seamless blending into white frame molding
        mask = np.zeros((uh, uw), dtype=np.float32)
        cv2.fillConvexPoly(mask, dst_pts.astype(np.int32), 1.0, lineType=cv2.LINE_AA)
        mask = cv2.GaussianBlur(mask, (5, 5), 1.0)[:, :, None]

        canvas = canvas * (1.0 - mask) + warped * mask

    return np.clip(canvas, 0, 255).astype(np.uint8)
