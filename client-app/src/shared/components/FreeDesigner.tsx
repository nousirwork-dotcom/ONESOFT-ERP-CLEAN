import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, Barcode, Bold, Circle, Grid3x3, Copy, Image as ImageIcon, Italic, Minus, Printer, QrCode, Redo2, Save, SeparatorVertical, Square, Slash, Stamp, Table2, Trash2, Type, Underline, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { PaperFrame } from "@/shared/components/DocumentPrintWindow";
import { boundsOf, lineUp, marks, snap, type Align } from "@/shared/lib/designAlign";
import { GridWindow, ItemsWindow } from "@/shared/components/DesignTables";
import { gridPieces, isCell, itemsPieces, mergeCells, moveEdge, readTable, splitCell } from "@/shared/lib/designTables";
import { BANDS, CONDITIONS, DASHES, designCss, designPage, drawBand, fieldsOf, fontFaces, fontsIn, FONTS, groupOf, KINDS, PAID_STATES, PAPERS, sizeOf, type Band, type Design, type DesignData, type Group, type Kind, type Piece, type When } from "@/shared/lib/freeDesign";
import { PdfExporter } from "@/shared/lib/print/PdfExporter";
import { smallerPicture } from "@/shared/lib/smallerPicture";
import { trpc } from "@/shared/lib/trpc";

const PX = 96 / 25.4;
const SELECT = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs";
const round = (value: number) => Math.round(value * 10) / 10;
const bandNames = Object.keys(BANDS) as Band[];

/** A font used inside a shadow tree is declared in the page around it. */
const useFonts = (design: Design) => { const list = fontsIn(design).join(); useEffect(() => { for (const font of list.split(",") as Array<Design["font"]>) { const id = `free-font-${font}`; if (document.getElementById(id)) continue; const style = document.createElement("style"); style.id = id; style.textContent = fontFaces(font); document.head.appendChild(style); } }, [list]); };
const fontChoices = (["البرنامج", "ويندوز"] as const).map((from, i) => <optgroup key={from} label={i ? "خطوط ويندوز (حسب الجهاز)" : "خطوط مرفقة بالبرنامج"}>{Object.entries(FONTS).filter(([, font]) => !font.files.length === !!i).map(([key, font]) => <option key={key} value={key}>{font.label}{i ? ` (${font.regular})` : ""}</option>)}</optgroup>);
/** Copied pieces, also for another design, and a copied look. */
let clipboard: Piece[] = []; let copiedLook: Partial<Piece> | null = null;
const LOOK = ["size", "bold", "italic", "underline", "font", "align", "top", "spacing", "color", "fill", "border", "edge", "dash", "radius", "opacity"] as const;

/** Drawn apart from the program's styles, as it prints. */
function Drawn({ css, html, zoom }: { css: string; html: string; zoom: number }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" }); root.innerHTML = `<style>:host{all:initial}${css}</style><div class="fd" style="background:none">${html}</div>`; }, [css, html]);
  return <div dir="ltr" className="pointer-events-none absolute left-0 top-0" style={{ transform: `scale(${zoom})`, transformOrigin: "top left" }}><div ref={host} /></div>;
}

/** A small picture of a design with sample data. */
export function DesignThumb({ design, group, width = 96 }: { design: Design; group: Group; width?: number }) {
  useFonts(design);
  const { data } = trpc.printDesigns.sample.useQuery({ group }, { staleTime: 300_000 });
  const paper = sizeOf(design).width; const zoom = width / (paper * PX);
  const rows = data && design.bands.line ? [...data.lines, ...Array.from({ length: Math.max(0, design.rows - data.lines.length) }, () => null)] : [];
  return <div className="relative h-full w-full overflow-hidden bg-white">{data && <Drawn css={designCss(design)} zoom={zoom} html={drawBand(design, "header", data) + drawBand(design, "columns", data) + rows.map(line => drawBand(design, "line", data, line)).join("") + drawBand(design, "footer", data)} />}</div>;
}

/** Moving or resizing pieces, a band's height, or a rectangle that picks what is inside it. `inside` is the big box it began on, which a plain click picks. */
type Drag = ({ kind: "pieces"; from: Piece[]; resize: boolean; /** The table of the one cell that is resized. */ cells?: Piece[] } | { kind: "band"; band: Band; height: number } | { kind: "area"; kept: string[]; inside?: string; /** With the rest of their groups. */ gather: (ids: string[]) => string[] }) & { x: number; y: number; moved?: boolean };
const ALIGN: Array<[Align, typeof Type, string]> = [["right", AlignEndVertical, "محاذاة لليمين"], ["center", AlignCenterVertical, "توسيط أفقي"], ["left", AlignStartVertical, "محاذاة لليسار"], ["top", AlignStartHorizontal, "محاذاة للأعلى"], ["middle", AlignCenterHorizontal, "توسيط رأسي"], ["bottom", AlignEndHorizontal, "محاذاة للأسفل"], ["across", AlignHorizontalDistributeCenter, "مسافات أفقية متساوية"], ["down", AlignVerticalDistributeCenter, "مسافات رأسية متساوية"]];

/** The designer: bands from top to bottom, and pieces anywhere on them. */
export default function FreeDesigner({ id: opened, base, group, name: openedName, design: start, onClose, onSaved }: { id?: number; /** One of the program's designs: saved under its own name. */ base?: string; group: Group; name: string; design: Design; onClose: () => void; onSaved: (id: number) => void }) {
  const utils = trpc.useUtils();
  const { data } = trpc.printDesigns.sample.useQuery({ group }, { staleTime: 0 });
  const { data: known } = trpc.printDesigns.fields.useQuery({ group }, { staleTime: 0 });
  const [id, setId] = useState(opened); const [name, setName] = useState(openedName);
  const [design, setDesign] = useState(start); const [chosen, setChosen] = useState<string[]>([]); const [zoom, setZoom] = useState(1); const [names, setNames] = useState(false); const [preview, setPreview] = useState(false); const [dirty, setDirty] = useState(false);
  const past = useRef<Design[]>([]); const future = useRef<Design[]>([]); const drag = useRef<Drag | null>(null); const latest = useRef(design); latest.current = design;
  const [guide, setGuide] = useState<{ x: number | null; y: number | null; band: Band | null }>({ x: null, y: null, band: null }); const [area, setArea] = useState<{ left: number; top: number; width: number; height: number } | null>(null); const canvas = useRef<HTMLDivElement>(null); const side = useRef<HTMLElement>(null);
  useFonts(design); const [active, setActive] = useState<Band>("header"); const [table, setTable] = useState<"grid" | "items" | null>(null); const [, refresh] = useState(0);
  const save = trpc.printDesigns.save.useMutation({ onError: e => { let text = e.message; try { text = JSON.parse(text)[0]?.message ?? text; } catch { /* already words */ } toast.error(text); } });

  const remember = () => { past.current = [...past.current.slice(-59), latest.current]; future.current = []; setDirty(true); };
  const change = (next: Design) => { remember(); setDesign(next); };
  const step = (from: typeof past, to: typeof past) => { const next = from.current.at(-1); if (!next) return; from.current = from.current.slice(0, -1); to.current = [...to.current, design]; setDesign(next); setDirty(true); };
  const undo = () => step(past, future); const redo = () => step(future, past);
  const picked = design.pieces.filter(p => chosen.includes(p.id)); const one = picked.length === 1 ? picked[0] : null;
  const set = (values: Partial<Piece>) => change({ ...design, pieces: design.pieces.map(p => (chosen.includes(p.id) ? { ...p, ...values } : p)) });
  const newId = () => `p${Math.max(0, ...latest.current.pieces.map(p => Number(p.id.slice(1)) || 0)) + 1}`;
  const { width } = sizeOf(design); const scale = PX * zoom;

  const add = (kind: Kind, more: Partial<Piece> = {}) => {
    const band = picked[0]?.band ?? active; const sizes: Record<Kind, [number, number]> = { text: [50, 7], line: [60, 0.3], box: [50, 15], logo: [45, 22], qr: [32, 32], stamp: [35, 35], image: [40, 25], barcode: [50, 15] }; const [w, h] = sizes[kind];
    const piece: Piece = { id: newId(), band, kind, x: round(Math.max(2, (Math.min(width, 210) - w) / 2)), y: 2, w: Math.min(w, width - 4), h, ...(kind === "text" ? { text: "نص جديد", size: 10 } : kind === "box" ? { border: 0.3, color: "#111111" } : kind === "line" ? { color: "#111111" } : {}), ...more };
    change({ ...design, bands: { ...design.bands, [band]: Math.max(design.bands[band], band === "line" ? 0 : piece.y + piece.h) }, pieces: [...design.pieces, piece] }); setChosen([piece.id]);
  };
  const addPicture = async (file?: File) => { if (!file) return; try { add("image", { src: await smallerPicture(file, 1200) }); } catch { toast.error("الملف ليس صورة"); } };
  const remove = () => { if (!picked.length) return; change({ ...design, pieces: design.pieces.filter(p => !chosen.includes(p.id)) }); setChosen([]); };
  /** New pieces with names of their own, and what was together stays together. */
  const put = (made: Array<Omit<Piece, "id">>, by = 0, next: Partial<Design> = {}) => { if (!made.length) return; let n = Number(newId().slice(1)); const start = n; const copies = made.map(p => ({ ...p, id: `p${n++}`, x: p.x + by, y: p.y + by, ...(p.group ? { group: `${p.group.replace(/-\d+$/, "")}-${start}` } : {}) })); change({ ...design, pieces: [...design.pieces, ...copies], ...next }); setChosen(copies.map(p => p.id)); };
  const duplicate = () => put(picked, 3);
  const together = (ids: string[]) => { const groups = new Set(design.pieces.filter(p => p.group && ids.includes(p.id)).map(p => p.group)); return design.pieces.filter(p => ids.includes(p.id) || (p.group && groups.has(p.group))).map(p => p.id); };
  const addGrid = (grid: Parameters<typeof gridPieces>[0]) => { setTable(null); const band = (picked[0]?.band ?? active) === "footer" ? "footer" : "header"; const y = round(Math.max(0, ...design.pieces.filter(p => p.band === band).map(p => p.y + p.h)) + 2); put(gridPieces(grid, band, round((width - grid.width) / 2), y, "table"), 0, { bands: { ...design.bands, [band]: round(Math.max(design.bands[band], y + grid.rows * grid.row + 2)) } }); };
  const setItems = (items: ReturnType<typeof readTable>) => { setTable(null); let n = Number(newId().slice(1)); change({ ...design, bands: { ...design.bands, columns: items.head, line: items.row }, pieces: [...design.pieces.filter(p => p.band !== "columns" && p.band !== "line"), ...itemsPieces(items, width).map(p => ({ ...p, id: `p${n++}` }))] }); setChosen([]); };
  /** In the same place in the drawing order. */
  const split = (down: boolean) => { if (!one) return; const n = Number(newId().slice(1)); const group = one.group ?? `cells-${n}`; const parts = splitCell({ ...one, group }, 2, down).map((p, i) => ({ ...p, id: i ? `p${n + i}` : one.id })); change({ ...design, pieces: design.pieces.flatMap(p => (p.id === one.id ? parts : [p])) }); setChosen([one.id]); };
  const merge = () => { const cells = picked.filter(isCell); const whole = mergeCells(cells); change({ ...design, pieces: design.pieces.flatMap(p => (p.id === whole.id ? [whole] : cells.some(c => c.id === p.id) ? [] : [p])) }); setChosen([whole.id]); };
  const takeLook = () => { copiedLook = Object.fromEntries(LOOK.map(key => [key, picked[0][key]])); refresh(n => n + 1); };
  /** Several with each other; one with the page. */
  const align = (how: Align) => { const next = lineUp(picked, how, one ? { x: 0, y: 0, w: width, h: design.bands[one.band] } : undefined); change({ ...design, pieces: design.pieces.map(p => next.find(x => x.id === p.id) ?? p) }); };
  const oneBand = picked.every(p => p.band === picked[0]?.band);
  const aligns = ALIGN.filter(([how]) => (one ? how === "center" || how === "middle" : how === "across" || how === "down" ? oneBand && picked.length > 2 : oneBand || how === "right" || how === "center" || how === "left"));
  const layer = (front: boolean) => { const rest = design.pieces.filter(p => !chosen.includes(p.id)); change({ ...design, pieces: front ? [...rest, ...picked] : [...picked, ...rest] }); };
  /** Its title, its field and the lines at its edges. */
  const column = (piece: Piece) => setChosen(design.pieces.filter(p => p.id === piece.id || ((p.band === "columns" || p.band === "line") && p.w <= piece.w + 1 && p.x >= piece.x - 0.5 && p.x < piece.x + piece.w - 0.5)).map(p => p.id));

  useEffect(() => {
    const move = (e: MouseEvent) => {
      const d = drag.current; if (!d) return;
      const px = e.clientX - d.x; const py = e.clientY - d.y;
      // A click that trembles is still a click.
      if (!d.moved) { if (Math.hypot(px, py) < 3) return; d.moved = true; if (d.kind !== "area") remember(); }
      if (d.kind === "band") { setDesign(now => ({ ...now, bands: { ...now.bands, [d.band]: round(Math.max(0, d.height + py / scale)) } })); return; }
      if (d.kind === "area") {
        const box = { left: Math.min(d.x, e.clientX), top: Math.min(d.y, e.clientY), width: Math.abs(px), height: Math.abs(py) }; setArea(box);
        const inside = [...(canvas.current?.querySelectorAll<HTMLElement>("[data-piece]") ?? [])].filter(el => { const r = el.getBoundingClientRect(); return r.left >= box.left && r.top >= box.top && r.right <= box.left + box.width && r.bottom <= box.top + box.height; }).map(el => el.dataset.piece!);
        setChosen(d.gather([...d.kept, ...inside])); return;
      }
      let dx = round(px / scale); let dy = round(py / scale); const ids = d.from.map(p => p.id); const now = latest.current; const band = d.from.every(p => p.band === d.from[0].band) ? d.from[0].band : null;
      if (!e.altKey) {
        const b = boundsOf(d.from); const rest = now.pieces.filter(p => !ids.includes(p.id)); const reach = 5 / scale; const page = sizeOf(now).width; const thin = d.resize && d.from.length === 1 && d.from[0].kind === "line";
        const x = snap(d.resize ? [b.x + b.w] : marks(b.x, b.w), dx, thin && b.w < b.h ? [] : [page / 2, ...rest.flatMap(p => marks(p.x, p.w))], reach); const y = snap(d.resize ? [b.y + b.h] : marks(b.y, b.h), dy, !band || (thin && b.h <= b.w) ? [] : rest.filter(p => p.band === band).flatMap(p => marks(p.y, p.h)), reach);
        dx = x.by; dy = y.by; setGuide({ x: x.at, y: y.at, band });
      } else setGuide({ x: null, y: null, band: null });
      if (d.resize && d.from.length > 1) {
        const b = boundsOf(d.from); const sx = Math.max(0.05, (b.w + dx) / b.w); const sy = band ? Math.max(0.05, (b.h + dy) / b.h) : 1; const to = (value: number) => Math.round(value * 100) / 100;
        setDesign(was => ({ ...was, pieces: was.pieces.map(p => { const start = d.from.find(x => x.id === p.id); if (!start) return p; const line = p.kind === "line"; return { ...p, x: to(b.x + (start.x - b.x) * sx), y: to(b.y + (start.y - b.y) * sy), w: line && start.w < start.h ? start.w : Math.max(0.1, to(start.w * sx)), h: line && start.h <= start.w ? start.h : Math.max(0.1, to(start.h * sy)) }; }) })); return;
      }
      if (d.resize && d.cells) { const next = moveEdge(d.cells, d.from[0], dx, dy); setDesign(was => ({ ...was, pieces: was.pieces.map(p => next.find(x => x.id === p.id) ?? p) })); return; }
      const tidy = (value: number) => Math.round(value * 100) / 100;
      setDesign(was => ({ ...was, pieces: was.pieces.map(p => { const start = d.from.find(x => x.id === p.id); if (!start) return p; const thin = p.kind === "line"; return d.resize ? { ...p, w: thin && start.w < start.h ? start.w : tidy(Math.max(0.2, start.w + dx)), h: thin && start.h <= start.w ? start.h : tidy(Math.max(0.2, start.h + dy)) } : { ...p, x: tidy(start.x + dx), y: tidy(start.y + dy) }; }) }));
    };
    const up = () => { const d = drag.current; drag.current = null; setArea(null); setGuide({ x: null, y: null, band: null }); if (d?.kind === "area" && !d.moved) setChosen(d.inside ? [d.inside] : d.kept); };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  }, [scale]);
  const pickArea = (e: ReactMouseEvent, inside?: string) => { if (e.button) return; (document.activeElement as HTMLElement | null)?.blur(); e.preventDefault(); const kept = e.shiftKey || e.ctrlKey ? chosen : []; if (!inside) setChosen(kept); drag.current = { kind: "area", x: e.clientX, y: e.clientY, kept, inside, gather: together }; };
  const grab = (e: ReactMouseEvent, piece: Piece, resize = false) => {
    e.stopPropagation(); if (e.button) return; (document.activeElement as HTMLElement | null)?.blur(); e.preventDefault();
    if (e.shiftKey || e.ctrlKey) { const alone = !!piece.group && picked.some(p => p.group === piece.group) && !design.pieces.every(p => p.group !== piece.group || chosen.includes(p.id)); const all = alone ? [piece.id] : together([piece.id]); setChosen(now => (now.includes(piece.id) ? now.filter(x => !all.includes(x)) : [...new Set([...now, ...all])])); return; }
    // A frame round other pieces is moved once it is picked; until then a drag in it picks what it holds.
    if (piece.kind === "box" && !piece.group && !chosen.includes(piece.id) && design.pieces.some(p => p.id !== piece.id && p.band === piece.band && p.x >= piece.x && p.y >= piece.y && p.x + p.w <= piece.x + piece.w && p.y + p.h <= piece.y + piece.h)) return pickArea(e, piece.id);
    const ids = chosen.includes(piece.id) ? chosen : together([piece.id]); setChosen(ids); setActive(piece.band);
    drag.current = { kind: "pieces", x: e.clientX, y: e.clientY, from: design.pieces.filter(p => ids.includes(p.id)), resize, ...(resize && ids.length === 1 && piece.group && isCell(piece) ? { cells: design.pieces.filter(p => p.group === piece.group && p.band === piece.band && isCell(p)) } : {}) };
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = e => {
    if (preview || table || (e.target as HTMLElement).closest("input,textarea,select")) return;
    const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key]; const ctrl = e.ctrlKey || e.metaKey;
    if (arrow && picked.length) { const by = e.shiftKey ? 5 : e.ctrlKey ? 0.2 : 1; change({ ...design, pieces: design.pieces.map(p => (chosen.includes(p.id) ? { ...p, x: round(p.x + arrow[0] * by), y: round(p.y + arrow[1] * by) } : p)) }); }
    else if (e.key === "Delete") remove(); else if (ctrl && e.code === "KeyZ") undo(); else if (ctrl && e.code === "KeyY") redo(); else if (ctrl && e.code === "KeyD") duplicate(); else if (ctrl && e.code === "KeyC" && picked.length) clipboard = picked; else if (ctrl && e.code === "KeyX" && picked.length) { clipboard = picked; remove(); } else if (ctrl && e.code === "KeyV" && clipboard.length) put(clipboard, 3); else if (ctrl && e.code === "KeyA") setChosen(design.pieces.map(p => p.id)); else if (ctrl && e.code === "KeyB" && texts) set({ bold: !picked[0].bold }); else if (ctrl && e.code === "KeyI" && texts) set({ italic: !picked[0].italic || undefined }); else if (ctrl && e.code === "KeyU" && texts) set({ underline: !picked[0].underline || undefined }); else if (e.key === "Escape") setChosen([]); else return;
    e.preventDefault(); e.stopPropagation();
  };
  useEffect(() => { const press = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", press, true); return () => window.removeEventListener("keydown", press, true); }, []);

  const store = () => {
    if (!name.trim()) return toast.error("أدخل اسم التصميم");
    save.mutate({ id, base, group, name, design }, { onSuccess: ({ id: saved }) => { setId(saved); setDirty(false); toast.success("تم حفظ التصميم"); if ((group === "commercial" || group === "receipt") && !design.pieces.some(p => p.kind === "qr")) toast.warning("لا يحتوي التصميم على رمز QR، وهو مطلوب في الفاتورة الضريبية."); void utils.printLibrary.invalidate(); onSaved(saved); } });
  };
  const leave = () => { if (!dirty || window.confirm("توجد تعديلات غير محفوظة. هل تريد الإغلاق دون حفظ؟")) onClose(); };
  const number = (key: "x" | "y" | "w" | "h", label: string) => one && <label className="space-y-1 text-xs"><span>{label}</span><Input type="number" step={0.5} dir="ltr" className="h-8 text-xs" value={one[key]} onChange={e => { const value = e.target.valueAsNumber; if (Number.isFinite(value)) set({ [key]: key === "w" || key === "h" ? Math.max(0.1, value) : value }); }} /></label>;
  const colour = (key: "color" | "fill" | "edge", label: string, none?: boolean) => { const value = picked[0]?.[key]; return (
    <div className="space-y-1 text-xs"><span>{label}</span><div className="flex items-center gap-1"><input type="color" aria-label={label} className="h-8 w-10 rounded border" value={value === "main" ? design.color : value?.length === 7 ? value : key === "fill" ? "#ffffff" : "#111111"} onChange={e => set({ [key]: e.target.value })} />
      <Button type="button" size="sm" variant={value === "main" ? "default" : "outline"} className="h-8 px-2 text-xs" onClick={() => set({ [key]: "main" })}>لون التصميم</Button>{none && <Button type="button" size="sm" variant="outline" className="h-8 px-2 text-xs" onClick={() => set({ [key]: undefined })}>بدون</Button>}</div></div>); };
  const tool = (Icon: typeof Type, label: string, run: () => void, disabled = false) => <Button type="button" size="sm" variant="outline" className="h-9 gap-1 px-2 text-xs" disabled={disabled} onClick={run}><Icon className="h-4 w-4" />{label}</Button>;
  const inLine = picked[0]?.band === "line"; const all = known ? [...known.line, ...known.page] : []; const labels = { ...fieldsOf(group, "header"), ...fieldsOf(group, "line"), ...Object.fromEntries(all.map(f => [f.code, f.label])) };
  const options = (title: string, list: typeof all) => list.length > 0 && <optgroup label={title}>{list.map(f => <option key={f.code} value={f.code}>{f.label} ({f.code})</option>)}</optgroup>;
  const choices = known && <>{inLine && options("بيانات السطر", known.line)}{options("حقولي", known.page.filter(f => f.mine))}{options("بيانات المستند", known.page.filter(f => !f.mine))}</>; const texts = picked.length > 0 && picked.every(p => p.kind === "text");
  const insert = (field: string) => { if (!field) return; if (one?.kind === "text") set({ text: one.text === "نص جديد" || !one.text ? `{${field}}` : `${one.text} {${field}}` }); else add("text", { text: `{${field}}` }); };
  const unknown = known && one?.text ? [...one.text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).filter(code => !Object.hasOwn(labels, code)) : [];
  const css = designCss(design);
  const lineOnly = picked.length > 0 && picked.every(p => p.band === "line"); const when = picked[0]?.when; const mixed = picked.some(p => JSON.stringify(p.when) !== JSON.stringify(when)); const paid = when?.field === "PAYMENT_STATUS"; const compared = !!when && when.is !== "filled" && when.is !== "empty";
  const setWhen = (values: Partial<When>) => when && set({ when: { ...when, ...values } });
  const condition = known && <fieldset className="space-y-2 rounded-lg border p-2 text-xs"><legend className="px-1 font-semibold">شرط الظهور</legend>
    <select aria-label="حقل الشرط" className={SELECT} value={mixed ? "mixed" : when?.field ?? ""} onChange={e => { const field = e.target.value; const state = field === "PAYMENT_STATUS"; set({ when: field ? { field, is: state ? "equals" : "filled", ...(state ? { value: PAID_STATES[0] } : {}), ...(when?.close ? { close: true } : {}) } : undefined }); }}>
      {mixed && <option value="mixed" disabled>شروط مختلفة</option>}<option value="">يظهر دائمًا</option>{lineOnly && options("يظهر حسب بيانات السطر", known.line)}{options("يظهر حسب حقولي", known.page.filter(f => f.mine))}{options("يظهر حسب بيانات المستند", known.page.filter(f => !f.mine))}{when && !mixed && !Object.hasOwn(labels, when.field) && <option value={when.field}>{when.field}</option>}</select>
    {when && !mixed && <><select aria-label="نوع الشرط" className={SELECT} value={when.is} onChange={e => setWhen({ is: e.target.value as When["is"] })}>{(Object.keys(CONDITIONS) as Array<When["is"]>).filter(key => !paid || key === "equals" || key === "not").map(key => <option key={key} value={key}>إذا كان {CONDITIONS[key]}</option>)}</select>
      {compared && (paid ? <select aria-label="قيمة الشرط" className={SELECT} value={when.value ?? ""} onChange={e => setWhen({ value: e.target.value })}>{PAID_STATES.map(state => <option key={state}>{state}</option>)}</select> : <Input aria-label="قيمة الشرط" placeholder="القيمة" className="h-8 text-xs" maxLength={200} value={when.value ?? ""} onChange={e => setWhen({ value: e.target.value })} />)}
      {paid && <p className="text-[11px] leading-5 text-muted-foreground">الحالة وقت إصدار الفاتورة. لا تتغير بسندات القبض أو الصرف اللاحقة.</p>}
      {picked.every(p => p.band === "header" || p.band === "footer") && <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={!!when.close} onChange={e => setWhen({ close: e.target.checked || undefined })} />رفع ما أسفله عند الإخفاء</label>}</>}
  </fieldset>;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="مصمم النماذج" dir="rtl" className="fixed inset-x-0 bottom-0 top-[var(--titlebar-h)] z-[10050] flex flex-col bg-neutral-200 text-sm">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-4 py-2 shadow">
        <Input aria-label="اسم التصميم" className="h-9 w-56 font-semibold" value={name} readOnly={!!base} maxLength={100} onChange={e => { setName(e.target.value); setDirty(true); }} /><span className="ml-auto text-xs text-muted-foreground">{groupOf(group).label}{dirty ? "، توجد تعديلات غير محفوظة" : ""}</span>
        <Button type="button" size="icon" variant="outline" className="h-9 w-9" aria-label="تراجع" disabled={!past.current.length} onClick={undo}><Undo2 className="h-4 w-4" /></Button><Button type="button" size="icon" variant="outline" className="h-9 w-9" aria-label="إعادة" disabled={!future.current.length} onClick={redo}><Redo2 className="h-4 w-4" /></Button>
        <select aria-label="التكبير" className="h-9 rounded-md border bg-background px-2 text-xs" value={zoom} onChange={e => setZoom(Number(e.target.value))}>{[0.75, 1, 1.25, 1.5, 2].map(z => <option key={z} value={z}>{z * 100}%</option>)}</select>
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={names} onChange={e => setNames(e.target.checked)} />أسماء الحقول</label>
        <Button type="button" variant="outline" className="h-9" disabled={!data} onClick={() => setPreview(true)}><Printer className="ml-1 h-4 w-4" />معاينة الطباعة</Button><Button type="button" className="h-9" disabled={save.isPending} onClick={store}><Save className="ml-1 h-4 w-4" />{save.isPending ? "جاري الحفظ..." : "حفظ"}</Button><Button type="button" size="icon" variant="outline" className="h-9 w-9" aria-label="إغلاق المصمم" onClick={leave}><X className="h-4 w-4" /></Button>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b bg-card px-4 py-2">
        <span className="ml-1 text-xs text-muted-foreground">إضافة:</span>{tool(Type, "نص", () => add("text"))}
        <select aria-label="إضافة حقل" className="h-9 w-40 rounded-md border bg-background px-2 text-xs" value="" onChange={e => insert(e.target.value)}><option value="">إدراج حقل...</option>{choices}</select>
        {tool(Minus, "خط أفقي", () => add("line"))}{tool(SeparatorVertical, "خط رأسي", () => add("line", { w: 0.3, h: picked[0]?.band === "line" ? design.bands.line : 20, y: picked[0]?.band === "line" ? 0 : 2 }))}{tool(Slash, "خط مائل", () => add("line", { angle: -45 }))}{tool(Square, "مربع", () => add("box"))}{tool(Circle, "دائرة", () => add("box", { w: 25, h: 25, radius: 200 }))}{tool(Grid3x3, "جدول", () => setTable("grid"))}{Object.keys(groupOf(group).line).length > 0 && tool(Table2, "جدول الأصناف", () => setTable("items"), !known)}{tool(ImageIcon, "الشعار", () => add("logo"))}
        <label className="flex h-9 cursor-pointer items-center gap-1 rounded-md border bg-background px-2 text-xs focus-within:ring-2 focus-within:ring-ring"><ImageIcon className="h-4 w-4" />صورة<input type="file" accept="image/*" className="sr-only" onChange={e => { void addPicture(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {(group === "commercial" || group === "receipt") && tool(QrCode, "QR", () => add("qr"))}{tool(Stamp, "الختم", () => add("stamp"))}{tool(Barcode, "باركود", () => add("barcode"))}
        <span className="mx-2 h-6 border-r" /><fieldset disabled={!texts} className="flex items-center gap-1 disabled:opacity-50"><legend className="sr-only">تنسيق النص</legend>
          <select aria-label="نوع الخط" className="h-9 w-36 rounded-md border bg-background px-2 text-xs" value={(texts && picked[0].font) || ""} onChange={e => set({ font: (e.target.value || undefined) as Piece["font"] })}><option value="">خط التصميم ({FONTS[design.font].label})</option>{fontChoices}</select>
          <select aria-label="حجم الخط" dir="ltr" className="h-9 w-16 rounded-md border bg-background px-1 text-xs" value={(texts && picked[0].size) || 10} onChange={e => set({ size: Number(e.target.value) })}>{[...new Set([6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72, (texts && picked[0].size) || 10])].sort((a, b) => a - b).map(n => <option key={n}>{n}</option>)}</select>
          {([["bold", "عريض", Bold], ["italic", "مائل", Italic], ["underline", "تحته خط", Underline]] as const).map(([key, label, Icon]) => { const on = !!texts && !!picked[0][key]; return <Button key={key} type="button" size="icon" variant={on ? "default" : "outline"} aria-pressed={on} aria-label={label} title={label} className="h-9 w-9" onClick={() => set({ [key]: !on || undefined })}><Icon className="h-4 w-4" /></Button>; })}</fieldset>
        <span className="mx-2 h-6 border-r" />{tool(Copy, "نسخ", duplicate, !picked.length)}{tool(Trash2, "حذف", remove, !picked.length)}
      </div>
      <div className="flex min-h-0 flex-1">
        <aside ref={side} className="w-64 shrink-0 space-y-3 overflow-y-auto border-l bg-card p-3">
          {picked.length ? <>
            <h3 className="font-semibold">{one ? KINDS[one.kind] : `${picked.length} عناصر محددة`}</h3>
            {one?.kind === "text" && <><label className="block space-y-1 text-xs"><span>النص</span><textarea className="h-24 w-full rounded-md border border-input bg-background p-2 text-sm" value={one.text ?? ""} maxLength={3000} onChange={e => set({ text: e.target.value })} /></label>
              <select aria-label="إدخال حقل" className={SELECT} value="" onChange={e => insert(e.target.value)}><option value="">إدراج حقل في النص...</option>{choices}</select><p className="text-[11px] leading-5 text-muted-foreground">أو أدخل رمز الحقل بين قوسين، مثل <span dir="ltr" className="font-mono">{"{CUSTOMER_NAME}"}</span>.</p>{unknown.length > 0 && <p role="alert" className="text-[11px] text-destructive">رمز غير معروف: <span dir="ltr">{unknown.join(", ")}</span></p>}</>}
            {texts && <><div className="grid grid-cols-2 gap-2"><label className="space-y-1 text-xs"><span>حجم الخط</span><Input type="number" min={4} max={80} step={0.5} dir="ltr" className="h-8 text-xs" value={picked[0].size ?? 10} onChange={e => { const size = e.target.valueAsNumber; if (size >= 4 && size <= 80) set({ size }); }} /></label><label className="flex items-end gap-2 pb-2 text-xs"><input type="checkbox" checked={!!picked[0].bold} onChange={e => set({ bold: e.target.checked })} />خط عريض</label></div>
              <label className="block space-y-1 text-xs"><span>نوع الخط</span><select className={SELECT} value={picked[0].font ?? ""} onChange={e => set({ font: (e.target.value || undefined) as Piece["font"] })}><option value="">خط التصميم ({FONTS[design.font].label})</option>{fontChoices}</select></label>
              <div className="flex flex-wrap items-center gap-3 text-xs"><label className="flex items-center gap-1 italic"><input type="checkbox" checked={!!picked[0].italic} onChange={e => set({ italic: e.target.checked || undefined })} />مائل</label><label className="flex items-center gap-1 underline"><input type="checkbox" checked={!!picked[0].underline} onChange={e => set({ underline: e.target.checked || undefined })} />تحته خط</label><label className="flex items-center gap-1">التباعد<select className="h-8 rounded-md border border-input bg-background px-1 text-xs" value={picked[0].spacing ?? ""} onChange={e => set({ spacing: Number(e.target.value) || undefined })}><option value="">عادي</option>{[1, 1.5, 2, 2.5].map(n => <option key={n} value={n}>{n}</option>)}</select></label></div>
              <div className="grid grid-cols-2 gap-2"><label className="space-y-1 text-xs"><span>المحاذاة</span><select className={SELECT} value={picked[0].align ?? "right"} onChange={e => set({ align: e.target.value as Piece["align"] })}><option value="right">يمين</option><option value="center">وسط</option><option value="left">يسار</option></select></label><label className="space-y-1 text-xs"><span>المحاذاة الرأسية</span><select className={SELECT} value={picked[0].top ? "top" : "middle"} onChange={e => set({ top: e.target.value === "top" })}><option value="middle">وسط</option><option value="top">أعلى</option></select></label></div></>}
            {(one ? isCell(one) : picked.length > 1 && oneBand && picked.every(isCell)) && <div className="space-y-1 text-xs"><span>الخلايا</span><div className="flex flex-wrap gap-1">{one ? <><Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => split(false)}>تقسيم لعمودين</Button><Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => split(true)}>تقسيم لصفين</Button></> : <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={merge}>دمج الخلايا</Button>}</div></div>}
            <div role="group" aria-label={one ? "المحاذاة في الصفحة" : "محاذاة العناصر"} className="space-y-1 text-xs"><span>{one ? "المحاذاة في الصفحة" : "محاذاة العناصر"}</span><div className="flex flex-wrap gap-1">{aligns.map(([how, Icon, label]) => <Button key={how} type="button" size="icon" variant="outline" className="h-8 w-8" title={label} aria-label={label} onClick={() => align(how)}><Icon className="h-4 w-4" /></Button>)}</div></div>
            {one && <div className="grid grid-cols-2 gap-2">{number("x", "من اليسار (مم)")}{number("y", "من الأعلى (مم)")}{number("w", "العرض (مم)")}{number("h", "الارتفاع (مم)")}</div>}
            {picked.some(p => p.kind === "text" || p.kind === "line" || p.kind === "box") && colour("color", "اللون")}{picked.every(p => p.kind !== "line" && p.kind !== "barcode") && <>{colour("fill", "الخلفية", true)}<label className="block space-y-1 text-xs"><span>سمك الإطار (مم)</span><Input type="number" min={0} max={5} step={0.1} dir="ltr" className="h-8 text-xs" value={picked[0].border ?? 0} onChange={e => { const border = e.target.valueAsNumber; if (border >= 0 && border <= 5) set({ border }); }} /></label>{picked.some(p => p.border) && colour("edge", "لون الإطار", true)}</>}
            {picked.every(p => p.kind === "line") && <label className="block space-y-1 text-xs"><span>سمك الخط (مم)</span><Input type="number" min={0.1} max={20} step={0.1} dir="ltr" className="h-8 text-xs" value={Math.min(picked[0].w, picked[0].h)} onChange={e => { const thick = e.target.valueAsNumber; if (thick >= 0.1 && thick <= 20) change({ ...design, pieces: design.pieces.map(p => (chosen.includes(p.id) ? { ...p, ...(p.w < p.h ? { w: thick } : { h: thick }) } : p)) }); }} /></label>}
            {picked.some(p => p.kind === "line" || p.border) && <label className="block space-y-1 text-xs"><span>شكل الخط أو الإطار</span><select className={SELECT} value={picked[0].dash ?? "solid"} onChange={e => set({ dash: e.target.value === "solid" ? undefined : (e.target.value as Piece["dash"]) })}>{Object.entries(DASHES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
            <div className="grid grid-cols-3 gap-2">{([["angle", "الدوران °", -180, 180, 0], ["opacity", "الوضوح %", 5, 100, 100], ["radius", "استدارة الزوايا", 0, 200, 0]] as const).filter(([key]) => key !== "radius" || picked.every(p => p.kind === "box" || p.kind === "text")).map(([key, label, min, max, usual]) => <label key={key} className="flex flex-col justify-end gap-1 text-xs"><span>{label}</span><Input type="number" min={min} max={max} step={key === "angle" ? 15 : key === "opacity" ? 5 : 1} dir="ltr" className="h-8 text-xs" value={picked[0][key] ?? usual} onChange={e => { const value = e.target.valueAsNumber; if (value >= min && value <= max) set({ [key]: value === usual ? undefined : value }); }} /></label>)}</div>
            {condition}
            {one && <label className="block space-y-1 text-xs"><span>القسم</span><select className={SELECT} value={one.band} onChange={e => set({ band: e.target.value as Band, y: 1 })}>{bandNames.map(band => <option key={band} value={band}>{BANDS[band]}</option>)}</select></label>}
            <div className="flex flex-wrap gap-1"><Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => layer(true)}>إلى الأمام</Button><Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => layer(false)}>إلى الخلف</Button>{picked.length > 1 && !(picked[0].group && picked.every(p => p.group === picked[0].group)) && <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => set({ group: `g-${newId().slice(1)}-${Date.now() % 100000}` })}>تجميع</Button>}{picked.some(p => p.group) && <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => set({ group: undefined })}>فك التجميع</Button>}<Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={takeLook}>نسخ التنسيق</Button>{copiedLook && <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => copiedLook && set(copiedLook)}>لصق التنسيق</Button>}{one && (one.band === "line" || one.band === "columns") && <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => column(one)}>تحديد العمود</Button>}</div>
          </> : <>
            <h3 className="font-semibold">إعدادات التصميم</h3>
            <label className="block space-y-1 text-xs"><span>اللون الرئيسي</span><input type="color" className="h-9 w-full rounded border" value={design.color} onChange={e => change({ ...design, color: e.target.value })} /></label>
            <label className="block space-y-1 text-xs"><span>الخط</span><select className={SELECT} value={design.font} onChange={e => change({ ...design, font: e.target.value as Design["font"] })}>{fontChoices}</select></label>
            <label className="block space-y-1 text-xs"><span>الورق</span><select className={SELECT} value={design.paper} onChange={e => change({ ...design, paper: e.target.value as Design["paper"] })}>{(Object.keys(PAPERS) as Array<Design["paper"]>).map(key => <option key={key} value={key}>{key === "R80" ? "رول 80 مم" : key === "R58" ? "رول 58 مم" : key}</option>)}</select></label>
            {!!PAPERS[design.paper][1] && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={design.landscape} onChange={e => change({ ...design, landscape: e.target.checked })} />اتجاه عرضي</label>}
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!design.arabicDigits} onChange={e => change({ ...design, arabicDigits: e.target.checked })} />أرقام عربية (١٢٣)</label>
            {Object.keys(groupOf(group).line).length > 0 && <label className="block space-y-1 text-xs"><span>الحد الأدنى لأسطر الجدول</span><Input type="number" min={0} max={60} dir="ltr" className="h-8 text-xs" value={design.rows} onChange={e => { const rows = e.target.valueAsNumber; if (rows >= 0 && rows <= 60) change({ ...design, rows: Math.round(rows) }); }} /></label>}
            <ul className="list-disc space-y-1 pr-4 text-xs leading-5 text-muted-foreground"><li>انقر على أي عنصر لتعديله.</li><li>انقر داخل أي قسم لتضاف إليه العناصر الجديدة.</li><li>اسحب العنصر لتحريكه، والمربع الأزرق لتغيير حجمه.</li><li>تحرك الأسهم العنصر 1 مم.</li><li>اسحب على مساحة فارغة لتحديد كل ما بداخلها، أو استخدم Shift مع النقر.</li><li>تلتصق العناصر بحواف بعضها عند السحب. اضغط Alt لإيقاف الالتصاق.</li><li>انقر على الإطار الكبير لتحديده، ثم اسحبه.</li><li>اسحب الشريط الرمادي لتغيير ارتفاع القسم الذي فوقه.</li><li>انقر نقرًا مزدوجًا على خلية في جدول لتحديدها وحدها، ثم Shift لتحديد خلايا أخرى ودمجها.</li><li>Ctrl+C وCtrl+V للنسخ واللصق، حتى بين التصميمات.</li><li>Ctrl+A لتحديد الكل، وCtrl+Z للتراجع.</li></ul>
          </>}
        </aside>
        <div className="flex-1 overflow-auto p-6" dir="ltr" onMouseDown={e => { const box = e.currentTarget.getBoundingClientRect(); if (e.clientX < box.left + e.currentTarget.clientWidth && e.clientY < box.top + e.currentTarget.clientHeight) pickArea(e); }}>
          <div ref={canvas} className="relative mx-auto shadow-xl" style={{ width: width * scale }}>
            {guide.x !== null && <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-pink-500" style={{ left: guide.x * scale }} />}
            {data && bandNames.filter(band => band === "header" || band === "footer" || Object.keys(groupOf(group).line).length > 0).map(band => (
              <div key={band}>
                <div className="relative bg-white" onMouseDown={() => setActive(band)} style={{ height: design.bands[band] * scale }}>
                  {guide.y !== null && guide.band === band && <div className="pointer-events-none absolute inset-x-0 z-20 h-px bg-pink-500" style={{ top: guide.y * scale }} />}
                  <Drawn css={css} zoom={zoom} html={drawBand(design, band, data, data.lines[0] ?? null, names ? labels : undefined, true)} />
                  {design.pieces.filter(p => p.band === band).map(p => { const on = chosen.includes(p.id); return (
                    <div key={p.id} data-piece={p.id} title={p.when ? `${KINDS[p.kind]} (يظهر بشرط)` : KINDS[p.kind]} className={`absolute cursor-move ${p.when ? "border border-dashed border-amber-500" : ""} ${on ? "z-10 outline outline-2 outline-blue-500" : "hover:outline hover:outline-1 hover:outline-blue-400"}`} style={{ left: p.x * scale, top: p.y * scale - (p.h * scale < 5 ? 2 : 0), width: Math.max(5, p.w * scale), height: Math.max(5, p.h * scale), ...(p.angle ? { transform: `rotate(${p.angle}deg)` } : {}) }} onMouseDown={e => grab(e, p)} onDoubleClick={() => { if (p.group) setChosen([p.id]); else if (p.band === "line" || p.band === "columns") return column(p); if (p.kind === "text") setTimeout(() => side.current?.querySelector("textarea")?.focus()); }}>
                      {on && one && <span className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-se-resize border border-white bg-blue-600" onMouseDown={e => grab(e, p, true)} />}
                    </div>); })}
                  {(() => { const here = picked.length > 1 ? picked.filter(p => p.band === band) : []; if (!here.length) return null; const b = boundsOf(here); return <span title="تغيير حجم العناصر المحددة" className="absolute z-20 h-3 w-3 cursor-se-resize border border-white bg-blue-600" style={{ left: (b.x + b.w) * scale - 6, top: (b.y + b.h) * scale - 6 }} onMouseDown={e => grab(e, here[0], true)} />; })()}
                </div>
                <div className={`flex h-5 cursor-ns-resize select-none items-center justify-center text-[11px] text-white ${active === band ? "bg-blue-700" : "bg-neutral-500"}`} title="اسحب لتغيير ارتفاع القسم" onMouseDown={e => { e.stopPropagation(); e.preventDefault(); drag.current = { kind: "band", x: e.clientX, y: e.clientY, band, height: design.bands[band] }; }}><span dir="rtl">↑ {BANDS[band]}</span></div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {area && <div className="pointer-events-none fixed z-30 border border-blue-500 bg-blue-500/10" style={area} />}
      {table === "grid" && <GridWindow width={width} onDone={addGrid} onClose={() => setTable(null)} />}{table === "items" && known && <ItemsWindow start={readTable(design)} page={width} fields={known.line} onDone={setItems} onClose={() => setTable(null)} />}
      {preview && data && <DesignPreview design={design} data={data} name={name} onClose={() => setPreview(false)} />}
    </div>, document.body);
}

export function DesignPreview({ design, data, name, onClose }: { design: Design; data: DesignData; name: string; onClose: () => void }) {
  const [without, setWithout] = useState(false); const some = design.pieces.some(p => p.when);
  // A field that is never there, so no condition is met.
  const { html, paper } = designPage(without ? { ...design, pieces: design.pieces.map(p => (p.when ? { ...p, when: { field: "", is: "filled" as const, close: p.when.close } } : p)) } : design, data, { title: name });
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`معاينة ${name}`} dir="rtl" className="fixed inset-x-0 bottom-0 top-[var(--titlebar-h)] z-[10060] flex flex-col bg-neutral-600">
      <div className="flex shrink-0 items-center gap-3 border-b bg-card px-5 py-3"><h2 className="ml-auto text-base font-semibold">معاينة {name} ببيانات تجريبية</h2>{some && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={without} onChange={e => setWithout(e.target.checked)} />إخفاء العناصر المشروطة</label>}<Button type="button" onClick={() => PdfExporter.print(html)}>طباعة تجربة / PDF</Button><Button type="button" autoFocus variant="outline" onClick={onClose}>رجوع</Button></div>
      <div className="flex flex-1 items-start justify-center overflow-auto p-6"><PaperFrame html={html} width={paper.width} title={name} /></div>
    </div>, document.body);
}
