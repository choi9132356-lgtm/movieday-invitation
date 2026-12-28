# 동화책 청첩장

저택·극장 청첩장과 같은 주문·관리자 API를 씁니다. 화면 이름은 동화책이고, 내부 값은 `popup`입니다. 인증은 HTTP Basic, 사용자 이름 `admin`, 비밀번호는 `ADMIN_PASSWORD`입니다.

대표 이미지는 `public/popup/hero-popup.jpg`입니다. 주문 페이지 동화책 테마 카드에 이 이미지를 보여 줍니다.

## 주문

주문 JSON의 `theme`은 `storybook`, `theater`, `popup`입니다. 값이 없으면 `storybook`입니다.

금액은 서버가 테마별로 정합니다. 기본은 `ORDER_PRICE_KRW`이고, `ORDER_PRICE_POPUP_KRW`가 있으면 동화책 금액이 됩니다. `ORDER_PRICE_POPUP_KRW`가 없으면 극장 금액(`ORDER_PRICE_THEATER_KRW`, 없으면 `ORDER_PRICE_KRW`)을 씁니다. 주문 저장, 카드 결제, 입금 안내는 주문에 저장된 테마 금액을 씁니다. 클라이언트가 보낸 금액은 쓰지 않습니다.

동화책 주문은 극장과 같이 시안 단계가 없습니다. 입금확인 또는 카드 결제 확인 시 상태가 바로 `producing`이 되고, 웹훅은 `payment_confirmed` 대신 아래 이벤트를 보냅니다.

```json
{"theme":"popup","event":"popup_production_requested","orderId":"<uuid>","from":"awaiting_payment","to":"producing","changedAt":1710000000000,"source":"admin"}
```

`source`는 `admin`, `api`, `portone` 중 하나입니다. 다른 웹훅에도 `theme`이 붙습니다.

## 제작 파일

기존 엔드포인트로 올립니다.

```sh
curl -u "admin:$ADMIN_PASSWORD" -F role=cover -F file=@popup-cover.jpg \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files"
curl -u "admin:$ADMIN_PASSWORD" -F role=groom-card -F file=@groom-card.jpg \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files"
curl -u "admin:$ADMIN_PASSWORD" -F role=bride-card -F file=@bride-card.jpg \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files"
curl -u "admin:$ADMIN_PASSWORD" -F role=invitation-video -F file=@show.mp4 \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/files"
curl -u "admin:$ADMIN_PASSWORD" -X POST \
  "https://invite.movieday.co.kr/api/admin/orders/$ORDER_ID/deliver"
```

관리자 초안 저장 `PUT /api/admin/drafts/:id`의 `details.theme`도 `popup`으로 저장됩니다. 요청에 `theme`이 없거나 다른 값이면 기존 초안의 테마를 유지합니다. 공개된 청첩장 JSON의 `theme`이 `popup`이면 `/w/...`는 책 오프닝 없이 `▶ 상영 시작`을 보여 주고, 탭하면 본 영상을 소리와 함께 재생합니다.

## 동화책 샘플

지정 전에는 `/api/sample-invitation?theme=popup`가 김민수·이지혜, 2026-12-23 11:30, 메이 가든 웨딩홀 · 3층 그랜드볼룸 플레이스홀더와 대표 이미지 `/popup/hero-popup.jpg`를 돌려줍니다. `/api/sample-invitation` 기본 응답은 기존 저택 샘플 그대로입니다.

공개된 청첩장을 동화책 샘플로 지정합니다.

```sh
curl -u "admin:$ADMIN_PASSWORD" \
  -H 'Content-Type: application/json' \
  -d '{"invitationId":"<invitation uuid>"}' \
  -X PUT \
  "https://invite.movieday.co.kr/api/admin/popup-sample"
```

확인:

```sh
curl -u "admin:$ADMIN_PASSWORD" \
  "https://invite.movieday.co.kr/api/admin/popup-sample"

curl "https://invite.movieday.co.kr/api/sample-invitation?theme=popup"
```

샘플 페이지는 `/sample?theme=popup` 또는 `/sample/popup`입니다. 극장 샘플처럼 청첩장 본문을 바로 보여 주고, 본 영상은 음소거로 자동재생되며 `🔊 소리 켜기`를 누르면 처음부터 소리와 함께 재생됩니다.
