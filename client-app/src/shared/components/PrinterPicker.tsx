import { useState } from "react";
import { Network, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { sendTo, type PrintKind } from "@/shared/lib/print/directPrint";
import { trpc } from "@/shared/lib/trpc";

const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const failed = (e: { message: string }) => toast.error(e.message);
export const isNetworkPrinter = (name: string) => name.startsWith("IP ");
export const printerTestPage = (printer: string) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تجربة طباعة</title><style>@page{size:80mm 70mm;margin:3mm}body{margin:0;width:74mm;font:bold 12pt Tahoma;text-align:center}p{margin:3mm 0}small{font-weight:normal}</style></head><body><p>تجربة طباعة OneSoft</p><p>${printer.replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`)}</p><p><small>${new Date().toLocaleString("ar-EG-u-nu-latn")}</small></p></body></html>`;

/** A thermal printer by its address on the network, printed to by one of the computers. */
export function AddNetworkPrinter({ devices, onAdded }: { devices: Array<{ id: number; name: string }>; onAdded?: (deviceId: number, name: string) => void }) {
  const utils = trpc.useUtils(); const [device, setDevice] = useState(0); const [ip, setIp] = useState(""); const [port, setPort] = useState("9100"); const [paper, setPaper] = useState("80");
  const add = trpc.printCenter.addPrinter.useMutation({ onError: failed });
  const deviceId = devices.some(d => d.id === device) ? device : devices[0]?.id;
  const save = async () => {
    const name = `IP ${ip.trim()}:${port.trim() || "9100"}${paper === "58" ? " 58mm" : ""}`;
    try { await add.mutateAsync({ deviceId, windowsName: name }); await utils.printCenter.invalidate(); setIp(""); toast.success("تمت إضافة الطابعة"); onAdded?.(deviceId, name); } catch { /* already told */ }
  };
  if (!devices.length) return <p className="text-xs text-muted-foreground">لإضافة طابعة بعنوان IP افتح برنامج سطح المكتب على جهاز متصل بالشبكة نفسها.</p>;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2" onKeyDown={e => { if (e.key === "Enter" && ip.trim()) { e.preventDefault(); void save(); } }}>
        <Network className="h-4 w-4 text-primary" /><Input dir="ltr" aria-label="عنوان IP للطابعة" placeholder="192.168.1.50" className="h-9 w-40" value={ip} onChange={e => setIp(e.target.value)} />
        <Input dir="ltr" aria-label="المنفذ" title="المنفذ" inputMode="numeric" className="h-9 w-20" value={port} onChange={e => setPort(e.target.value)} />
        <select aria-label="عرض الورق" className={SELECT} value={paper} onChange={e => setPaper(e.target.value)}><option value="80">80 مم</option><option value="58">58 مم</option></select>
        {devices.length > 1 && <select aria-label="الجهاز الذي يرسل إلى الطابعة" title="الجهاز الذي يرسل إلى الطابعة" className={SELECT} value={deviceId} onChange={e => setDevice(Number(e.target.value))}>{devices.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
        <Button type="button" size="sm" className="h-9" disabled={!ip.trim() || add.isPending} onClick={() => void save()}>إضافة بعنوان IP</Button>
      </div>
      <p className="text-xs text-muted-foreground">لطابعات الإيصالات والمطبخ الحرارية. طابعات A4 تُضاف من إعدادات ويندوز.</p>
    </div>
  );
}

/** Which printer a branch's receipts or kitchen tickets go to. Kept at once, beside what the print center holds. */
export function PrinterPicker({ kind, branchId, title, none }: { kind: Extract<PrintKind, "receipt" | "kitchen">; branchId: number; title: string; /** What happens without one. */ none: string }) {
  const utils = trpc.useUtils(); const { data } = trpc.printCenter.overview.useQuery(undefined, { refetchInterval: 10_000 });
  const put = trpc.printCenter.setRule.useMutation({ onSuccess: async () => { await utils.printCenter.invalidate(); toast.success("تم حفظ الطابعة"); }, onError: failed });
  const add = trpc.printCenter.addPrinter.useMutation({ onError: failed });
  if (!data) return <p className="text-sm text-muted-foreground">جاري تحميل الطابعات...</p>;
  const own = data.rules.find(r => r.kind === kind && r.branchId === branchId && !r.deviceId); const general = data.rules.find(r => r.kind === kind && !r.branchId && !r.deviceId); const special = data.rules.some(r => r.kind === kind && r.deviceId && (!r.branchId || r.branchId === branchId));
  const now = own ?? general; const device = data.devices.find(d => d.id === now?.onDevice);
  const choose = (value: string) => { const cut = value.indexOf("/"); put.mutate({ kind, branchId, printer: value ? { onDevice: Number(value.slice(0, cut)), windowsName: value.slice(cut + 1) } : null }); };
  const test = async () => { if (!now) return; try { const { printerId } = await add.mutateAsync({ deviceId: now.onDevice, windowsName: now.windowsName }); await sendTo({ printerId, copies: 1, online: !!device?.online }, { html: printerTestPage(now.windowsName), name: "تجربة طباعة" }); } catch { /* already told */ } };
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><Printer className="h-4 w-4 text-primary" />{title}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={title} className={`${SELECT} min-w-72 flex-1`} disabled={put.isPending} value={own ? `${own.onDevice}/${own.windowsName}` : ""} onChange={e => choose(e.target.value)}>
          <option value="">{general ? `حسب التوجيه العام: ${general.windowsName}` : none}</option>
          {data.devices.filter(d => d.printers.length).map(d => <optgroup key={d.id} label={`${d.name}${d.online ? "" : " (غير متصل)"}`}>{d.printers.map(name => <option key={name} value={`${d.id}/${name}`}>{name}</option>)}</optgroup>)}
        </select>
        <Button type="button" variant="outline" size="sm" className="h-9" disabled={!now || add.isPending} onClick={() => void test()}>طباعة تجربة</Button>
      </div>
      <AddNetworkPrinter devices={data.devices.filter(d => d.kind === "desktop")} onAdded={(onDevice, windowsName) => put.mutate({ kind, branchId, printer: { onDevice, windowsName } })} />
      <p className="text-xs text-muted-foreground">يُحفظ اختيار الطابعة فورًا ويسري على الفرع كله.{special && " يوجد في مركز الطباعة توجيه خاص بجهاز معيّن، وله الأولوية على هذا الاختيار."}</p>
    </section>
  );
}
