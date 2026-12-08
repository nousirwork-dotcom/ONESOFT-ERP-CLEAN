import { useState } from "react";
import { toast } from "sonner";
import { FileText } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import { trpc } from "@/shared/lib/trpc";
import type { AppRouter } from "../../../../../server-app/src/routers/index";

type Row = inferRouterOutputs<AppRouter>["approvals"]["list"][number];
type View = "waiting" | "mine" | "decided";
const VIEWS: Array<[View, string, string]> = [
  ["waiting", "بانتظار اعتمادي", "مفيش مستندات بانتظار اعتمادك"],
  ["mine", "مستنداتي", "مفيش مستندات ليك اتبعتت للاعتماد"],
  ["decided", "السجل", "مفيش قرارات لسه"],
];
const STATE = { pending: ["بانتظار الاعتماد", "text-sky-700"], approved: ["معتمد", "text-emerald-700"], rejected: ["مرفوض", "text-destructive"] } as const;
const SCREEN_PATH: Partial<Record<Row["screen"], string>> = {
  journal_entry: "/accounting/journal", receipt_voucher: "/accounting/receipt", payment_voucher: "/accounting/payment",
  stock_receipt: "/inv/receipt", stock_issue: "/inv/issue", stock_transfer: "/inv/transfer", inventory_count: "/inv/count",
  sales_invoice: "/sales/invoice", sales_return: "/sales/return", purchase_invoice: "/purchases/invoices", purchase_return: "/purchases/returns",
};
const money = (value: number | string) => Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (value: string | null) => (value ? new Date(value).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "");

function DecisionWindow({ id, onClose }: { id: number; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { openTab } = useTabManager();
  const { data, error } = trpc.approvals.details.useQuery({ id }, { staleTime: 0, refetchOnWindowFocus: false });
  const [reason, setReason] = useState<string | null>(null);
  const onError = (e: { message: string }) => { toast.error(e.message, { duration: 10000 }); void utils.approvals.invalidate(); };
  const done = () => { void utils.approvals.invalidate(); onClose(); };
  const approve = trpc.approvals.approve.useMutation({
    onError,
    onSuccess: ({ isPosted, note }) => {
      if (isPosted) toast.success("تم اعتماد المستند وترحيله");
      else toast.warning("تم اعتماد المستند، ولسه ما اترحّلش", { description: note ?? undefined, duration: 10000 });
      done();
    },
  });
  const reject = trpc.approvals.reject.useMutation({ onError, onSuccess: () => { toast.success("تم رفض المستند، ورجع لصاحبه بالسبب"); done(); } });
  const busy = approve.isPending || reject.isPending;
  const path = data && SCREEN_PATH[data.screen];
  const total = (key: "a" | "b") => data!.lines.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto" dir="rtl">
        <DialogHeader><DialogTitle className="text-sm">{data ? `${data.label} ${data.number}` : "المستند"}</DialogTitle></DialogHeader>
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {data && <>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
            <span>التاريخ: <b>{data.day}</b></span>
            <span>أنشأه: <b>{data.requestedName}</b> {when(data.requestedAt)}</span>
            {data.decidedAt && <span className={STATE[data.status][1]}>{STATE[data.status][0]}: <b>{data.decidedName}</b> {when(data.decidedAt)}</span>}
          </div>
          {data.note && <p className="text-xs">{data.note}</p>}
          {data.reason && <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">سبب الرفض: {data.reason}</p>}
          <div className="max-h-72 overflow-y-auto rounded-lg border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted"><tr><th className="p-2 text-right">البيان</th>{data.columns.map((column, i) => <th key={i} className="w-32 p-2 text-left">{column}</th>)}</tr></thead>
              <tbody>
                {data.lines.map((line, i) => (
                  <tr key={i} className="border-t"><td className="p-2">{line.name}</td><td className="p-2 text-left font-mono">{line.a ? money(line.a) : ""}</td><td className="p-2 text-left font-mono">{line.b ? money(line.b) : ""}</td></tr>
                ))}
              </tbody>
              {data.lines.length > 1 && data.table !== "count" && (
                <tfoot><tr className="border-t font-bold"><td className="p-2">الإجمالي</td><td className="p-2 text-left font-mono">{money(total("a"))}</td><td className="p-2 text-left font-mono">{data.lines[0].b === null ? "" : money(total("b"))}</td></tr></tfoot>
              )}
            </table>
          </div>
          {reason !== null && (
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (reason.trim()) reject.mutate({ id, revision: data.revision, reason }); }}>
              <Input autoFocus aria-label="سبب الرفض" placeholder="سبب الرفض" maxLength={500} className="h-8 text-xs" value={reason} onChange={e => setReason(e.target.value)} />
              <Button type="submit" variant="destructive" className="h-8 text-xs" disabled={busy || !reason.trim()}>تأكيد الرفض</Button>
            </form>
          )}
          <div className="flex gap-2">
            {data.mayDecide && <>
              <Button className="h-8 text-xs" disabled={busy} onClick={() => approve.mutate({ id, revision: data.revision })}>{approve.isPending ? "جاري الاعتماد..." : "اعتماد"}</Button>
              {reason === null && <Button variant="outline" className="h-8 text-xs text-destructive" disabled={busy} onClick={() => setReason("")}>رفض</Button>}
            </>}
            {data.status === "rejected" && path && <Button variant="outline" className="h-8 text-xs" onClick={() => { openTab(path, data.label, FileText); onClose(); }}>فتح الشاشة للتعديل</Button>}
          </div>
        </>}
      </DialogContent>
    </Dialog>
  );
}

/** Documents waiting for approval, where the user's own stand, and past decisions. */
export default function ApprovalsPage() {
  const [view, setView] = useState<View>("waiting");
  const [open, setOpen] = useState<number | null>(null);
  const { data: count } = trpc.approvals.count.useQuery();
  const { data: rows, error } = trpc.approvals.list.useQuery({ view }, { staleTime: 0 });
  const badge = { waiting: count?.waiting, mine: count?.returned, decided: 0 };
  return (
    <div className="space-y-3 p-3" dir="rtl">
      <div role="tablist" className="flex items-center gap-1">
        <h2 className="ml-4 text-sm font-bold">الاعتمادات</h2>
        {VIEWS.map(([key, label]) => (
          <Button key={key} role="tab" aria-selected={view === key} size="sm" variant={view === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setView(key)}>
            {label}{badge[key] ? ` (${badge[key]})` : ""}
          </Button>
        ))}
      </div>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-xs">
          <thead className="bg-muted/40"><tr>{["المستند", "الرقم", "التاريخ", "المبلغ", "أنشأه", "اتبعت", "الحالة", ""].map((head, i) => <th key={i} className="p-2 text-right">{head}</th>)}</tr></thead>
          <tbody>
            {!rows?.length && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">{rows ? VIEWS.find(([key]) => key === view)![2] : error ? "" : "جاري التحميل..."}</td></tr>}
            {rows?.map(row => (
              <tr key={row.id} className="border-t hover:bg-muted/20">
                <td className="p-2 font-semibold">{row.label}</td><td className="p-2 font-mono">{row.number}</td><td className="p-2">{row.day}</td>
                <td className="p-2 font-mono">{row.amount === null ? "" : money(row.amount)}</td><td className="p-2">{row.requestedName}</td><td className="p-2">{when(row.requestedAt)}</td>
                <td className={`p-2 font-semibold ${STATE[row.status][1]}`}>{STATE[row.status][0]}{row.decidedName ? ` - ${row.decidedName}` : ""}{row.reason && <span className="block font-normal">{row.reason}</span>}</td>
                <td className="p-2"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setOpen(row.id)}>{view === "waiting" ? "مراجعة" : "عرض"}</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open !== null && <DecisionWindow id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
