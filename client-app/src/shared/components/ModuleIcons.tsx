import type { CSSProperties, ReactElement } from "react";

type ImageIcon = ((props: { className?: string; style?: CSSProperties }) => ReactElement) & { isImage: true };

/** A module's own drawn icon, in colour, from public/icons. */
function imageIcon(name: string): ImageIcon {
  const Icon = ({ className = "", style }: { className?: string; style?: CSSProperties }) =>
    <img src={`/icons/${name}.svg?v=3d2`} alt="" draggable={false} className={`object-contain ${className}`} style={style} />;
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
