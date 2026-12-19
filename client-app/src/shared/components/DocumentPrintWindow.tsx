import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import { Button } from "@/core/ui/button";
import { PdfExporter } from "@/shared/lib/print/PdfExporter";
import { desktop, printOut, printScreen, whereIAm, type PrintKind } from "@/shared/lib/print/directPrint";
import { trpc, type RouterInputs } from "@/shared/lib/trpc";

export type PrintRef = Omit<RouterInputs["printLibrary"]["document"], "design">;

/** The page as it prints, shown at its paper's width. */
export function PaperFrame({ html, width, title }: { html: string; width: number; title: string }) {
  const [height, setHeight] = useState(900);
  return (
    <iframe title={title} srcDoc={html} className="shrink-0 border-0 bg-white shadow-2xl" style={{ width: `${width}mm`, height }}
      onLoad={e => { const page = e.currentTarget.contentDocument; const fit = () => setHeight((page?.documentElement.scrollHeight ?? 900) + 2); fit(); void page?.fonts.ready.then(fit); }} />
  );
}

const KINDS: Record<string, PrintKind> = { out: "sales", quotation: "sales", sale: "sales", in: "purchases", purchase: "purchases", picking: "stock", pos: "receipt" };

/** A saved document in its design of the print library. Until a design is chosen for it, `fallback` prints it as before. */
/** `preview`: opened to look at (from a report), never sent to the printer by itself. */
export default function DocumentPrintWindow({ doc, onClose, fallback, preview }: { doc: PrintRef; onClose: () => void; fallback?: ReactNode; preview?: boolean }) {
  const [design, setDesign] = useState<string>();
  const [chosen, setReceipt] = useState(doc.receipt);
  // Where only receipts have a printer, as at a till, a sale opens as its receipt.
  const asked = trpc.useQueries(t => (["sales", "receipt"] as const).map(kind => t.printCenter.route({ kind, saleId: doc.id, ...whereIAm() }, { enabled: doc.kind === "sale" && chosen === undefined, staleTime: 0 })));
  const deciding = doc.kind === "sale" && chosen === undefined && asked.some(one => one.isFetching);
  const receipt = chosen ?? (doc.kind === "sale" && !asked[0].data && !!asked[1].data);
  const { data, error, isFetching } = trpc.printLibrary.document.useQuery({ ...doc, receipt, design }, { enabled: !deciding, staleTime: 0, gcTime: 0, retry: false, placeholderData: previous => previous });
  const kind = KINDS[data?.type.split("_")[0] ?? ""] ?? "accounts";
  const { data: route, isFetching: routing } = trpc.printCenter.route.useQuery({ kind, branchId: data?.branch ?? null, ...whereIAm() }, { enabled: !!data, staleTime: 0, gcTime: 0, retry: false });
  const [sending, setSending] = useState(false); const started = useRef(false);
  const send = async () => { if (!data) return; setSending(true); const sent = await printOut({ html: data.html, name: data.number, kind, branchId: data.branch ?? null }); setSending(false); if (sent) onClose(); };
  // "Preview first" is off for this printer: it goes there at once, and the window stays only if it could not.
  const atOnce = !printScreen.get() && (!!route || !!desktop); const straight = !preview && atOnce && !!route && !route.preview;
  useEffect(() => { if (data && straight && !isFetching && !routing && !started.current) { started.current = true; void send(); } }, [data, straight, isFetching, routing]);
  const { data: library } = trpc.printLibrary.catalogue.useQuery(undefined, { staleTime: Infinity });
  if (data === null && fallback) return <>{fallback}</>;
  const type = library?.types.find(t => t.type === data?.type);
  const designs = library?.designs.filter(d => data && (d.types as string[]).includes(data.type)) ?? [];
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="معاينة الطباعة" dir="rtl" className="fixed inset-x-0 bottom-0 top-[var(--titlebar-h)] z-[10060] flex flex-col bg-neutral-600" onKeyDown={e => { if (e.key === "Escape") onClose(); }}>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-card px-5 py-3 shadow">
        <Printer className="h-5 w-5 text-primary" /><h2 className="ml-auto text-base font-semibold">{type?.label ?? "معاينة الطباعة"} {data?.number}</h2>
        {doc.kind === "sale" && (data?.type === "out_invoice" || data?.type === "pos_receipt") && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={receipt} onChange={e => { setReceipt(e.target.checked); setDesign(undefined); }} />إيصال 80 مم</label>}
        {data && <label className="flex items-center gap-2 text-sm">النموذج<select className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={data.design} onChange={e => setDesign(e.target.value)}>{designs.map(d => <option key={d.code} value={d.code}>{d.name}</option>)}</select></label>}
        {data?.second && <Button variant="outline" disabled={isFetching} onClick={() => setDesign(data.second)}>النموذج الثانوي</Button>}
        {atOnce && <Button autoFocus disabled={!data || isFetching || routing || sending} title={route ? `${route.device}، ${route.copies} نسخة` : "على الطابعة الافتراضية في ويندوز"} onClick={() => void send()}>{sending ? "جاري الإرسال..." : route ? `طباعة على ${route.printer}` : "طباعة"}</Button>}
        <Button variant={atOnce ? "outline" : "default"} disabled={!data || isFetching || routing} onClick={() => { if (data) PdfExporter.print(data.html); }}>{atOnce ? "طابعة أخرى / PDF" : "طباعة / PDF"}</Button>
        <Button variant="outline" size="icon" aria-label="إغلاق" onClick={onClose}><X className="h-4 w-4" /></Button>
      </div>
      <div className="flex flex-1 items-start justify-center overflow-auto p-6">
        {data ? <PaperFrame html={data.html} width={data.paper.width} title={data.number} /> : <p className="rounded-xl bg-card p-6 text-sm">{error?.message ?? (data === null ? "اختر نموذجًا لهذا المستند من الإعدادات ← نماذج الطباعة." : "جاري التجهيز...")}</p>}
      </div>
    </div>, document.body);
}

/** The print window of a saved document, with the screen's older one inside for when no design is chosen. */
export function PrintSaved({ id, kind, onClose, children }: { id: number | null; kind: PrintRef["kind"]; onClose: () => void; children?: ReactNode }) {
  return id ? <DocumentPrintWindow doc={{ kind, id }} onClose={onClose} fallback={children} /> : <>{children}</>;
}
