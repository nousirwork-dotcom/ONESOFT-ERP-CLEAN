import { useCallback, useRef, type ReactNode } from "react";
import { DesktopWorkWindow } from "@/components/work-window";
import { useTabManagerSafe, useTabScopeSafe } from "@/core/contexts/TabManagerContext";

type Exit = { onExit: () => void; registerExit: (requestExit: () => void) => void };

/**
 * A document screen opened as a window over the program's body, as the sales invoice is: it can be maximised and
 * restored with the window's buttons, and closing it is the document's own «خروج» (which asks about unsaved
 * changes first), then the tab closes.
 */
/** `onLeave`: where closing goes instead of closing the tab, for a window opened inside a module (its menu stays). */
export default function DocumentWindow({ title, children, onLeave }: { title: string; children: (exit: Exit) => ReactNode; onLeave?: () => void }) {
  const tabs = useTabManagerSafe();
  const tabId = useTabScopeSafe();
  const requestExit = useRef<() => void>(() => {});
  const onExit = useCallback(() => { if (onLeave) onLeave(); else if (tabs && tabId) tabs.closeTab(tabId); }, [tabs, tabId, onLeave]);
  const registerExit = useCallback((fn: () => void) => { requestExit.current = fn; }, []);
  return (
    <div className="relative h-full" dir="rtl">
      {/* Opens at the sales invoice's size, as it does; the window's button maximises it. */}
      <DesktopWorkWindow title={title} preset="wide" defaultSize={{ width: 1120, height: 560 }} onClose={() => requestExit.current()}>
        <div className="h-full overflow-auto">{children({ onExit, registerExit })}</div>
      </DesktopWorkWindow>
    </div>
  );
}
