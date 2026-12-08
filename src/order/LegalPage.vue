<script setup>
import { computed, onMounted } from 'vue'
import { legalDocs, legalDraftNote } from '../legal.js'
import BusinessFooter from './BusinessFooter.vue'
import ContactBlock from './ContactBlock.vue'
import './order.css'

const props = defineProps({ page: { type: String, required: true } })
const doc = computed(() => legalDocs[props.page])
onMounted(() => { document.title = doc.value.title + ' | 무비데이' })
</script>

<template>
  <div class="order-page">
    <div class="order-wrap">
      <header>
        <a href="/order">청첩장 신청</a>
        <a href="/order">홈</a>
      </header>
      <p class="draft-banner">{{ legalDraftNote }}</p>
      <h1>{{ doc.title }}</h1>
      <p class="order-note">초안 기준일 {{ doc.updated }}.</p>
      <section v-for="section in doc.sections" :key="section.heading" class="legal-section">
        <h2>{{ section.heading }}</h2>
        <p v-for="(paragraph, index) in section.paragraphs" :key="index">{{ paragraph }}</p>
      </section>
      <ContactBlock policy />
      <BusinessFooter />
    </div>
  </div>
</template>
