# 포토 식전영상 테스트

고객 화면은 `/`에서 상품을 고른 뒤 `/order/photo`로 들어갑니다. 기존 청첩장 신청 주소 `/order`는 그대로입니다.

테스트 기간에는 로그인과 결제가 없습니다. 하루 신청 수는 `PHOTO_VIDEO_DAILY_CAP`(기본 8, 한국 시간)입니다.

## 주문에서 렌더 설정까지

고객이 제작을 요청하면 서버가 `photo_orders`와 `photo_render_jobs`에 저장하고, 작업자가 받을 JSON을 `render_config`에 넣습니다. 계약 이름은 `movieday.photo-ceremony.v1`입니다.

작업자가 받는 내용:

- 신랑·신부 이름, 예식일
- 고객이 고른 29칸의 사진 파일, 칸 비율, 초점 `focusX`/`focusY`
- 폴라로이드 배경 4장
- 폴라로이드 문구 4쌍
- 음악 파일 이름과 CC BY 4.0 크레딧
- 기존 엔진이 읽는 `engine` 객체 (`config_v4.json`과 같은 장 구성)

작업자 API는 `Authorization: Bearer $RENDER_WORKER_SECRET`가 필요합니다.

- `POST /api/render-worker/claim`
- `GET /api/render-worker/jobs/:jobId/photos/:fileId`
- `POST /api/render-worker/jobs/:jobId/complete` (`video` MP4)
- `POST /api/render-worker/jobs/:jobId/fail`

## 아직 저장소에 없는 렌더 자산

아래 파일은 용량 때문에 이번 첨부에 없었습니다. 워커 이미지의 `WEDDING_ENGINE_ROOT` 아래에 올려야 실제 2분 40초 렌더가 됩니다.

- `assets/fonts/` 약 21MB. 엔진이 찾는 이름: `GreatVibes-Regular.ttf`, `CormorantGaramond-Italic.ttf`, `GowunBatang-Regular.ttf` 등 `engine/effects.py`의 `FONTS`
- `assets/stock/sparkles_mixkit.mp4`, `bokeh2_mixkit.mp4`, `lightleak_mixkit.mp4`
- `assets/music/Dreamer.mp3`, `There_is_Romance.mp3`, `Last_Kiss_Goodnight.mp3`

장면 배경과 `frame_coords.json`은 `render-worker/engine_src/assets/scenes`에 들어 있습니다. 고객 미리듣기용 음원은 `public/photo-video/music`에 있습니다.

업로드 원본 `render_v3.py`는 `render.py`를 불러오지만 그 파일은 첨부에 없었습니다. 워커에는 ffmpeg로 챕터를 이어 붙이는 `render.py`를 넣어 두었습니다. 원래 조립 스크립트가 있으면 그 파일로 바꾸는 편이 승인 샘플과 더 같습니다.

## Railway에 워커 올리기

웹 서비스는 지금처럼 `feat/mobile-invitation-mvp`가 아니라, 이 변경을 합친 뒤에만 운영에 반영합니다. 미리보기 배포는 이 저장소의 Railway 설정에 없습니다.

1. 같은 Railway 프로젝트에 새 서비스를 만들고 이 저장소의 `render-worker/Dockerfile`로 빌드합니다.
2. 웹 서비스 변수에 `RENDER_WORKER_SECRET`을 넣습니다.
3. 워커 변수: `RENDER_APP_URL=https://invite.movieday.co.kr`, 같은 `RENDER_WORKER_SECRET`, `RENDER_MODE=auto`.
4. 폰트, 스톡 영상, 음악을 워커 볼륨이나 이미지에 넣습니다.
5. 웹에서 `PHOTO_VIDEO_INLINE_STUB`는 켜지 않습니다. 그 값은 로컬에서 짧은 확인 영상을 만들 때만 씁니다.

자산이 없으면 워커는 짧은 테스트 MP4를 올리고 주문을 완성으로 바꿉니다. 실제 엔진 렌더는 8코어에서 약 20–40분입니다.
