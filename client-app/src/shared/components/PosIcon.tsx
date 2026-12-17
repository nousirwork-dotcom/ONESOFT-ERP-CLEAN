import type { CSSProperties } from "react";

/** The point of sale's own icon, in colour, where the other modules have a drawn one. */
export default function PosIcon({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <img src="/icons/pos.svg?v=odoo1" alt="" draggable={false} decoding="sync" className={`object-contain ${className}`} style={style} />;
}

/** Drawn in colour, like the other module icons. */
(PosIcon as unknown as { isImage: boolean }).isImage = true;
