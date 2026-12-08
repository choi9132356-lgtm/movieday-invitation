# 청첩장 제작 봇 API

사장님이 할 일은 입금확인 하나입니다. 그 다음부터는 이 문서의 알림과 API로 이어집니다. 인증은 HTTP Basic, 사용자 이름은 `admin`, 비밀번호는 서버 변수 `ADMIN_PASSWORD`입니다.

알림 본문은 HMAC-SHA256으로 서명합니다. 헤더는 `X-Movieday-Signature: sha256=<본문 그대로의 hex>`입니다. 비밀키는 `ORDER_WEBHOOK_SECRET`, 주소는 `ORDER_WEBHOOK_URL`입니다. 응답을 기다리지 않고, 실패하면 짧게 두 번 더 시도합니다. 실패 내용은 관리자 주문 화면에 남습니다.

## 웹훅

공통으로 사진, 이메일, 전화번호는 넣지 않습니다. 자세한 내용은 API로 가져갑니다.

입금확인. 제작을 시작하는 신호입니다.

```json
{"event":"payment_confirmed","orderId":"<uuid>","from":"awaiting_payment","to":"payment_confirmed","changedAt":1710000000000}
```

고객이 시안을 골랐을 때.

```json
{"event":"draft_selected","orderId":"<uuid>","draftId":"<시안 파일 uuid>","changedAt":1710000000000}
```

완성 후 고객의 무료 수정 1회.

```json
{"event":"revision_requested","orderId":"<uuid>","from":"completed","to":"revision_requested","changedAt":1710000000000,"note":"신랑 머리를 더 짧게"}
```

`note`는 없을 수 있습니다. 새 주문 알림 `order.created`는 `{event, orderId, number, createdAt}`만 있습니다. 제작 시작 신호로 쓰지 않습니다.

## 상태

`awaiting_payment` 입금대기 → `payment_confirmed` 입금확인 → `generating_drafts` 시안생성중 → `awaiting_selection` 시안선택대기 → `producing` 제작중 → `completed` 완료.

그 밖에 `failed` 오류, `revision_requested` 수정요청, `cancelled` 취소.

시안을 2장 올리면, 상태가 입금확인 또는 시안생성중일 때 서버가 시안선택대기로 바꿉니다. 고객이 고르면 제작중으로 바뀝니다.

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

진행 중 상태는 `PUT`으로 `generating_drafts`, `producing`, `failed`를 보낼 수 있습니다.
