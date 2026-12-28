# 극장 청첩장

저택 청첩장과 같은 주문·관리자 API를 씁니다. 화면 이름은 저택이고, 내부 값 `storybook`은 그대로입니다. 인증은 HTTP Basic, 사용자 이름 `admin`, 비밀번호는 `ADMIN_PASSWORD`입니다. 주문 페이지 극장 테마 카드 대표 이미지는 `public/theater/hero-theater.jpg`입니다.

## 주문

주문 JSON의 `theme`은 `storybook`, `theater`, `popup`입니다. 값이 없으면 `storybook`입니다. 기존 주문도 `storybook`으로 봅니다. 동화책 테마는 `docs/popup-theme.md`를 봅니다.

금액은 서버가 테마별로 정합니다. 기본은 `ORDER_PRICE_KRW`이고, `ORDER_PRICE_STORYBOOK_KRW`와 `ORDER_PRICE_THEATER_KRW`가 있으면 그 테마 금액이 됩니다. `ORDER_PRICE_POPUP_KRW`가 없으면 동화책 금액은 극장 금액을 따릅니다. 주문 저장, 카드 결제, 입금 안내는 주문에 저장된 테마 금액을 씁니다. 클라이언트가 보낸 금액은 쓰지 않습니다.

극장 주문은 시안 단계가 없습니다. 입금확인 또는 카드 결제 확인 시 상태가 바로 `producing`이 되고, 웹훅은 `payment_confirmed` 대신 아래 이벤트를 보냅니다.

```json
{"theme":"theater","event":"theater_production_requested","orderId":"<uuid>","from":"awaiting_payment","to":"producing","changedAt":1710000000000,"source":"admin"}
```

`source`는 `admin`, `api`, `portone` 중 하나입니다. 다른 웹훅에도 `theme`이 붙습니다. 저택 입금확인 이벤트 `payment_confirmed`는 그대로입니다. 저택도 고객 시안 선택 없이 제작합니다.

## 제작 파일

기존 엔드포인트로 올립니다.

```sh
curl -u "admin:$ADMIN_PASSWORD" -F role=cover -F file=@stage.jpg \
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

관리자 초안 저장 `PUT /api/admin/drafts/:id`의 `details.theme`도 `storybook` 또는 `theater`로 저장됩니다. 요청에 `theme`이 없거나 다른 값이면 기존 초안의 테마를 유지합니다. 공개된 청첩장 JSON의 `theme`이 `theater`여야 `/w/...`가 극장 화면으로 열립니다.

`cover`가 극장 무대 대표 이미지입니다. `main`도 표지로 인정합니다. 공개된 청첩장 JSON의 `theme`이 `theater`이거나 `opening`이 `tap`이면 `/w/...`는 책 오프닝 없이 `▶ 상영 시작`을 보여 주고, 탭하면 본 영상을 소리와 함께 재생합니다.

## 극장 샘플

지정 전에는 `/api/sample-invitation?theme=theater`가 김민수·이지혜, 2026-12-23 11:30, 메이 가든 웨딩홀 · 3층 그랜드볼룸 플레이스홀더를 돌려줍니다. `/api/sample-invitation` 기본 응답은 기존 저택 샘플 그대로입니다.

공개된 청첩장을 극장 샘플로 지정합니다.

```sh
curl -u "admin:$ADMIN_PASSWORD" \
  -H 'Content-Type: application/json' \
  -d '{"invitationId":"<invitation uuid>"}' \
  -X PUT \
  "https://invite.movieday.co.kr/api/admin/theater-sample"
```

확인:

```sh
curl -u "admin:$ADMIN_PASSWORD" \
  "https://invite.movieday.co.kr/api/admin/theater-sample"

curl "https://invite.movieday.co.kr/api/sample-invitation?theme=theater"
```

샘플 페이지는 `/sample?theme=theater` 또는 `/sample/theater`입니다.
