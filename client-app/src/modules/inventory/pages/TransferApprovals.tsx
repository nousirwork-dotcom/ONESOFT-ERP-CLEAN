import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Check, X } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow, ListTable } from "@/shared/components/FormWindow";
import DocumentsBrowser, { type BrowserRow, type BrowserTab } from "@/shared/components/DocumentsBrowser";
import DocumentPrintWindow from "@/shared/components/DocumentPrintWindow";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import { trpc } from "@/shared/lib/trpc";
import type { AppRouter } from "../../../../../server-app/src/routers/index";

/**
 * «الموافقة على سندات التحويل»: transfers into warehouses that receive by approval
 * (a warehouse's «استلام التحويلات بموافقة»). Until then the quantity stays in the
 * sending warehouse. The receiving warehouse accepts a transfer whole, and it moves
 * from one to the other and posts, or rejects it with a reason; its sender may
 * cancel one still waiting or rejected. The server decides who may; this screen only shows it.
 */
type Row = inferRouterOutputs<AppRouter>["stockVouchers"]["incoming"][number];
type View = "waiting" | "sent" | "decided";

const TABS: BrowserTab[] = [
  { id: "waiting", label: "بانتظار موافقتي", addLabel: "سند تحويل جديد", color: "#B45309" },
  { id: "sent", label: "سندات أرسلتها", addLabel: "سند تحويل جديد", color: "#4D7C0F" },
  { id: "decided", label: "سجل القرارات", addLabel: "سند تحويل جديد", color: "#475569" },
];
const STATE: Record<Row["status"], { text: string; status: BrowserRow["status"] }> = {
  pending: { text: "بانتظار الموافقة", status: "saved" },
  accepted: { text: "مقبول", status: "posted" },
  rejected: { text: "مرفوض", status: "cancelled" },
  cancelled: { text: "ملغى", status: "cancelled" },
};
const DECIDED: Record<Row["status"], string> = { pending: "", accepted: "قبله", rejected: "رفضه", cancelled: "ألغاه" };
const stateText = (row: Pick<Row, "status" | "isPosted" | "senderApproval">) =>
  row.status === "pending" && row.senderApproval ? "بانتظار اعتماد الإرسال" : row.status === "accepted" ? (row.isPosted ? "مقبول ومرحّل" : "مقبول، غير مرحّل") : STATE[row.status].text;
const qty = (value: number) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 4 });
const cost = (value: number | null) => (value === null ? "" : Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }));
const money = (value: number | null) => (value === null ? "" : Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const when = (value: string | Date | null) => (value ? new Date(value).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "");
const monthStart = () => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString("en-CA"); };
const route = (row: Pick<Row, "fromWarehouse" | "fromBranch" | "toWarehouse" | "toBranch">) => {
  const place = (warehouse: string | null, branch: string | null) => [warehouse ?? "—", branch && branch !== warehouse ? `(${branch})` : ""].filter(Boolean).join(" ");
  return `${place(row.fromWarehouse, row.fromBranch)} ← ${place(row.toWarehouse, row.toBranch)}`;
};

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 truncate text-sm font-semibold">{children || "—"}</div>
    </div>
  );
}

/** One transfer, in the program's window: its lines, and «قبول» or «رفض» with a reason for whoever may decide. */
function DecisionWindow({ id, ids, onOpen, onClose }: { id: number; ids: number[]; onOpen: (id: number) => void; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data, error, isLoading } = trpc.stockVouchers.incomingDetails.useQuery({ id }, { staleTime: 0, refetchOnWindowFocus: false });
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [printing, setPrinting] = useState(false);
  useEffect(() => { setReason(null); setNote(""); }, [id]);
  const refresh = () => { void utils.stockVouchers.incoming.invalidate(); void utils.stockVouchers.incomingCount.invalidate(); void utils.stockVouchers.list.invalidate(); };
  const onError = (e: { message: string }) => { toast.error(e.message, { duration: 10000 }); refresh(); void utils.stockVouchers.incomingDetails.invalidate({ id }); };
  const accept = trpc.stockVouchers.acceptIncoming.useMutation({
    onError,
    onSuccess: ({ isPosted, note: postingNote }) => {
      if (isPosted) toast.success(`تم قبول سند التحويل ${data?.number ?? ""} وانتقلت كمياته إلى المخزن المستلم، وتم ترحيله`);
      else if (postingNote) toast.warning(`تم قبول سند التحويل ${data?.number ?? ""} وانتقلت كمياته إلى المخزن المستلم، ولم يُرحَّل`, { description: postingNote, duration: 10000 });
      else toast.success(`تم قبول سند التحويل ${data?.number ?? ""} وانتقلت كمياته إلى المخزن المستلم`);
      refresh(); onClose();
    },
  });
  const reject = trpc.stockVouchers.rejectIncoming.useMutation({
    onError,
    onSuccess: () => { toast.success(`تم رفض سند التحويل ${data?.number ?? ""}، وبقيت كمياته في المخزن المحوِّل`); refresh(); onClose(); },
  });
  const cancel = trpc.stockVouchers.cancelIncoming.useMutation({
    onError,
    onSuccess: () => { toast.success(`تم إلغاء سند التحويل ${data?.number ?? ""}، وبقيت كمياته في المخزن المحوِّل`); refresh(); onClose(); },
  });
  const [cancelling, setCancelling] = useState<string | null>(null);
  useEffect(() => setCancelling(null), [id]);
  const busy = accept.isPending || reject.isPending || cancel.isPending;
  const seen = data?.items.map((item) => item.id) ?? [];
  const hideCost = data ? data.items.some((item) => item.totalCost === null) : false;
  const totals = data?.items.reduce((sum, item) => ({ quantity: sum.quantity + item.quantity, value: sum.value + (item.totalCost ?? 0) }), { quantity: 0, value: 0 });

  const cancelButton = <Button type="button" variant="outline" className="mr-auto h-8 gap-1 text-xs text-destructive" disabled={busy} onClick={() => setCancelling("")}><X className="h-4 w-4" />إلغاء السند</Button>;
  const footer = cancelling !== null ? <>
    <Input autoFocus aria-label="سبب الإلغاء" placeholder="سبب الإلغاء (اختياري)" maxLength={500} className="h-8 flex-1 text-xs" value={cancelling} onChange={(e) => setCancelling(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); cancel.mutate({ id, reason: cancelling }); } }} />
    <Button type="button" variant="destructive" className="h-8 text-xs" disabled={busy} onClick={() => cancel.mutate({ id, reason: cancelling })}>{cancel.isPending ? "جارٍ الإلغاء..." : "تأكيد الإلغاء"}</Button>
    <Button type="button" variant="ghost" className="h-8 text-xs" disabled={busy} onClick={() => setCancelling(null)}>تراجع</Button>
  </> : data?.mayDecide ? (
    reason === null ? <>
      <Input aria-label="ملاحظة القبول" placeholder="ملاحظة (اختيارية)" maxLength={500} className="h-8 w-64 text-xs" value={note} onChange={(e) => setNote(e.target.value)} />
      <Button type="button" className="h-8 gap-1 text-xs" disabled={busy || !seen.length} onClick={() => accept.mutate({ id, seen, note })}>
        <Check className="h-4 w-4" />{accept.isPending ? "جارٍ القبول..." : "قبول السند واستلام الكميات"}
      </Button>
      <Button type="button" variant="outline" className="h-8 gap-1 text-xs text-destructive" disabled={busy} onClick={() => setReason("")}><X className="h-4 w-4" />رفض</Button>
      {data.mayCancel && cancelButton}
    </> : <>
      <Input autoFocus aria-label="سبب الرفض" placeholder="سبب الرفض (مطلوب)" maxLength={500} className="h-8 flex-1 text-xs" value={reason} onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (reason.trim()) reject.mutate({ id, seen, reason }); } }} />
      <Button type="button" variant="destructive" className="h-8 text-xs" disabled={busy || !reason.trim()} onClick={() => reject.mutate({ id, seen, reason })}>
        {reject.isPending ? "جارٍ الرفض..." : "تأكيد الرفض"}
      </Button>
      <Button type="button" variant="ghost" className="h-8 text-xs" disabled={busy} onClick={() => setReason(null)}>تراجع</Button>
    </>
  ) : data?.mayCancel ? <>
    {data.status === "pending" && <p className="text-xs text-muted-foreground">{data.senderApproval ? "بانتظار اعتماد جهة الإرسال، ثم موافقة المخزن المستلم." : "بانتظار موافقة المخزن المستلم."} الكميات باقية في المخزن المحوِّل.</p>}
    {cancelButton}
  </> : data?.status === "pending" && data.senderApproval ? (
    <p className="text-xs text-amber-700">السند بانتظار اعتماد جهة الإرسال من شاشة «الاعتمادات» أولًا، ثم يصل إليك للموافقة.</p>
  ) : undefined;

  return (
    <>
      <FormWindow icon={ArrowLeftRight} title={data ? `سند تحويل ${data.number}` : "سند تحويل"} hint={data ? route(data) : undefined} wide
        saving={busy} disabled onSubmit={() => undefined} onClose={() => { if (!busy) onClose(); }}
        records={{ ids, current: id, onOpen }} onPrint={data ? () => setPrinting(true) : undefined} footer={footer}>
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {isLoading && <p className="text-sm text-muted-foreground">جارٍ التحميل...</p>}
        {data && <>
          <FormSection title="بيانات السند">
            <Detail label="رقم السند"><span className="font-mono">{data.number}</span></Detail>
            <Detail label="التاريخ">{data.day}</Detail>
            <Detail label="من مخزن">{data.fromWarehouse}{data.fromBranch && data.fromBranch !== data.fromWarehouse ? ` — ${data.fromBranch}` : ""}</Detail>
            <Detail label="إلى مخزن">{data.toWarehouse}{data.toBranch && data.toBranch !== data.toWarehouse ? ` — ${data.toBranch}` : ""}</Detail>
            <Detail label="المرسِل">{data.sender}</Detail>
            <Detail label="الحالة"><span className={data.status === "rejected" || data.status === "cancelled" ? "text-destructive" : data.status === "accepted" ? "text-emerald-700" : "text-amber-700"}>{stateText(data)}</span></Detail>
            {(data.reason || data.notes) && <div className="col-span-2"><Detail label="البيان">{[data.reason, data.notes].filter(Boolean).join(" — ")}</Detail></div>}
            {data.decidedName && <div className="col-span-2"><Detail label={DECIDED[data.status]}>{data.decidedName} {when(data.decidedAt)}</Detail></div>}
          </FormSection>
          {data.decisionReason && (
            <p className={`rounded-lg border px-3 py-2 text-xs ${data.status === "accepted" ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-red-300 bg-red-50 text-red-900"}`}>
              {data.status === "rejected" ? "سبب الرفض" : data.status === "cancelled" ? "سبب الإلغاء" : "ملاحظة القبول"}: {data.decisionReason}
            </p>
          )}
          <ListTable heads={["#", "الكود", "الصنف", "الوحدة", "الكمية", ...(hideCost ? [] : ["التكلفة", "القيمة"])]} empty={!data.items.length && "لا توجد أصناف"}>
            {data.items.map((item, index) => (
              <tr key={item.id} className="border-t">
                <td className="p-2 text-muted-foreground">{index + 1}</td><td className="p-2 font-mono">{item.code}</td><td className="p-2 font-semibold">{item.name}</td>
                <td className="p-2">{item.unit}</td><td className="p-2 font-mono" dir="ltr">{qty(item.quantity)}</td>
                {!hideCost && <><td className="p-2 font-mono" dir="ltr">{cost(item.unitCost)}</td><td className="p-2 font-mono" dir="ltr">{money(item.totalCost)}</td></>}
              </tr>
            ))}
            {data.items.length > 1 && totals && (
              <tr className="border-t font-bold"><td className="p-2" colSpan={4}>الإجمالي</td><td className="p-2 font-mono" dir="ltr">{qty(totals.quantity)}</td>
                {!hideCost && <><td /><td className="p-2 font-mono" dir="ltr">{money(totals.value)}</td></>}</tr>
            )}
          </ListTable>
          {data.mayDecide && <p className="text-xs text-muted-foreground">الكميات باقية في المخزن المحوِّل حتى القبول. القبول يكون للسند كاملًا بكمياته المرسَلة، فتنتقل إلى هذا المخزن. إن اختلفت الكميات المستلمة فارفض السند واكتب السبب، ليعدّله المرسِل ويعيد إرساله.</p>}
        </>}
      </FormWindow>
      {printing && <DocumentPrintWindow doc={{ kind: "stock", id }} onClose={() => setPrinting(false)} />}
    </>
  );
}

export default function TransferApprovals() {
  const { openTab } = useTabManager();
  const [view, setView] = useState<View>("waiting");
  const [open, setOpen] = useState<number | null>(null);
  const [range, setRange] = useState(() => ({ from: monthStart(), to: new Date().toLocaleDateString("en-CA") }));
  const queries = {
    waiting: trpc.stockVouchers.incoming.useQuery({ view: "waiting" }, { staleTime: 0, refetchInterval: 60_000 }),
    sent: trpc.stockVouchers.incoming.useQuery({ view: "sent" }, { staleTime: 0 }),
    decided: trpc.stockVouchers.incoming.useQuery({ view: "decided" }, { staleTime: 0 }),
  };
  // A transfer still waiting from before this month is shown too: the range starts at the oldest.
  const oldestWaiting = queries.waiting.data?.reduce((min, row) => (row.day < min ? row.day : min), range.from);
  useEffect(() => { if (oldestWaiting && oldestWaiting < range.from) setRange((r) => ({ ...r, from: oldestWaiting })); }, [oldestWaiting]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows: BrowserRow[] = useMemo(() => (Object.keys(queries) as View[]).flatMap((tab) => (queries[tab].data ?? [])
    .filter((row) => row.day >= range.from && row.day <= range.to)
    .map((row) => ({
      id: row.id, type: tab, number: row.number, date: row.day,
      party: `${route(row)} — ${row.items} صنف، ${qty(row.quantity)} وحدة — ${tab === "sent" ? (row.decidedName ? `${DECIDED[row.status]} ${row.decidedName}` : "بانتظار المستلم") : `المرسِل: ${row.sender ?? "—"}`}${row.decisionReason ? ` — ${row.decisionReason}` : ""}`,
      total: row.value, status: STATE[row.status].status, statusText: stateText(row), branch: row.toWarehouse,
    }))), [queries.waiting.data, queries.sent.data, queries.decided.data, range]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownCost = (queries[view].data ?? []).every((row) => row.value !== null);
  const ids = rows.filter((row) => row.type === view).sort((a, b) => (a.date < b.date ? -1 : 1)).map((row) => row.id);
  const error = queries[view].error;

  return (
    <div className="erp-standard-ui h-full" dir="rtl">
      {error && <p className="px-4 py-2 text-sm text-destructive">{error.message}</p>}
      <DocumentsBrowser title="الموافقة على سندات التحويل" icon={ArrowLeftRight} partyLabel="من ← إلى / الأصناف / المرسِل" tabs={TABS} initialTab={view}
        onTabChange={(tab) => setView(tab as View)} rows={rows} loading={queries[view].isLoading}
        onRefresh={() => { void queries.waiting.refetch(); void queries.sent.refetch(); void queries.decided.refetch(); }}
        showMoney={false} amountLabel={shownCost ? "القيمة" : undefined}
        onAdd={() => openTab("/inv/transfer", "سند تحويل بين المخازن", ArrowLeftRight)}
        onOpen={(row) => { setView(row.type as View); setOpen(row.id); }}
        range={range} onRange={setRange} />
      {open !== null && <DecisionWindow id={open} ids={ids} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}
