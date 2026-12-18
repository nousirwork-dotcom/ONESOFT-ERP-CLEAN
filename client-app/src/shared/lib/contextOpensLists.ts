/**
 * A right-click on a box that chooses from a list opens its list, in every screen, as the branch box does:
 * a native <select>, a box with a list of suggestions (<input list>), and a list button (role="combobox").
 * A box that handles its own right-click (ContextSelectInput, the branch box…) is left to it.
 */
export function initContextOpensLists() {
  document.addEventListener("contextmenu", (event) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const select = target.closest("select") as HTMLSelectElement | null;
    const listed = target.closest("input[list]") as HTMLInputElement | null;
    const combo = target.closest('[role="combobox"]') as HTMLElement | null;
    const box = select ?? listed ?? combo;
    if (!box || (box as HTMLInputElement).disabled || box.getAttribute("aria-disabled") === "true") return;
    event.preventDefault();
    box.focus();
    if (select || listed) {
      try { (box as HTMLSelectElement).showPicker(); } catch { /* not shown in this state */ }
      return;
    }
    // A list button opens from the keyboard as from a press.
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true }));
  });
}
