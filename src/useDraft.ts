import { watch, nextTick, onBeforeUnmount, type Ref } from "vue";
export function useDraft(
  active: Ref<string | boolean>,
  snapshot: () => unknown,
) {
  let initial: string | undefined;
  const dirty = () =>
    active.value &&
    initial !== undefined &&
    JSON.stringify(snapshot()) !== initial;
  function unload(e: BeforeUnloadEvent) {
    if (dirty()) {
      e.preventDefault();
      e.returnValue = "";
    }
  }
  watch(
    active,
    (v) => {
      initial = v ? JSON.stringify(snapshot()) : undefined;
      if (v) window.addEventListener("beforeunload", unload);
      else window.removeEventListener("beforeunload", unload);
    },
    { flush: "post" },
  );
  onBeforeUnmount(() => window.removeEventListener("beforeunload", unload));
  return () => !dirty() || window.confirm("还有未保存的内容，确定放弃修改吗？");
}
export async function restoreScroll(y: number) {
  await nextTick();
  window.scrollTo({ top: y, behavior: "instant" });
}
