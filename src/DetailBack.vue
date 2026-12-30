<script setup lang="ts">
import { ChevronLeft } from "lucide-vue-next";
defineProps<{ label: string }>();
defineEmits<{ back: [] }>();
</script>
<template>
  <div class="detail-navigation">
    <button type="button" class="detail-back" @click="$emit('back')">
      <ChevronLeft aria-hidden="true" />{{ label }}
    </button>
  </div>
</template>
