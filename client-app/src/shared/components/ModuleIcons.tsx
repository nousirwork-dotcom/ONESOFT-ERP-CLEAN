import type { CSSProperties, ReactElement } from "react";

type ImageIcon = ((props: { className?: string; style?: CSSProperties }) => ReactElement) & { isImage: true };

const NAMES = ["dashboard", "sales", "purchases", "inventory", "manufacturing", "accounting", "hr", "assets", "help", "settings"];
/**
 * Read and decoded once, when the program starts: every screen that draws an icon then shows it at once,
 * never an empty square while it loads.
 */
const kept: HTMLImageElement[] = [];
if (typeof window !== "undefined") for (const name of [...NAMES, "pos"]) { const img = new Image(); img.decoding = "sync"; img.src = name === "pos" ? "/icons/pos.svg?v=odoo1" : `/icons/${name}.svg?v=odoo1`; kept.push(img); void img.decode?.().catch(() => undefined); }

/** A module's own drawn icon, in colour, from public/icons. */
function imageIcon(name: string): ImageIcon {
  const Icon = ({ className = "", style }: { className?: string; style?: CSSProperties }) =>
    <img src={`/icons/${name}.svg?v=odoo1`} alt="" draggable={false} decoding="sync" className={`object-contain ${className}`} style={style} />;
  return Object.assign(Icon, { isImage: true as const });
}

/** Whether an icon is a drawn picture rather than a line icon that takes the text colour. */
export const isImageIcon = (icon: unknown) => !!(icon as { isImage?: boolean } | null)?.isImage;

export const DashboardIcon = imageIcon("dashboard");
export const SalesIcon = imageIcon("sales");
export const PurchasesIcon = imageIcon("purchases");
export const InventoryIcon = imageIcon("inventory");
export const ManufacturingIcon = imageIcon("manufacturing");
export const AccountingIcon = imageIcon("accounting");
export const HrIcon = imageIcon("hr");
export const AssetsIcon = imageIcon("assets");
export const HelpIcon = imageIcon("help");
export const SettingsIcon = imageIcon("settings");
