# Wedding Pre-Ceremony Video Engine (식전영상 자동화 엔진)

Reusable, parameterized 1080p (1920×1080, 30fps, H.264 + AAC 192k) Korean wedding pre-ceremony (`식전영상`) rendering engine.

## Quick Start (v3 — CapCut-Faithful Dynamic 9-Section Engine)

```bash
/workspace/wedding_engine/pyvenv/bin/python /workspace/wedding_engine/render_v3.py \
  --config /workspace/wedding_engine/config_v3.json \
  --output /workspace/wedding_engine/out_sample/sample_v3.mp4 \
  --sheet /workspace/wedding_engine/out_sample/sample_v3_sheet.jpg
```

Legacy v1/v2 renders remain supported via `render.py` (`config_sample.json`, `config_v2.json`).

## Outputs Preserved
- `out_sample/sample_v1.mp4` — Original v1 render (preserved)
- `out_sample/sample_v2.mp4` — v2 studio gallery render (preserved)
- `out_sample/sample_v3.mp4` + `out_sample/sample_v3_sheet.jpg` — v3 CapCut-faithful dynamic 9-section render (158.3s / 2:38, 103.4 MB)

## v3 CapCut-Faithful 9-Section Architecture (`engine/sections_v3.py`)
1. **Ch 1 — Chalkboard Story Intro**: Progressive chalk heart & ribbon drawing animation + Bride on starry floral swing + Groom on starry hill, layered with animated golden bokeh.
2. **Ch 2 — Feathered Portrait Cinema I**: Starts with the couple's hero photo (`900497bb...jpg`) with face-protected parallax zoom, feathered edges over blurred backdrop, drifting petals, rotating floral badge, and a 3.0s dark floral wreath `"Marry Me"` blur-to-sharp interlude.
3. **Ch 3 — Parallax Polaroid Collage**: 4 gliding/tilting layered Polaroids with handwritten Korean captions + 2 short watercolor wash interstitials (aqua & peach).
4. **Ch 4 — White-Frame Interior Gallery I**: Blurred room backdrop with coral `"Marry me"` script reveal -> 4 perspective-mapped white-frame interior studio rooms with continuous Ken Burns camera motion & golden light leaks.
5. **Ch 5 — Chalkboard Story II**: Streetlamp couple -> golden holding hands -> couple with animated rising pink chalk hearts & bokeh.
6. **Ch 6 — Feathered Portrait Cinema II**: 4 wedding portraits/full-bleed wide shots + 3.0s dark indigo golden laurel wreath `"Marry Me"` interlude.
7. **Ch 7 — White-Frame Interior Gallery II**: Blurred triple-frame reveal with coral `"Marry me"` -> 3 multi-frame interior studio rooms + 1 clean gallery diptych.
8. **Ch 8 — Chalkboard Finale & Moon**: Starry indigo Korean quote -> golden hugging couple with rising gold hearts -> progressive circular chalk wreath draw -> rising peach-pink full moon couple.
9. **Ch 9 — Watercolor Sky Ending**: Pastel watercolor sky & floral wreath with falling petals, golden sparkles, coral `"Marry me"`, Korean/English couple names & date, and clean fade-out.

## Music & Licenses
- **Selected Track (`assets/music/Dreamer.mp3`)**: *Dreamer* by Kevin MacLeod (`incompetech.com`), **CC BY 4.0** — 99.4 BPM, warm romantic piano chords with gentle percussion, trimmed cleanly at 2:38 (phrase boundary) with 1.5s fade-in and 3.5s fade-out.
- **Runner-up 1 (`assets/music/There_is_Romance.mp3`)**: *There is Romance* by Kevin MacLeod (`incompetech.com`), **CC BY 4.0** — solo romantic wedding piano (~99 BPM).
- **Runner-up 2 (`assets/music/Last_Kiss_Goodnight.mp3`)**: *Last Kiss Goodnight* by Kevin MacLeod (`incompetech.com`), **CC BY 4.0** — romantic piano, strings & acoustic guitar ballad.

## Free Stock Video Overlays & Visual Assets
- **Mixkit #18111** (`assets/stock/sparkles_mixkit.mp4`, `https://assets.mixkit.co/videos/18111/18111-720.mp4`) — Warm golden bokeh sparkles — **Mixkit Stock Video Free License**
- **Mixkit #44694** (`assets/stock/bokeh2_mixkit.mp4`, `https://assets.mixkit.co/videos/44694/44694-720.mp4`) — Warm cinematic oval bokeh — **Mixkit Stock Video Free License**
- **Mixkit #48011** (`assets/stock/lightleak_mixkit.mp4`, `https://assets.mixkit.co/videos/48011/48011-720.mp4`) — Soft golden light leak — **Mixkit Stock Video Free License**
- **Illustrated & Studio Assets (`assets/scenes/`)**: Custom AI-generated royalty-free chalk illustrations (7), white-frame interior mockups (7, with verified perspective quads in `frame_coords.json`), floral/laurel wreaths (2), and watercolor sky ending (1), animated programmatically in `engine/sections_v3.py`.

## v4 — Polaroid section with all-distinct photos
`sample_v4.mp4` keeps v3 timing, music (Dreamer), and motion. Only the polaroid memories chapter (about 0:33–0:53) changed.

In v3 each polaroid shot used the next photo both as the smaller polaroid and as the blurred background, wrapping around, so photos repeated. In v4 each polaroid item in `config_v4.json` can set `secondary` and `background`. If those keys are absent, the v3 behaviour is unchanged.

Render v4 by rendering chapter 3 from `config_v4.json` and assembling it with the unchanged v3 chapter files, or run the same beat plan:

```bash
/workspace/wedding_engine/pyvenv/bin/python /workspace/wedding_engine/work/render_v4.py
```

Polaroid photos in v4 (main / smaller polaroid / blurred background):
- Shot 1: 7f581d1c / 45942e7f / 98338234
- Shot 2: 6a8daa43 / 70eb58f9 / e7bb72ef
- Shot 3: 6fd89879 / bafc1aa6 / fa1ec840
- Shot 4: 4ba892d6 / 88a1faa8 / 8dbe42dc
