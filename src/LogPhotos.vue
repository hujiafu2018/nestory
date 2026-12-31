<script setup lang="ts">
import { computed, ref } from "vue";
import type { ConstructionState } from "../construction.mjs";

const props = defineProps<{
  log?: ConstructionState["logs"][number];
  photoUrl: (id: string) => string | undefined;
}>();
defineEmits<{
  preview: [sources: (string | undefined)[], index: number];
  original: [id: string];
}>();
const broken = ref(new Set<string>());
const images = computed(() => {
  const log = props.log;
  const ids = log?.photos?.length ? log.photos : log?.photo ? [log.photo] : [];
  return ids.map(id => ({ id, src: props.photoUrl(id) }));
});
</script>

<template>
  <div v-if="images.length" class="log-photo-grid saved-photos">
    <button v-for="(image, index) in images" :key="image.id" type="button"
      class="photo-tile" :aria-label="`查看现场照片 ${index + 1}`"
      @click="image.src && !broken.has(image.id) ? $emit('preview', images.map(item => item.src), index) : $emit('original', image.id)">
      <img v-if="!broken.has(image.id) && image.src" class="thumb" loading="lazy"
        :src="image.src" :alt="`现场照片 ${index + 1}`" @error="broken.add(image.id)" />
      <span v-else>查看原图</span>
    </button>
  </div>
</template>
