<script setup>
import { onMounted, ref, watch } from 'vue'

const props = defineProps({
  contacts: { type: Object, default: null },
  policy: { type: Boolean, default: false },
})
const loaded = ref(props.contacts)

watch(() => props.contacts, value => { if (value) loaded.value = value })

onMounted(async () => {
  if (loaded.value) return
  try {
    const response = await fetch('/api/order-info')
    if (!response.ok) return
    loaded.value = (await response.json()).contacts || null
  } catch {
    loaded.value = null
  }
})
</script>

<template>
  <section class="order-contact" aria-label="문의">
    <h2>문의</h2>
    <p v-if="policy">이미지나 영상이 깨졌거나, 입력하신 이름·날짜·장소와 다르게 나온 경우에만 다시 만듭니다. 신청 후 입력 실수로 내용을 바꾸는 것은 받지 않습니다.</p>
    <ul v-if="loaded">
      <li>이메일 <a :href="loaded.emailHref">{{ loaded.email }}</a></li>
      <li>인스타그램 DM <a :href="loaded.instagramUrl" target="_blank" rel="noopener">{{ loaded.instagramHandle }}</a></li>
      <li v-if="loaded.kakaoUrl">{{ loaded.kakaoLabel }} <a :href="loaded.kakaoUrl" target="_blank" rel="noopener">오픈채팅 열기</a></li>
    </ul>
  </section>
</template>
