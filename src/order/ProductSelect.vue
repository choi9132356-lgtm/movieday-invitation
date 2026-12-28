<script setup>
import { onMounted } from 'vue'
import BusinessFooter from './BusinessFooter.vue'
import ContactBlock from './ContactBlock.vue'
import './order.css'
import './photo-video.css'

onMounted(() => { document.title = '상품 선택 | 무비데이' })
</script>

<template>
  <div class="order-page photo-page">
    <div class="order-wrap photo-wrap">
      <header>
        <a href="/">무비데이</a>
        <nav class="order-nav">
          <a href="/sample">완성 예시</a>
          <a href="/order/lookup">주문 찾기</a>
        </nav>
      </header>
      <p class="photo-kicker">무비데이스튜디오</p>
      <h1>어떤 영상을 준비할까요?</h1>
      <p class="order-lead">모바일 청첩장은 지금 바로 신청할 수 있습니다. 포토 식전영상은 테스트로 열려 있으며, 결제 없이 이용할 수 있습니다.</p>

      <div class="product-grid">
        <article class="product-card">
          <img src="/wedding-preview/photo-01.jpg" alt="애니메이션 모바일 청첩장 예시 사진">
          <div class="product-body">
            <p class="product-tag">현재 판매 중</p>
            <h2>애니메이션 모바일 청첩장</h2>
            <p>얼굴 사진으로 캐릭터를 만들고, 하객에게 보낼 모바일 청첩장 링크를 제작합니다. 디자인 3종.</p>
            <dl>
              <div><dt>가격</dt><dd>10,000원</dd></div>
              <div><dt>제작</dt><dd>결제 확인 후 24시간 이내</dd></div>
              <div><dt>준비물</dt><dd>신랑·신부 얼굴 사진, 예식 정보, 갤러리 사진</dd></div>
            </dl>
            <a class="order-submit product-link" href="/order">청첩장 신청하기</a>
          </div>
        </article>

        <article class="product-card">
          <img src="/photo-video/frames/t015.jpg" alt="포토 식전영상 대표 장면">
          <div class="product-body">
            <p class="product-tag test">테스트</p>
            <h2>포토 식전영상</h2>
            <p>두 분의 사진으로 약 2분 40초, 1080p 식전영상을 만듭니다. 장면마다 사진을 직접 고를 수 있습니다.</p>
            <dl>
              <div><dt>가격</dt><dd>테스트 기간 무료</dd></div>
              <div><dt>제작</dt><dd>요청 후 약 20–40분</dd></div>
              <div><dt>준비물</dt><dd>사진 15장 이상, 권장 30–40장. JPEG, PNG, WebP</dd></div>
            </dl>
            <a class="order-submit product-link" href="/order/photo">테스트로 신청하기</a>
          </div>
        </article>

        <article class="product-card disabled" aria-disabled="true">
          <img src="/photo-video/frames/t036.jpg" alt="애니메이션 인트로와 포토 식전영상 준비 중">
          <div class="product-body">
            <p class="product-tag soon">준비 중</p>
            <h2>애니메이션 인트로 + 포토 식전영상</h2>
            <p>캐릭터 인트로와 사진 식전영상을 이어서 보여 주는 상품입니다. 아직 선택할 수 없습니다.</p>
            <dl>
              <div><dt>가격</dt><dd>준비 중</dd></div>
              <div><dt>제작</dt><dd>준비 중</dd></div>
              <div><dt>준비물</dt><dd>준비 중</dd></div>
            </dl>
            <button class="order-submit" type="button" disabled>준비 중</button>
          </div>
        </article>
      </div>
      <ContactBlock />
      <BusinessFooter />
    </div>
  </div>
</template>
