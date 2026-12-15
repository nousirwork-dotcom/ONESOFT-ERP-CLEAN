import { useEffect } from "react";
import { useIsTabInFront } from "@/core/contexts/TabManagerContext";
import type { ToolbarActionId, ToolbarActionMap } from "./toolbar.types";
import { cardUnderFocus, useFocusedEntityRegistrySafe } from "./FocusedEntityRegistry";

export function resolveShortcutAction(event: KeyboardEvent): ToolbarActionId | null {
  if (event.key === "F10" && !event.ctrlKey) return "save";
  if (event.ctrlKey && event.key.toLowerCase() === "d") return "draft";
  if (event.key === "F3" && !event.ctrlKey) return "new";
  if (event.ctrlKey && event.key.toLowerCase() === "k") return "duplicate";
  if (event.ctrlKey && event.key.toLowerCase() === "t") return "tools";
  // «مطالعة» as in Aswaq: Shift+F4.
  if (event.key === "F4" && event.shiftKey && !event.ctrlKey) return "preview";
  if (event.key === "F4" && !event.ctrlKey) return "edit";
  if (event.ctrlKey && event.key === "Delete") return "delete";
  if (event.ctrlKey && event.key === "Home") return "first";
  if (event.key === "PageUp") return "previous";
  if (event.key === "PageDown") return "next";
  if (event.ctrlKey && event.key === "End") return "last";
  if (event.ctrlKey && event.key === "F11") return "approve";
  if (event.key === "F7" && !event.ctrlKey) return "cancel";
  if (event.ctrlKey && event.key.toLowerCase() === "p") return "print";
  if (event.key === "F9" && !event.ctrlKey) return "exit";
  return null;
}

function canExecuteAction(
  actionId: ToolbarActionId,
  actions: ToolbarActionMap,
): boolean {
  const action = actions[actionId];
  if (!action) return false;
  return (
    action.supported !== false &&
    action.allowed !== false &&
    action.stateEnabled !== false &&
    action.loading !== true &&
    typeof action.onClick === "function"
  );
}

export function useToolbarShortcuts(
  actions: ToolbarActionMap,
  onToggleTools?: () => void,
  /** A window over the screen: its keys win over the screen behind it. */
  first = false,
) {
  const inFront = useIsTabInFront();
  const registry = useFocusedEntityRegistrySafe();
  useEffect(() => {
    if (!inFront) return;
    function handleKeyboardShortcut(event: KeyboardEvent) {
      const shortcutAction = resolveShortcutAction(event);
      if (!shortcutAction) return;
      if (shortcutAction === "preview" && cardUnderFocus()) {
        event.preventDefault(); if (first) event.stopImmediatePropagation(); else event.stopPropagation();
        registry.previewFocusedEntity();
        return;
      }
      if (!canExecuteAction(shortcutAction, actions)) return;

      event.preventDefault();
      if (first) event.stopImmediatePropagation(); else event.stopPropagation();

      if (shortcutAction === "tools") {
        onToggleTools?.();
        return;
      }

      void actions[shortcutAction]?.onClick?.();
    }

    window.addEventListener("keydown", handleKeyboardShortcut, first);
    return () => window.removeEventListener("keydown", handleKeyboardShortcut, first);
  }, [actions, onToggleTools, inFront, first, registry]);
}
