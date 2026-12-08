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

## 청첩장 신청

사이트 주소 `/`는 `/order`로 이동합니다. 예시 청첩장은 `/sample`에 있습니다. 고객은 `/order`에서 청첩장에 들어갈 내용을 직접 넣습니다. 주문자 이름, 휴대폰 번호, 이메일, 신랑·신부 이름, 직업, 취미, 성격, 예식 일시, 예식장과 주소, 교통·주차·식사, 계좌, 얼굴 사진, 갤러리입니다. 신청 뒤 본인만 여는 진행 주소가 나옵니다. 나중에 `/order/lookup`에서 주문자 이름과 휴대폰 번호로 다시 찾습니다. 주문자 연락처는 공개 청첩장에 나오지 않습니다.

사장님이 `/admin/orders`에서 입금확인을 누르면 봇이 시안 2장을 올립니다. 고객이 하나를 고르면 표지, 프로필 카드, 초대 영상이 올라오고 청첩장이 바로 공개됩니다. 고객 화면에서는 수정을 신청할 수 없고, 저희 실수로 잘못 나온 경우에만 다시 만듭니다. 봇 주소와 알림 본문은 `docs/bot-api.md`에 있습니다.

엔딩 컷, 지도 핀, 신랑·신부 원형 초상은 청첩장마다 올릴 수 있고, 없으면 기존 샘플 이미지를 씁니다. 신랑·신부 소개 영상은 각각 비워 둘 수 있습니다.

고객 사진과 생성 파일은 완료 또는 취소 후 30일이 지나면 지우고, 완료된 주문의 청첩장 페이지는 예식일로부터 6개월이 지난 다음 날 정리합니다. 주문과 무관한 기존 청첩장은 이 정리에 포함되지 않습니다.

약관·개인정보·환불 문구는 `/terms`, `/privacy`, `/refund`에 있으며 검토용 초안입니다.

### Railway에 넣을 변수

비밀번호와 계좌는 저장소에 넣지 않습니다. 계좌를 비우면 주문은 받지만 고객 화면에는 계좌 대신 안내 대기 문구가 나갑니다.

- `ORDER_BANK_NAME` 은행 이름
- `ORDER_ACCOUNT_NUMBER` 계좌번호
- `ORDER_ACCOUNT_HOLDER` 예금주
- `ORDER_PRICE_KRW` 제작비. 없으면 10000
- `ORDER_DAILY_CAP` 하루 접수 상한(한국 시간). 없으면 20. 0이면 신청을 받지 않습니다.
- `ORDER_RATE_PER_HOUR` 같은 주소에서 한 시간에 접수할 수 있는 주문 수. 없으면 5
- `ORDER_ATTEMPT_PER_HOUR` 잘못된 신청 포함 시도 상한. 없으면 30
- `ORDER_LOOKUP_PER_HOUR` 주문 찾기 시도 상한. 없으면 10
- 문의 채널은 `src/contacts.js` 한곳에서 바꿉니다. 배포 환경에서만 덮어쓰려면 `ORDER_INQUIRY_EMAIL`, `ORDER_INSTAGRAM_HANDLE`, `ORDER_KAKAO_OPENCHAT_URL`. 비우면 코드의 기본값(이메일, 인스타그램 DM, 카카오톡 오픈채팅)을 씁니다.
- 고객 메일은 Gmail API(HTTPS)를 우선 사용합니다. Google Cloud에 등록할 리디렉션 URI는 `https://invite.movieday.co.kr/api/admin/gmail/callback`입니다. 다른 주소를 쓰려면 `PUBLIC_BASE_URL`을 그 주소로 맞춥니다. 클라이언트 파일과 갱신 토큰은 데이터 볼륨의 `gmail.json`(권한 600)에만 저장하고, API 응답과 로그에는 넣지 않습니다. 환경변수로 덮어쓰려면 `ORDER_GMAIL_CLIENT_ID`, `ORDER_GMAIL_CLIENT_SECRET`, `ORDER_GMAIL_REFRESH_TOKEN`입니다.
- SMTP는 Gmail API를 쓰지 않을 때만 씁니다. `ORDER_SMTP_HOST`와 `ORDER_MAIL_FROM`이 있을 때입니다. 포트는 `ORDER_SMTP_PORT`(없으면 587, `ORDER_SMTP_SECURE=1`이면 465). 로그인은 `ORDER_SMTP_USER`, `ORDER_SMTP_PASS`. 앱 비밀번호에 섞인 공백은 보내지 않습니다. 시작 로그에는 변수 값 없이 설정 여부와 전송 경로만 나옵니다.
- `ORDER_WEBHOOK_URL` 새 주문과 상태 변경 알림 주소. 선택
- `ORDER_WEBHOOK_SECRET` 알림 본문 HMAC 비밀키. 주소가 있으면 필요합니다. 서명은 `X-Movieday-Signature`와 `X-Hub-Signature-256`에 같이 붙습니다.
- `ORDER_SMTP_HOST`, `ORDER_SMTP_PORT`, `ORDER_SMTP_USER`, `ORDER_SMTP_PASS`, `ORDER_MAIL_FROM` 고객 메일. 전부 없어도 됩니다. `ORDER_SMTP_SECURE=1`이면 465 포트 TLS

### 로컬에서 주문 확인

```sh
pnpm install --frozen-lockfile
ADMIN_PASSWORD=local-dev \
ORDER_BANK_NAME=테스트은행 \
ORDER_ACCOUNT_NUMBER=000-0000-0000 \
ORDER_ACCOUNT_HOLDER=무비데이 \
ORDER_PRICE_KRW=10000 \
pnpm dev
```

브라우저에서 `/order`로 신청한 뒤 `/admin/orders`에서 사용자 `admin`, 비밀번호 `local-dev`로 확인합니다. `pnpm test`는 신청, 관리자 조회, 초안 생성을 자동으로 확인합니다.
