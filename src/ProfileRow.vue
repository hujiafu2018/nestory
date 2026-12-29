<script setup lang="ts">
import type { Component } from "vue";
import { ChevronRight } from "lucide-vue-next";
defineProps<{ icon: Component; label: string; hint?: string }>();
</script>
<template>
  <button class="profile-row" type="button" :aria-label="label">
    <component :is="icon" />
    {{ label }}
    <span
      ><slot>{{ hint }}</slot></span
    >
    <ChevronRight />
  </button>
</template>
<style scoped>
.profile-row {
  width: 100%;
  min-height: 54px;
  gap: 12px;
  color: var(--ink);
  font-size: 15px;
  font-weight: 450;
  justify-content: flex-start;
}
.profile-row + .profile-row {
  border-top: 1px solid var(--border);
}
.profile-row:hover {
  color: var(--accent);
  opacity: 1;
}
.profile-row svg:first-child {
  color: var(--accent);
  width: 20px;
  height: 20px;
}
.profile-row span {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--muted);
  font-size: 13px;
}
.profile-row svg:last-child {
  width: 16px;
  color: var(--muted);
}
</style>
