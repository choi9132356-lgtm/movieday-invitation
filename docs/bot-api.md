# 청첩장 제작 봇 API

사장님이 할 일은 입금확인 하나입니다. 그 다음부터는 이 문서의 알림과 API로 이어집니다. 인증은 HTTP Basic, 사용자 이름은 `admin`, 비밀번호는 서버 변수 `ADMIN_PASSWORD`입니다.

알림 본문은 HMAC-SHA256으로 서명합니다. 비밀키는 `ORDER_WEBHOOK_SECRET`, 주소는 `ORDER_WEBHOOK_URL`입니다. `Content-Type`은 `application/json`입니다. 같은 서명을 두 헤더로 보냅니다.

- `X-Movieday-Signature: sha256=<본문 그대로의 hex>`
- `X-Hub-Signature-256: sha256=<같은 hex>` (GitHub 방식)

응답을 기다리지 않고, 실패하면 짧게 두 번 더 시도합니다. 실패 내용은 관리자 주문 화면에 남습니다.

## 웹훅

공통으로 사진, 이메일, 전화번호는 넣지 않습니다. 자세한 내용은 API로 가져갑니다.

입금확인. 제작을 시작하는 신호입니다.

```json
{"event":"payment_confirmed","orderId":"<uuid>","from":"awaiting_payment","to":"payment_confirmed","changedAt":1710000000000,"source":"api"}
```

`source`는 누가 입금확인으로 바꿨는지입니다. 관리자 화면이면 `admin`, 봇이 Basic 인증으로 바꾸면 `api`입니다. 봇이 직접 바꾼 알림을 다시 처리하지 않으려면 `source`가 `admin`일 때만 제작을 시작하면 됩니다. 같은 상태로 한 번 더 바꿔도 알림은 다시 나가지 않습니다.

봇은 입금대기 주문에 바로 아래 둘 중 하나를 넣을 수 있습니다.

```sh
curl -u "admin:$ADMIN_PASSWORD" \
  -H 'Content-Type: application/json' \
  -d '{"status":"payment_confirmed"}' \
  -X PUT \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID"

curl -u "admin:$ADMIN_PASSWORD" \
  -H 'Content-Type: application/json' \
  -d '{"status":"generating_drafts"}' \
  -X PUT \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID"
```

주문 JSON의 `statusUrl`은 고객 진행 주소입니다. 채팅에서 그 주소를 안내할 때 씁니다. Origin이나 `Sec-Fetch-Site` 헤더는 넣지 않습니다.

고객이 시안을 골랐을 때. 새 주문은 이 단계를 쓰지 않습니다. 예전에 `awaiting_selection`으로 남아 있는 주문에서만 나갑니다.

```json
{"event":"draft_selected","orderId":"<uuid>","draftId":"<시안 파일 uuid>","changedAt":1710000000000}
```

고객 화면에서는 수정을 신청할 수 없습니다. 관리자 또는 봇이 상태를 `revision_requested`로 바꾼 경우에만 아래 알림이 갑니다.

```json
{"event":"revision_requested","orderId":"<uuid>","from":"completed","to":"revision_requested","changedAt":1710000000000,"note":"신랑 머리를 더 짧게"}
```

`note`는 없을 수 있습니다. 새 주문이 들어올 때마다 `order.created`가 나갑니다. 사장님 채팅에 보이는 접수 알림이고, 본문은 `{event, orderId, number, createdAt}`입니다. 제작 시작 신호는 아닙니다.

## 상태

새 저택 주문은 `awaiting_payment` 입금대기 → `payment_confirmed` 입금확인 → `producing` 제작중 → `completed` 완료입니다. 입금확인 웹훅 `payment_confirmed`는 그대로 나갑니다. 고객 진행 화면은 결제 확인 뒤 제작 중으로 보여 줍니다.

극장·동화책은 입금확인 시 상태가 바로 `producing`이 되고, 웹훅은 `theater_production_requested` 또는 `popup_production_requested`입니다.

예전 저택 주문만 `generating_drafts` 시안생성중 → `awaiting_selection` 시안선택대기를 거칠 수 있습니다. 시안생성중일 때 시안을 2장 올리면 서버가 시안선택대기로 바꿉니다. 고객이 고르면 제작중으로 바뀝니다. 입금확인 상태에서 시안을 올려도 새 주문은 시안선택대기로 바뀌지 않습니다.

그 밖에 `failed` 오류, `revision_requested` 수정요청, `cancelled` 취소.

## 호출

```sh
curl -u "admin:$ADMIN_PASSWORD" \
  "https://invite.movieday.co.kr/api/admin/orders?status=payment_confirmed"

curl -u "admin:$ADMIN_PASSWORD" \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID"

curl -u "admin:$ADMIN_PASSWORD" \
  -o groom-face.jpg \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files/$FILE_ID"

curl -u "admin:$ADMIN_PASSWORD" \
  -H 'Content-Type: application/json' \
  -d '{"status":"generating_drafts"}' \
  -X PUT \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID"

curl -u "admin:$ADMIN_PASSWORD" \
  -H 'Content-Type: application/json' \
  -d '{"status":"failed","note":"얼굴 사진을 열 수 없습니다"}' \
  -X PUT \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID"

curl -u "admin:$ADMIN_PASSWORD" \
  -F file=@draft-a.jpg \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/character-drafts"

curl -u "admin:$ADMIN_PASSWORD" \
  -F role=cover -F file=@cover.jpg \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files"
curl -u "admin:$ADMIN_PASSWORD" \
  -F role=groom-card -F file=@groom-card.jpg \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files"
curl -u "admin:$ADMIN_PASSWORD" \
  -F role=bride-card -F file=@bride-card.jpg \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files"
curl -u "admin:$ADMIN_PASSWORD" \
  -F role=invitation-video -F file=@invite.mp4 \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files"

curl -u "admin:$ADMIN_PASSWORD" \
  -X POST \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/deliver"
```

주문 JSON의 `profiles.groom` / `profiles.bride`는 `name`, `job`, `hobbies`, `traits`입니다. 얼굴 사진 role은 `groom-face`, `bride-face`입니다. 갤러리는 `gallery`입니다.

최종 파일 role:

- `cover` 표지. 세로 3:4. 청첩장 첫 화면. `main`도 표지로 인정합니다.
- `groom-card`, `bride-card` 프로필 카드
- `invitation-video` 약 46초, 1920x1080, mp4, 60MB까지. `assembled-video`만 있으면 그것을 초대 영상으로 씁니다.

`POST .../deliver`는 표지, 카드 둘, 영상이 있어야 합니다. 서버가 청첩장을 만들어 바로 공개하고, 메일이 설정되어 있으면 고객에게 링크를 보냅니다. 사장님 승인 단계는 없습니다. 수정 요청 뒤에 파일을 다시 올리고 `deliver`를 부르면 같은 링크의 내용이 바뀝니다.

진행 중 상태는 `PUT`으로 `generating_drafts`, `producing`, `failed`를 보낼 수 있습니다. 새 저택 주문은 입금확인 뒤 `producing`으로 바꾸면 됩니다.

## 주문 시트

`ORDER_SHEET_ID`가 있으면 서버가 구글 시트 `주문` 탭에 주문 한 줄씩 적습니다. 봇이 시트를 직접 고치지 않습니다. 새 주문은 줄을 추가하고, 상태가 바뀌면 주문번호로 찾은 그 줄을 갱신합니다. 대상 상태는 `payment_confirmed`, `generating_drafts`, `awaiting_selection`, `producing`, `completed`, `failed`, `revision_requested`, `cancelled`입니다. `cancelled`도 줄을 남기고 상태는 `취소`입니다.

시트 오류와 약 10초 제한은 주문 생성, 상태 변경, 웹훅에 영향을 주지 않습니다. 실패는 서버 로그에만 남고, 비밀키는 로그에 찍지 않습니다. `ORDER_SHEET_ID`가 비어 있으면 이 기능은 꺼집니다.

인증은 지메일 토큰이 아닙니다. 지메일 범위는 발송(`gmail.send`)과 계정 주소(`userinfo.email`)뿐이라 시트에 쓸 수 없습니다. `ORDER_SHEET_SERVICE_ACCOUNT` 서비스 계정을 쓰고, 시트는 그 이메일에 편집자로 공유되어 있어야 합니다. 만드는 방법은 README의 주문 구글 시트 절에 있습니다.

열: 주문번호, 접수일시(KST), 신랑 이름, 신부 이름, 연락처, 이메일, 예식 일시, 예식장, 상품/옵션, 금액, 주문자 이름, 상태, 입금확인 일시, 관리 링크, 청첩장 링크, 메모. 주문 모델에 입금자명과 상품 옵션 필드는 없습니다. 주문자 이름을 적고, 상품/옵션 값은 `모바일 청첩장`입니다. 관리 링크는 그 주문의 `/admin/orders?order=<id>`입니다. 청첩장 링크는 공개된 뒤에만 채웁니다.

이미 있는 주문을 한 번에 넣거나 같은 주문번호 줄을 갱신하려면 관리자 화면 `/admin`의 버튼을 쓰거나 아래를 호출합니다. 봇 진행에는 필요 없습니다.

```sh
curl -u "admin:$ADMIN_PASSWORD" \
  -X POST \
  "https://invite.movieday.co.kr/api/admin/orders/sheet-backfill"
```

성공하면 `{ "ok": true, "updated": 0, "appended": 12, "total": 12 }`입니다. 시트가 꺼져 있으면 `ok`가 `false`이고 주문 데이터는 바뀌지 않습니다.
