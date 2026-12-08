import { useSignatures } from "@/shared/components/usePrintStamp";
import { useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Card } from "@/core/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { trpc } from "@/shared/lib/trpc";
import { exportStatement } from "@/shared/utils/chartOfAccountsExport";

const money = (value: number) => value ? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";

/** The entry closing a fiscal year made: shown and printed, never typed. */
export default function ClosingEntryPage() {
  const { data, error } = trpc.fiscalPeriods.list.useQuery(undefined, { staleTime: 0 });
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const { signs } = useSignatures("financial");
  const [chosen, setChosen] = useState<string | null>(null);
  const closed = data?.years.filter(row => row.isClosed) ?? [];
  const year = closed.find(row => row.to === chosen) ?? closed[0];
  const entry = trpc.journal.get.useQuery({ id: year?.entryId ?? 0 }, { enabled: !!year?.entryId, staleTime: 0 });
  const lines = (year?.entryId && entry.data?.lines || []).map(line => ({ ...line, debit: Number(line.debit), credit: Number(line.credit) }));
  const debit = lines.reduce((sum, line) => sum + line.debit, 0);
  const credit = lines.reduce((sum, line) => sum + line.credit, 0);

  const print = () => exportStatement("print", [
    ...lines.map(line => ({ label: line.accountName ?? "", code: line.accountCode ?? "", kind: "account", depth: 0, value: line.debit || undefined, previous: line.credit || undefined })),
    { label: "الإجمالي", kind: "result", depth: 0, value: debit, previous: credit },
  ], `القيد الختامي لسنة ${year!.label}`, `قيد رقم ${year!.entryNumber} · بتاريخ ${year!.to} · ${entry.data?.description ?? ""}`, org?.name ?? "", ["مدين", "دائن"], signs);

  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (!data) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  return (
    <div className="space-y-4" dir="rtl">
      <div>
        <h3 className="text-sm font-semibold">القيد الختامي</h3>
        <p className="mt-1 text-xs text-muted-foreground">بيتعمل لوحده عند إقفال السنة، من الإعدادات ← الفترات المحاسبية وإقفال السنة المالية. لتعديله افتح السنة، صحّح، واقفلها تاني.</p>
      </div>
      {!year ? <Card className="p-6 text-center text-sm text-muted-foreground">لا توجد سنة مقفولة.</Card> : <>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label htmlFor="closing-year" className="font-semibold">السنة</label>
          <select id="closing-year" value={year.to} onChange={e => setChosen(e.target.value)} className="h-8 w-48 rounded-md border border-input bg-background px-2 text-xs">
            {closed.map(row => <option key={row.to} value={row.to}>{row.label}</option>)}
          </select>
          {year.entryId && <>
            <span>قيد رقم <b>{year.entryNumber}</b></span>
            <span>بتاريخ <b dir="ltr">{year.to}</b></span>
            <span>{(year.netProfit ?? 0) < 0 ? "صافي الخسارة" : "صافي الربح"} <b dir="ltr">{money(Math.abs(year.netProfit ?? 0)) || "0.00"}</b></span>
            <Button variant="outline" className="mr-auto h-8 gap-1 text-xs" disabled={!lines.length} onClick={print}><Printer className="h-3.5 w-3.5" />طباعة / PDF</Button>
          </>}
        </div>
        {entry.data?.description && year.entryId && <p className="text-xs"><span className="font-semibold">الشرح:</span> {entry.data.description}</p>}
        {entry.error && <p className="text-sm text-destructive">{entry.error.message}</p>}
        {!year.entryId ? <Card className="p-6 text-center text-sm text-muted-foreground">السنة دي مفيهاش إيرادات ولا مصروفات، فمفيش قيد ختامي.</Card> : (
          <Card className="border-border/50">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">كود</TableHead>
                  <TableHead className="text-xs">الحساب</TableHead>
                  <TableHead className="text-xs">مدين</TableHead>
                  <TableHead className="text-xs">دائن</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map(line => (
                  <TableRow key={line.id}>
                    <TableCell className="font-mono text-xs">{line.accountCode}</TableCell>
                    <TableCell className="text-sm">{line.accountName}</TableCell>
                    <TableCell className="text-sm tabular-nums">{money(line.debit)}</TableCell>
                    <TableCell className="text-sm tabular-nums">{money(line.credit)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/40 font-bold">
                  <TableCell />
                  <TableCell className="text-sm">الإجمالي</TableCell>
                  <TableCell className="text-sm tabular-nums">{money(debit)}</TableCell>
                  <TableCell className="text-sm tabular-nums">{money(credit)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Card>
        )}
      </>}
    </div>
  );
}
