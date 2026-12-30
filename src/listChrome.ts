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
  navigation?: { id: () => string; matches: () => boolean; navigate: (id: string) => Promise<boolean> },
) {
  const toolbar = ref<HTMLElement>(),
    toolbarHeight = ref(0);
  const panel = ref<HTMLDialogElement>(),
    selected = ref(""),
    menu = ref(false);
  const position = ref({ left: "", top: "" });
  const current = computed(() => navigation?.id() && !navigation.matches() ? undefined : find(navigation?.id() || selected.value));
  let listScroll = 0;
  let trigger: HTMLElement | null = null;
  let observer: ResizeObserver | undefined;
  async function show(row: T, event?: MouseEvent) {
    trigger = event
      ? (event.currentTarget as HTMLElement)
      : (document.activeElement as HTMLElement);
    if (!event && navigation) return navigation.navigate(row.id);
    selected.value = row.id;
    menu.value = !!event;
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
  function closeLocal() {
    panel.value?.close();
    selected.value = "";
    menu.value = false;
    trigger?.focus({ preventScroll: true });
    trigger = null;
  }
  async function close() {
    if (navigation?.id() && !(await navigation.navigate(""))) return false;
    closeLocal();
    return true;
  }
  async function openDetail() {
    if (navigation) return navigation.navigate(selected.value);
    menu.value = false;
    return true;
  }
  async function syncDetail(id: string, previous = "") {
    if (id && !previous) listScroll = window.scrollY;
    if (!id && previous) {
      closeLocal();
      await nextTick();
      window.scrollTo({ top: listScroll, behavior: "instant" });
      return;
    }
    if (id) {
      panel.value?.close();
      selected.value = id;
      menu.value = false;
      await nextTick();
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }
  if (navigation) watch(navigation.id, syncDetail);
  onMounted(() => {
    if (navigation?.id()) void syncDetail(navigation.id());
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
    if (!x && !navigation?.id() && panel.value?.open) closeLocal();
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
    openDetail,
  };
}
