import { Fragment, useState } from "react";
import { ChevronDown, ChevronLeft, Lock, LockOpen } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/core/ui/badge";
import { Button } from "@/core/ui/button";
import { Card } from "@/core/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { trpc } from "@/shared/lib/trpc";
import { KIND_LABELS } from "@/modules/accounting/pages/postingShared";

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lastDay = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;

/** Shows the year's result and what still blocks it, then closes it. */
function CloseYearWindow({ year, label, canEdit, onClose }: { year: number; label: string; canEdit: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data, error } = trpc.fiscalPeriods.preview.useQuery({ year }, { staleTime: 0 });
  const { data: books } = trpc.documentJournals.list.useQuery({ docType: "journal_entry" });
  const [chosenBook, setBook] = useState<number | null | undefined>(); // undefined: the first book
  const journalId = chosenBook === undefined ? books?.[0]?.id ?? null : chosenBook;
  const [description, setDescription] = useState(`قيد إقفال سنة ${label}`);
  const [chosen, setChosen] = useState<number | null>(null);
  const retainedAccountId = chosen ?? data?.retainedAccountId ?? null;
  const close = trpc.fiscalPeriods.closeYear.useMutation({
    onSuccess: ({ entryNumber }) => {
      toast.success(`تم إقفال سنة ${label}${entryNumber ? ` بالقيد ${entryNumber}` : ""}`);
      void utils.invalidate();
      onClose();
    },
    onError: e => { toast.error(e.message); },
  });
  const blocked = !data ? "" : !data.hasEnded ? `سنة ${label} لسه ما انتهتش. دي معاينة، والإقفال من ${data.opensOn}.`
    : data.waitingCount ? `فيه ${data.waitingCount} مستند لازم يترحّل أو يتحذف قبل الإقفال.`
    : data.unbalanced.length ? `قيود غير متوازنة: ${data.unbalanced.join("، ")}` : "";

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" className="w-[620px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl">
        <div className="flex max-h-[calc(100vh-120px)] flex-col">
          <DialogHeader className="shrink-0 border-b px-6 py-4 text-right">
            <DialogTitle className="text-right text-xl">إقفال سنة <span dir="ltr">{label}</span></DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4 text-sm">
            {error && <p className="text-destructive">{error.message}</p>}
            {!data && !error && <p className="text-muted-foreground">جاري الحساب...</p>}
            {data && <>
              <section className="rounded-2xl border bg-muted/20 p-4 space-y-2">
                <div className="flex justify-between"><span>الإيرادات</span><b dir="ltr">{money(data.revenue)}</b></div>
                <div className="flex justify-between"><span>المصروفات والتكلفة</span><b dir="ltr">{money(data.expenses)}</b></div>
                <div className="flex justify-between border-t pt-2 text-base">
                  <b>{data.netProfit < 0 ? "صافي الخسارة" : "صافي الربح"}</b>
                  <b dir="ltr" className={data.netProfit < 0 ? "text-destructive" : "text-emerald-700"}>{money(Math.abs(data.netProfit))}</b>
                </div>
              </section>
              <section className="grid grid-cols-2 gap-3 rounded-2xl border bg-muted/20 p-4">
                <div className="space-y-2">
                  <label htmlFor="closing-book" className="block font-semibold">دفتر القيد الختامي</label>
                  <select id="closing-book" value={journalId ?? ""} onChange={e => setBook(Number(e.target.value) || null)}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                    <option value="">بدون دفتر (ترقيم عام)</option>
                    {books?.map(b => <option key={b.id} value={b.id}>{b.code} - {b.name}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <label htmlFor="closing-note" className="block font-semibold">الشرح</label>
                  <input id="closing-note" value={description} maxLength={500} onChange={e => setDescription(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" />
                </div>
              </section>
              <section className="rounded-2xl border bg-muted/20 p-4 space-y-2">
                <label htmlFor="retained-account" className="block font-semibold">حساب أرباح سنوات سابقة</label>
                <select id="retained-account" value={retainedAccountId ?? ""} onChange={e => setChosen(Number(e.target.value) || null)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                  <option value="">اختر الحساب</option>
                  {data.equityAccounts.map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
                </select>
                <p className="text-xs text-muted-foreground">صافي الربح ينتقل له. الإيرادات والمصروفات تبدأ السنة الجديدة من صفر، وباقي الأرصدة تنتقل لوحدها.</p>
              </section>
              {blocked && <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900">{blocked}</p>}
              {data.waiting.length > 0 && (
                <table className="w-full text-xs">
                  <tbody>
                    {data.waiting.map(doc => (
                      <tr key={`${doc.type}-${doc.number}`} className="border-b">
                        <td className="py-1.5 font-mono">{doc.number}</td>
                        <td>{KIND_LABELS[doc.type]}</td>
                        <td dir="ltr">{doc.day}</td>
                        <td className="pr-3 text-muted-foreground">{doc.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>}
          </div>
          <div className="flex shrink-0 gap-2 border-t px-6 py-3">
            {canEdit && (
              <Button disabled={!data || !books || !!blocked || !retainedAccountId || close.isPending}
                onClick={() => close.mutate({ year, retainedAccountId: retainedAccountId!, journalId, description })}>
                {close.isPending ? "جاري الإقفال..." : `إقفال سنة ${label}`}
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>إغلاق</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function FiscalPeriodsPage() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.fiscalPeriods.list.useQuery();
  const [expanded, setExpanded] = useState<number | null | undefined>(); // undefined: the newest year
  const [closing, setClosing] = useState<{ year: number; label: string } | null>(null);
  const options = {
    onSuccess: () => { toast.success("تم الحفظ"); void utils.invalidate(); },
    onError: (e: { message: string }) => { toast.error(e.message); },
  };
  const closeMonth = trpc.fiscalPeriods.closeMonth.useMutation(options);
  const openMonth = trpc.fiscalPeriods.openMonth.useMutation(options);
  const reopenYear = trpc.fiscalPeriods.reopenYear.useMutation(options);
  const setStart = trpc.fiscalPeriods.setStartMonth.useMutation(options);
  const setRetained = trpc.fiscalPeriods.setRetainedAccount.useMutation(options);
  const busy = closeMonth.isPending || openMonth.isPending || reopenYear.isPending;

  if (error) return <p className="text-destructive text-sm">{error.message}</p>;
  if (!data) return <p className="text-muted-foreground text-sm">جاري التحميل...</p>;
  const shown = expanded === undefined ? data.years[0]?.year : expanded;
  const isLocked = (day: string) => !!data.closedUntil && day <= data.closedUntil;
  const badge = (locked: boolean, isMonth = false) => (
    <Badge variant="secondary" className={`text-xs ${locked ? "bg-red-50 text-red-700 border-red-200" : "bg-green-50 text-green-700 border-green-200"}`}>{locked ? "مقفول" : "مفتوح"}{isMonth ? "" : "ة"}</Badge>
  );

  return (
    <div className="space-y-4" dir="rtl">
      <div>
        <h3 className="font-semibold text-sm">الفترات المحاسبية وإقفال السنة المالية</h3>
        <p className="mt-1 text-xs text-muted-foreground">الفترة المقفولة لا يُحفظ ولا يُعدَّل ولا يُرحَّل فيها أي مستند. قفل شهر يقفل كل اللي قبله، وفتحه يفتح كل اللي بعده.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label htmlFor="years-retained-account" className="font-semibold">حساب أرباح سنوات سابقة</label>
        <select id="years-retained-account" value={data.retainedAccountId ?? ""} disabled={!data.canEdit || setRetained.isPending}
          onChange={e => setRetained.mutate({ accountId: Number(e.target.value) })}
          className="h-8 w-72 rounded-md border border-input bg-background px-2 text-xs">
          <option value="" disabled>اختر الحساب</option>
          {data.equityAccounts.map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
        </select>
        <span className="text-muted-foreground">صافي ربح أو خسارة السنة ينتقل له عند الإقفال.</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label htmlFor="fiscal-start" className="font-semibold">السنة المالية تبدأ من شهر</label>
        <select id="fiscal-start" value={data.startMonth} disabled={!data.canEdit || !data.canChangeStart || setStart.isPending}
          onChange={e => setStart.mutate({ month: Number(e.target.value) })}
          className="h-8 w-32 rounded-md border border-input bg-background px-2 text-xs">
          {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
        </select>
        <span className="text-muted-foreground">{data.canChangeStart ? "وتنتهي بعد 12 شهر." : "ثابتة لأن فيه سنة مقفولة."}</span>
      </div>
      <Card className="border-border/50">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">الفترة</TableHead>
              <TableHead className="text-xs">من</TableHead>
              <TableHead className="text-xs">إلى</TableHead>
              <TableHead className="text-xs text-center">الحالة</TableHead>
              <TableHead className="text-xs">صافي الربح</TableHead>
              <TableHead className="text-xs">الإجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.years.map(row => (
              <Fragment key={row.year}>
                <TableRow className="bg-muted/20">
                  <TableCell className="text-sm font-bold">
                    <button className="flex items-center gap-1" aria-expanded={shown === row.year} onClick={() => setExpanded(shown === row.year ? null : row.year)}>
                      {shown === row.year ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}سنة <span dir="ltr">{row.label}</span>
                    </button>
                  </TableCell>
                  <TableCell className="text-xs">{row.from}</TableCell>
                  <TableCell className="text-xs">{row.to}</TableCell>
                  <TableCell className="text-center">{badge(row.isClosed)}</TableCell>
                  <TableCell className="text-xs">{row.netProfit === null ? "—" : <><span dir="ltr">{money(row.netProfit)}</span> {row.entryNumber && <span className="text-muted-foreground">({row.entryNumber})</span>}</>}</TableCell>
                  <TableCell>
                    {row.canClose && <button className="text-primary text-xs hover:underline" onClick={() => setClosing(row)}>إقفال السنة</button>}
                    {row.canReopen && data.canEdit && (
                      <button className="text-amber-700 text-xs hover:underline" disabled={busy}
                        onClick={() => { if (window.confirm(`فتح سنة ${row.label}؟ قيد الإقفال هيتلغي، والشهور كلها هتتفتح.`)) reopenYear.mutate({ year: row.year }); }}>فتح السنة</button>
                    )}
                  </TableCell>
                </TableRow>
                {shown === row.year && MONTHS.map((_, index) => {
                  const number = (data.startMonth - 1 + index) % 12 + 1;
                  const monthYear = number < data.startMonth ? row.year + 1 : row.year;
                  const name = data.startMonth === 1 ? MONTHS[number - 1] : `${MONTHS[number - 1]} ${monthYear}`;
                  const month = `${monthYear}-${String(number).padStart(2, "0")}`;
                  const end = lastDay(monthYear, number);
                  const locked = isLocked(end);
                  return (
                    <TableRow key={month}>
                      <TableCell className="text-xs pr-10">{name}</TableCell>
                      <TableCell className="text-xs">{month}-01</TableCell>
                      <TableCell className="text-xs">{end}</TableCell>
                      <TableCell className="text-center">{badge(locked, true)}</TableCell>
                      <TableCell />
                      <TableCell>
                        {data.canEdit && !row.isClosed && (locked
                          ? <button className="flex items-center gap-1 text-amber-700 text-xs hover:underline" disabled={busy} onClick={() => openMonth.mutate({ month })}><LockOpen className="w-3 h-3" />فتح</button>
                          : end < data.today && <button className="flex items-center gap-1 text-primary text-xs hover:underline" disabled={busy} onClick={() => closeMonth.mutate({ month })}><Lock className="w-3 h-3" />قفل</button>)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </Card>
      {closing && <CloseYearWindow year={closing.year} label={closing.label} canEdit={data.canEdit} onClose={() => setClosing(null)} />}
    </div>
  );
}
