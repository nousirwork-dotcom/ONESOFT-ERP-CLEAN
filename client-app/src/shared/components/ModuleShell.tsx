import { useMemo, useState, type ElementType, type ReactNode } from "react";
import { openSections as visibleSections } from "@/shared/lib/rights";
import { ArrowRight, ChevronDown, ChevronRight, Grid3x3, LayoutGrid, PanelRight } from "lucide-react";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import { useModuleTopBar, useUiPrefs, type LayoutMode } from "@/core/contexts/UiPrefsContext";
import HoverMenu, { useHoverMenus } from "@/shared/components/HoverMenu";
import { DropdownMenuItem } from "@/core/ui/dropdown-menu";

/**
 * A module's frame: its branches and the open screen. The user chooses how the
 * branches show (kept per user, apart from the home page's own view mode):
 *   vertical   — side list
 *   horizontal — top bar, one drop-down per section (ModuleTopBar, across the page)
 *   apps       — icons in the middle of the page
 */

type Item = { id: string; label: string; path?: string; icon?: ElementType };
type Section = Item & { emoji?: string; children?: Item[] };

const MODES: Array<{ value: LayoutMode; label: string; icon: ElementType }> = [
  { value: "vertical", label: "رأسي", icon: PanelRight },
  { value: "horizontal", label: "أفقي", icon: LayoutGrid },
  { value: "apps", label: "مركزي", icon: Grid3x3 },
];

const TILE_COLORS = [
  "bg-sky-500/15 text-sky-600", "bg-amber-500/15 text-amber-600", "bg-emerald-500/15 text-emerald-600",
  "bg-violet-500/15 text-violet-600", "bg-rose-500/15 text-rose-600", "bg-cyan-500/15 text-cyan-600",
  "bg-orange-500/15 text-orange-600", "bg-indigo-500/15 text-indigo-600",
];

export function ModuleLayoutToggle() {
  const { moduleLayoutMode, setModuleLayoutMode } = useUiPrefs();
  return (
    <div role="group" aria-label="طريقة عرض الأفرع" className="inline-flex shrink-0 rounded-lg border border-border bg-card overflow-hidden">
      {MODES.map(({ value, label, icon: Icon }) => (
        <button key={value} type="button" title={`عرض ${label}`} aria-label={`عرض ${label}`} aria-pressed={moduleLayoutMode === value}
          onClick={() => setModuleLayoutMode(value)}
          className={`px-2 py-1 ${moduleLayoutMode === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}>
          <Icon className="w-3.5 h-3.5" />
        </button>
      ))}
    </div>
  );
}

type Props = {
  title: string;
  icon: ElementType;
  sections: Section[];
  activeId: string;
  onSelect: (id: string) => void;
  /** The module's summary screen; none when it has no summary. */
  homeId?: string;
  /** Sections open at first in the side list. */
  openSections?: string[];
  /** Screens open inside the module instead of in their own windows. */
  inline?: boolean;
  /** Replaces the standard side list. */
  sideMenu?: ReactNode;
  contentClassName?: string;
  children: ReactNode;
};

export default function ModuleShell({
  title, icon: TitleIcon, sections: allSections, activeId, onSelect, homeId, openSections = [], inline, sideMenu,
  contentClassName = "overflow-auto p-5", children,
}: Props) {
  const sections = useMemo(() => visibleSections(allSections), [allSections]);
  const { moduleLayoutMode: mode } = useUiPrefs();
  const { openTab } = useTabManager();
  const pageBar = useModuleTopBar();
  const menus = useHoverMenus();
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => Object.fromEntries(openSections.map((id) => [id, true])));
  // Centered view: the icons, or a screen opened from them.
  const [showScreen, setShowScreen] = useState(false);

  const open = (item: Item, section?: Section) => {
    onSelect(item.id);
    if (!inline && item.path) openTab(item.path, item.label, (item.icon ?? section?.icon ?? TitleIcon) as any);
  };
  const iconOf = (item: Item, section?: Section, className = "w-3.5 h-3.5 shrink-0") => {
    const Icon = item.icon ?? section?.icon;
    if (Icon) return <Icon className={className} />;
    return <span className="shrink-0">{(item as Section).emoji ?? section?.emoji}</span>;
  };

  if (mode === "apps") {
    const groups = [
      ...sections.filter((s) => s.children?.length),
      // Sections that are a screen themselves.
      ...(sections.some((s) => !s.children) ? [{ id: "direct", label: "أخرى", children: sections.filter((s) => !s.children) } as Section] : []),
    ];
    const pick = (item: Item, section: Section) => {
      // Its own window covers the icons, which stay as they are underneath.
      if (inline || !item.path) { onSelect(item.id); setShowScreen(true); } else open(item, section);
    };
    let tile = 0;
    return (
      <div className="flex flex-col h-full min-h-0" dir="rtl">
        <div className="flex items-center gap-3 px-4 py-2 border-b border-border bg-card/50">
          {showScreen
            ? <button type="button" onClick={() => setShowScreen(false)} className="flex items-center gap-1.5 text-sm font-bold text-primary hover:underline"><ArrowRight className="w-4 h-4" />{title}</button>
            : <h2 className="flex items-center gap-2 text-sm font-bold"><TitleIcon className="w-4 h-4 text-primary" />{title}</h2>}
          <div className="flex-1" />
          {homeId && !showScreen && <button type="button" className="text-xs text-muted-foreground hover:text-foreground underline" onClick={() => { onSelect(homeId); setShowScreen(true); }}>الملخص</button>}
        </div>
        {showScreen ? <div className={`flex-1 min-h-0 ${contentClassName}`}>{children}</div> : (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <div className="max-w-5xl mx-auto px-6 py-6 space-y-4">
              {groups.map((section) => (
                <section key={section.id} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                  <h3 className="mb-3 flex items-center gap-2 border-b border-border pb-2 text-sm font-semibold">{iconOf(section, section, "w-4 h-4 text-primary")}{section.label}</h3>
                  <div className="flex flex-wrap justify-start gap-3">
                    {section.children!.map((item) => (
                      <button key={item.id} type="button" onClick={() => pick(item, section)}
                        className="w-28 flex flex-col items-center gap-2 p-2 rounded-xl hover:bg-card hover:shadow-sm focus-visible:ring-2 focus-visible:ring-primary transition-colors">
                        <span className={`w-14 h-14 rounded-xl flex items-center justify-center text-2xl ${TILE_COLORS[tile++ % TILE_COLORS.length]}`}>{iconOf(item, section, "w-7 h-7")}</span>
                        <span className="text-[13px] font-medium text-center leading-snug">{item.label}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (pageBar) {
    const screen = homeId && activeId !== homeId
      ? sections.flatMap((s) => [s as Item, ...(s.children ?? [])]).find((item) => item.id === activeId)
      : undefined;
    return (
      <div className="flex flex-col h-full min-h-0" dir="rtl">
        {screen && (
          <div className="flex items-center gap-2 px-5 py-2 border-b border-border bg-card/50 text-sm">
            <button type="button" onClick={() => onSelect(homeId!)} className="text-primary font-semibold hover:underline">{title}</button>
            <span className="text-muted-foreground">/</span><span>{screen.label}</span>
          </div>
        )}
        <div className={`flex-1 min-h-0 ${contentClassName}`}>{children}</div>
      </div>
    );
  }

  if (mode === "horizontal") {
    const tab = (active: boolean) => `flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-accent/40"}`;
    return (
      <div className="flex flex-col h-full min-h-0" dir="rtl">
        <nav aria-label={title} className="flex items-center gap-1 px-3 py-2 border-b border-border bg-card/50">
          <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0">
            {homeId
              ? <button type="button" className={`${tab(activeId === homeId)} text-sm`} onClick={() => onSelect(homeId)}><TitleIcon className="w-4 h-4 text-primary" />{title}</button>
              : <span className="flex items-center gap-1.5 px-3 text-sm font-bold"><TitleIcon className="w-4 h-4 text-primary" />{title}</span>}
            {sections.map((section) => section.children ? (
              <HoverMenu key={section.id} id={section.id} menus={menus} dir="rtl" className="min-w-52 max-h-[70vh] overflow-y-auto" trigger={
                <button type="button" className={tab(section.children.some((c) => c.id === activeId))}>{iconOf(section)}{section.label}<ChevronDown className="w-3 h-3 opacity-60" /></button>
              }>
                  {section.children.map((item) => (
                    <DropdownMenuItem key={item.id} onClick={() => open(item, section)} className={`gap-2 text-xs ${activeId === item.id ? "bg-accent font-semibold" : ""}`}>
                      {iconOf(item, section)}{item.label}
                    </DropdownMenuItem>
                  ))}
              </HoverMenu>
            ) : <button key={section.id} type="button" className={tab(activeId === section.id)} onClick={() => open(section)}>{iconOf(section)}{section.label}</button>)}
          </div>
        </nav>
        <div className={`flex-1 min-h-0 ${contentClassName}`}>{children}</div>
      </div>
    );
  }

  const row = (active: boolean) => `w-full flex items-center gap-2 px-3 py-1.5 text-xs transition-colors ${active ? "bg-primary/10 text-primary font-semibold border-r-2 border-primary" : "text-muted-foreground hover:text-foreground hover:bg-accent/20"}`;
  return (
    <div className="flex h-full min-h-0" dir="rtl">
      {sideMenu ?? (
        <nav aria-label={title} className="w-56 shrink-0 border-l border-border bg-card/50 overflow-y-auto flex flex-col">
          <div className="p-3 border-b border-border space-y-2">
            {homeId
              ? <button type="button" onClick={() => onSelect(homeId)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm font-bold transition-colors ${activeId === homeId ? "bg-primary/10 text-primary" : "text-foreground hover:bg-accent/30"}`}>
                  <TitleIcon className="w-4 h-4 text-primary" />{title}
                </button>
              : <h2 className="font-bold text-sm flex items-center gap-2"><TitleIcon className="w-4 h-4 text-primary" />{title}</h2>}
          </div>
          <div className="py-2 flex-1">
            {sections.map((section) => section.children ? (
              <div key={section.id}>
                <button type="button" aria-expanded={!!expanded[section.id]} onClick={() => setExpanded((p) => ({ ...p, [section.id]: !p[section.id] }))}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-accent/30 transition-colors">
                  {iconOf(section)}<span className="flex-1 text-right">{section.label}</span>
                  {expanded[section.id] ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                </button>
                {expanded[section.id] && (
                  <div className="mr-3 border-r border-border/40 mb-1">
                    {section.children.map((item) => (
                      <button key={item.id} type="button" onClick={() => open(item, section)} className={row(activeId === item.id)}>
                        {iconOf(item, section, "w-3 h-3 shrink-0")}<span className="text-right leading-tight">{item.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <button key={section.id} type="button" onClick={() => open(section)} className={`${row(activeId === section.id)} font-semibold`}>{iconOf(section)}<span className="flex-1 text-right">{section.label}</span></button>
            ))}
          </div>
        </nav>
      )}
      <div className={`flex-1 min-w-0 ${contentClassName}`}>{children}</div>
    </div>
  );
}
