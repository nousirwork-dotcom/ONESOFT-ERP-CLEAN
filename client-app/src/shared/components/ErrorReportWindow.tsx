import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { explain, onErrorReport, reportText, type ErrorReport } from "@/shared/lib/errorReport";

/** Copies text, also where the clipboard API is not allowed (the program opened by the server's address). */
async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the old way */ }
  const area = document.createElement("textarea");
  area.value = text; area.setAttribute("readonly", ""); area.style.cssText = "position:fixed;left:-9999px;top:0";
  document.body.appendChild(area); area.select();
  const done = document.execCommand("copy"); area.remove(); return done;
}

/** The error window: what happened, its reference, and the details to send to support. */
export default function ErrorReportWindow() {
  const [report, setReport] = useState<ErrorReport | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => onErrorReport(next => { setReport(next); setOpen(false); }), []);
  if (!report) return null;
  const known = explain(report);
  const copy = async () => { if (await copyText(reportText(report))) toast.success("تم نسخ تفاصيل الخطأ"); else toast.error("تعذر النسخ"); };
  return (
    <Dialog open onOpenChange={value => { if (!value) setReport(null); }}>
      <DialogContent className="max-w-2xl" dir="rtl">
        <DialogHeader className="text-right">
          <DialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-destructive" aria-hidden />{report.title}</DialogTitle>
          <DialogDescription className="text-right">لم يكتمل الإجراء. انسخ التفاصيل وأرسلها إلى الدعم الفني إن تكرر الخطأ.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="whitespace-pre-wrap rounded-md border border-destructive/30 bg-destructive/5 p-3 font-medium">{report.message}</p>
          {known && <div className="space-y-1 rounded-md border border-amber-300/60 bg-amber-50 p-3 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><p><b>السبب المحتمل:</b> {known.cause}</p><p><b>الحل المقترح:</b> {known.fix}</p></div>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground">
            {report.ref && <><dt>رقم المرجع</dt><dd className="font-mono text-foreground" dir="ltr">{report.ref}</dd></>}
            {report.where && <><dt>المكان</dt><dd className="font-mono" dir="ltr">{report.where}</dd></>}
            <dt>الوقت</dt><dd dir="ltr">{report.at.toLocaleString("en-GB")}</dd>
          </dl>
          <button type="button" className="flex items-center gap-1 text-xs font-semibold text-primary" aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />التفاصيل الفنية
          </button>
          {open && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs" dir="ltr">{reportText(report)}</pre>}
        </div>
        <DialogFooter className="gap-2 sm:justify-start">
          <Button type="button" onClick={() => void copy()}><Copy className="ml-1 h-4 w-4" aria-hidden />نسخ التفاصيل</Button>
          <Button type="button" variant="outline" onClick={() => setReport(null)}>إغلاق</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
