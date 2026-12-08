import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { PrintEngine } from "@/shared/lib/print";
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

/** A saved document in its design of the print library. Until a design is chosen for it, `fallback` prints it as before. */
export default function DocumentPrintWindow({ doc, onClose, fallback }: { doc: PrintRef; onClose: () => void; fallback?: ReactNode }) {
  const [design, setDesign] = useState<string>();
  const [receipt, setReceipt] = useState(doc.receipt ?? false);
  const { data, error, isFetching } = trpc.printLibrary.document.useQuery({ ...doc, receipt, design }, { staleTime: 0, gcTime: 0, retry: false, placeholderData: previous => previous });
  const { data: library } = trpc.printLibrary.catalogue.useQuery(undefined, { staleTime: Infinity });
  if (data === null && fallback) return <>{fallback}</>;
  const type = library?.types.find(t => t.type === data?.type);
  const designs = library?.designs.filter(d => data && (d.types as string[]).includes(data.type)) ?? [];
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="معاينة الطباعة" dir="rtl" className="fixed inset-0 z-[10060] flex flex-col bg-neutral-600" onKeyDown={e => { if (e.key === "Escape") onClose(); }}>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-card px-5 py-3 shadow">
        <Printer className="h-5 w-5 text-primary" /><h2 className="ml-auto text-base font-semibold">{type?.label ?? "معاينة الطباعة"} {data?.number}</h2>
        {doc.kind === "sale" && (data?.type === "out_invoice" || data?.type === "pos_receipt") && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={receipt} onChange={e => { setReceipt(e.target.checked); setDesign(undefined); }} />إيصال 80 مم</label>}
        {data && <label className="flex items-center gap-2 text-sm">النموذج<select className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={data.design} onChange={e => setDesign(e.target.value)}>{designs.map(d => <option key={d.code} value={d.code}>{d.code}</option>)}</select></label>}
        <Button autoFocus disabled={!data || isFetching} onClick={() => { if (data && !PrintEngine.print(data.html)) toast.error("المتصفح منع نافذة الطباعة. اسمح بالنوافذ المنبثقة."); }}>طباعة / PDF</Button>
        <Button variant="outline" size="icon" aria-label="إغلاق" onClick={onClose}><X className="h-4 w-4" /></Button>
      </div>
      <div className="flex flex-1 items-start justify-center overflow-auto p-6">
        {data ? <PaperFrame html={data.html} width={data.paper.width} title={data.number} /> : <p className="rounded-xl bg-card p-6 text-sm">{error?.message ?? (data === null ? "اختار نموذج للمستند ده من الإعدادات، نماذج الطباعة." : "جاري التجهيز...")}</p>}
      </div>
    </div>, document.body);
}

/** The print window of a saved document, with the screen's older one inside for when no design is chosen. */
export function PrintSaved({ id, kind, onClose, children }: { id: number | null; kind: PrintRef["kind"]; onClose: () => void; children?: ReactNode }) {
  return id ? <DocumentPrintWindow doc={{ kind, id }} onClose={onClose} fallback={children} /> : <>{children}</>;
}
