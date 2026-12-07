import type { ElementType, ReactNode } from "react";
import { ChevronDown, Grid3x3 } from "lucide-react";
import { useAuth } from "@/core/hooks/useAuth";
import { useLang } from "@/core/contexts/LanguageContext";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import { useModuleTopBar } from "@/core/contexts/UiPrefsContext";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/core/ui/dropdown-menu";
import { moduleLabel, moduleOfPath, moduleSections } from "@/shared/lib/navRegistry";
import { ModuleLayoutToggle } from "@/shared/components/ModuleShell";

/**
 * The horizontal module view: one coloured bar across the top, in place of the
 * page header, with the open screen's module and its branches. It stays while
 * screens open under it.
 */

/** The module of the screen in front; null on the home page or when the bar is off. */
export function useTopBarModule() {
  const enabled = useModuleTopBar();
  const { tabs, activeTabId, dashboardVisible } = useTabManager();
  const tab = tabs.find((t) => t.id === activeTabId);
  if (!enabled || dashboardVisible || !tab || tab.windowState === "minimized") return null;
  const module = moduleOfPath(tab.path);
  return module ? { module, path: tab.path } : null;
}

/** Sections beyond these go under «المزيد», so the bar never runs out of room. */
const MAX_SECTIONS = 5;

const ITEM = "h-full shrink-0 flex items-center gap-1.5 px-3.5 text-[13px] whitespace-nowrap border-l border-white/15 outline-none hover:bg-white/10 focus-visible:bg-white/20 data-[state=open]:bg-white/15";

export default function ModuleTopBar({ children }: { children: ReactNode }) {
  const current = useTopBarModule();
  const { user } = useAuth();
  const { lang, dir } = useLang();
  const { openTab, showDashboard } = useTabManager();
  if (!current) return null;
  const { module, path } = current;
  const label = moduleLabel(lang, module);
  const sections = moduleSections(module.path, user);
  const shown = sections.length > MAX_SECTIONS + 1 ? sections.slice(0, MAX_SECTIONS) : sections;
  const more = sections.slice(shown.length);
  const entry = (item: { path?: string; label: string; icon?: ElementType }) => (
    <DropdownMenuItem key={item.path} onClick={() => open(item)} className={`py-2 text-[13px] ${item.path === path ? "bg-accent font-semibold" : ""}`}>{item.label}</DropdownMenuItem>
  );
  const open = (item: { path?: string; label: string; icon?: ElementType }) => { if (item.path) openTab(item.path, item.label, item.icon ?? module.icon); };

  return (
    <div className="flex items-stretch h-11 text-white bg-[#1e3a5f]" dir={dir}>
      <button type="button" onClick={showDashboard} title="الرئيسية" aria-label="الرئيسية" className={ITEM}><Grid3x3 className="w-4 h-4" /></button>
      <nav aria-label={label} className="flex items-stretch flex-1 min-w-0 overflow-x-auto scrollbar-none">
        <button type="button" onClick={() => openTab(module.path, label, module.icon)} className={`${ITEM} text-[15px] font-bold ${path === module.path ? "bg-white/15" : ""}`}>{label}</button>
        {shown.map((section) => section.children?.length ? (
          <DropdownMenu key={section.label}>
            <DropdownMenuTrigger asChild>
              <button type="button" className={`${ITEM} ${section.children.some((c) => c.path === path) ? "bg-white/15 font-semibold" : ""}`}>{section.label}<ChevronDown className="w-3 h-3 opacity-70" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" sideOffset={0} className="min-w-56 max-h-[75vh] overflow-y-auto rounded-t-none" style={{ direction: dir }}>
              {section.children.map(entry)}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : <button key={section.label} type="button" onClick={() => open(section as any)} className={`${ITEM} ${section.path === path ? "bg-white/15 font-semibold" : ""}`}>{section.label}</button>)}
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={`${ITEM} ${more.some((s) => s.children?.some((c) => c.path === path)) ? "bg-white/15 font-semibold" : ""}`}>المزيد<ChevronDown className="w-3 h-3 opacity-70" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" sideOffset={0} className="min-w-56 max-h-[75vh] overflow-y-auto rounded-t-none" style={{ direction: dir }}>
              {more.map((section) => (
                <div key={section.label}>
                  <DropdownMenuLabel className="text-[11px] text-muted-foreground">{section.label}</DropdownMenuLabel>
                  {(section.children ?? [section as { label: string; path?: string }]).map(entry)}
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </nav>
      <div className="flex items-center gap-2 px-3 text-foreground"><ModuleLayoutToggle /><div className="[&_button:hover]:bg-white/10 [&_button>span]:text-white [&_button>svg]:text-white">{children}</div></div>
    </div>
  );
}
