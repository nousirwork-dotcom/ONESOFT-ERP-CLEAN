import {
  type CSSProperties,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cardUnderFocus, hasCard } from "./FocusedEntityRegistry";
import { createPortal } from "react-dom";
import {
  DEFAULT_DOCUMENT_TOOLS,
  getToolIcon,
  TOOLBAR_GROUPS,
  TOOLBAR_ITEMS,
  unifiedDocumentTools,
} from "./toolbar.constants";
import type {
  ToolbarActionId,
  ToolbarActionMap,
  ToolbarToolItem,
} from "./toolbar.types";
import { useToolbarShortcuts } from "./useToolbarShortcuts";
import { useFocusedEntityRegistrySafe } from "./FocusedEntityRegistry";

import styles from "./UnifiedBottomToolbar.module.css";

interface UnifiedBottomToolbarProps {
  actions: ToolbarActionMap;
  tools?: ToolbarToolItem[];
  activeAction?: ToolbarActionId;
  className?: string;
  /** The small bar of a window: every command, smaller, the key in its tooltip. */
  compact?: boolean;
}

function getDisabledReason(
  actionId: ToolbarActionId,
  actions: ToolbarActionMap,
): string {
  const action = actions[actionId];
  if (!action) return "هذا الأمر غير مستخدم في هذه الشاشة";
  if (action.supported === false) {
    return action.disabledReason ?? "هذا الأمر غير مستخدم في هذه الشاشة";
  }
  if (action.allowed === false) {
    return action.disabledReason ?? "ليس لديك صلاحية لتنفيذ هذا الأمر";
  }
  if (action.stateEnabled === false) {
    return action.disabledReason ?? "حالة السجل الحالية لا تسمح بتنفيذ هذا الأمر";
  }
  if (!action.onClick) {
    return action.disabledReason ?? "لم يتم ربط هذا الأمر بوظيفة في الشاشة";
  }
  return action.disabledReason ?? "";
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

export function UnifiedBottomToolbar({
  actions,
  tools: givenTools = DEFAULT_DOCUMENT_TOOLS,
  activeAction,
  className = "",
  compact = false,
}: UnifiedBottomToolbarProps) {
  // One «أدوات» for every document, in one order and wording.
  const tools = useMemo(() => unifiedDocumentTools(givenTools), [givenTools]);
  const registry = useFocusedEntityRegistrySafe();
  const { focusedEntity, previewFocusedEntity } = useFocusedEntityRegistrySafe();
  const [toolsOpen, setToolsOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const toolsButtonRef = useRef<HTMLButtonElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);

  const toolsRuntime = actions.tools;
  const toolsEnabled =
    toolsRuntime?.supported !== false &&
    toolsRuntime?.allowed !== false &&
    toolsRuntime?.stateEnabled !== false &&
    toolsRuntime?.loading !== true &&
    tools.length > 0;

  useLayoutEffect(() => {
    if (!toolsOpen || !toolsButtonRef.current) return;

    const rect = toolsButtonRef.current.getBoundingClientRect();
    const menuWidth = 220;
    const screenGap = 8;

    const left = Math.min(
      window.innerWidth - menuWidth - screenGap,
      Math.max(screenGap, rect.right - menuWidth),
    );

    // Right above its button, whatever its height (its bottom at the button's top); below it only
    // when there is less room above than below. It scrolls when it is taller than the room it has.
    const above = rect.top - screenGap * 2;
    const below = window.innerHeight - rect.bottom - screenGap * 2;
    setMenuStyle(above >= Math.min(240, below) ? {
      position: "fixed", bottom: window.innerHeight - rect.top + screenGap, left, width: menuWidth, maxHeight: above, overflowY: "auto", zIndex: 100_000,
    } : {
      position: "fixed", top: rect.bottom + screenGap, left, width: menuWidth, maxHeight: below, overflowY: "auto", zIndex: 100_000,
    });
  }, [toolsOpen]);

  useToolbarShortcuts(actions, () => setToolsOpen((current) => !current), compact);
  const groups = TOOLBAR_GROUPS;

  useLayoutEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (
        toolsButtonRef.current?.contains(target) ||
        toolsMenuRef.current?.contains(target)
      ) {
        return;
      }
      setToolsOpen(false);
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setToolsOpen(false);
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  async function executeToolbarAction(actionId: ToolbarActionId) {
    if (actionId === "tools") {
      if (!toolsEnabled) return;
      setToolsOpen((current) => !current);
      return;
    }
    // «معاينة»: the card of the field the user stands on, before the screen's own preview.
    if (actionId === "preview" && (cardUnderFocus() || hasCard(focusedEntity))) { setToolsOpen(false); registry.previewFocusedEntity(); return; }
    if (!canExecuteAction(actionId, actions)) return;
    setToolsOpen(false);
    if (actionId === "preview") { registry.previewFocusedEntity(() => void actions.preview?.onClick?.()); return; }
    await actions[actionId]?.onClick?.();
  }

  return (
    <div
      dir="rtl"
      data-ui="toolbar"
      className={`${styles.toolbarOuter} ${compact ? styles.compact : ""} ${className}`}
      aria-label="شريط أوامر الشاشة"
    >
      <div className={styles.toolbarGroups}>
          {groups.map((group) => (
            <div
              key={group.id}
              className={styles.toolbarGroup}
              aria-label={group.label}
            >
              {group.actions.map((actionId) => {
                const item = TOOLBAR_ITEMS.find((i) => i.id === actionId)!;
                const Icon = item.icon;
                 const enabled =
                  item.id === "tools"
                    ? toolsEnabled
                     : item.id === "preview"
                       ? canExecuteAction(item.id, actions) || hasCard(focusedEntity)
                       : canExecuteAction(item.id, actions);

                const isActive =
                  activeAction === item.id || (item.id === "tools" && toolsOpen);

                 const disabledReason =
                  item.id === "tools" && tools.length === 0
                    ? "لا توجد أدوات متاحة في هذه الشاشة"
                     : item.id === "preview" && !hasCard(focusedEntity) && !canExecuteAction(item.id, actions)
                       ? "قف على حقل له كارت (صنف، حساب، عميل، مورد، دفتر، مخزن)"
                    : getDisabledReason(item.id, actions);

                return (
                  <button
                    key={item.id}
                    ref={item.id === "tools" ? toolsButtonRef : undefined}
                    type="button"
                    disabled={!enabled}
                    title={enabled ? (item.shortcut ? `${item.label} (${item.shortcut})` : item.label) : disabledReason}
                    aria-label={item.label}
                    aria-disabled={!enabled}
                    aria-expanded={item.id === "tools" ? toolsOpen : undefined}
                    data-active={isActive}
                    data-tone={item.tone ?? "default"}
                    className={styles.toolbarButton}
                    data-action={item.id}
                      onClick={() => void executeToolbarAction(item.id)}
                  >
                    <Icon
                      className={styles.toolbarIcon}
                      size={18}
                      strokeWidth={2.2}
                    />
                    <span className={styles.toolbarLabel}>{item.label}</span>
                    {!compact && (
                      <span dir="ltr" className={styles.toolbarShortcut}>
                        {item.shortcut ?? "\u00A0"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
      </div>

      {toolsOpen &&
        createPortal(
          <div
            ref={toolsMenuRef}
            dir="rtl"
            role="menu"
            style={menuStyle}
            className={styles.toolsMenu}
          >
            {tools.map((tool) => {
              const ToolIcon = getToolIcon(tool.id);
              const enabled =
                tool.enabled !== false && typeof tool.onClick === "function";

              return (
                <div key={tool.id}>
                  {tool.separatorBefore && (
                    <div className={styles.toolsSeparator} />
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!enabled}
                    title={
                      enabled ? tool.label : tool.disabledReason ?? "هذا الأمر غير متاح"
                    }
                    className={styles.toolsMenuItem}
                    onClick={async () => {
                      if (!enabled) return;
                      setToolsOpen(false);
                      await tool.onClick?.();
                    }}
                  >
                    <span className="inline-flex items-center gap-1.5">{tool.label}{enabled && tool.badge}</span>
                    <ToolIcon size={16} strokeWidth={2} />
                  </button>
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
