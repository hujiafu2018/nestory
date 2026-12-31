// All native modal dialogs and mask forms share one viewport scroll lock.
export function installModalScrollLock() {
  const root = document.documentElement;
  let locked = false;

  function sync() {
    const active = !!document.querySelector("dialog:modal, .mask");
    if (active === locked) return;

    if (active) {
      // The root clientWidth can include an empty stable gutter on short pages.
      // The full-width, marginless body reflects the actual usable layout width.
      const width = Math.max(0, window.innerWidth - document.body.clientWidth);
      root.style.setProperty("--modal-scrollbar-width", `${width}px`);
      root.setAttribute("data-modal-open", "");
    } else {
      root.removeAttribute("data-modal-open");
      root.style.removeProperty("--modal-scrollbar-width");
    }
    locked = active;
  }

  // Reconcile actual DOM state before the next paint; nested overlays keep the lock.
  const observer = new MutationObserver(sync);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["open", "class"],
  });
  sync();
}
