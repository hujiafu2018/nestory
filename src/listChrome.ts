import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";

export const displayDate = (value: string | null | undefined) =>
  value ? value.replace(/-/g, ".") : "—";

// Shared sticky toolbar and detail/menu behaviour for budget and ledger lists.
export function useListChrome<T extends { id: string }>(
  find: (id: string) => T | undefined,
) {
  const toolbar = ref<HTMLElement>(),
    toolbarHeight = ref(0);
  const panel = ref<HTMLDialogElement>(),
    selected = ref(""),
    menu = ref(false);
  const position = ref({ left: "", top: "" });
  const current = computed(() => find(selected.value));
  let trigger: HTMLElement | null = null;
  let observer: ResizeObserver | undefined;
  async function show(row: T, event?: MouseEvent) {
    selected.value = row.id;
    menu.value = !!event;
    trigger = event
      ? (event.currentTarget as HTMLElement)
      : (document.activeElement as HTMLElement);
    if (event && trigger) {
      const b = trigger.getBoundingClientRect();
      position.value = {
        left: Math.max(10, b.right - 174) + "px",
        top:
          Math.max(8, Math.min(window.innerHeight - 225, b.bottom + 4)) + "px",
      };
    }
    await nextTick();
    if (panel.value && !panel.value.open) panel.value.showModal();
  }
  function close() {
    panel.value?.close();
    selected.value = "";
    trigger?.focus({ preventScroll: true });
    trigger = null;
  }
  onMounted(() => {
    const el = toolbar.value;
    if (!el) return;
    const measure = () => {
      toolbarHeight.value = el.getBoundingClientRect().height;
    };
    measure();
    observer = new ResizeObserver(measure);
    observer.observe(el, { box: "border-box" });
  });
  watch(current, (x) => {
    if (!x && panel.value?.open) close();
  });
  onBeforeUnmount(() => {
    observer?.disconnect();
    panel.value?.close();
  });
  return {
    toolbar,
    toolbarHeight,
    panel,
    selected,
    menu,
    position,
    current,
    show,
    close,
  };
}
