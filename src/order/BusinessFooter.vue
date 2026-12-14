<script setup>
import { businessParts } from '../business.js'
import { studioContacts } from '../contacts.js'

const parts = businessParts(studioContacts())
</script>

<template>
  <footer class="order-business">
    <nav aria-label="정책"><a href="/terms">이용약관</a> · <a href="/privacy">개인정보처리방침</a> · <a href="/refund">환불 정책</a></nav>
    <p>
      <template v-for="(part, index) in parts" :key="part.text">
        <span v-if="index"> · </span>
        <a v-if="part.href" :href="part.href">{{ part.text }}</a>
        <template v-else>{{ part.text }}</template>
      </template>
    </p>
  </footer>
</template>
