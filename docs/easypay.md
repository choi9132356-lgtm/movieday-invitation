# 무비데이 청첩장 카드 결제

청첩장 서비스의 Railway Variables에만 설정합니다. 키는 저장소에 넣지 않습니다.
리릭비디오용 채널을 공유하지 않습니다.

## 심사

포트원 V2 이지페이(KICC) 국내 일반결제 테스트 채널을 청첩장 전용으로 추가합니다.
테스트 환경임을 콘솔에서 확인하고 아래 세 값을 등록한 뒤 재배포합니다.

- PORTONE_KICC_REVIEW_ENABLED=true
- PORTONE_KICC_REVIEW_STORE_ID — 청첩장 Store ID
- PORTONE_KICC_REVIEW_CHANNEL_KEY — 청첩장 테스트 채널 키

PORTONE_MODE는 생략하거나 TEST로 설정합니다. /order의 세 상품별 가격과 결제창의 상품명 및 금액을 확인합니다.
심사 버튼은 주문서 작성 없이 열리며 실제 주문이나 제작을 생성하지 않습니다. 실제 주문은 계좌이체로 받습니다.
심사 종료 후 PORTONE_KICC_REVIEW_ENABLED=false로 변경합니다.

## 실결제

PG 승인 후 PORTONE_MODE=LIVE, PORTONE_LIVE_STORE_ID, PORTONE_LIVE_CHANNEL_KEY,
PORTONE_LIVE_API_SECRET(포트원 V2 API Secret)을 설정합니다. 실연동 채널만 사용합니다.
포트원 V2 실연동 웹훅에 https://invite.movieday.co.kr/api/orders/card/notify 를 추가합니다.
다른 서비스의 기존 웹훅을 덮어쓰지 마세요. 웹훅은 결제 조회를 유도할 뿐이며, 포트원 서버 조회로 확인한 결제만 처리합니다.
PC 및 모바일에서 결제 성공, 취소, 재진입, 제작 알림을 확인합니다.
카드 환불은 포트원에서 처리한 후 관리자에서 주문을 취소합니다. 주문 상태 변경만으로 환불되지 않습니다.

## 이지페이 회신 초안

운영 화면에서 심사용 결제창을 확인하고 판매 조건이 맞는지 확인한 뒤 shop@kicc.co.kr로 발송합니다.

제목  [226-34-01829 무비데이스튜디오] 모바일 청첩장 사이트 구축 완료 및 PG 계약 진행 요청

안녕하세요. 무비데이스튜디오입니다.

모바일 청첩장 신청 페이지(https://invite.movieday.co.kr/order)에 상품 3종, 사업자 정보, 약관 및 심사용 신용카드 결제창을 반영했습니다.

- 100만 원 이상 상품은 없습니다. 모바일 청첩장 3종은 각 10,000원입니다.
- 회원가입 없이 주문할 수 있으며 별도 로그인은 필요하지 않습니다.
- 주문 후 맞춤 제작하는 디지털 상품으로 실물 재고는 없습니다.
- 해외구매대행 상품은 없습니다.

확인 후 전자계약 절차 안내 부탁드립니다. 감사합니다.
