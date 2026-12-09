import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/core/ui/dropdown-menu";

/**
 * Menu-bar drop-downs that open as the mouse reaches them, and also by click,
 * touch or keyboard. One bar shares one useHoverMenus(), so moving along the
 * bar switches from menu to menu.
 */

// Long enough to cross the gap between the button and its list.
const CLOSE_DELAY_MS = 180;

export function useHoverMenus() {
  const [openId, setOpenId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    openId,
    show: (id: string) => { clearTimeout(timer.current); setOpenId(id); },
    hide: (id: string) => { clearTimeout(timer.current); setOpenId((current) => (current === id ? null : current)); },
    hideSoon: (id: string) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setOpenId((current) => (current === id ? null : current)), CLOSE_DELAY_MS);
    },
  };
}

export default function HoverMenu({ id, menus, trigger, children, className, dir, sideOffset }: {
  id: string; menus: ReturnType<typeof useHoverMenus>; trigger: ReactElement; children: ReactNode;
  className?: string; dir: "rtl" | "ltr"; sideOffset?: number;
}) {
  const open = menus.openId === id;
  return (
    <DropdownMenu dir={dir} open={open} modal={false} onOpenChange={(next) => (next ? menus.show(id) : menus.hide(id))}>
      <DropdownMenuTrigger asChild
        onPointerEnter={(e) => { if (e.pointerType === "mouse") menus.show(id); }}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") menus.hideSoon(id); }}
        // The mouse has already opened it: a click must not close it again.
        onPointerDown={(e) => { if (open && e.pointerType === "mouse") e.preventDefault(); }}>
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={sideOffset} className={className} style={{ direction: dir }}
        onPointerEnter={() => menus.show(id)}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") menus.hideSoon(id); }}
        onCloseAutoFocus={(e) => e.preventDefault()}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
