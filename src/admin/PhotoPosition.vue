<script setup>
import { ref, watchEffect } from 'vue'

const props = defineProps({ file: { type: Object, required: true } })
const position = defineModel({ type: Array, required: true })
const expanded = ref(false)
const src = ref('')

watchEffect(onCleanup => {
  if (!expanded.value) return
  const file = props.file
  if (file.id) {
    src.value = '/api/admin/media/' + file.id
    return
  }
  const url = URL.createObjectURL(file)
  src.value = url
  onCleanup(() => URL.revokeObjectURL(url))
})
</script>

<template>
  <details class="admin-photo-position" @toggle="expanded = $event.target.open">
    <summary>갤러리 사진 위치 조정</summary>
    <div v-if="expanded" class="admin-photo-controls">
      <img :src="src" :alt="file.name + ' 갤러리 미리보기'"
        :style="{ objectPosition: `${position[0]}% ${position[1]}%` }">
      <div>
        <label>좌우 위치
          <input type="range" min="0" max="100" :value="position[0]"
            @input="position = [Number($event.target.value), position[1]]">
        </label>
        <label>상하 위치
          <input type="range" min="0" max="100" :value="position[1]"
            @input="position = [position[0], Number($event.target.value)]">
        </label>
        <button type="button" @click="position = [50, 50]">가운데로 초기화</button>
      </div>
    </div>
  </details>
</template>
