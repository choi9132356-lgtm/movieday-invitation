"""Face-aware smart image cropping using OpenCV Haar cascades."""
import os
import cv2
import numpy as np
from PIL import Image, ImageOps

_CASCADE_PATH = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
_FACE_CASCADE = cv2.CascadeClassifier(_CASCADE_PATH)
_FACE_CACHE = {}


def load_rgb(path: str) -> np.ndarray:
    """Load image with EXIF orientation corrected, returning RGB uint8 numpy array."""
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    return np.array(im)


def detect_faces_norm(rgb: np.ndarray, cache_key: str = None):
    """Return list of normalized face boxes (cx, cy, w, h) in [0, 1]."""
    if cache_key and cache_key in _FACE_CACHE:
        return _FACE_CACHE[cache_key]
    h, w = rgb.shape[:2]
    scale = min(1.0, 960.0 / max(w, h))
    small = cv2.resize(rgb, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)
    gray = cv2.equalizeHist(gray)
    faces = _FACE_CASCADE.detectMultiScale(
        gray, scaleFactor=1.08, minNeighbors=5, minSize=(28, 28)
    )
    sh, sw = small.shape[:2]
    boxes = []
    for (fx, fy, fw, fh) in faces:
        # Filter out tiny false positives
        if fw * fh < (sw * sh * 0.0012):
            continue
        boxes.append(((fx + fw * 0.5) / sw, (fy + fh * 0.5) / sh, fw / sw, fh / sh))
    if cache_key:
        _FACE_CACHE[cache_key] = boxes
    return boxes


def smart_crop_rgb(rgb: np.ndarray, target_w: int, target_h: int, cache_key: str = None, headroom: float = 0.28) -> np.ndarray:
    """Crop rgb to target aspect ratio without cutting off detected faces, then resize to (target_w, target_h)."""
    h, w = rgb.shape[:2]
    target_ar = target_w / float(target_h)
    src_ar = w / float(h)

    if abs(src_ar - target_ar) < 1e-3:
        return cv2.resize(rgb, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)

    faces = detect_faces_norm(rgb, cache_key=cache_key)

    if src_ar > target_ar:
        # Source is wider -> crop horizontally
        crop_h = h
        crop_w = int(round(h * target_ar))
        if faces:
            cx_norm = float(np.mean([f[0] for f in faces]))
        else:
            cx_norm = 0.5
        cx = int(round(cx_norm * w))
        x0 = max(0, min(w - crop_w, cx - crop_w // 2))
        y0 = 0
    else:
        # Source is taller -> crop vertically, strongly protecting heads/faces!
        crop_w = w
        crop_h = int(round(w / target_ar))
        if faces:
            # Find highest face top and average face center
            min_top = min(f[1] - f[3] * 0.65 for f in faces)
            avg_cy = float(np.mean([f[1] for f in faces]))
            # Place faces around upper third (headroom) without clipping top of head
            desired_y0 = int(round((avg_cy - headroom) * h))
            max_y0_for_head = int(round(max(0.0, min_top - 0.08) * h))
            y0 = min(desired_y0, max_y0_for_head)
            y0 = max(0, min(h - crop_h, y0))
        else:
            # Default upper-weighted framing for wedding portraits (22% from top)
            y0 = int(round((h - crop_h) * 0.22))
        x0 = 0

    cropped = rgb[y0:y0 + crop_h, x0:x0 + crop_w]
    return cv2.resize(cropped, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)
