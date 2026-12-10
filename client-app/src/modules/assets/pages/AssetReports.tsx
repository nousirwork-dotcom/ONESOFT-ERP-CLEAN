import { useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/core/ui/button";
import { ListTable } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";
import { Badge, BranchSelect, Card, DateField, Field, FIELD, GroupSelect, money, Page, printReport, today, type Asset } from "./parts";

/**
 * «تقارير الأصول الثابتة»: the register on a day, by group; the movement of a
 * period; and an asset's depreciation to the end of its life.
 */
const REPORTS = { register: "سجل الأصول حسب المجموعة", movement: "حركة الأصول خلال فترة", schedule: "جدول إهلاك أصل" } as const;
type Report = keyof typeof REPORTS;
const addDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The rest of an asset's life, a month a line, as depreciation would take it from where it stands. */
function scheduleOf(a: Asset) {
  const rows: Array<{ from: string; to: string; amount: number; accumulated: number; book: number }> = []; if (a.disposedOn) return rows;
  let from = a.depreciatedTo && a.depreciatedTo >= a.startDate ? addDay(a.depreciatedTo, 1) : a.startDate; let accumulated = a.accumulated;
  const days = (x: string, y: string) => Math.round((Date.parse(y) - Date.parse(x)) / 86_400_000) + 1;
  while (from <= a.endOfLife && rows.length < 1300) {
    const [y, m] = from.split("-").map(Number); const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); const to = monthEnd < a.endOfLife ? monthEnd : a.endOfLife;
    const left = Math.round((a.cost - a.salvage - accumulated) * 100) / 100; if (left <= 0) break;
    const amount = to === a.endOfLife ? left : Math.round((left * days(from, to) / days(from, a.endOfLife)) * 100) / 100;
    accumulated += amount; rows.push({ from, to, amount, accumulated, book: a.cost - accumulated }); from = addDay(to, 1);
  }
  return rows;
}

/** An asset's depreciation in full: where it stands, the depreciation documents it had, and the rest of its life a month a line. */
export function AssetSchedule({ asset }: { asset: Asset }) {
  const { data } = trpc.fixedAssets.get.useQuery({ id: asset.id }, { staleTime: 30_000 }); const schedule = scheduleOf(asset);
  const past = (data?.history ?? []).filter(h => h.kind === "depreciation");
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{([["التكلفة", money(asset.cost)], ["مجمع الإهلاك", money(asset.accumulated)], ["القيمة الدفترية", money(asset.bookValue)], ["آخر إهلاك حتى", asset.depreciatedTo ?? "لم يُهلك بعد"], ["نهاية العمر", asset.endOfLife]] as const).map(([label, value]) => <Card key={label} className="!p-3"><p className="text-xs text-muted-foreground">{label}</p><b className="block text-lg" dir="ltr">{value}</b></Card>)}</div>
    {past.length > 0 && <div><h3 className="mb-1 text-sm font-semibold">الإهلاك الذي تم</h3><ListTable heads={["المستند", "من", "إلى", "الإهلاك", "الحالة"]}>{past.map(h => <tr key={h.id} className="border-t"><td className="p-2 font-mono">{h.number}</td><td className="p-2">{h.from}</td><td className="p-2">{h.to}</td><td className="p-2" dir="ltr">{money(h.amount)}</td><td className="p-2"><Badge tone={h.posted ? "ok" : "draft"}>{h.posted ? "مرحّل" : "مسودة"}</Badge></td></tr>)}</ListTable></div>}
    <div><h3 className="mb-1 text-sm font-semibold">الإهلاك المتبقي حتى نهاية العمر</h3><ListTable heads={["من", "إلى", "الإهلاك", "المجمع", "القيمة الدفترية"]} empty={!schedule.length && "الأصل مُهلك بالكامل"}>{schedule.map(r => <tr key={r.from} className="border-t"><td className="p-2">{r.from}</td><td className="p-2">{r.to}</td><td className="p-2" dir="ltr">{money(r.amount)}</td><td className="p-2" dir="ltr">{money(r.accumulated)}</td><td className="p-2" dir="ltr">{money(r.book)}</td></tr>)}</ListTable></div>
  </div>;
}

export function AssetReports() {
  const [report, setReport] = useState<Report>("register"); const [asOf, setAsOf] = useState(today()); const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [group, setGroup] = useState<number | null>(null); const [branch, setBranch] = useState<number | null>(null); const [assetId, setAssetId] = useState<number | null>(null);
  const [details, setDetails] = useState(false); const [opened, setOpened] = useState<Set<number>>(() => new Set());
  const end = trpc.fixedAssets.list.useQuery({ asOf }); const start = trpc.fixedAssets.list.useQuery({ asOf: addDay(from, -1) }, { enabled: report === "movement" && /^\d{4}-\d{2}-\d{2}$/.test(from) });
  const { data: groups } = trpc.fixedAssets.groups.useQuery(); const { data: org } = trpc.orgs.currentOrg.useQuery();
  const fits = (a: Asset) => (!group || a.groupId === group) && (!branch || a.warehouseId === branch);
  const now = (end.data ?? []).filter(fits); const company = String(org?.name ?? "");
  const groupName = (id: number) => groups?.find(g => g.id === id)?.name ?? "";
  const sum = (list: Asset[], pick: (a: Asset) => number) => list.reduce((s, a) => s + pick(a), 0);

  // The register: each group, its assets standing on the day.
  const byGroup = [...new Set(now.map(a => a.groupId))].map(id => ({ id, name: groupName(id), assets: now.filter(a => a.groupId === id && !a.disposedOn) })).filter(g => g.assets.length);
  // The movement: cost and depreciation at the start and the end of the period.
  const before = new Map((start.data ?? []).map(a => [a.id, a]));
  /** The movement of some assets over the period: a group's, or one asset's alone. */
  const moveOf = (list: Asset[]) => { const was = (a: Asset) => before.get(a.id);
    const openCost = sum(list, a => (was(a) && !was(a)!.disposedOn ? was(a)!.cost : 0)); const closeCost = sum(list, a => (a.disposedOn ? 0 : a.cost));
    const added = sum(list, a => (!was(a) || was(a)!.disposedOn ? (a.disposedOn ? 0 : a.cost) : Math.max(0, a.cost - was(a)!.cost)));
    const openWear = sum(list, a => (was(a) && !was(a)!.disposedOn ? was(a)!.accumulated : 0)); const closeWear = sum(list, a => (a.disposedOn ? 0 : a.accumulated));
    const disposedCost = sum(list, a => (a.disposedOn && a.disposedOn >= from ? a.cost : 0)); const disposedWear = sum(list, a => (a.disposedOn && a.disposedOn >= from ? a.accumulated : 0));
    return { openCost, added, disposedCost, closeCost, openWear, wear: closeWear - openWear + disposedWear, disposedWear, closeWear, book: closeCost - closeWear };
  };
  const moved = (m: ReturnType<typeof moveOf>) => !!(m.openCost || m.closeCost || m.disposedCost);
  const movement = [...new Set(now.map(a => a.groupId))].map(id => {
    const list = now.filter(a => a.groupId === id);
    return { id, name: groupName(id), ...moveOf(list), assets: list.map(a => ({ id: a.id, code: a.code, name: a.name, ...moveOf([a]) })).filter(moved) };
  }).filter(moved);
  const COLUMNS = ["openCost", "added", "disposedCost", "closeCost", "openWear", "wear", "disposedWear", "closeWear", "book"] as const;
  const shownGroups = (id: number) => details || opened.has(id);
  const asset = now.find(a => a.id === assetId) ?? null; const schedule = asset ? scheduleOf(asset) : [];

  const print = () => {
    if (report === "register") printReport({ title: REPORTS.register, period: `حتى ${asOf}`, company, heads: ["المجموعة / الأصل", "تاريخ الشراء", "العمر (شهر)", "التكلفة", "مجمع الإهلاك", "القيمة الدفترية"], rows: byGroup.flatMap(g => [[`▪ ${g.name}`, "", "", "", "", ""], ...g.assets.map(a => [`   ${a.code} - ${a.name}`, a.purchaseDate, String(a.lifeMonths), a.cost, a.accumulated, a.bookValue]), [`إجمالي ${g.name}`, "", "", sum(g.assets, a => a.cost), sum(g.assets, a => a.accumulated), sum(g.assets, a => a.bookValue)]]), totals: ["الإجمالي", "", "", sum(byGroup.flatMap(g => g.assets), a => a.cost), sum(byGroup.flatMap(g => g.assets), a => a.accumulated), sum(byGroup.flatMap(g => g.assets), a => a.bookValue)] });
    else if (report === "movement") printReport({ title: REPORTS.movement, period: `من ${from} إلى ${asOf}`, company, heads: ["المجموعة", "تكلفة أول المدة", "إضافات", "استبعادات", "تكلفة آخر المدة", "مجمع أول المدة", "إهلاك الفترة", "مجمع المستبعد", "مجمع آخر المدة", "القيمة الدفترية"], rows: movement.flatMap(g => (shownGroups(g.id) ? [[`▪ ${g.name}`, ...COLUMNS.map(() => "")], ...g.assets.map(a => [`   ${a.code} - ${a.name}`, ...COLUMNS.map(k => a[k])]), [`إجمالي ${g.name}`, ...COLUMNS.map(k => g[k])]] : [[g.name, ...COLUMNS.map(k => g[k])]])), totals: ["الإجمالي", ...(["openCost", "added", "disposedCost", "closeCost", "openWear", "wear", "disposedWear", "closeWear", "book"] as const).map(k => movement.reduce((s, g) => s + g[k], 0))] });
    else if (asset) printReport({ title: `${REPORTS.schedule}: ${asset.code} - ${asset.name}`, period: `التكلفة ${money(asset.cost)}، الخردة ${money(asset.salvage)}، نهاية العمر ${asset.endOfLife}`, company, heads: ["من", "إلى", "الإهلاك", "المجمع", "القيمة الدفترية"], rows: schedule.map(r => [r.from, r.to, r.amount, r.accumulated, r.book]), totals: ["الإجمالي", "", schedule.reduce((s, r) => s + r.amount, 0), "", ""] });
  };

  return (
    <Page>
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="!text-xl font-bold">تقارير الأصول الثابتة</h1><Button variant="outline" onClick={print} disabled={report === "schedule" ? !schedule.length : report === "register" ? !byGroup.length : !movement.length}><Printer className="ml-1 h-4 w-4" />طباعة</Button></div>
      <div role="tablist" className="flex flex-wrap gap-1">{(Object.keys(REPORTS) as Report[]).map(r => <Button key={r} role="tab" aria-selected={report === r} size="sm" variant={report === r ? "default" : "outline"} onClick={() => setReport(r)}>{REPORTS[r]}</Button>)}</div>
      <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {report === "movement" && <DateField label="من تاريخ" value={from} onChange={setFrom} />}
        {report === "movement" && <label className="flex h-9 items-center gap-2 self-end text-sm"><input type="checkbox" checked={details} onChange={e => setDetails(e.target.checked)} />إظهار التفاصيل (الأصول)</label>}
        <DateField label={report === "movement" ? "إلى تاريخ" : "حتى تاريخ"} value={asOf} onChange={setAsOf} />
        {report !== "schedule" ? <><Field label="المجموعة"><GroupSelect value={group} onChange={setGroup} /></Field><Field label="الفرع"><BranchSelect value={branch} onChange={setBranch} /></Field></>
          : <Field label="الأصل" wide><select aria-label="الأصل" className={FIELD} value={assetId ?? ""} onChange={e => setAssetId(Number(e.target.value) || null)}><option value="">اختر الأصل</option>{now.filter(a => !a.disposedOn).map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}</select></Field>}
      </div></Card>

      {report === "register" && <ListTable heads={["الأصل", "تاريخ الشراء", "العمر (شهر)", "التكلفة", "مجمع الإهلاك", "القيمة الدفترية"]} empty={!byGroup.length && (end.isLoading ? "جاري التحميل..." : "لا توجد أصول")}>
        {byGroup.map(g => [<tr key={`g${g.id}`} className="border-t !bg-slate-200/70 font-bold dark:!bg-white/10"><td className="p-2" colSpan={6}>{g.name} ({g.assets.length})</td></tr>,
          ...g.assets.map(a => <tr key={a.id} className="border-t"><td className="p-2 pr-6"><b className="font-mono">{a.code}</b> {a.name}</td><td className="p-2">{a.purchaseDate}</td><td className="p-2">{a.lifeMonths}</td><td className="p-2" dir="ltr">{money(a.cost)}</td><td className="p-2" dir="ltr">{money(a.accumulated)}</td><td className="p-2" dir="ltr">{money(a.bookValue)}</td></tr>),
          <tr key={`t${g.id}`} className="border-t-2 border-sky-300 !bg-sky-50 font-bold text-sky-950 dark:!bg-sky-950/40 dark:text-sky-100"><td className="p-2" colSpan={3}>إجمالي {g.name}</td><td className="p-2" dir="ltr">{money(sum(g.assets, a => a.cost))}</td><td className="p-2" dir="ltr">{money(sum(g.assets, a => a.accumulated))}</td><td className="p-2" dir="ltr">{money(sum(g.assets, a => a.bookValue))}</td></tr>])}
        {byGroup.length > 0 && <tr className="border-t-4 border-double border-slate-400 !bg-slate-300/60 font-extrabold dark:!bg-white/15"><td className="p-2" colSpan={3}>الإجمالي</td><td className="p-2" dir="ltr">{money(sum(byGroup.flatMap(x => x.assets), a => a.cost))}</td><td className="p-2" dir="ltr">{money(sum(byGroup.flatMap(x => x.assets), a => a.accumulated))}</td><td className="p-2" dir="ltr">{money(sum(byGroup.flatMap(x => x.assets), a => a.bookValue))}</td></tr>}
      </ListTable>}

      {report === "movement" && <ListTable heads={["المجموعة", "تكلفة أول المدة", "إضافات", "استبعادات", "تكلفة آخر المدة", "مجمع أول المدة", "إهلاك الفترة", "مجمع المستبعد", "مجمع آخر المدة", "القيمة الدفترية"]} empty={!movement.length && "لا توجد حركة في الفترة"}>
        {movement.flatMap(g => [
          <tr key={`g${g.id}`} className={`cursor-pointer border-t font-semibold hover:bg-muted/40 ${shownGroups(g.id) ? "!bg-slate-200/70 font-bold dark:!bg-white/10" : ""}`} onClick={() => setOpened(now => { const next = new Set(now); if (next.has(g.id)) next.delete(g.id); else next.add(g.id); return next; })}>
            <td className="p-2" colSpan={shownGroups(g.id) ? COLUMNS.length + 1 : 1}><span aria-hidden className="ml-1 inline-block w-3 text-muted-foreground">{shownGroups(g.id) ? "▾" : "◂"}</span>{g.name} <span className="font-normal text-muted-foreground">({g.assets.length})</span></td>{!shownGroups(g.id) && COLUMNS.map(k => <td key={k} className="p-2" dir="ltr">{money(g[k])}</td>)}</tr>,
          ...(shownGroups(g.id) ? [...g.assets.map(x => <tr key={`a${x.id}`} className="border-t text-[13px]"><td className="p-2 pr-8"><b className="font-mono">{x.code}</b> {x.name}</td>{COLUMNS.map(k => <td key={k} className="p-2" dir="ltr">{money(x[k])}</td>)}</tr>),
            <tr key={`t${g.id}`} className="border-t-2 border-sky-300 !bg-sky-50 font-bold text-sky-950 dark:!bg-sky-950/40 dark:text-sky-100"><td className="p-2">إجمالي {g.name}</td>{COLUMNS.map(k => <td key={k} className="p-2" dir="ltr">{money(g[k])}</td>)}</tr>] : []),
        ])}
        {movement.length > 0 && <tr className="border-t-4 border-double border-slate-400 !bg-slate-300/60 font-extrabold dark:!bg-white/15"><td className="p-2">الإجمالي</td>{(["openCost", "added", "disposedCost", "closeCost", "openWear", "wear", "disposedWear", "closeWear", "book"] as const).map(k => <td key={k} className="p-2" dir="ltr">{money(movement.reduce((s, g) => s + g[k], 0))}</td>)}</tr>}
      </ListTable>}

      {report === "schedule" && (asset ? <><AssetSchedule asset={asset} /></> : <p className="p-8 text-center text-sm text-muted-foreground">اختر أصلًا لعرض جدول إهلاكه حتى نهاية عمره.</p>)}
    </Page>
  );
}
