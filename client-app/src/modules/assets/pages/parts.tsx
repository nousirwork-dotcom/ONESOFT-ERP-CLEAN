import type { ReactNode } from "react";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { printOut } from "@/shared/lib/print/directPrint";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";

/** What the fixed-asset screens share. */
export type Asset = RouterOutputs["fixedAssets"]["list"][number];
export type Group = RouterOutputs["fixedAssets"]["groups"][number];
export type DocKind = "properties" | "depreciation" | "disposal";
export const KIND_NAMES: Record<DocKind, string> = { properties: "مستند خصائص أصل ثابت", depreciation: "مستند إهلاك أصول ثابتة", disposal: "مستند تخلص من أصل ثابت" };

export const FIELD = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
export const money = (value: number) => (value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const today = () => new Date().toLocaleDateString("en-CA");
export const endOfLastMonth = () => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 0).toLocaleDateString("en-CA"); };
export const escape = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

export function Field({ label, children, wide, hint }: { label: string; children: ReactNode; wide?: boolean; hint?: string }) {
  return <label className={`flex flex-col gap-1 text-sm ${wide ? "sm:col-span-2" : ""}`}><span className="font-medium">{label}</span>{children}{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</label>;
}
export const DateField = ({ value, onChange, label, disabled }: { value: string; onChange: (value: string) => void; label: string; disabled?: boolean }) => <Field label={label}><DateSegmentInput value={value} onChange={onChange} standalone disabled={disabled} className="!h-9 w-full" /></Field>;

/** Accounts that take entries: not the ones that only group others. */
export function AccountSelect({ value, onChange, label, empty = "بدون", gathering, disabled }: { value: number | null; onChange: (id: number | null) => void; label: string; empty?: string; /** A gathering account is picked: parents are offered too. */ gathering?: boolean; disabled?: boolean }) {
  const { data } = trpc.accounts.list.useQuery(undefined, { staleTime: 60_000 });
  const accounts = (data ?? []).filter(a => gathering || !a.isParent || a.id === value);
  return <select aria-label={label} disabled={disabled} className={FIELD} value={value ?? ""} onChange={e => onChange(Number(e.target.value) || null)}><option value="">{empty}</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}{gathering && a.isParent ? " (تجميعي)" : ""}</option>)}</select>;
}
/** A cost center by its code, as entry lines carry it. */
export function CostCenterSelect({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const { data } = trpc.costCenters.list.useQuery(undefined, { staleTime: 60_000 });
  return <select aria-label="مركز التكلفة" className={FIELD} value={value} onChange={e => onChange(e.target.value)}><option value="">بدون</option>{data?.filter(c => c.centerType === "branch").map(c => <option key={c.id} value={c.code}>{c.code} - {c.name}</option>)}{value && !data?.some(c => c.code === value) && <option value={value}>{value}</option>}</select>;
}
export function BranchSelect({ value, onChange, empty = "كل الفروع" }: { value: number | null; onChange: (id: number | null) => void; empty?: string }) {
  const { data } = trpc.warehouses.list.useQuery(undefined, { staleTime: 60_000 });
  return <select aria-label="الفرع" className={FIELD} value={value ?? ""} onChange={e => onChange(Number(e.target.value) || null)}><option value="">{empty}</option>{data?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>;
}
export function GroupSelect({ value, onChange, empty = "كل المجموعات", onlyActive, disabled }: { value: number | null; onChange: (id: number | null) => void; empty?: string | false; onlyActive?: boolean; disabled?: boolean }) {
  const { data } = trpc.fixedAssets.groups.useQuery();
  return <select aria-label="المجموعة" disabled={disabled} className={FIELD} value={value ?? ""} onChange={e => onChange(Number(e.target.value) || null)}>{empty !== false && <option value="">{empty}</option>}{data?.filter(g => !onlyActive || g.isActive || g.id === value).map(g => <option key={g.id} value={g.id}>{"\u00a0\u00a0".repeat(Math.max(0, g.level - 1))}{g.code} - {g.name}</option>)}</select>;
}

/** A report on A4: a title, what it covers, a table and its totals. */
export function printReport({ title, period, heads, rows, totals, company }: { title: string; period: string; heads: string[]; rows: Array<Array<string | number>>; totals?: Array<string | number>; company: string }) {
  /** A group's heading (▪) and a group's total (إجمالي ...) stand apart in print as on screen. */
  const kindOf = (row: Array<string | number>) => { const first = String(row[0] ?? "").trim(); return first.startsWith("إجمالي") ? "sub" : first.startsWith("▪") ? "grp" : ""; };
  const cell = (value: string | number, i: number, tag = "td") => `<${tag} class="${i && typeof value === "number" ? "n" : ""}">${escape(typeof value === "number" ? money(value) : value)}</${tag}>`;
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escape(title)}</title><style>@page{size:A4 landscape;margin:10mm}body{font:12px Tahoma,Arial,sans-serif;color:#111;margin:0}h1{font-size:18px;margin:0}h2{font-size:14px;margin:2px 0 8px;color:#444;font-weight:normal}table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:4px 6px;text-align:right}th{background:#eee}td.n,th.n{text-align:left;direction:ltr}tfoot td{font-weight:bold;background:#f5f5f5}.head{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:8px;border-bottom:2px solid #333;padding-bottom:6px}tr.grp td{background:#e2e8f0;font-weight:bold}tr.sub td{background:#e0f2fe;font-weight:bold;border-top:2px solid #7dd3fc}tfoot td{background:#cbd5e1;font-weight:bold;border-top:3px double #64748b}</style></head><body>
<div class="head"><div><h1>${escape(title)}</h1><h2>${escape(period)}</h2></div><div>${escape(company)}</div></div>
<table><thead><tr>${heads.map((h, i) => `<th class="${i ? "" : ""}">${escape(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr class="${kindOf(row)}">${row.map((value, i) => cell(value, i)).join("")}</tr>`).join("")}</tbody>${totals ? `<tfoot><tr>${totals.map((value, i) => cell(value, i)).join("")}</tr></tfoot>` : ""}</table>
<p style="margin-top:10px;color:#666;font-size:11px">طُبع في ${new Date().toLocaleString("en-GB")}</p></body></html>`;
  void printOut({ kind: "document", name: title, html });
}

export const Badge = ({ tone, children }: { tone: "ok" | "draft" | "off"; children: ReactNode }) => <span className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-medium ${tone === "ok" ? "bg-emerald-100 text-emerald-800" : tone === "draft" ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground"}`}>{children}</span>;
export const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto w-full max-w-6xl space-y-4" dir="rtl">{children}</div>;
export const Card = ({ children, className = "" }: { children: ReactNode; className?: string }) => <section data-ui="card" className={`rounded-2xl border border-border bg-card p-4 shadow-sm ${className}`}>{children}</section>;
export const Grid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>;
