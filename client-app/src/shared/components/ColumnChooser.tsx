import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/core/ui/popover";
import { Checkbox } from "@/core/ui/checkbox";
import { useAuth } from "@/core/hooks/useAuth";

/** A column of a table whose columns the user may show, hide and reorder. */
export type ColumnDef<K extends string> = {
  key: K;
  label: string;
  /** Always shown: the table makes no sense without it. */
  required?: boolean;
  /** Hidden until the user shows it. */
  hidden?: boolean;
};

type Saved<K extends string> = { order: K[]; hidden: K[] };

/**
 * The columns of a table as this user arranged them: which show, in what order.
 * Kept per user and per table in this browser. A column added to the table later
 * takes its place from the table's own order, so a saved layout never hides it by mistake.
 */
export function useColumnLayout<K extends string>(table: string, columns: ColumnDef<K>[]) {
  const { user } = useAuth();
  const storageKey = `onesoft_columns:${table}:${user?.id ?? "anyone"}`;
  const defaults = useMemo<Saved<K>>(() => ({ order: columns.map(c => c.key), hidden: columns.filter(c => c.hidden).map(c => c.key) }), [columns]);

  const read = useCallback((): Saved<K> => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return defaults;
      const saved = JSON.parse(raw) as Partial<Saved<K>> & { known?: K[] };
      const known = new Set(columns.map(c => c.key));
      const order = (saved.order ?? []).filter(k => known.has(k));
      // New columns: after the column they follow in the table's own order.
      for (const c of columns) if (!order.includes(c.key)) {
        const before = defaults.order.slice(0, defaults.order.indexOf(c.key)).reverse().find(k => order.includes(k));
        order.splice(before ? order.indexOf(before) + 1 : 0, 0, c.key);
      }
      const seen = new Set(saved.known ?? saved.order ?? []);
      const hidden = [...(saved.hidden ?? []).filter(k => known.has(k)), ...defaults.hidden.filter(k => !seen.has(k))];
      return { order, hidden: hidden.filter(k => !columns.find(c => c.key === k)?.required) };
    } catch { return defaults; }
  }, [storageKey, columns, defaults]);

  const [layout, setLayout] = useState<Saved<K>>(read);
  useEffect(() => { setLayout(read()); }, [read]);
  // Each change from the layout as it is now, so quick changes in a row all count.
  const change = (how: (now: Saved<K>) => Saved<K>) => setLayout(now => {
    const next = how(now);
    try { localStorage.setItem(storageKey, JSON.stringify({ ...next, known: next.order })); } catch { /* storage full: this visit keeps it */ }
    return next;
  });

  const byKey = useMemo(() => new Map(columns.map(c => [c.key, c])), [columns]);
  const all = layout.order.map(k => ({ ...byKey.get(k)!, shown: !layout.hidden.includes(k) }));
  return {
    /** Every column in the user's order, with whether it shows. */
    all,
    /** The columns that show, in order. */
    visible: all.filter(c => c.shown).map(c => c.key),
    toggle: (key: K) => { if (byKey.get(key)?.required) return; change(l => ({ ...l, hidden: l.hidden.includes(key) ? l.hidden.filter(k => k !== key) : [...l.hidden, key] })); },
    /** Puts a column where another one is. */
    move: (key: K, to: K) => {
      if (key === to) return;
      change(l => {
        const order = l.order.filter(k => k !== key);
        order.splice(order.indexOf(to) + (l.order.indexOf(key) < l.order.indexOf(to) ? 1 : 0), 0, key);
        return { ...l, order };
      });
    },
    /** Moves a column one place up (-1) or down (+1) among the columns. */
    step: (key: K, by: -1 | 1) => change(l => {
      const order = [...l.order]; const at = order.indexOf(key); const to = at + by;
      if (to < 0 || to >= order.length) return l;
      [order[at], order[to]] = [order[to], order[at]];
      return { ...l, order };
    }),
    reset: () => change(() => defaults),
  };
}

export type ColumnLayout<K extends string> = ReturnType<typeof useColumnLayout<K>>;

/** What a table head cell needs to be dragged onto another one. */
export function columnDrag<K extends string>(layout: ColumnLayout<K>, key: K) {
  return {
    draggable: true,
    title: "اسحب العنوان لتغيير مكان العمود",
    onDragStart: (e: DragEvent) => { e.dataTransfer.setData("text/column", key); e.dataTransfer.effectAllowed = "move"; },
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes("text/column")) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } },
    onDrop: (e: DragEvent) => { const from = e.dataTransfer.getData("text/column") as K; if (from) { e.preventDefault(); layout.move(from, key); } },
  };
}

/** The button at the end of a table's head: which columns show, and their order. */
export function ColumnChooser<K extends string>({ layout }: { layout: ColumnLayout<K> }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label="الأعمدة الظاهرة وترتيبها" title="الأعمدة الظاهرة وترتيبها" className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" dir="rtl" collisionPadding={8} className="w-64 p-2">
        <div className="mb-1 px-1 text-xs font-semibold text-muted-foreground">الأعمدة الظاهرة وترتيبها</div>
        <ul className="max-h-80 space-y-0.5 overflow-y-auto">
          {layout.all.map((c, i) => (
            <li key={c.key} className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted/60">
              <Checkbox id={`col-${c.key}`} checked={c.shown} disabled={c.required} onCheckedChange={() => layout.toggle(c.key)} />
              <label htmlFor={`col-${c.key}`} className={`flex-1 cursor-pointer text-sm ${c.required ? "text-muted-foreground" : ""}`}>{c.label}</label>
              <button type="button" aria-label={`${c.label}: إلى الأعلى`} disabled={i === 0} onClick={() => layout.step(c.key, -1)} className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label={`${c.label}: إلى الأسفل`} disabled={i === layout.all.length - 1} onClick={() => layout.step(c.key, 1)} className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={layout.reset} className="mt-1 flex w-full items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"><RotateCcw className="h-3 w-3" />الترتيب الافتراضي</button>
      </PopoverContent>
    </Popover>
  );
}
