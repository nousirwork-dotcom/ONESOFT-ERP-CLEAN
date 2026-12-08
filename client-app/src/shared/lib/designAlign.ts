import type { Piece } from "./freeDesign";

/** Lining pieces up in the designer. Millimetres. */

type Box = Pick<Piece, "x" | "y" | "w" | "h">;
const fine = (value: number) => Math.round(value * 100) / 100;
export const boundsOf = (pieces: Box[]): Box => { const x = Math.min(...pieces.map(p => p.x)); const y = Math.min(...pieces.map(p => p.y)); return { x, y, w: Math.max(...pieces.map(p => p.x + p.w)) - x, h: Math.max(...pieces.map(p => p.y + p.h)) - y }; };
/** A piece's two edges and its middle. */
export const marks = (start: number, size: number) => [start, start + size / 2, start + size];
/** The nearest of `targets` to one of `edges` moved by `by`: how far to move instead, and the line they meet on. */
export function snap(edges: number[], by: number, targets: number[], reach: number): { by: number; at: number | null } {
  let best = reach; let found: { by: number; at: number | null } = { by, at: null };
  for (const edge of edges) for (const at of targets) { const off = Math.abs(at - edge - by); if (off < best) { best = off; found = { by: at - edge, at }; } }
  return found;
}

export type Align = "right" | "center" | "left" | "top" | "middle" | "bottom" | "across" | "down";
/** Lined up with each other, or at equal distances between the first and the last. `within` is the page, for one piece. */
export function lineUp<T extends Box>(pieces: T[], how: Align, within: Box = boundsOf(pieces)): T[] {
  if (how === "across" || how === "down") {
    const [at, size] = how === "across" ? (["x", "w"] as const) : (["y", "h"] as const); const order = [...pieces].sort((a, b) => a[at] + a[size] / 2 - b[at] - b[size] / 2); const first = order[0]; const last = order[order.length - 1]; if (order.length < 3) return pieces;
    const space = (last[at] - first[at] - first[size] - order.slice(1, -1).reduce((sum, p) => sum + p[size], 0)) / (order.length - 1); const place = new Map<T, number>(); let next = first[at];
    for (const p of order) { place.set(p, next); next += p[size] + space; }
    return pieces.map(p => ({ ...p, [at]: fine(place.get(p)!) }));
  }
  return pieces.map(p => ({ ...p, ...(how === "left" ? { x: within.x } : how === "right" ? { x: fine(within.x + within.w - p.w) } : how === "center" ? { x: fine(within.x + (within.w - p.w) / 2) } : how === "top" ? { y: within.y } : how === "bottom" ? { y: fine(within.y + within.h - p.h) } : { y: fine(within.y + (within.h - p.h) / 2) }) }));
}
