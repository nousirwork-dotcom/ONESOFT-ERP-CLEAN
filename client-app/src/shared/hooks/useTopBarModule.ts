import { useTabManager } from "@/core/contexts/TabManagerContext";
import { useModuleTopBar } from "@/core/contexts/UiPrefsContext";
import { moduleOfPath } from "@/shared/lib/navRegistry";

/** The module of the screen in front; null on the home page or when the bar is off. */
export function useTopBarModule() {
  const enabled = useModuleTopBar();
  const { tabs, activeTabId, dashboardVisible } = useTabManager();
  const tab = tabs.find((t) => t.id === activeTabId);
  if (!enabled || dashboardVisible || !tab || tab.windowState === "minimized") return null;
  const module = moduleOfPath(tab.path);
  return module ? { module, path: tab.path } : null;
}
