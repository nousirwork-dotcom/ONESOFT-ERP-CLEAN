import { useState, type ReactNode } from "react";
import { ArrowRight, FolderOpen, Link2 } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { ListTable } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";
import { fmtDate } from "@/shared/utils/dateUtils";

/** An invoice, an entry or a stock voucher: what posting links together. */
export type DocRef = { kind: "sales" | "purchase" | "entry" | "stock"; id: number };

const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const amountCell = "p-2 tabular-nums";

/**
 * «مستندات مرتبطة»: everything made from the same invoice, whichever of them it
 * is opened from. «فتح» reads a document in a window over the screen, and from
 * there its own related documents open in turn.
 */
export function RelatedDocuments({ doc, extra, onOpen }: { doc: DocRef; /** Rows of the screen's own, above the list. */ extra?: ReactNode; onOpen?: (doc: DocRef) => void }) {
  const [opened, setOpened] = useState<DocRef | null>(null);
  const { data = [], isLoading, error } = trpc.documentTools.related.useQuery({ kind: doc.kind, id: doc.id }, { staleTime: 0 });
  const open = onOpen ?? setOpened;
  const isInvoice = doc.kind === "sales" || doc.kind === "purchase";
  const hasEntry = data.some(row => row.kind === "entry");
  if (error) return <p role="alert" className="py-6 text-center text-sm text-destructive">تعذّر جلب المستندات المرتبطة: {error.message}</p>;
  return (
    <div dir="rtl" className="space-y-2">
      <ListTable heads={["النوع", "الرقم", "بناءً على", "التاريخ", "المبلغ", "الحالة", ""]} empty={isLoading ? "جارٍ التحميل..." : !data.length && !extra && "لا توجد مستندات مرتبطة."}>
        {extra}
        {data.map(row => (
          <tr key={`${row.kind}-${row.id}`} className="border-t">
            <td className="p-2 font-semibold">{row.type}</td>
            <td className="p-2 font-mono" dir="ltr">{row.number}</td>
            <td className="p-2 font-mono" dir="ltr">{row.basedOn ?? "—"}</td>
            <td className="p-2">{row.date ? fmtDate(row.date) : "—"}</td>
            <td className={amountCell} dir="ltr">{money(row.amount)}</td>
            <td className="p-2">{row.posted ? "مرحّل" : "غير مرحّل"}</td>
            <td className="p-2"><Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-xs" aria-label={`فتح ${row.type} ${row.number}`} onClick={() => open({ kind: row.kind, id: row.id })}><FolderOpen className="h-3.5 w-3.5" aria-hidden /> فتح</Button></td>
          </tr>
        ))}
      </ListTable>
      {isInvoice && !isLoading && !hasEntry && <p className="text-xs text-muted-foreground">لم يُرحَّل المستند بعد. يظهر القيد وسند المخزون وقيد التكلفة هنا بعد الترحيل.</p>}
      {opened && <DocumentViewWindow first={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}

const CountBadge = ({ count }: { count: number }) => (count > 0
  ? <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold tabular-nums text-primary-foreground" aria-label={`عددها ${count}`}>{count}</span> : null);

/** How many related documents there are, for the tools menu: asked each time the menu opens; none, nothing. */
export function RelatedCount({ doc, extra = 0 }: { doc: DocRef; /** Rows of the screen's own. */ extra?: number }) {
  const { data } = trpc.documentTools.related.useQuery({ kind: doc.kind, id: doc.id }, { staleTime: 0 });
  return data ? <CountBadge count={data.length + extra} /> : null;
}

/** The same for an entry no invoice or stock voucher made, whose related documents are listed apart. */
export function EntryRelationsCount({ entryId }: { entryId: number }) {
  const { data } = trpc.documentTools.journalEntryRelations.useQuery({ documentId: entryId }, { staleTime: 0 });
  return data ? <CountBadge count={data.rows.length} /> : null;
}

/** One document to read, with its related ones under it; going from one to another keeps the way back. */
export function DocumentViewWindow({ first, onClose }: { first: DocRef; onClose: () => void }) {
  const [trail, setTrail] = useState<DocRef[]>([first]);
  const doc = trail[trail.length - 1];
  const { data, isLoading, error } = trpc.documentTools.view.useQuery({ kind: doc.kind, id: doc.id }, { staleTime: 0 });
  const totals = data?.accounts.reduce((sum, line) => ({ debit: sum.debit + line.debit, credit: sum.credit + line.credit }), { debit: 0, credit: 0 });
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" className="flex max-h-[88vh] w-[min(980px,calc(100vw-32px))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-none">
        <DialogHeader className="border-b px-4 py-2 text-right">
          <DialogTitle className="flex items-center gap-2 text-base">
            {trail.length > 1 && <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="رجوع إلى المستند السابق" onClick={() => setTrail(now => now.slice(0, -1))}><ArrowRight className="h-4 w-4" aria-hidden /></Button>}
            {data ? <>{data.type} <span className="font-mono" dir="ltr">{data.number}</span></> : "المستند"}
          </DialogTitle>
          <DialogDescription className="sr-only">عرض المستند للقراءة مع المستندات المرتبطة به</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 overflow-y-auto p-4">
          {isLoading ? <p className="py-6 text-center text-sm text-muted-foreground">جارٍ التحميل...</p>
            : error || !data ? <p role="alert" className="py-6 text-center text-sm text-destructive">{error ? `تعذّر فتح المستند: ${error.message}` : "المستند غير موجود"}</p>
            : <>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border bg-muted/20 p-3 text-sm sm:grid-cols-4">
                {([["التاريخ", data.date ? fmtDate(data.date) : "—"], ["بناءً على", data.basedOn ?? "—"], ["الحالة", data.posted ? "مرحّل" : "غير مرحّل"], ["المبلغ", money(data.amount)], ...(data.party ? [["الطرف", data.party]] : [])] as Array<[string, string]>).map(([label, value]) => (
                  <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold">{value}</dd></div>
                ))}
                {data.description && <div className="col-span-full"><dt className="text-xs text-muted-foreground">الشرح</dt><dd className="whitespace-pre-wrap">{data.description}</dd></div>}
              </dl>
              {data.kind === "entry" ? (
                <ListTable heads={["الحساب", "اسم الحساب", "الشرح", "مدين", "دائن"]} empty={!data.accounts.length && "لا توجد سطور في القيد."}>
                  {data.accounts.map((line, index) => (
                    <tr key={index} className="border-t">
                      <td className="p-2 font-mono" dir="ltr">{line.code}</td><td className="p-2">{line.name}</td><td className="p-2">{line.description}</td>
                      <td className={amountCell} dir="ltr">{line.debit ? money(line.debit) : ""}</td><td className={amountCell} dir="ltr">{line.credit ? money(line.credit) : ""}</td>
                    </tr>
                  ))}
                  {totals && <tr className="border-t bg-muted/40 font-bold"><td className="p-2" colSpan={3}>الإجمالي</td><td className={amountCell} dir="ltr">{money(totals.debit)}</td><td className={amountCell} dir="ltr">{money(totals.credit)}</td></tr>}
                </ListTable>
              ) : (
                <ListTable heads={["الكود", "الصنف", "الكمية", data.kind === "stock" ? "تكلفة الوحدة" : "السعر", "الإجمالي"]} empty={!data.items.length && "لا توجد أصناف في المستند."}>
                  {data.items.map((line, index) => (
                    <tr key={index} className="border-t">
                      <td className="p-2 font-mono" dir="ltr">{line.code}</td><td className="p-2">{line.name}</td>
                      <td className={amountCell} dir="ltr">{line.quantity}</td><td className={amountCell} dir="ltr">{money(line.price)}</td><td className={amountCell} dir="ltr">{money(line.total)}</td>
                    </tr>
                  ))}
                </ListTable>
              )}
              <section>
                <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold"><Link2 className="h-4 w-4 text-primary" aria-hidden /> مستندات مرتبطة</h3>
                <RelatedDocuments key={`${doc.kind}-${doc.id}`} doc={doc} onOpen={next => setTrail(now => [...now, next])} />
              </section>
            </>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The list alone, in a window: for screens whose bar opens it. */
export function RelatedDocumentsWindow({ doc, title, onClose }: { doc: DocRef; title: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" className="w-[min(860px,calc(100vw-32px))] max-w-none rounded-2xl p-0 sm:max-w-none">
        <DialogHeader className="border-b px-4 py-2 text-right">
          <DialogTitle className="flex items-center gap-1.5 text-base">مستندات مرتبطة <span className="font-mono" dir="ltr">{title}</span></DialogTitle>
          <DialogDescription className="sr-only">المستندات الناتجة عن المستند نفسه</DialogDescription>
        </DialogHeader>
        <div className="max-h-[65vh] overflow-y-auto p-4"><RelatedDocuments doc={doc} /></div>
      </DialogContent>
    </Dialog>
  );
}
