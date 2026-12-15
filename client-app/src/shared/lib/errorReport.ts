/**
 * Faults the program did not mean — a server error, a screen that broke, an exception nobody
 * caught — shown in a window with what happened and the details to send to support, as Odoo does.
 * A refusal (a field missing, no right) is not a fault: the screen says it as it always did.
 */

export type ErrorReport = {
  title: string;
  message: string;
  /** The server's reference for it; its log has the rest. */
  ref?: string;
  /** The database's or the system's code for it, when there is one. */
  code?: string;
  /** The server procedure, or where in the program. */
  where?: string;
  /** Technical trace: the server's to an administrator, the program's own always. */
  stack?: string;
  at: Date;
};

type Listener = (report: ErrorReport) => void;
const listeners = new Set<Listener>();
let last = { key: "", at: 0 };

/** Shows the error window; the same fault again within a few seconds is shown once. */
export function reportError(report: Omit<ErrorReport, "at">) {
  const key = `${report.ref ?? ""}|${report.where ?? ""}|${report.message}`;
  const now = Date.now();
  if (key === last.key && now - last.at < 5000) return;
  last = { key, at: now };
  const full = { ...report, at: new Date() };
  listeners.forEach(listen => listen(full));
}

export function onErrorReport(listen: Listener) {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/**
 * What a fault most likely means, and what to do: the known ones by their code or their words.
 * Unknown ones say nothing more than the error itself.
 */
export function explain(r: Pick<ErrorReport, "message" | "code">): { cause: string; fix: string } | null {
  const m = r.message ?? ""; const code = r.code ?? "";
  const is = (codes: string[], words?: RegExp) => codes.includes(code) || (!!words && words.test(m));
  if (is(["ECONNREFUSED", "08006", "08001", "57P01", "57P03"], /ECONNREFUSED|connect(ion)? (refused|terminated)|the database system is (starting|shutting)/i))
    return { cause: "قاعدة البيانات لا تعمل أو لا يمكن الوصول إليها.", fix: "تأكد من تشغيل خدمة PostgreSQL من «إدارة الخدمات والتشخيص» أو من خدمات ويندوز، ثم أعد المحاولة." };
  if (is(["ETIMEDOUT", "57014"], /timeout|timed out|canceling statement/i))
    return { cause: "استغرق الطلب وقتًا أطول من المسموح.", fix: "أعد المحاولة بعد قليل. إن تكرر، فقد يكون الجهاز أو قاعدة البيانات تحت ضغط؛ راجع «إدارة الخدمات والتشخيص»." };
  if (is(["ENOSPC", "53100"], /no space left|disk full/i))
    return { cause: "مساحة القرص ممتلئة.", fix: "أفرغ مساحة على القرص (النسخ الاحتياطية القديمة والملفات المؤقتة)، ثم أعد المحاولة." };
  if (is(["23505"], /duplicate key|unique constraint/i))
    return { cause: "القيمة المدخلة مسجلة من قبل، مثل كود أو رقم مكرر.", fix: "غيّر القيمة المكررة أو ابحث عن السجل الموجود واستخدمه." };
  if (is(["23503"], /foreign key/i))
    return { cause: "السجل مرتبط بمستندات أو بيانات أخرى.", fix: "احذف أو عدّل المستندات المرتبطة أولًا، أو أوقف السجل بدلًا من حذفه." };
  if (is(["23502"], /null value in column/i))
    return { cause: "بيان مطلوب لم يُدخل.", fix: "راجع الحقول الإلزامية في الشاشة ثم احفظ مرة أخرى." };
  if (is(["22001"], /value too long/i))
    return { cause: "نص أطول من الحد المسموح به.", fix: "اختصر النص في الحقل ثم احفظ مرة أخرى." };
  if (is(["22003", "22P02"], /out of range|invalid input syntax/i))
    return { cause: "رقم أو قيمة خارج الحد المسموح أو بصيغة غير صحيحة.", fix: "راجع الأرقام والكميات المدخلة." };
  if (is(["40P01", "40001"], /deadlock|could not serialize/i))
    return { cause: "تعارض مع عملية أخرى تجري في الوقت نفسه.", fix: "أعد المحاولة؛ تنجح عادةً في المرة الثانية." };
  if (is(["42P01", "42703"], /relation .* does not exist|column .* does not exist/i))
    return { cause: "قاعدة البيانات لا تطابق إصدار البرنامج، وكأن تحديثًا لم يكتمل.", fix: "شغّل «فحص قاعدة البيانات وإصلاحها» من «الصيانة والإصلاح»، أو تواصل مع الدعم الفني." };
  return null;
}

/** What is copied for support: everything in plain text. */
export function reportText(r: ErrorReport) {
  return [
    `OneSoft ERP — ${r.title}`,
    `الرسالة: ${r.message}`,
    r.ref && `رقم المرجع: ${r.ref}`,
    r.code && `الكود: ${r.code}`,
    r.where && `المكان: ${r.where}`,
    (() => { const known = explain(r); return known && `السبب المحتمل: ${known.cause}\nالحل المقترح: ${known.fix}`; })(),
    `الوقت: ${r.at.toLocaleString("en-GB")}`,
    `الصفحة: ${location.pathname}`,
    `الإصدار: ${typeof __VITE_BUILD_DATE_ID__ === "string" ? __VITE_BUILD_DATE_ID__ : ""} ${typeof __VITE_BUILD_COMMIT__ === "string" ? __VITE_BUILD_COMMIT__ : ""}`.trim(),
    `المتصفح: ${navigator.userAgent}`,
    r.stack && `\nالتفاصيل الفنية:\n${r.stack}`,
  ].filter(Boolean).join("\n");
}

/** Noise a browser raises that is no fault of the program. */
const HARMLESS = [/ResizeObserver loop/i, /^Script error\.?$/i, /Load failed/i, /Failed to fetch dynamically imported module/i, /AbortError/i, /The user aborted a request/i];

/** Exceptions nobody caught, in the program itself. */
export function watchUncaughtErrors() {
  const report = (error: unknown, fallback: string) => {
    const e = error instanceof Error ? error : null;
    const message = e?.message || String(error ?? fallback);
    if (HARMLESS.some(pattern => pattern.test(message))) return;
    // Server errors reach the window through the requests' own handling.
    if (e && e.name === "TRPCClientError") return;
    reportError({ title: "حدث خطأ في البرنامج", message, where: "واجهة البرنامج", stack: e?.stack });
  };
  window.addEventListener("error", event => report(event.error ?? event.message, "خطأ غير معروف"));
  window.addEventListener("unhandledrejection", event => report(event.reason, "خطأ غير معروف"));
}
