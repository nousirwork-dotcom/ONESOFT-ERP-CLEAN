/**
 * PdfExporter.ts — مُصدِّر PDF المركزي
 *
 * يفتح نافذة طباعة مع تفعيل حوار PDF تلقائياً.
 * لا يعتمد على مكتبات خارجية — يستخدم print API المتاح في المتصفح.
 *
 * لاستخدام PDF حقيقي (بدون حوار الطباعة) في المستقبل:
 *   استبدل buildAndSave() بمكتبة jsPDF أو html2pdf.
 */

import { fitRollPaper } from "./rollPaper";

export interface PdfExportOptions {
  filename?: string;
  delayMs?: number;
}

/** The dialog for a page, printed from a frame inside the program. */
function printPage(html: string, { delayMs = 300 }: PdfExportOptions) {
  // Inside the page: browsers may block a new window, and the desktop program did.
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0";
  frame.onload = () => {
    const win = frame.contentWindow!;
    // The library's fonts are files: printed before they arrive, the page has others.
    const ready = Promise.race([win.document.fonts.ready, new Promise(done => setTimeout(done, 5000))]);
    void Promise.all([ready, new Promise(done => setTimeout(done, delayMs))]).then(() => {
      // The saved file is named after the program's window.
      const title = document.title; document.title = win.document.title || title;
      const done = () => { document.title = title; setTimeout(() => frame.remove(), 500); };
      win.addEventListener("afterprint", done, { once: true });
      win.focus(); win.print();
    });
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

export const PdfExporter = {
  /**
   * يُشغّل حوار الطباعة لصفحة HTML (يدعم "حفظ كـ PDF").
   * @returns true إذا نجحت العملية، false إذا حجب المتصفح النافذة
   */
  print(html: string, opts: PdfExportOptions = {}): boolean {
    // A receipt's page as long as the receipt, so it comes out on one piece of paper.
    void fitRollPaper(html).then(fitted => printPage(fitted, opts));
    return true;
  },


  /**
   * يفتح HTML في تبويب جديد للمعاينة فقط (بدون طباعة تلقائية).
   */
  preview(html: string): boolean {
    const win = window.open("", "_blank");
    if (!win) return false;

    win.document.open();
    win.document.write(html);
    win.document.close();
    return true;
  },

  /**
   * يُنشئ رابط تحميل HTML كملف.
   * @param html     محتوى HTML
   * @param filename اسم الملف (بدون امتداد)
   */
  downloadHtml(html: string, filename = "document"): void {
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = `${filename}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
