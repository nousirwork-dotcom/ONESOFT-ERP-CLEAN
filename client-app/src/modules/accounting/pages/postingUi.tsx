import { printOut } from "@/shared/lib/print/directPrint";
import { footHtml, type PrintStamp } from "@/shared/lib/signatures";
import type { ReactNode } from "react";
import { BORDER } from "./postingShared";

/** Pieces shared by the posting and unposting tabs. */

export const MAX_ROWS = 500;
export const ACTION = "px-4 py-1.5 rounded font-semibold border border-stone-300 bg-white text-slate-700 disabled:opacity-40";
export const CELL = "px-2 py-1 text-right";
export const keyOf = (d: { table: string; id: number }) => `${d.table}:${d.id}`;
export const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const duration = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
};

/** Prints a report: to the printer the print center chose, or by the usual dialog. */
export function printTable(title: string, summary: string, headers: string[], rows: string[][], foot: PrintStamp = {}) {
  const doc = document.implementation.createHTMLDocument(title);
  const add = (parent: HTMLElement, tag: string, text?: string) => {
    const element = doc.createElement(tag);
    if (text !== undefined) element.textContent = text;
    parent.appendChild(element);
    return element;
  };
  doc.documentElement.dir = "rtl";
  add(doc.head, "style", "@page{size:A4;margin:10mm}body{margin:0;font:12px Cairo,Tahoma,sans-serif}.list{width:100%;border-collapse:collapse}.list th,.list td{border:1px solid #999;padding:3px 6px;text-align:right}thead{display:table-header-group}tr{break-inside:avoid}");
  add(doc.body, "h3", title);
  add(doc.body, "p", summary);
  const table = add(doc.body, "table"); table.className = "list";
  const head = add(add(table, "thead"), "tr");
  headers.forEach((text) => add(head, "th", text));
  const body = add(table, "tbody");
  rows.forEach((values) => {
    const line = add(body, "tr");
    values.forEach((value) => add(line, "td", value));
  });
  doc.body.insertAdjacentHTML("beforeend", footHtml(foot));
  void printOut({ html: `<!doctype html>${doc.documentElement.outerHTML}`, kind: "accounts", name: title.slice(0, 200) });
}

/** The result of a posting or unposting run. */
export const printReport = (title: string, summary: string, rows: string[][]) =>
  printTable(title, summary, ["نوع المستند", "رقم المستند", "التاريخ", "النتيجة", "شرح الخطأ"], rows);

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border rounded overflow-hidden min-w-0" style={{ borderColor: BORDER, background: "#fff" }}>
      <h3 className="px-3 py-1.5 font-bold text-white text-[12px]" style={{ background: "#406B93" }}>{title}</h3>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-semibold text-slate-600 mb-0.5">{label}</span>
      {children}
    </label>
  );
}

export function Counters({ items }: { items: Array<[string, number | string, string?]> }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 px-3 py-2 rounded border mb-2" style={{ background: "var(--tone-F7F4EC)", borderColor: BORDER }}>
      {items.map(([label, value, color]) => (
        <span key={label} className="text-slate-600">{label}: <strong style={{ color }}>{value}</strong></span>
      ))}
    </div>
  );
}
