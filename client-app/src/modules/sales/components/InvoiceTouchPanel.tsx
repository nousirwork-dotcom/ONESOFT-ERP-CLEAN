import { useMemo, useState, type ReactNode } from "react";
import { Delete, Search } from "lucide-react";

/**
 * The touch layout of the sales invoice, as Nama's Alt+F1 sales screen: a column at the side with the invoice's
 * number, quantity and total above the items as tiles, and under the lines a keypad for the chosen line's
 * quantity between the invoice's large buttons. The lines grid stays as it is; these parts only feed it.
 */

/** One item that can be tapped onto the invoice. */
export type TouchItem = { stopped?: string; id: number; name: string; code?: string | null; salePrice?: string | number | null; groupId?: number | null; posVisible?: boolean | null };
export type TouchAction = { label: string; icon: ReactNode; onClick: () => void; tone?: "primary" | "danger"; disabled?: boolean; hint?: string };

/** Nama's sales screen, measured from its picture. */
const NAMA = { box: "#CFDEED", tile: "#EDDA74", tileText: "#2B2A1F", key: "#DBE5F0", keyText: "#25323C", pillFrom: "#1A92BF", pillTo: "#126989", pillEdge: "#E9C53C", pillText: "#FFF3B0", green: "#1E8C3A", red: "#D0161B", navy: "#1F2A44" };

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The side column: the invoice in short, then the items to tap. */
export function TouchSide({ items, groups, locked, onPick, number, quantity, total }: {
  items: TouchItem[];
  groups: Array<{ id: number; name: string }>;
  /** Posted or view-only invoice: nothing can be added. */
  locked: boolean;
  onPick: (item: TouchItem) => void;
  number: string;
  quantity: number;
  total: number;
}) {
  // The tiles open on the items marked to show at the till; "all" shows every item.
  const [group, setGroup] = useState<number | "till" | "all">("till");
  const [search, setSearch] = useState("");
  const shownGroups = useMemo(() => groups.filter((g) => items.some((i) => i.groupId === g.id)), [groups, items]);
  const tiles = useMemo(() => {
    const words = search.trim().toLowerCase();
    return items.filter((i) => (words ? `${i.name} ${i.code ?? ""}`.toLowerCase().includes(words)
      : group === "all" ? true : group === "till" ? i.posVisible !== false : i.groupId === group)).slice(0, 150);
  }, [items, group, search]);
  const chip = (active: boolean) => `shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/50"}`;

  return (
    <aside dir="rtl" aria-label="واجهة اللمس — الأصناف" className="flex w-[300px] shrink-0 flex-col gap-2 border-l border-[#b0a89a] bg-white p-2">
      {/* The invoice in short */}
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 px-3 py-2" style={{ background: NAMA.box }}>
        <span className="text-lg font-bold" style={{ color: NAMA.green }}>مبيعات</span>
        <span dir="ltr" className="truncate text-left font-serif text-base font-semibold" style={{ color: NAMA.navy }} title={number}>{number || "فاتورة جديدة"}</span>
        <span className="text-sm font-semibold" style={{ color: NAMA.green }}>الكمية</span>
        <span dir="ltr" className="text-left text-lg tabular-nums" style={{ color: NAMA.green }}>{money(quantity)}</span>
        <span className="text-sm" style={{ color: NAMA.navy }}>الإجمالي</span>
        <span dir="ltr" className="text-left text-2xl tabular-nums" style={{ color: NAMA.red }} aria-live="polite">{money(total)}</span>
      </div>

      {/* The items */}
      <label className="relative">
        <span className="sr-only">بحث عن صنف</span>
        <Search className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث عن صنف" className="h-7 w-full rounded-full border border-border bg-card pr-7 pl-2 text-xs outline-none focus:border-primary" />
      </label>
      <div className="flex flex-wrap gap-1">
        <button type="button" aria-pressed={group === "till" && !search} className={chip(group === "till" && !search)} onClick={() => { setGroup("till"); setSearch(""); }}>المفضلة</button>
        <button type="button" aria-pressed={group === "all" && !search} className={chip(group === "all" && !search)} onClick={() => { setGroup("all"); setSearch(""); }}>الكل</button>
        {shownGroups.map((g) => <button key={g.id} type="button" aria-pressed={group === g.id && !search} className={chip(group === g.id && !search)} onClick={() => { setGroup(g.id); setSearch(""); }}>{g.name}</button>)}
      </div>
      <div className="grid min-h-0 flex-1 auto-rows-[64px] grid-cols-2 content-start gap-px overflow-y-auto bg-white">
        {!tiles.length && <p className="col-span-2 py-6 text-center text-xs text-muted-foreground">لا توجد أصناف هنا. اختر «الكل» أو مجموعة أخرى.</p>}
        {tiles.map((item) => (
          <button key={item.id} type="button" disabled={locked} onClick={() => onPick(item)} title={item.code ? `${item.name} — ${item.code}` : item.name}
            className="flex flex-col items-center justify-center gap-0.5 overflow-hidden px-1.5 text-center transition hover:brightness-105 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
            style={{ background: NAMA.tile, color: NAMA.tileText, opacity: item.stopped ? 0.55 : undefined }}>
            <span className="line-clamp-2 text-[12px] font-semibold leading-tight">{item.name}</span>
            {item.stopped && <span className="text-[10px] font-bold text-red-700">موقوف</span>}
            {item.salePrice != null && item.salePrice !== "" && <span className="text-[11px] tabular-nums opacity-75">{Number(item.salePrice).toFixed(2)}</span>}
          </button>
        ))}
      </div>
    </aside>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", ".", "0"] as const;

/** Under the lines: the large buttons, the keypad for the chosen line's quantity, and the smaller buttons (what the window's own bar already has is left out). */
export function TouchPad({ locked, line, pad, onKey, actions, tools }: {
  locked: boolean;
  /** The line the keypad acts on: its number, item and quantity. */
  line: { number: number; name: string; quantity: string } | null;
  pad: string;
  onKey: (key: string) => void;
  /** The large buttons beside the keypad (the main actions). */
  actions: TouchAction[];
  /** The smaller buttons on the other side. */
  tools: TouchAction[];
}) {
  const big = (a: TouchAction) => (
    <button key={a.label} type="button" disabled={a.disabled} onClick={a.onClick} title={a.hint}
      className="flex h-11 items-center justify-between gap-2 rounded-full border-2 pe-1 ps-4 text-[14px] font-bold shadow-sm transition hover:brightness-110 active:translate-y-px active:shadow-none disabled:opacity-50"
      style={{ background: `linear-gradient(${NAMA.pillFrom}, ${NAMA.pillTo})`, borderColor: NAMA.pillEdge, color: NAMA.pillText }}>
      <span>{a.label}</span>
      <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 bg-white" style={{ borderColor: NAMA.pillEdge, color: NAMA.pillTo }}>{a.icon}</span>
    </button>
  );
  return (
    <div dir="rtl" className="flex shrink-0 items-stretch justify-center gap-3 border-t border-[#d9d9d9] bg-white px-3 py-2" style={{ height: "clamp(118px, 22vh, 150px)" }}>
      <section aria-label="الإجراءات" className="flex w-44 flex-col justify-center gap-1.5">{actions.map(big)}</section>

      <section aria-label="لوحة الأرقام" className="flex w-56 flex-col gap-1">
        <div className="shrink-0 truncate px-1 py-0.5 text-[11px]" style={{ color: NAMA.keyText }} aria-live="polite">
          {line ? <>السطر {line.number}: <b>{line.name}</b> — الكمية <b dir="ltr" className="tabular-nums text-primary">{pad || line.quantity}</b></> : <span className="text-muted-foreground">اختر صنفًا لتعديل كميته من هنا.</span>}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-3 gap-1 bg-white">
          {KEYS.map((key) => (
            <button key={key} type="button" disabled={locked} onClick={() => onKey(key)} aria-label={key === "C" ? "مسح الكمية" : key === "." ? "فاصلة عشرية" : key}
              className="text-base transition hover:brightness-95 active:brightness-90 disabled:opacity-50" style={{ background: NAMA.key, color: NAMA.keyText }}>
              {key === "C" ? <Delete className="mx-auto h-4 w-4" aria-hidden /> : key}
            </button>
          ))}
        </div>
      </section>

      <section aria-label="أدوات" className={`grid gap-1.5 ${tools.length > 1 ? "w-32 grid-cols-2 auto-rows-fr" : "w-24 content-center"}`}>
        {tools.map((a) => (
          <button key={a.label} type="button" disabled={a.disabled} onClick={a.onClick} title={a.hint ?? a.label} aria-label={a.label}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-sm border bg-[#f3f3f3] text-[10px] text-[#444] transition hover:bg-[#e8e8e8] active:brightness-95 disabled:opacity-50 ${a.tone === "danger" ? "border-red-300 text-red-700" : "border-[#cfcfcf]"}`}>
            {a.icon}<span className="leading-none">{a.label}</span>
          </button>
        ))}
      </section>
    </div>
  );
}
