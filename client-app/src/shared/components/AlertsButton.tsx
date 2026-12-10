import { useState } from "react";
import { Bell } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/core/ui/popover";
import { mayOpen } from "@/shared/lib/rights";
import { trpc } from "@/shared/lib/trpc";

/** What each kind is called, and the screen that deals with it. */
const KINDS = {
  // Answered in the license center, which is a program of its own.
  support: ["طلبات دعم مستنية رد", "", ""],
  reminder: ["التذكيرات ووعود السداد", "/cfg/reminders", "التذكيرات ووعود السداد"],
  receivable: ["فواتير عملاء مستحقة", "/sales/customer-statement", "كشف حساب عميل"],
  payable: ["فواتير موردين مستحقة", "/purchases/supplier-statement", "كشف حساب مورد"],
  credit: ["حد الائتمان", "/sales/customer-balances", "أرصدة العملاء"],
  stock: ["نقص المخزون", "/inv/stock-reports", "تقارير المخزون"],
  expiry: ["انتهاء الصلاحية", "/inv/stock-reports", "تقارير المخزون"],
  depreciation: ["إهلاك الأصول", "/assets/depreciation-doc", "مستند إهلاك أصول ثابتة"],
  payroll: ["مسير الرواتب", "/hr/payroll", "مسير الرواتب"],
} as const;
const SEEN = "onesoft_alerts_seen";
const seenIds = (): string[] => { try { return JSON.parse(localStorage.getItem(SEEN) ?? "[]"); } catch { return []; } };

/** The bell: the number is of alerts not looked at yet on this computer. */
export function AlertsButton({ onOpen }: { onOpen: (path: string, label: string) => void }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(seenIds);
  const { data = [], error } = trpc.alerts.list.useQuery(undefined, { refetchInterval: 5 * 60_000, staleTime: 60_000, retry: false });
  const fresh = data.filter(alert => !seen.includes(alert.id)).length;
  const toggle = (next: boolean) => {
    setOpen(next);
    // Looked at once the list closes, so what is new stays marked while it is read.
    if (!next && data.length) { const ids = data.map(alert => alert.id); localStorage.setItem(SEEN, JSON.stringify(ids)); setSeen(ids); }
  };
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`التنبيهات: ${fresh} جديد من ${data.length}`} title="التنبيهات" className="relative rounded-lg p-1.5 transition-colors hover:bg-accent">
          <Bell className="h-5 w-5" />
          {fresh > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white">{fresh > 99 ? "99+" : fresh}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="end" className="z-[10050] max-h-[70vh] w-96 overflow-y-auto rounded-2xl p-0">
        {!data.length && <p className="p-6 text-center text-sm text-muted-foreground">{error?.message ?? "مفيش تنبيهات"}</p>}
        {(Object.keys(KINDS) as Array<keyof typeof KINDS>).map(kind => {
          const [label, path, screen] = KINDS[kind];
          const rows = data.filter(alert => alert.kind === kind);
          if (!rows.length) return null;
          return (
            <section key={kind}>
              <h3 className="sticky top-0 border-b bg-muted px-4 py-2 text-xs font-semibold">{label} ({rows.length >= 100 ? "100+" : rows.length})</h3>
              {rows.map(alert => (
                <button key={alert.id} type="button" disabled={!path || !mayOpen(path)} className="flex w-full items-start gap-2 border-b px-4 py-2 text-right text-xs hover:bg-accent" onClick={() => { toggle(false); onOpen(path, screen); }}>
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${alert.urgent ? "bg-red-600" : "bg-amber-500"}`} aria-hidden />
                  <span><span className={`block ${seen.includes(alert.id) ? "" : "font-bold"}`}>{alert.title}</span><span className={alert.urgent ? "text-red-700" : "text-muted-foreground"}>{alert.detail}</span></span>
                </button>
              ))}
            </section>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
