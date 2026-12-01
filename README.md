# movieday-invitation

무비데이스튜디오 모바일 청첩장 MVP입니다. Vue 3와 Vite로 만들었으며 가상 커플 이도윤 · 한서윤의 청첩장이 기본으로 열립니다.

## 로컬에서 열기

Node.js 24와 pnpm 10을 사용합니다. pnpm이 없다면 `npm install -g pnpm@10.30.3`으로 설치하세요.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm build
pnpm preview
```

`dev`는 개발 화면을 열고 `build`는 배포 파일을 `dist/`에 만듭니다. `preview`로 빌드한 화면을 확인할 수 있습니다.

## 고객 데이터 교체

- 고객 한 팀당 별도 빌드와 배포 서비스를 사용합니다. `src/data/invitation.json`에서 이름, 날짜, 시간, 초대 문구, 예식장, 사진, 영상, 계좌를 바꿉니다. 공통 화면은 `src/App.vue`와 `src/style.css`에 있습니다.
- 날짜는 `YYYY-MM-DD`, 시간은 24시간제 `HH:mm`으로 입력합니다. 예식 시각과 D-day는 한국 시간 기준이며 지도는 주소로 검색합니다.
- 사진은 `public/media/`에 넣고 `photos`에 `/media/파일명.webp`와 대체 텍스트를 등록합니다. 첫 사진을 표지에도 사용합니다. 계좌가 필요 없으면 `accounts`를 빈 배열로 둡니다.
- MP4를 `public/media/invitation.mp4`에 넣고 `video.src`에 `/media/invitation.mp4`를 입력합니다. HTTPS MP4 URL도 사용할 수 있습니다. `video.poster`는 선택 항목입니다. MP4는 호환성을 위해 H.264 영상과 AAC 음성을 권장합니다. 영상 경로가 비어 있거나 파일을 불러오지 못하면 화면에 안내가 표시됩니다.
- 운영용에서는 `isSample`을 `false`로 설정합니다. 이 저장소는 공개이므로 실제 고객 정보와 원본 미디어는 여기에 커밋하지 마세요. 고객 동의를 받은 공개용 정보만 고객별 비공개 소스에 넣어 빌드하세요. 배포된 정적 페이지는 주소를 가진 누구나 볼 수 있으며 검색 차단 메타 태그는 접근 제어 기능이 아닙니다.
- 공유와 QR은 현재 페이지의 주소를 사용합니다. 인쇄하거나 전달하기 전에 실제 배포 주소에서 생성하세요.

## Railway 배포

1. Railway에서 **새 프로젝트 → Deploy from GitHub repo**를 선택합니다. 이 저장소를 연결하고 검토용 브랜치 `feat/mobile-invitation-mvp`를 배포 소스로 지정합니다.
2. 저장소 루트의 `Dockerfile`이 Vite 빌드를 실행하고 Node.js 서버가 Railway의 `PORT`에서 대기합니다. 별도의 시작 명령은 필요 없습니다.
3. 서비스의 **Settings → Networking → Public Networking → Generate Domain**으로 Railway 주소를 만듭니다. 기존 홈페이지 연결이나 DNS 변경 없이 사용할 수 있습니다.
4. 생성한 HTTPS 주소에서 모바일 화면, 지도, 복사, 공유 및 QR을 확인하세요. MP4를 등록했다면 재생과 탐색도 확인하세요.

[Railway Dockerfile 안내](https://docs.railway.com/builds/dockerfiles) · [Railway 도메인 안내](https://docs.railway.com/networking/domains/working-with-domains)

## 관리자와 고객별 청첩장

- Railway 서비스에 영구 볼륨을 `/data`로 마운트하고, 서비스 변수 `ADMIN_PASSWORD`에 관리자 비밀번호를 설정합니다. 단일 서비스 인스턴스에서 SQLite가 예식 정보와 사진·영상을 볼륨에 저장합니다.
- HTTPS 주소의 `/admin`에서 사용자 이름 `admin`과 설정한 비밀번호로 로그인합니다. 비밀번호는 저장소에 커밋하지 않습니다.
- 초안을 저장한 뒤 **공개하기**를 누르면 `/w/<고객별 ID>` 링크가 발급됩니다. 공개 후에도 초안 저장은 공개 페이지에 반영되지 않으며 **공개 내용 업데이트**를 누르면 같은 링크에 반영됩니다.
- 기존 브라우저 초안은 같은 브라우저와 같은 주소에서 관리자 화면을 열었을 때 목록에 나타납니다. 해당 초안을 선택해 저장하면 서버로 옮길 수 있습니다.
- 로컬 개발은 Node.js 24에서 `ADMIN_PASSWORD`를 설정하고 `pnpm dev`를 실행합니다. 변수 없이 실행하면 브라우저 초안 기능으로 동작합니다. 로컬 SQLite 기본 경로는 `.invitation-data/`입니다.
- 사진은 최대 20장이고, 한 번에 올리는 데이터는 최대 200 MiB입니다.

## 예시 사진

[Unsplash 라이선스](https://unsplash.com/license) · [표지](https://images.unsplash.com/photo-1537633552985-df8429e8048b) · [갤러리 2](https://images.unsplash.com/photo-1591604466107-ec97de577aff) · [갤러리 3](https://images.unsplash.com/photo-1465495976277-4387d4b0b4c6)

고객별 청첩장의 **사진과 영상 → 영상 썸네일**에 16:9 이미지를 등록할 수 있습니다. 비워 두면 첫 번째 웨딩 사진을 사용합니다.

## 계좌와 축하 메시지

- 고객별 청첩장은 초안에 신랑·신부 본인과 양가 아버님 계좌를 각각 입력할 수 있습니다. 계좌번호가 비어 있는 항목은 숨겨집니다. 기존 공개 청첩장에 적용하려면 **공개 내용 업데이트**를 누릅니다.
- 하객은 기본 주소와 고객별 공개 주소에서 축하 메시지를 남길 수 있습니다. 고객별 청첩장의 관리자 화면에서 **하객에게 보낼 링크**와 **신랑·신부용 댓글 관리 링크**를 각각 복사할 수 있습니다. 관리 링크를 가진 사람은 해당 청첩장의 댓글을 삭제할 수 있습니다.
- 계좌 설정, 축하 메시지, 관리 링크는 기존 SQLite 볼륨에 저장됩니다. 청첩장마다 메시지와 삭제 권한을 구분합니다.
