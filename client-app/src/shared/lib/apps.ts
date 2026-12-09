/**
 * The program's apps: what a license may hold, and what a company shows of it.
 * The menus, the screens and the server all ask here.
 */

export const APP_GROUPS = { core: "الأساسية", extra: "الإضافية", special: "المتخصصة" };
export type AppInfo = {
  /** Also its name in the license's list of modules. */ id: string;
  name: string; help: string; group: keyof typeof APP_GROUPS;
  /** Its screens, by how their paths begin. */ paths: string[];
  /** Server routers that are only its own: closed, nothing is saved through them. */ routers: string[];
  /** Cannot work without these. */ needs?: string[];
  /** In every license. */ free?: boolean;
  /** Not made yet: it can only be asked for. */ soon?: boolean;
};
export const APPS: AppInfo[] = [
  { id: "sales", name: "المبيعات", help: "الفواتير والمردودات وعروض الأسعار والعملاء", group: "core", paths: ["/sales-module", "/sales/", "/invoices"], routers: ["sales", "salesInvoices"] },
  { id: "purchases", name: "المشتريات", help: "فواتير المشتريات والأوامر والموردون", group: "core", paths: ["/purchases-module", "/purchases/"], routers: ["purchases"] },
  { id: "inventory", name: "المخزون", help: "الأصناف والسندات المخزنية والجرد", group: "core", paths: ["/inventory-module", "/inv/"], routers: ["stockVouchers", "inventoryCount"] },
  { id: "accounting", name: "الحسابات", help: "القيود والسندات والقوائم المالية", group: "core", paths: ["/accounting-module", "/accounting/"], routers: ["journal", "receiptVouchers", "paymentVouchers", "vouchers"] },
  { id: "pos", name: "نقطة البيع", help: "الكاشير والطاولات والمطبخ", group: "extra", paths: ["/pos", "/sales/pos"], routers: ["pos"], needs: ["sales"] },
  { id: "manufacturing", name: "التصنيع", help: "أوامر الإنتاج والتكلفة", group: "extra", paths: ["/manufacturing-module", "/mfg/"], routers: [] },
  { id: "hr", name: "الموارد البشرية", help: "الموظفون والحضور والرواتب", group: "extra", paths: ["/hr-module", "/hr/"], routers: ["hr"] },
  { id: "assets", name: "الأصول الثابتة", help: "الأصول والإهلاك", group: "extra", paths: ["/assets-module", "/assets/"], routers: ["fixedAssets"] },
  { id: "help_services", name: "المساعدة والخدمات", help: "المهام والعهد والملاحظات والعقار والدعم الفني", group: "extra", paths: ["/help-services-module", "/hs/"], routers: [], free: true },
  { id: "tailoring", name: "الخياطة", help: "المقاسات وأوامر التفصيل ومراحل العمل والعربون", group: "special", paths: ["/tailoring"], routers: ["tailoring"], needs: ["sales"], soon: true },
  { id: "law", name: "المحاماة", help: "القضايا والجلسات والمستندات وعقود الأتعاب", group: "special", paths: ["/law"], routers: ["law"], needs: ["sales"], soon: true },
];
/** In a license's modules: the license opens only what it lists. Licenses without it keep everything that was there before it. */
export const LISTED_ONLY = "apps_only";

/** What a license opens; null is no license, as in a trial. */
export const isLicensed = (app: AppInfo, modules: string[] | null) => !app.soon && (app.free || !modules || modules.includes(app.id) || (app.group !== "special" && !modules.includes(LISTED_ONLY)));
/** Apps that are closed: not in the license, hidden by the company, or without one they need. */
export function closedApps(modules: string[] | null, hidden: string[]): string[] {
  const closed = new Set(APPS.filter(app => !isLicensed(app, modules) || hidden.includes(app.id)).map(app => app.id));
  for (let more = true; more;) { more = false; for (const app of APPS) if (!closed.has(app.id) && app.needs?.some(id => closed.has(id))) { closed.add(app.id); more = true; } }
  return [...closed];
}
/** The longest beginning wins: the till's old path is under sales. */
export const appOfPath = (path: string) => APPS.flatMap(app => app.paths.filter(start => (start.endsWith("/") ? path.startsWith(start) : path === start || path.startsWith(`${start}/`))).map(start => ({ app, size: start.length }))).sort((a, b) => b.size - a.size)[0]?.app;
export const appOfRouter = (router: string) => APPS.find(app => app.routers.includes(router));
