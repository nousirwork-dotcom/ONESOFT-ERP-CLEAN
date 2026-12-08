/**
 * InvoicePrintModal.tsx — معاينة وطباعة الفاتورة الضريبية
 *
 * يستخدم PrintEngine + QRCodeService من "@/shared/lib/print"
 * ليكون متوافقاً مع نظام الطباعة الموحد.
 */
import { useSignatures } from "@/shared/components/usePrintStamp";
import { withFoot } from "@/shared/lib/signatures";
import { printOut, usePrintStraight, type Job } from "@/shared/lib/print/directPrint";
import { useEffect, useMemo, useState } from "react";
import { useBranding } from "@/core/contexts/BrandingContext";
import { Button } from "@/core/ui/button";
import { Printer, X, FileText } from "lucide-react";
import { buildInvoiceHtml } from "@/shared/lib/buildInvoiceHtml";
import {
  QRCodeService,
  QR_CODE_PRINT_PX,
  DEFAULT_TEMPLATE_CONFIG,
} from "@/shared/lib/print";
import type { InvDocTemplateConfig, InvPrintData } from "@/shared/lib/print";
import type { QrSettings, QrInvoiceData } from "@/shared/lib/qrUtils";

/* ═══════════════════ Re-exported Types (backward compat) ═══════════════════ */
export type DocTemplateConfig = InvDocTemplateConfig;
export type PrintInvoiceData  = InvPrintData;

/* ═══════════════════ Props ═══════════════════ */
interface InvoicePrintModalProps {
  open:            boolean;
  branchId?:       number | null;
  onClose:         () => void;
  data:            PrintInvoiceData;
  qrSettings?:     QrSettings | null;
  templateConfig?: DocTemplateConfig | null;
  /** Base64 TLV QR extracted from the signed Phase 2 XML snapshot. */
  zatcaQrCode?: string | null;
  /** True when the invoice journal is linked to a ZATCA POS unit. */
  zatcaPhase2?: boolean;
  docType?:        "sales_invoice" | "sales_return" | "credit_note" | "debit_note" | "purchase_invoice" | "purchase_order" | "purchase_return";
}

/* ═══════════════════ Component ═══════════════════ */
export default function InvoicePrintModal({
  open, branchId, onClose, data, qrSettings, templateConfig, zatcaQrCode, zatcaPhase2 = false, docType = "sales_invoice",
}: InvoicePrintModalProps) {
  const { settings: branding } = useBranding();
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrReady, setQrReady] = useState("");
  const { ready: signed, signs } = useSignatures(({ sales_return: "out_refund", credit_note: "out_refund", purchase_invoice: "in_invoice", purchase_order: "purchase_order", purchase_return: "in_refund" } as Record<string, string>)[docType] ?? "out_invoice");

  const cfg   = templateConfig ?? DEFAULT_TEMPLATE_CONFIG;
  const color = cfg.primaryColor;
  const isPurchaseDoc =
    docType === "purchase_invoice" ||
    docType === "purchase_order" ||
    docType === "purchase_return";
  const showQrSetting = isPurchaseDoc
    ? qrSettings?.showOnPurchaseInvoice
    : qrSettings?.showOnSalesInvoice;

  // SalesInvoicePage supplies these objects inline. Depend on their actual
  // values instead of object identity so a parent render cannot restart the
  // QR request and briefly clear the image used by the preview iframe.
  const qrRequestKey = [
    qrSettings?.isEnabled ? "1" : "0",
    qrSettings?.countrySystem ?? "",
    qrSettings?.customFormat ?? "",
    showQrSetting ? "1" : "0",
    data.invoiceNumber,
    data.invoiceDate,
    data.invoiceTime ?? "",
    data.sellerName,
    data.sellerTaxNumber,
    data.customerName,
    data.customerTaxNumber ?? "",
    data.grandTotal,
    data.taxTotal,
    data.qrRate ?? 1,
    zatcaQrCode ?? "",
    zatcaPhase2 ? "1" : "0",
  ].join("|");

  /* ── حل QR عبر QRCodeService ── */
  useEffect(() => {
    let cancelled = false;

    if (!open) {
      setQrDataUrl("");
      return () => {
        cancelled = true;
      };
    }

    const invoiceData: QrInvoiceData = {
      sellerName:      data.sellerName,
      taxNumber:       data.sellerTaxNumber || "",
      invoiceDateTime: `${data.invoiceDate}T${data.invoiceTime ?? "00:00:00"}`,
      totalAmount:     data.grandTotal * (data.qrRate ?? 1),
      vatAmount:       data.taxTotal * (data.qrRate ?? 1),
      invoiceNumber:   data.invoiceNumber,
      buyerName:       data.customerName,
      buyerTaxNumber:  data.customerTaxNumber,
    };

    QRCodeService.resolveForInvoice(qrSettings, invoiceData, docType, zatcaQrCode, zatcaPhase2)
      .then(result => {
        if (!cancelled) setQrDataUrl(result.show ? result.dataUrl : "");
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl("");
      })
      .finally(() => { if (!cancelled) setQrReady(qrRequestKey); });

    return () => {
      cancelled = true;
    };
  }, [open, qrRequestKey, docType]);

  /* ── HTML الفاتورة — نفس المخرج للمعاينة والطباعة ── */
  const invoiceHtml = useMemo(() => {
    const showQR = !!(qrSettings?.isEnabled && showQrSetting && qrDataUrl);
    const qrLabel = qrSettings?.countrySystem === "zatca" ? "ZATCA QR"
                  : qrSettings?.countrySystem === "eta"   ? "ETA QR"  : "QR Code";
    // الحجم والموضع يحددهما قالب الطباعة؛ إعدادات QR العامة لا تتحكم بهما.
    const qrSize  = QR_CODE_PRINT_PX;

    const sellerLogo = branding.logo_url ? new URL(branding.logo_url, window.location.origin).href : undefined;
    return withFoot(buildInvoiceHtml({ ...data, sellerLogo }, cfg, showQR ? qrDataUrl : undefined, qrLabel, qrSize, docType), { signs });
  }, [data, branding.logo_url, cfg, qrDataUrl, qrSettings?.countrySystem, qrSettings?.isEnabled, showQrSetting, docType, signs]);

  /* ── طباعة / تصدير PDF عبر PrintEngine ── */
  const job: Job = { html: invoiceHtml, kind: isPurchaseDoc ? "purchases" : "sales", name: data.invoiceNumber, branchId };
  const handlePrint = () => { void printOut(job); };
  usePrintStraight(job, open && signed && qrReady === qrRequestKey, onClose);

  if (!open) return null;

  const docLabel = docType === "purchase_invoice" ? "فاتورة مشتريات"
                 : docType === "purchase_order"   ? "أمر شراء"
                 : docType === "purchase_return"  ? "مردود مشتريات"
                 : "فاتورة";

  return (
    <div className="fixed inset-0 z-50 flex flex-col" dir="rtl">

      {/* ── شريط الأدوات ── */}
      <div
        className="flex items-center gap-3 px-6 py-3 shrink-0 shadow-md"
        style={{ background: color }}
      >
        <FileText className="w-5 h-5 text-white/80" />
        <span className="text-white font-bold text-base flex-1">
          معاينة الطباعة — {docLabel} {data.invoiceNumber}
          {cfg.language === "bilingual" && (
            <span className="text-white/60 font-normal text-sm mr-2">
              | {docType === "purchase_invoice" ? "PINV01"
                : docType === "purchase_order"  ? "POD01"
                : docType === "purchase_return" ? "PRN01"
                : "INV01"} ثنائي اللغة
            </span>
          )}
        </span>
        <Button
          size="sm"
          onClick={handlePrint}
          className="bg-white hover:bg-gray-100 h-8 px-4 text-sm font-bold gap-1"
          style={{ color }}
        >
          <Printer className="w-4 h-4" />طباعة / PDF
        </Button>
        <button
          onClick={onClose}
          className="text-white/70 hover:text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* ── معاينة — iframe مطابق لمخرج الطباعة ── */}
      <div className="flex-1 overflow-y-auto bg-background flex items-start justify-center py-6">
        <iframe
          key={qrDataUrl}
          srcDoc={invoiceHtml}
          className="bg-white shadow-2xl"
          style={{
            width:     1020,
            minHeight: 1300,
            border:    "none",
            boxShadow: "0 4px 32px rgba(0,0,0,0.3)",
          }}
          title="معاينة الفاتورة"
        />
      </div>

    </div>
  );
}
