import { createContext, useContext, useState, useMemo, ReactNode, useCallback, useRef, useEffect } from "react";
import {
  TrendingUp, ShoppingBag, Boxes, Factory, Calculator,
  UserCheck, Wrench, Settings, LayoutGrid, LifeBuoy,
} from "lucide-react";

export type WindowState = "normal" | "minimized" | "maximized";

export type AppTab = {
  id: string;
  path: string;
  label: string;
  Icon: React.ElementType;
  pinned?: boolean;
  pos: { x: number; y: number };
  size: { w: number; h: number };
  prevPos: { x: number; y: number };
  prevSize: { w: number; h: number };
  windowState: WindowState;
  zIndex: number;
};

type TabManagerContextType = {
  tabs: AppTab[];
  activeTabId: string | null;
  dashboardVisible: boolean;
  isPosWorkspaceActive: boolean;
  openTab: (path: string, label: string, Icon: React.ElementType, pinned?: boolean) => void;
  closeTab: (id: string) => void;
  registerTabCloseGuard: (
    id: string,
    requestClose: (afterClose: () => void) => void,
    isDirty: boolean,
  ) => () => void;
  dirtyTabIds: string[];
  activateTab: (id: string) => void;
  setDashboardVisible: (v: boolean) => void;
  toggleDashboard: () => void;
  showDashboard: () => void;
  minimizeWindow: (id: string) => void;
  toggleMaximize: (id: string) => void;
  bringToFront: (id: string) => void;
  moveWindow: (id: string, pos: { x: number; y: number }) => void;
  resizeWindow: (id: string, pos: { x: number; y: number }, size: { w: number; h: number }) => void;
};

const TabManagerContext = createContext<TabManagerContextType | null>(null);
const TabScopeContext = createContext<string | null>(null);

export function useTabManager() {
  const ctx = useContext(TabManagerContext);
  if (!ctx) throw new Error("useTabManager must be used inside TabManagerProvider");
  return ctx;
}

export function useTabManagerSafe(): TabManagerContextType | null {
  return useContext(TabManagerContext);
}

/** Returns the AppWindow tab id for descendants that need close/dirty registration. */
export function useTabScopeSafe(): string | null {
  return useContext(TabScopeContext);
}

/**
 * True while the caller's own screen is the one in front (always true outside
 * a tab). Anything drawn outside its window, or listening to the whole
 * keyboard, must stop when the user moves to another screen.
 */
export function useIsTabInFront(): boolean {
  const manager = useTabManagerSafe();
  const tabId = useTabScopeSafe();
  if (!manager || !tabId) return true;
  return tabId === manager.activeTabId && !manager.dashboardVisible;
}

export function TabScopeProvider({
  tabId,
  children,
}: {
  tabId: string;
  children: ReactNode;
}) {
  return <TabScopeContext.Provider value={tabId}>{children}</TabScopeContext.Provider>;
}

// ─── Tab Persistence Helpers ──────────────────────────────────────────────────

// Maps known paths (and path prefixes) to Icons for restoring tabs after restart.
// TabManagerProvider lives OUTSIDE BrandingProvider, so we use localStorage for
// settings sync (onesoft_cfg_startup_page is written by BrandingContext).

const NAV_EXACT: Record<string, React.ElementType> = {
  '/sales-module':          TrendingUp,
  '/purchases-module':      ShoppingBag,
  '/inventory-module':      Boxes,
  '/manufacturing-module':  Factory,
  '/accounting-module':     Calculator,
  '/hr-module':             UserCheck,
  '/assets-module':         Wrench,
  '/help-services-module':  LifeBuoy,
  '/settings':              Settings,
};

const NAV_PREFIXES: Array<{ prefix: string; Icon: React.ElementType }> = [
  { prefix: '/sales',   Icon: TrendingUp  },
  { prefix: '/pur',     Icon: ShoppingBag },
  { prefix: '/inv',     Icon: Boxes       },
  { prefix: '/mfg',     Icon: Factory     },
  { prefix: '/acc',     Icon: Calculator  },
  { prefix: '/hr',      Icon: UserCheck   },
  { prefix: '/assets',  Icon: Wrench      },
  { prefix: '/hs',      Icon: LifeBuoy    },
  { prefix: '/cfg',     Icon: Settings    },
];

/** The point of sale fills the window. The second is where it used to be. */
export const isPosPath = (path?: string) => path === '/pos' || path === '/sales/pos';

function pathToIcon(path: string): React.ElementType {
  if (NAV_EXACT[path]) return NAV_EXACT[path];
  for (const p of NAV_PREFIXES) {
    if (path.startsWith(p.prefix)) return p.Icon;
  }
  return LayoutGrid;
}

const TABS_KEY        = 'onesoft_open_tabs';
const STARTUP_PAGE_KEY = 'onesoft_cfg_startup_page';
/** تُخزَّن التبويبات المفتوحة في sessionStorage لاستعادتها إذا أُعيد mount المزوّد
 *  خلال نفس الجلسة (مثلاً بسبب تحقق من الجلسة أو إعادة توجيه مؤقتة). */
const SESSION_TABS_KEY = 'onesoft_session_tabs';

type SavedTab = { path: string; label: string };

const LEGACY_ZATCA_PATHS = new Set([
  "/cfg/zatca",
  "/cfg/zatca-mon",
  "/cfg/zatca-inv",
  "/cfg/zatca-log",
  "/cfg/zatca-center",
]);
const LEGACY_QR_PATH = "/cfg/qr-settings";
const ELECTRONIC_INVOICING_CENTER_PATH = "/cfg/e-invoicing-center";
const ELECTRONIC_INVOICING_QR_PATH = `${ELECTRONIC_INVOICING_CENTER_PATH}/qr`;
const ELECTRONIC_INVOICING_ZATCA_PATH = `${ELECTRONIC_INVOICING_CENTER_PATH}/zatca`;
const ELECTRONIC_INVOICING_LABEL = "مركز الفوترة الإلكترونية";
const REMOVED_GOVERNMENT_PATHS = new Set(["/cfg/gazt"]);
const SETTINGS_PATH = "/settings";
const SETTINGS_LABEL = "الإعدادات";

function normalizeTabTarget(path: string, label: string): { path: string; label: string } {
  if (REMOVED_GOVERNMENT_PATHS.has(path)) {
    return { path: SETTINGS_PATH, label: SETTINGS_LABEL };
  }
  if (path === "/sales/discounts") return { path: "/cfg/discounts", label };
  if (path.startsWith("/cfg/messaging-") || path === "/cfg/email-pdf") return { path: "/cfg/messaging", label: "مركز الرسائل" };
  if (path === "/cfg/print-settings") return { path: "/cfg/print-library", label: "نماذج الطباعة" };
  if (path.startsWith("/cfg/notif-")) return { path: "/cfg/alerts", label: "إعدادات التنبيهات" };
  if (/^\/cfg\/loyalty-(points|tiers|messages)$/.test(path)) return { path: "/cfg/loyalty", label: "نقاط الولاء وكروت الهدايا" };
  if (path === LEGACY_QR_PATH) {
    return { path: ELECTRONIC_INVOICING_QR_PATH, label: ELECTRONIC_INVOICING_LABEL };
  }
  if (LEGACY_ZATCA_PATHS.has(path)) {
    return { path: ELECTRONIC_INVOICING_ZATCA_PATH, label: ELECTRONIC_INVOICING_LABEL };
  }
  return { path, label };
}

type TabCloseGuard = {
  requestClose: (afterClose: () => void) => void;
  isDirty: boolean;
};

/** يحفظ التبويبات في sessionStorage فوراً (مستقل عن إعداد "تذكر التبويبات"). */
export function persistSessionTabs(tabs: AppTab[]): void {
  try {
    const toSave: SavedTab[] = tabs.map(t => ({ path: t.path, label: t.label }));
    sessionStorage.setItem(SESSION_TABS_KEY, JSON.stringify(toSave));
  } catch { /* ignore */ }
}

/** يمسح بيانات التبويبات من sessionStorage — يُستدعى عند تسجيل الخروج. */
export function clearSessionTabs(): void {
  try { sessionStorage.removeItem(SESSION_TABS_KEY); } catch { /* ignore */ }
}

function loadSavedTabs(): AppTab[] {
  try {
    // أولاً: حاول استعادة التبويبات من sessionStorage (حفظ داخل الجلسة الحالية)
    // هذا يحمي من أي remount للمزوّد ناتج عن تحقق المصادقة أو إعادة توجيه مؤقتة.
    const sessionRaw = sessionStorage.getItem(SESSION_TABS_KEY);
    if (sessionRaw) {
      const parsed = JSON.parse(sessionRaw) as SavedTab[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const normalized = parsed
          .map(t => normalizeTabTarget(t.path, t.label))
          .filter((t, i, all) => all.findIndex(candidate => candidate.path === t.path) === i);
        return normalized.map((t, i) => ({
          id:          `session-${i}-${t.path.replace(/\//g, '_')}`,
          path:        t.path,
          label:       t.label,
          Icon:        pathToIcon(t.path),
          pinned:      false,
          pos:         { x: 40 + i * 8, y: 40 + i * 8 },
          size:        { w: 1200, h: 760 },
          prevPos:     { x: 40, y: 40 },
          prevSize:    { w: 1200, h: 760 },
          windowState: 'maximized' as WindowState,
          zIndex:      100 + i,
        }));
      }
    }

    // ثانياً: الاستعادة من localStorage (إعداد "تذكر التبويبات")
    // القاعدة: التبويبات تُستعاد فقط عندما startup_page = 'last_opened'
    // إذا كان startup_page = dashboard/sales/etc. → يفتح الصفحة المحددة فقط ولا تعارض
    const startupPage = localStorage.getItem(STARTUP_PAGE_KEY) ?? 'dashboard';
    if (startupPage !== 'last_opened') return [];
    const raw = localStorage.getItem(TABS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedTab[];
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    const normalized = parsed
      .map(t => normalizeTabTarget(t.path, t.label))
      .filter((t, i, all) => all.findIndex(candidate => candidate.path === t.path) === i);
    return normalized.map((t, i) => ({
      id:          `restored-${i}-${t.path.replace(/\//g, '_')}`,
      path:        t.path,
      label:       t.label,
      Icon:        pathToIcon(t.path),
      pinned:      false,
      pos:         { x: 40 + i * 8, y: 40 + i * 8 },
      size:        { w: 1200, h: 760 },
      prevPos:     { x: 40, y: 40 },
      prevSize:    { w: 1200, h: 760 },
      windowState: 'maximized' as WindowState,
      zIndex:      100 + i,
    }));
  } catch {
    return [];
  }
}

function persistTabs(tabs: AppTab[]): void {
  try {
    const toSave: SavedTab[] = tabs
      .filter(t => !t.pinned)
      .map(t => ({ path: t.path, label: t.label }));
    localStorage.setItem(TABS_KEY, JSON.stringify(toSave));
  } catch { /* ignore */ }
}

// ─── Counters ─────────────────────────────────────────────────────────────────

let tabCounter = 0;
let zCounter = 100;
let cascadeN = 0;

function getDefaultSize() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return {
    w: Math.round(Math.min(vw * 0.82, 1200)),
    h: Math.round(Math.min(vh * 0.80, 760)),
  };
}

function getInitialPos(size: { w: number; h: number }) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const offset = (cascadeN % 6) * 28;
  cascadeN++;
  return {
    x: Math.max(40, Math.round((vw - size.w) / 2 - 60 + offset)),
    y: Math.max(40, Math.round((vh - size.h) / 2 - 40 + offset)),
  };
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export function TabManagerProvider({ children }: { children: ReactNode }) {
  const restoredRef  = useRef<AppTab[]>(loadSavedTabs());
  const restoredTabs = restoredRef.current;

  const [tabs,           setTabs]           = useState<AppTab[]>(restoredTabs);
  const [activeTabId,    setActiveTabId]    = useState<string | null>(
    restoredTabs.length > 0 ? restoredTabs[restoredTabs.length - 1].id : null
  );
  const [dashboardVisible, setDashboardVisible] = useState<boolean>(
    restoredTabs.length === 0
  );
  const closeGuardsRef = useRef<Map<string, TabCloseGuard[]>>(new Map());
  const [dirtyTabIds, setDirtyTabIds] = useState<string[]>([]);

  // حفظ فوري في sessionStorage عند كل تغيير في التبويبات
  useEffect(() => {
    persistSessionTabs(tabs);
  }, [tabs]);
  /* Idempotent helper — exits fullscreen (Electron or browser DOM) without
     throwing if fullscreen is not active. Called from closeTab before the
     POS tab is removed so the exit fires before any component unmounts. */
  function exitPosFullscreen() {
    const erpAPI = (window as any).erpAPI;
    if (erpAPI?.setFullScreen) {
      erpAPI.setFullScreen(false);
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.();
    }
  }

  /* POS workspace flag — pure derived state. No setter: truth comes from
     activeTabId + tab path + windowState + dashboardVisible. */
  const isPosWorkspaceActive = useMemo(() => {
    if (dashboardVisible) return false;
    const activeTab = tabs.find(t => t.id === activeTabId);
    return (
      isPosPath(activeTab?.path) &&
      activeTab?.windowState !== 'minimized'
    );
  }, [tabs, activeTabId, dashboardVisible]);

  const toggleDashboard = useCallback(() => {
    setDashboardVisible(v => !v);
  }, []);
  const showDashboard = useCallback(() => setDashboardVisible(true), []);

  // Persist tabs to localStorage whenever they change
  useEffect(() => {
    persistTabs(tabs);
  }, [tabs]);

  const bringToFront = useCallback((id: string) => {
    zCounter++;
    const z = zCounter;
    setTabs(prev => prev.map(t => t.id === id ? { ...t, zIndex: z } : t));
    setActiveTabId(id);
    setDashboardVisible(false);
  }, []);

  const openTab = useCallback((path: string, label: string, Icon: React.ElementType, pinned = false) => {
    const target = normalizeTabTarget(path, label);
    path = target.path;
    label = target.label;
    setDashboardVisible(false);
    setTabs(prev => {
      const existing = prev.find(t => t.path === path);
      if (existing) {
        zCounter++;
        const z = zCounter;
        setActiveTabId(existing.id);
        return prev.map(t => t.id === existing.id
          ? { ...t, zIndex: z, windowState: t.windowState === "minimized" ? "normal" : t.windowState }
          : t
        );
      }
      tabCounter++;
      const id   = `tab-${tabCounter}`;
      const size = getDefaultSize();
      const pos  = getInitialPos(size);
      zCounter++;
      const newTab: AppTab = {
        id, path, label, Icon, pinned,
        pos, size,
        prevPos: pos, prevSize: size,
        windowState: "maximized",
        zIndex: zCounter,
      };
      setActiveTabId(id);
      return [...prev, newTab];
    });
  }, []);

  const performCloseTab = useCallback((id: string) => {
    setTabs(prev => {
      const tab = prev.find(t => t.id === id);
      if (!tab || tab.pinned) return prev;

      // Exit fullscreen BEFORE removing the POS tab so the exit fires
      // while the point of sale is still mounted. exitPosFullscreen is idempotent
      // (safe if called in React StrictMode's double-invocation).
      if (isPosPath(tab.path) && activeTabId === id) {
        exitPosFullscreen();
      }

      const next = prev.filter(t => t.id !== id);
      if (next.length === 0) {
        setActiveTabId(null);
        setDashboardVisible(true);
      } else if (activeTabId === id) {
        const topTab = [...next].sort((a, b) => b.zIndex - a.zIndex)[0];
        setActiveTabId(topTab.id);
      }
      return next;
    });
  }, [activeTabId]);

  const registerTabCloseGuard = useCallback((
    id: string,
    requestClose: (afterClose: () => void) => void,
    isDirty: boolean,
  ) => {
    const guards = closeGuardsRef.current.get(id) ?? [];
    const guard = { requestClose, isDirty };
    closeGuardsRef.current.set(id, [...guards, guard]);
    setDirtyTabIds(current => {
      if (!isDirty || current.includes(id)) return current;
      return [...current, id];
    });

    return () => {
      const current = closeGuardsRef.current.get(id) ?? [];
      const next = current.filter(item => item !== guard);
      if (next.length) closeGuardsRef.current.set(id, next);
      else closeGuardsRef.current.delete(id);
      setDirtyTabIds(currentIds => {
        const stillDirty = next.some(item => item.isDirty);
        if (stillDirty || !currentIds.includes(id)) return currentIds;
        return currentIds.filter(tabId => tabId !== id);
      });
    };
  }, []);

  const closeTab = useCallback((id: string) => {
    const guards = closeGuardsRef.current.get(id) ?? [];
    const dirtyGuard = [...guards].reverse().find(guard => guard.isDirty);
    if (dirtyGuard) {
      zCounter++;
      setTabs(prev => prev.map(tab => tab.id === id
        ? { ...tab, zIndex: zCounter, windowState: tab.windowState === "minimized" ? "normal" : tab.windowState }
        : tab
      ));
      setActiveTabId(id);
      setDashboardVisible(false);
      dirtyGuard.requestClose(() => performCloseTab(id));
      return;
    }
    performCloseTab(id);
  }, [performCloseTab]);

  const activateTab = useCallback((id: string) => {
    zCounter++;
    const z = zCounter;
    setTabs(prev => prev.map(t => t.id === id
      ? { ...t, zIndex: z, windowState: t.windowState === "minimized" ? "normal" : t.windowState }
      : t
    ));
    setActiveTabId(id);
    setDashboardVisible(false);
  }, []);

  const minimizeWindow = useCallback((id: string) => {
    setTabs(prev => prev.map(t => t.id === id ? { ...t, windowState: "minimized" } : t));
    setTabs(prev => {
      const visible = prev.filter(t => t.id !== id && t.windowState !== "minimized");
      if (visible.length > 0) {
        const top = [...visible].sort((a, b) => b.zIndex - a.zIndex)[0];
        setActiveTabId(top.id);
      } else {
        setActiveTabId(null);
        setDashboardVisible(true);
      }
      return prev;
    });
  }, []);

  const toggleMaximize = useCallback((id: string) => {
    setTabs(prev => prev.map(t => {
      if (t.id !== id) return t;
      if (t.windowState === "maximized") {
        return { ...t, windowState: "normal", pos: t.prevPos, size: t.prevSize };
      } else {
        return { ...t, windowState: "maximized", prevPos: t.pos, prevSize: t.size };
      }
    }));
    bringToFront(id);
  }, [bringToFront]);

  const moveWindow = useCallback((id: string, pos: { x: number; y: number }) => {
    setTabs(prev => prev.map(t => t.id === id ? { ...t, pos } : t));
  }, []);

  const resizeWindow = useCallback((id: string, pos: { x: number; y: number }, size: { w: number; h: number }) => {
    setTabs(prev => prev.map(t => t.id === id ? { ...t, pos, size } : t));
  }, []);

  const contextValue = useMemo(() => ({
      tabs, activeTabId, dashboardVisible,
      isPosWorkspaceActive,
      openTab, closeTab, registerTabCloseGuard, dirtyTabIds, activateTab,
      setDashboardVisible, toggleDashboard, showDashboard,
      minimizeWindow, toggleMaximize, bringToFront,
      moveWindow, resizeWindow,
  }), [
    tabs, activeTabId, dashboardVisible, isPosWorkspaceActive,
    openTab, closeTab, registerTabCloseGuard, dirtyTabIds, activateTab,
    toggleDashboard, showDashboard, minimizeWindow, toggleMaximize,
    bringToFront, moveWindow, resizeWindow,
  ]);

  return (
    <TabManagerContext.Provider value={contextValue}>
      {children}
    </TabManagerContext.Provider>
  );
}
