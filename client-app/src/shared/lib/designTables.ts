import type { Design, Piece } from "./freeDesign";

/** Tables for the designer, made of the same pieces as everything else. */

const fine = (value: number) => Math.round(value * 100) / 100;
type Made = Omit<Piece, "id">;
export type Grid = { rows: number; cols: number; width: number; row: number; head: boolean; fill: string; line: number; color: string };
/** An empty table with its top left corner at x, y. The first column is on the right. */
export function gridPieces(g: Grid, band: Piece["band"], x: number, y: number, group: string): Made[] {
  const w = (g.width - g.line) / g.cols;
  return Array.from({ length: g.rows * g.cols }, (_, i) => { const r = Math.floor(i / g.cols); const c = i % g.cols; const head = g.head && !r; return { band, group, kind: "text" as const, x: fine(x + g.width - g.line - (c + 1) * w), y: fine(y + r * g.row), w: fine(w + g.line), h: fine(g.row + g.line), size: 10, align: "center" as const, text: head ? `عنوان ${c + 1}` : "", border: g.line, edge: g.color, ...(head ? { bold: true, fill: g.fill } : {}) }; });
}
export const isCell = (p: Piece) => p.kind === "text" || p.kind === "box";
/** One cell as several, which share their frames. The first, on the right or on top, keeps the words. */
export function splitCell(p: Piece, parts: number, down = false): Made[] {
  const { id: _id, ...base } = p; const line = p.border ?? 0; const size = ((down ? p.h : p.w) - line) / parts;
  return Array.from({ length: parts }, (_, i) => ({ ...base, ...(p.kind === "text" ? { text: i ? "" : p.text } : {}), ...(down ? { y: fine(p.y + i * size), h: fine(size + line) } : { x: fine(p.x + p.w - line - (i + 1) * size), w: fine(size + line) }) }));
}
/** Cells as one that covers them all, with their words one under the other. */
export function mergeCells(cells: Piece[]): Piece {
  const order = [...cells].sort((a, b) => (Math.abs(a.y - b.y) > 0.5 ? a.y - b.y : b.x - a.x)); const x = Math.min(...cells.map(p => p.x)); const y = Math.min(...cells.map(p => p.y)); const text = order.map(p => p.text).filter(Boolean).join("\n");
  return { ...order[0], x, y, w: fine(Math.max(...cells.map(p => p.x + p.w)) - x), h: fine(Math.max(...cells.map(p => p.y + p.h)) - y), ...(cells.some(p => p.kind === "text") ? { kind: "text" as const, text } : {}) };
}
/** A table after one cell's right or bottom edge moved: every cell that meets that edge follows. */
export function moveEdge(cells: Piece[], cell: Piece, dx: number, dy: number): Piece[] {
  const least = 2; const near = (a: number, b: number) => Math.abs(a - b) < 0.35; const line = cell.border ?? 0;
  const along = (at: "x" | "y", size: "w" | "h", by: number, list: Piece[]) => {
    const edge = cell[at] + cell[size]; const before = cells.filter(p => near(p[at] + p[size], edge)); const after = cells.filter(p => near(p[at], edge - line));
    const move = Math.max(least - Math.min(...before.map(p => p[size])), Math.min(by, Math.min(Infinity, ...after.map(p => p[size] - least)))); if (!move) return list;
    return list.map(p => (before.some(x => x.id === p.id) ? { ...p, [size]: fine(p[size] + move) } : after.some(x => x.id === p.id) ? { ...p, [at]: fine(p[at] + move), [size]: fine(p[size] - move) } : p));
  };
  return along("y", "h", dy, along("x", "w", dx, cells));
}

export type Column = { field: string; title: string; width: number; align: NonNullable<Piece["align"]> };
export type ItemsTable = { columns: Column[]; rules: "grid" | "rows" | "none"; head: number; row: number; size: number; fill: string; color: string; line: string };
/** The items' table: titles that come back on every page, and one line for each item. */
export function itemsPieces(t: ItemsTable, page: number): Made[] {
  const width = t.columns.reduce((sum, c) => sum + c.width, 0); const x = fine(Math.max(0, (page - width) / 2)); const made: Made[] = []; const rule = 0.2; let right = x + width;
  made.push({ band: "columns", kind: "box", x, y: 0, w: fine(width), h: t.head, fill: t.fill, border: t.rules === "grid" ? rule : 0, color: t.line });
  for (const c of t.columns) {
    right = fine(right - c.width);
    made.push({ band: "columns", kind: "text", x: right, y: 0, w: c.width, h: t.head, text: c.title, size: t.size, bold: true, align: c.align, color: t.color }, { band: "line", kind: "text", x: right, y: 0, w: c.width, h: t.row, text: `{${c.field}}`, size: t.size, align: c.align });
    if (t.rules === "grid") made.push({ band: "columns", kind: "line", x: right, y: 0, w: rule, h: t.head, color: t.line }, { band: "line", kind: "line", x: right, y: 0, w: rule, h: t.row, color: t.line });
  }
  if (t.rules === "grid") made.push({ band: "line", kind: "line", x: fine(x + width - rule), y: 0, w: rule, h: t.row, color: t.line });
  if (t.rules !== "none") made.push({ band: "line", kind: "line", x, y: fine(t.row - rule), w: fine(width), h: rule, color: t.line });
  return made;
}
/** The table a design has now, from the right, to start from. */
export function readTable(d: Design): ItemsTable {
  const cells = d.pieces.filter(p => p.band === "line" && p.kind === "text" && /^\{\w+\}$/.test(p.text?.trim() ?? "")).sort((a, b) => b.x + b.w - a.x - a.w); const titles = d.pieces.filter(p => p.band === "columns" && p.kind === "text" && p.text); const rules = d.pieces.filter(p => p.band === "line" && p.kind === "line"); const back = d.pieces.find(p => p.band === "columns" && p.kind === "box");
  const hex = (value: string | undefined, usual: string) => (value === "main" ? d.color : value && /^#[\da-f]{6}$/i.test(value) ? value : usual);
  return {
    columns: cells.map(p => ({ field: p.text!.trim().slice(1, -1), width: p.w, align: p.align ?? "right", title: titles.filter(one => one.w <= p.w * 1.3 && Math.abs(one.x + one.w / 2 - p.x - p.w / 2) < p.w / 2).sort((a, b) => a.y - b.y).map(one => one.text).join("\n") })),
    rules: rules.some(p => p.h > p.w) || !cells.length ? "grid" : rules.length ? "rows" : "none", head: d.bands.columns || 9, row: d.bands.line || 7, size: cells[0]?.size ?? 9, fill: hex(back?.fill, "#F2F2F2"), color: hex(titles[0]?.color, "#111111"), line: hex(rules[0]?.color, "#c3c7cd"),
  };
}
