<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import { ArrowLeft } from "lucide-vue-next";
const props = defineProps<{
  title: string;
  locked?: boolean;
  covered?: boolean;
}>();
const emit = defineEmits<{ back: [] }>();
const dialog = ref<HTMLDialogElement>();
onMounted(() => dialog.value?.showModal());
onBeforeUnmount(() => dialog.value?.close());
function back() {
  if (!props.locked) emit("back");
}
</script>
<template>
  <dialog
    ref="dialog"
    class="profile-drawer"
    :aria-label="title"
    @cancel.prevent="back"
    @click.self="back"
  >
    <div class="drawer-page" :inert="covered">
      <div class="drawer-title">
        <button :disabled="locked" aria-label="返回" @click="back">
          <ArrowLeft />
        </button>
        <h2>{{ title }}</h2>
      </div>
      <div class="drawer-body"><slot /></div>
    </div>
    <div id="profile-overlay"></div>
  </dialog>
</template>
<style scoped>
.profile-drawer {
  position: fixed;
  inset: 0 0 0 auto;
  width: min(460px, 100%);
  height: 100dvh;
  max-height: none;
  max-width: none;
  padding: 0;
  margin: 0;
  border: none;
  background: var(--paper);
  color: var(--ink);
  overflow: hidden;
  box-shadow: 0 4px 36px var(--float-shadow);
}
.profile-drawer::backdrop {
  background: var(--backdrop);
}
.drawer-page {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.drawer-title {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}
.drawer-title button {
  width: 44px;
  border-radius: 50%;
}
.drawer-title button:hover {
  background: var(--soft);
}
.drawer-body {
  overflow: auto;
  overscroll-behavior: contain;
  padding: 20px 24px calc(28px + env(safe-area-inset-bottom));
}
@media (max-width: 800px) {
  .profile-drawer {
    width: 100%;
  }
  .drawer-title {
    padding: calc(6px + env(safe-area-inset-top)) 6px 6px;
  }
  .drawer-body {
    padding-inline: 18px;
  }
}
</style>
