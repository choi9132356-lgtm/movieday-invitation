# 저택 청첩장

화면 이름은 저택입니다. 주문과 초안의 내부 값은 호환을 위해 `storybook`입니다. 주문 페이지 저택 테마 카드 대표 이미지는 `public/storybook/hero-mansion.jpg`입니다.

## 주문

저택 주문은 극장·동화책과 같이 고객 시안 선택 단계가 없습니다. `/order` 진행 순서는 `내용 입력 → 내용 확인 → 결제 → 완성`입니다. 입금확인 또는 카드 결제 확인 시 상태는 `payment_confirmed`로 남고, 웹훅 `payment_confirmed`가 나갑니다. 고객 진행 화면은 결제 확인 뒤 `제작 중`을 보여 줍니다. 예전에 `awaiting_selection`으로 남아 있는 주문만 진행 화면에서 시안을 고를 수 있습니다.

## 오프닝

샘플 `/sample`은 책 오프닝 없이 청첩장을 바로 보여 줍니다. 본 영상은 음소거로 자동재생되고, `🔊 소리 켜기`를 누르면 처음부터 소리와 함께 재생됩니다.

하객 주소 `/w/...`는 공개 JSON의 `opening`으로 구분합니다.

- `opening`이 없으면 예전에 전달된 저택 청첩장입니다. 책 표지 오프닝을 유지합니다.
- `opening`이 `tap`이면 새로 만들거나 다시 공개한 청첩장입니다. 극장과 같이 대표 이미지 위 `▶ 상영 시작`을 보여 주고, 탭하면 본 영상을 소리와 함께 재생합니다.

새 주문과 새 관리자 초안은 `opening: "tap"`을 저장합니다. 이미 공개된 초안을 `opening` 없이 다시 저장하면 기존 값, 즉 없는 상태를 유지합니다.

## 샘플 표지

저택 테마는 초안의 `cover`가 있으면 그 이미지를 첫 화면 대표 이미지로 씁니다. 없으면 이전처럼 첫 갤러리 사진, 영상 썸네일, 기본 이미지 순입니다.

샘플 초안에 표지를 올리고 책 오프닝을 끄려면 기존 초안 내용을 유지한 채 아래처럼 보냅니다. `details`에는 이름, 일시, 장소처럼 초안에 이미 있는 값도 함께 넣어야 합니다. `cover`는 새 파일입니다.

```sh
curl -u "admin:$ADMIN_PASSWORD" \
  -F 'details={"theme":"storybook","opening":"tap","groom":"…","bride":"…","date":"YYYY-MM-DD","time":"HH:MM","venue":"…","hall":"…","address":"…","greeting":"","subway":"","bus":"","parking":"","meal":"","accounts":{}}' \
  -F publish=true \
  -F cover=@mansion-hero.jpg \
  -X PUT \
  "https://invite.movieday.co.kr/api/admin/drafts/$SAMPLE_INVITATION_ID"
```

갤러리 사진을 그대로 두려면 `photos`를 보내지 않습니다. 요청에 `photos`가 없으면 서버는 기존 갤러리 사진을 유지합니다. `cover`를 빼면 기존 표지도 유지되고, 새 파일을 보내면 표지만 바뀝니다.
