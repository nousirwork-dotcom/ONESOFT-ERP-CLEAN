import { useMemo, useState, type ReactNode } from "react";
import { Delete, Search } from "lucide-react";

/** One item that can be tapped onto the invoice. */
export type TouchItem = { id: number; name: string; code?: string | null; salePrice?: string | number | null; groupId?: number | null; image?: string | null; posVisible?: boolean | null };
export type TouchAction = { label: string; icon: ReactNode; onClick: () => void; tone?: "primary" | "danger"; disabled?: boolean; hint?: string };

const KEYS = ["7", "8", "9", "4", "5", "6", "1", "2", "3", ".", "0", "C"] as const;

/**
 * The touch layout of the sales invoice (as Nama's Alt+F1 one): the items as tiles by group, a keypad for the
 * chosen line's quantity, and the invoice's main actions as large buttons. The lines grid and totals stay as
 * they are; this panel only feeds them.
 */
export default function InvoiceTouchPanel({ items, groups, locked, onPick, line, pad, onKey, actions }: {
  items: TouchItem[];
  groups: Array<{ id: number; name: string }>;
  /** Posted or view-only invoice: nothing can be added or changed. */
  locked: boolean;
  onPick: (item: TouchItem) => void;
  /** The line the keypad acts on: its number and item. */
  line: { number: number; name: string; quantity: string } | null;
  pad: string;
  onKey: (key: string) => void;
  actions: TouchAction[];
}) {
  // The tiles open on the items marked to show at the till; "all" shows every item.
  const [group, setGroup] = useState<number | "till" | "all">("till");
  const [search, setSearch] = useState("");
  const shownGroups = useMemo(() => groups.filter((g) => items.some((i) => i.groupId === g.id)), [groups, items]);
  const tiles = useMemo(() => {
    const words = search.trim().toLowerCase();
    return items.filter((i) => (words ? `${i.name} ${i.code ?? ""}`.toLowerCase().includes(words)
      : group === "all" ? true : group === "till" ? i.posVisible !== false : i.groupId === group)).slice(0, 120);
  }, [items, group, search]);
  const chip = (active: boolean) => `shrink-0 rounded-full border px-3 py-1 text-xs transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/50"}`;

  return (
    <div dir="rtl" className="flex min-h-0 gap-2 border-t border-[var(--tone-D4CDC1)] bg-[var(--tone-F4F1EC)] p-2" style={{ height: 250 }}>
      {/* Items */}
      <section aria-label="الأصناف" className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <label className="relative shrink-0">
            <span className="sr-only">بحث عن صنف</span>
            <Search className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث عن صنف" className="h-7 w-40 rounded-full border border-border bg-card pr-7 pl-2 text-xs outline-none focus:border-primary" />
          </label>
          <button type="button" aria-pressed={group === "till"} className={chip(group === "till" && !search)} onClick={() => { setGroup("till"); setSearch(""); }}>المفضلة</button>
          <button type="button" aria-pressed={group === "all"} className={chip(group === "all" && !search)} onClick={() => { setGroup("all"); setSearch(""); }}>الكل</button>
          {shownGroups.map((g) => <button key={g.id} type="button" aria-pressed={group === g.id} className={chip(group === g.id && !search)} onClick={() => { setGroup(g.id); setSearch(""); }}>{g.name}</button>)}
        </div>
        <div className="grid min-h-0 flex-1 auto-rows-[54px] gap-1.5 overflow-y-auto" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))" }}>
          {!tiles.length && <p className="col-span-full self-center text-center text-xs text-muted-foreground">لا توجد أصناف هنا. اختر «الكل» أو مجموعة أخرى.</p>}
          {tiles.map((item) => (
            <button key={item.id} type="button" disabled={locked} onClick={() => onPick(item)} title={item.code ? `${item.name} — ${item.code}` : item.name}
              className="flex flex-col items-center justify-center gap-0.5 overflow-hidden rounded-lg border border-amber-300 bg-amber-100 px-1.5 text-center text-amber-950 shadow-sm transition active:translate-y-px active:shadow-none hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50">
              <span className="line-clamp-2 text-[12px] font-semibold leading-tight">{item.name}</span>
              {item.salePrice != null && item.salePrice !== "" && <span className="text-[11px] tabular-nums text-amber-800">{Number(item.salePrice).toFixed(2)}</span>}
            </button>
          ))}
        </div>
      </section>

      {/* Keypad: the chosen line's quantity */}
      <section aria-label="لوحة الأرقام" className="flex w-52 shrink-0 flex-col gap-1.5">
        <div className="rounded-lg border border-border bg-card px-2 py-1 text-xs" aria-live="polite">
          {line ? <>كمية السطر {line.number}: <b className="truncate">{line.name}</b><div dir="ltr" className="text-left text-lg font-bold tabular-nums text-primary">{pad || line.quantity}</div></>
            : <span className="text-muted-foreground">اختر صنفًا لتعديل كميته من هنا.</span>}
        </div>
        <div className="grid flex-1 grid-cols-3 gap-1">
          {KEYS.map((key) => (
            <button key={key} type="button" disabled={locked || !line} onClick={() => onKey(key)} aria-label={key === "C" ? "مسح الكمية" : key === "." ? "فاصلة عشرية" : key}
              className="rounded-lg border border-[var(--tone-CFC8BA)] bg-card text-base font-semibold shadow-sm transition active:translate-y-px active:shadow-none hover:bg-accent disabled:opacity-50">
              {key === "C" ? <Delete className="mx-auto h-4 w-4" aria-hidden /> : key}
            </button>
          ))}
        </div>
      </section>

      {/* Main actions */}
      <section aria-label="الإجراءات" className="grid w-44 shrink-0 auto-rows-fr gap-1.5">
        {actions.map((a) => (
          <button key={a.label} type="button" disabled={a.disabled} onClick={a.onClick} title={a.hint}
            className={`flex items-center justify-center gap-2 rounded-lg border px-2 text-sm font-semibold shadow-sm transition active:translate-y-px active:shadow-none disabled:opacity-50 ${a.tone === "primary" ? "border-primary bg-primary text-primary-foreground hover:brightness-110" : a.tone === "danger" ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100" : "border-border bg-card hover:bg-accent"}`}>
            {a.icon}{a.label}
          </button>
        ))}
      </section>
    </div>
  );
}
