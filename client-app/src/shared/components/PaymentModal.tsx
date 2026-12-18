import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { trpc } from "@/shared/lib/trpc";
import { supplierMethods } from "@/shared/lib/bookLinks";
import { toast } from "sonner";
import { CreditCard } from "lucide-react";
import { FormTitle } from "@/shared/components/FormWindow";

// ─── Icon renderer ────────────────────────────────────────────────────────────
function MethodIcon({ icon, color }: { icon?: string | null; color?: string | null }) {
  const c = color ?? "#64748B";
  if (icon === "cash") return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.5">
      <rect x="2" y="6" width="20" height="12" rx="2"/>
      <circle cx="12" cy="12" r="3"/>
      <path d="M6 12h.01M18 12h.01"/>
    </svg>
  );
  if (icon === "card") return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.5">
      <rect x="2" y="5" width="20" height="14" rx="2"/>
      <path d="M2 10h20M6 15h4"/>
    </svg>
  );
  if (icon === "bank") return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.5">
      <path d="M3 21h18M3 10h18M5 6l7-3 7 3M4 10v11M20 10v11M8 10v11M12 10v11M16 10v11"/>
    </svg>
  );
  if (icon === "wallet") return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.5">
      <path d="M21 12V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5"/>
      <circle cx="16" cy="12" r="1.5"/>
    </svg>
  );
  if (icon === "qr") return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.5">
      <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
      <rect x="3" y="14" width="7" height="7" rx="1"/>
      <path d="M14 14h.01M17 14h.01M20 14h.01M14 17h.01M17 17h.01M20 17h.01M14 20h.01M17 20h.01M20 20h.01"/>
    </svg>
  );
  if (icon === "account") return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.5">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
      <circle cx="12" cy="7" r="4"/>
      <path d="M16 3.5c1.5.5 2.5 2 2.5 3.5" strokeDasharray="2 1.5"/>
    </svg>
  );
  if (icon === "tamara") return (
    <span style={{ fontWeight: 700, fontSize: 13, color: "#000", letterSpacing: -0.5 }}>tamara</span>
  );
  if (icon === "tabby") return (
    <span style={{ fontWeight: 700, fontSize: 13, color: "#3DBA4E", letterSpacing: -0.5 }}>tabby</span>
  );
  return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.5">
      <circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>
    </svg>
  );
}

function CardBadge() {
  return (
    <div className="flex gap-1 items-center mt-0.5">
      <span className="text-[10px] font-bold text-blue-600 border border-blue-300 rounded px-1">VISA</span>
      <span className="text-[10px] font-bold text-red-500 border border-red-200 rounded px-1">MC</span>
      <span className="text-[10px] font-bold text-slate-500 border border-slate-200 rounded px-1">MADA</span>
    </div>
  );
}

// ─── Interface ────────────────────────────────────────────────────────────────
interface PaymentModalProps {
  open: boolean;
  onClose: () => void;
  invoiceId: number | null;
  invoiceNumber: string;
  invoiceTotal: number;
  currency?: string;
  /** Who pays or is paid: a supplier, on a purchase or its return. */
  party?: "customer" | "supplier";
  partyId?: number | null;
  /** A gift card pays a sale, not a return. */
  withGift?: boolean;
  /** The invoice's book: a method it has no account for is shown closed. */
  journalId?: number | null;
  /** The payment a saved invoice has, to change: the screen opens on it. */
  initialBreakdown?: Record<string, number>;
  onSaveFirst?: (breakdown: Record<string, number>, giftCard?: string) => Promise<number | null>;
  onConfirmed: (paidAmount: number, breakdown: Record<string, number>) => void;
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function PaymentModal({
  open,
  onClose,
  invoiceId,
  invoiceNumber,
  invoiceTotal,
  currency = "SAR",
  party = "customer",
  partyId,
  withGift = party === "customer",
  journalId,
  initialBreakdown,
  onSaveFirst,
  onConfirmed,
}: PaymentModalProps) {
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [isSavingFirst, setIsSavingFirst] = useState(false);
  const [shake, setShake] = useState(false);
  const [showRemainingPanel, setShowRemainingPanel] = useState(false);
  const loadedRef = useRef<number | null>(null);
  // A gift card or the customer's wallet, by its code.
  const [giftCode, setGiftCode] = useState("");
  const giftQ = trpc.loyalty.card.useQuery({ code: giftCode.trim() }, { enabled: open && giftCode.trim().length > 3, staleTime: 0, retry: false });
  const ownerQ = trpc.loyalty.customer.useQuery({ customerId: partyId ?? 0 }, { enabled: open && withGift && !!partyId, staleTime: 0 });
  useEffect(() => { setGiftCode(open ? ownerQ.data?.wallet ?? "" : ""); }, [open, ownerQ.data?.wallet]);
  const giftNote = giftCode.trim().length <= 3 || giftQ.isLoading ? "" : !giftQ.data ? "الكارت غير موجود أو موقوف" : giftQ.data.expired ? "الكارت منتهي" : `الرصيد ${giftQ.data.balance.toFixed(2)}`;

  // ─── payment methods ───────────────────────────────────────────────────────
  const methodsQ = trpc.paymentMethods.listActive.useQuery(undefined, { enabled: open });
  const unlinkedQ = trpc.documentJournals.unlinkedMethods.useQuery({ journalId: journalId ?? 0, partyId }, { enabled: open && !!journalId, staleTime: 0 });
  const unlinked = new Set(unlinkedQ.data ?? []);
  const seedMut = trpc.paymentMethods.seedDefaults.useMutation({
    onSuccess: () => methodsQ.refetch(),
  });
  const seededRef = useRef(false);
  useEffect(() => {
    if (!open) { seededRef.current = false; return; }
    if (methodsQ.data && methodsQ.data.length === 0 && !seededRef.current) {
      seededRef.current = true;
      seedMut.mutate();
    }
  }, [open, methodsQ.data]);

  // ─── load saved breakdown when invoice already exists ─────────────────────
  const breakdownQ = trpc.salesInvoices.getPaymentBreakdown.useQuery(
    { id: invoiceId! },
    { enabled: open && !!invoiceId }
  );
  useEffect(() => {
    if (!open) { loadedRef.current = null; return; }
    if (!invoiceId || !breakdownQ.data) return;
    if (loadedRef.current === invoiceId) return; // already loaded for this invoice
    const bd = breakdownQ.data.breakdown;
    if (Object.keys(bd).length > 0) {
      const newAmounts: Record<string, string> = {};
      for (const [k, v] of Object.entries(bd)) {
        newAmounts[k] = v.toFixed(2);
      }
      setAmounts(newAmounts);
      loadedRef.current = invoiceId;
    }
  }, [open, invoiceId, breakdownQ.data]);

  // reset amounts when opening a fresh (unsaved) invoice
  useEffect(() => {
    if (open && !invoiceId) {
      setAmounts(Object.fromEntries(Object.entries(initialBreakdown ?? {}).filter(([, v]) => v > 0).map(([k, v]) => [k, v.toFixed(2)])));
      loadedRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read when the screen opens, not as it changes
  }, [open, invoiceId]);

  // ─── totals ───────────────────────────────────────────────────────────────
  const totalPaid = useMemo(
    () => Object.values(amounts).reduce((s, v) => s + (parseFloat(v) || 0), 0),
    [amounts]
  );
  const remaining  = Math.max(0, invoiceTotal - totalPaid);
  const isFullyPaid = Math.abs(totalPaid - invoiceTotal) < 0.005;
  const isOverPaid  = totalPaid > invoiceTotal + 0.005;
  const hasAnyPayment = totalPaid > 0.004;

  // ─── update mutation ──────────────────────────────────────────────────────
  const updatePaymentMut = trpc.salesInvoices.updatePayment.useMutation({
    onSuccess: () => {
      const breakdown: Record<string, number> = {};
      Object.entries(amounts).forEach(([k, v]) => {
        const n = parseFloat(v) || 0;
        if (n > 0) breakdown[k] = n;
      });
      toast.success("تم تسجيل الدفع بنجاح ✓");
      onConfirmed(totalPaid, breakdown);
    },
    onError: (e) => toast.error(e.message),
  });

  const isBusy = isSavingFirst || updatePaymentMut.isPending;

  // ─── core save (after validation) ────────────────────────────────────────
  const doSave = useCallback(async (finalAmounts: Record<string, string>) => {
    if (isSavingFirst || updatePaymentMut.isPending) return;
    const breakdown: Record<string, number> = {};
    Object.entries(finalAmounts).forEach(([k, v]) => {
      const n = parseFloat(v) || 0;
      if (n > 0) breakdown[k] = n;
    });
    const paid = Object.values(breakdown).reduce((s, v) => s + v, 0);
    const isFullPaid = Math.abs(paid - invoiceTotal) < 0.005;

    // فاتورة جديدة: أنشئها مع تفاصيل الدفع في transaction واحد، ثم أبلغ عن النجاح
    if (!invoiceId && onSaveFirst) {
      setIsSavingFirst(true);
      try {
        const finalId = await onSaveFirst(breakdown, breakdown.GIFT ? giftCode.trim() : undefined);
        // Not saved: the screen that saves has said why, and the payment stays as typed.
        if (!finalId) return;
        toast.success("تم تسجيل الدفع بنجاح ✓");
        onConfirmed(paid, breakdown);
      } finally {
        setIsSavingFirst(false);
      }
      return;
    }

    if (!invoiceId) { toast.error("لا يمكن تسجيل الدفع — يجب حفظ الفاتورة أولاً"); return; }

    updatePaymentMut.mutate({
      id: invoiceId,
      paymentBreakdown: breakdown,
      paidAmount: paid.toFixed(4),
      remainingAmount: Math.max(0, invoiceTotal - paid).toFixed(4),
      status: isFullPaid ? "paid" : "confirmed",
    });
  }, [invoiceId, invoiceTotal, onSaveFirst, updatePaymentMut, onConfirmed, isSavingFirst, giftCode]);

  // ─── confirm ──────────────────────────────────────────────────────────────
  const handleConfirm = useCallback(async () => {
    if (isBusy) return;
    if (!hasAnyPayment) { toast.warning("أدخل مبلغاً واحداً على الأقل"); return; }
    if (isOverPaid)     { toast.error("المبلغ المدفوع يتجاوز إجمالي الفاتورة"); return; }

    // ── مبلغ متبقٍ → إجبار المستخدم على تحديد مصيره ─────────────────────
    if (!isFullyPaid && remaining > 0.005) {
      setShowRemainingPanel(true);
      return;
    }
    await doSave(amounts);
  }, [hasAnyPayment, isOverPaid, isFullyPaid, remaining, amounts, doSave, isBusy]);

  // ─── ترحيل المتبقي على حساب العميل ───────────────────────────────────────
  const handleMoveToAccount = useCallback(async () => {
    const acctMethod = (methodsQ.data ?? []).find(m => m.code === "ACCOUNT");
    if (!acctMethod) {
      toast.error("وسيلة الدفع 'حساب العميل' غير مفعّلة في الإعدادات");
      return;
    }
    const currentAccount = parseFloat(amounts["ACCOUNT"] ?? "0") || 0;
    const newAccount     = currentAccount + remaining;
    const finalAmounts   = { ...amounts, ACCOUNT: newAccount.toFixed(2) };
    setAmounts(finalAmounts);
    setShowRemainingPanel(false);
    await doSave(finalAmounts);
  }, [amounts, remaining, methodsQ.data, doSave]);

  const setAmount = useCallback((code: string, value: string) => {
    setAmounts((prev) => ({ ...prev, [code]: value }));
  }, []);

  // «كامل»: the whole invoice on this method, the others cleared — a change of mind is one press on another.
  // Split payments are typed in the amounts themselves.
  const fillFull = useCallback((code: string) => {
    setAmounts({ [code]: invoiceTotal.toFixed(2) });
  }, [invoiceTotal]);

  // ─── prevent outside-click close: show shake instead ─────────────────────
  const handleAttemptClose = useCallback(() => {
    if (isBusy) return;
    setShake(true);
    setTimeout(() => setShake(false), 600);
  }, [isBusy]);

  const handleClose = useCallback(() => {
    if (isBusy) return;
    setAmounts({});
    setShowRemainingPanel(false);
    loadedRef.current = null;
    onClose();
  }, [onClose, isBusy]);

  const fmt = (n: number) =>
    n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const paidPct = Math.min(100, (totalPaid / Math.max(invoiceTotal, 0.001)) * 100);
  // A card pays while the invoice is being saved, not after.
  type Method = NonNullable<typeof methodsQ.data>[number];
  const methods = (party === "supplier" ? supplierMethods(methodsQ.data ?? []) as Method[] : methodsQ.data ?? []).filter(m => m.code !== "GIFT" || (withGift && !invoiceId));
  const isLoading = methodsQ.isLoading || (methods.length === 0 && seedMut.isPending);
  const isZeroTotal = invoiceTotal <= 0;
  const needsSave = !invoiceId && !!onSaveFirst;

  const confirmLabel = (() => {
    if (isSavingFirst)             return "جاري حفظ الفاتورة...";
    if (updatePaymentMut.isPending) return "جاري تسجيل الدفع...";
    if (needsSave && isFullyPaid)  return "حفظ وتأكيد الدفع";
    if (needsSave)                 return "متابعة";
    if (isFullyPaid)               return "تأكيد الدفع";
    return "متابعة";
  })();

  const hasAccountMethod = (methodsQ.data ?? []).some(m => m.code === "ACCOUNT");
  const partyName = party === "supplier" ? "المورد" : "العميل";
  const canMoveToAccount = !!partyId && hasAccountMethod && !unlinked.has("ACCOUNT");

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) handleAttemptClose(); // intercept outside-click
      }}
      modal={true}
    >
      <DialogContent
        showCloseButton={false} /* it only shook the screen: «إلغاء» closes it */
        className={`p-0 gap-0 overflow-hidden rounded-2xl border-border bg-card shadow-2xl transition-transform ${shake ? "animate-shake" : ""}`}
        style={{ maxWidth: 480 }}
        dir="rtl"
        onPointerDownOutside={(e) => {
          e.preventDefault(); // BLOCK outside-click close
          handleAttemptClose();
        }}
        onInteractOutside={(e) => {
          e.preventDefault(); // BLOCK escape + outside interactions
        }}
      >
        {/* shake keyframes */}
        <style>{`
          @keyframes shake {
            0%,100%{transform:translateX(0)}
            15%{transform:translateX(-8px)}
            30%{transform:translateX(7px)}
            45%{transform:translateX(-6px)}
            60%{transform:translateX(5px)}
            75%{transform:translateX(-3px)}
            90%{transform:translateX(2px)}
          }
          .animate-shake{animation:shake 0.55s ease-in-out;}
        `}</style>

        {/* ── Header ── */}
        <DialogHeader className="shrink-0 border-b border-slate-200 bg-slate-100 px-5 py-3.5 text-right">
          <FormTitle icon={CreditCard} title={<DialogTitle className="text-lg">شاشة الدفع</DialogTitle>}
            hint={`فاتورة رقم: ${invoiceNumber || "—"}${needsSave ? " — لم تُحفظ بعد" : ""}`} />
          <DialogDescription className="sr-only">
            إدخال وتأكيد مبالغ الدفع وطرق السداد الخاصة بالفاتورة
          </DialogDescription>
        </DialogHeader>

        <div className="shrink-0 px-4 pt-3 space-y-3">
        {/* ── Zero-total warning ── */}
        {invoiceTotal <= 0 && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
            <svg className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
              <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
            </svg>
            <div>
              <p className="text-[12px] font-bold text-amber-700">لا يمكن تسجيل دفعة</p>
              <p className="text-[11px] text-amber-600 mt-0.5">يجب إضافة أصناف أو مبالغ إلى الفاتورة قبل تسجيل الدفع.</p>
            </div>
          </div>
        )}

        {/* ── Summary ── */}
        <section data-ui="card" className="rounded-2xl border bg-muted/20 p-3">
          <h3 className="mb-2 text-sm font-semibold">ملخص السداد</h3>
          <div className="grid grid-cols-3 gap-2 mb-2.5">
            {[
              { label: "إجمالي الفاتورة", value: invoiceTotal, color: "var(--primary)", tint: "color-mix(in srgb, var(--primary) 7%, transparent)" },
              { label: "المدفوع", value: totalPaid, color: hasAnyPayment ? "#15803d" : "#94a3b8", tint: hasAnyPayment ? "#f0fdf4" : "#f8fafc" },
              { label: "المتبقي", value: remaining, color: remaining > 0.004 ? "#c2410c" : "#15803d", tint: remaining > 0.004 ? "#fff7ed" : "#f0fdf4" },
            ].map(card => (
              <div key={card.label} className="rounded-lg border px-2.5 py-2 text-center" style={{ background: card.tint }}>
                <div className="text-[10.5px] text-slate-500">{card.label}</div>
                <div className="font-bold text-[16px] tabular-nums leading-tight mt-0.5" style={{ color: card.color }} dir="ltr">{fmt(card.value)}</div>
                <div className="text-[9.5px] text-slate-400">{currency}</div>
              </div>
            ))}
          </div>
          <div className="h-1 rounded-full bg-border overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${paidPct}%`, background: isOverPaid ? "#EF4444" : isFullyPaid ? "#16A34A" : "#406B93" }}
            />
          </div>
        </section>

        </div>
        <div className="max-h-[min(46vh,380px)] overflow-y-auto px-4 py-3 space-y-3">
        {/* ── Payment methods ── */}
        <section data-ui="card" className="rounded-2xl border bg-muted/20 p-3">
          <div className="mb-2">
            <h3 className="text-sm font-semibold">وسائل الدفع</h3>
            <p className="mt-1 text-xs text-muted-foreground">اكتب المبلغ لكل وسيلة، أو اضغط «كامل» لتسجيل المبلغ كله عليها.</p>
          </div>
          <div className="overflow-hidden rounded-xl border bg-slate-100 divide-y divide-slate-200">
          {isLoading && (
            <div className="text-center text-xs text-slate-400 py-6">جاري تحميل وسائل الدفع...</div>
          )}
          {!isLoading && methods.length === 0 && (
            <div className="text-center text-xs text-slate-400 py-6">
              لا توجد وسائل دفع — يُرجى ضبطها من الإعدادات → وسائل الدفع
            </div>
          )}
          {methods.map((method) => {
            const val = amounts[method.code] ?? "";
            const hasVal = parseFloat(val) > 0;
            // One already typed, or saved before the link was taken off, can still be cleared.
            const closed = unlinked.has(method.code);
            const textColor   = method.color   ?? "#64748B";
            const bgColor     = method.bgColor  ?? "#F8FAFC";
            const borderColor = method.color    ?? "#94A3B8";
            return (
              <div
                key={method.code}
                className="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-slate-200/60"
                style={{ background: hasVal ? bgColor : undefined, boxShadow: hasVal ? `inset -3px 0 0 ${borderColor}` : undefined }}
              >
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 bg-primary/10"
                  style={hasVal ? { background: borderColor + "20" } : undefined}
                >
                  <MethodIcon icon={method.icon} color={method.color} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-[12.5px]" style={{ color: hasVal ? textColor : "#1f2937" }}>
                    {method.nameAr}
                  </div>
                  {closed && <p id={`unlinked-${method.code}`} className="text-[10px] font-semibold text-red-700">غير مربوطة بحساب في دفتر الفاتورة</p>}
                  {method.icon === "card" && <CardBadge />}
                  {method.code === "GIFT" && <>
                    <input aria-label="كود كارت الهدية" placeholder="كود الكارت" dir="ltr" maxLength={40} value={giftCode} onChange={e => setGiftCode(e.target.value)} disabled={isBusy}
                      className="mt-1 w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] uppercase" />
                    <p className={`text-[10px] ${giftQ.data && !giftQ.data.expired ? "text-green-700" : "text-red-600"}`}>{giftNote}</p>
                  </>}
                </div>
                <Input
                  type="number" min="0" step="0.01" placeholder="0.00"
                  value={val}
                  onChange={(e) => setAmount(method.code, e.target.value)}
                  className="w-28 h-8 text-left text-[13px] tabular-nums font-semibold bg-white border-slate-300"
                  dir="ltr"
                  aria-label={`المبلغ: ${method.nameAr}`}
                  aria-describedby={closed ? `unlinked-${method.code}` : undefined}
                  disabled={isBusy || isZeroTotal || (closed && !hasVal)}
                />
                <Button
                  size="sm" variant="ghost"
                  className="h-7 px-2.5 text-[11px] font-semibold rounded-md border text-muted-foreground bg-white hover:border-primary hover:text-primary flex-shrink-0"
                  onClick={() => fillFull(method.code)}
                  title="المبلغ كله على هذه الوسيلة"
                  disabled={isBusy || isZeroTotal || closed}
                >
                  كامل
                </Button>
              </div>
            );
          })}
          </div>
        </section>

        {/* ── لوحة معالجة الرصيد المتبقي ── */}
        {showRemainingPanel && (
          <div className="rounded-2xl border-2 border-orange-300 bg-orange-50 overflow-hidden">
            {/* رأس اللوحة */}
            <div className="flex items-center gap-2 px-4 py-2.5 bg-orange-100 border-b border-orange-200">
              <svg className="w-4 h-4 text-orange-500 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
              </svg>
              <span className="text-[12px] font-bold text-orange-700">
                يوجد مبلغ متبقٍ قدره {fmt(remaining)} {currency} — يرجى تحديد طريقة المعالجة
              </span>
            </div>
            {/* خيارات المعالجة */}
            <div className="px-4 py-3 space-y-2">
              {/* خيار 1: ترحيل على حساب العميل */}
              <button
                onClick={handleMoveToAccount}
                disabled={!canMoveToAccount || isBusy}
                className="w-full flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-all text-right"
                style={{
                  background: canMoveToAccount ? "#FFF7ED" : "#F8FAFC",
                  borderColor: canMoveToAccount ? "#F97316" : "#E2E8F0",
                  opacity: canMoveToAccount ? 1 : 0.55,
                  cursor: canMoveToAccount ? "pointer" : "not-allowed",
                }}
              >
                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                  style={{ background: canMoveToAccount ? "#FED7AA" : "#F1F5F9" }}>
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke={canMoveToAccount ? "#C2410C" : "#94A3B8"} strokeWidth="1.5">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                    <circle cx="12" cy="7" r="4"/>
                  </svg>
                </div>
                <div className="flex-1">
                  <div className="text-[12px] font-bold" style={{ color: canMoveToAccount ? "#C2410C" : "#94A3B8" }}>
                    ترحيل {fmt(remaining)} {currency} على حساب {partyName} (آجل)
                  </div>
                  {!partyId && (
                    <div className="text-[10px] text-orange-500 mt-0.5">
                      يجب اختيار {partyName} أولاً لتسجيل رصيد آجل
                    </div>
                  )}
                  {partyId && !hasAccountMethod && (
                    <div className="text-[10px] text-orange-500 mt-0.5">
                      وسيلة "حساب العميل" غير مفعّلة في الإعدادات
                    </div>
                  )}
                  {partyId && hasAccountMethod && unlinked.has("ACCOUNT") && (
                    <div className="text-[10px] text-orange-500 mt-0.5">
                      حساب {partyName} غير مربوط في دفتر الفاتورة
                    </div>
                  )}
                  {canMoveToAccount && (
                    <div className="text-[10px] text-orange-600 mt-0.5">
                      {party === "supplier" ? "يُسجَّل على حساب المورد" : "يُسجَّل كذمة مدينة على العميل"}
                    </div>
                  )}
                </div>
                <svg className="w-4 h-4 shrink-0 opacity-60" viewBox="0 0 24 24" fill="none" stroke={canMoveToAccount ? "#C2410C" : "#94A3B8"} strokeWidth="2">
                  <path d="M9 18l-6-6 6-6M15 6l6 6-6 6"/>
                </svg>
              </button>

              {/* خيار 2: العودة لإكمال التوزيع */}
              <button
                onClick={() => setShowRemainingPanel(false)}
                disabled={isBusy}
                className="w-full flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 hover:bg-slate-50 transition-all text-right"
              >
                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-slate-100">
                  <svg className="w-4 h-4 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M19 12H5M12 19l-7-7 7-7"/>
                  </svg>
                </div>
                <div className="flex-1">
                  <div className="text-[12px] font-bold text-slate-700">العودة لإكمال التوزيع</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">أكمل توزيع {fmt(remaining)} {currency} على وسائل الدفع</div>
                </div>
              </button>
            </div>
          </div>
        )}
        </div>

        {/* ── Actions ── */}
        <div className="px-4 py-3 border-t flex flex-row-reverse gap-2 bg-muted/30">
          <Button
            variant="outline"
            className="flex-1 h-9 text-[12px]"
            onClick={handleClose}
            disabled={isBusy}
          >
            إلغاء
          </Button>
          {!showRemainingPanel && (
            <Button
              className="flex-1 h-9 text-[12px] font-bold"
              style={isOverPaid ? { background: "#dc2626" } : undefined}
              disabled={!hasAnyPayment || isBusy || isOverPaid || isZeroTotal}
              onClick={handleConfirm}
            >
              {confirmLabel}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
