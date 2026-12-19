import { appOfPath } from "./apps";
/**
 * What the signed-in user may open and do, for hiding menus and disabling
 * buttons. The server refuses the same things (server-app/src/lib/permissions.ts),
 * so a path missing here only means a button that ends in a refusal.
 */
export type Right = "view" | "add" | "edit" | "delete" | "print" | "post" | "unpost" | "review";
export type MyRights = { isAdmin: boolean; screens: Record<string, Right[] | undefined>; actions: string[]; hidden: string[]; closedApps: string[] };

let mine: MyRights | null = null;
/** Set by AuthGuard before any screen renders. */
export const setMyRights = (rights: MyRights | null | undefined) => { mine = rights ?? null; };

/** A part of a screen hidden from this user. Mark it with data-f, and this hides it. */
export const hides = (field: string) => !!mine && !mine.isAdmin && mine.hidden.includes(field);
export const hiddenFieldsCss = () => !mine || mine.isAdmin || !mine.hidden.length ? "" : `${mine.hidden.map(field => `[data-f="${field}"]`).join(",")}{display:none!important}`;
/** The same field under the names invoices give it. */
export const invoiceField = (label: string) => ({
  "بناءً على": "inv_based_on", "العملة": "inv_currency", "سعر الصرف": "inv_currency", "تاريخ الاستحقاق": "inv_due", "تاريخ الدفع": "inv_due",
  "البائع / المندوب": "inv_seller", "البائع": "inv_seller", "ملاحظة": "inv_note", "ملحوظة": "inv_note",
} as Record<string, string>)[label];

const ADMIN = "admin";
const PATHS: Array<[prefix: string, screens: string[]]> = [
  // The report center (reportCenter.run checks the same rights).
  ["/sales/rc/customer-trial-balance", ["reports", "customers"]], ["/sales/rc/customer-statement", ["reports", "customers"]], ["/sales/rc/customer-collection", ["reports", "customers"]],
  ["/sales/rc/message-log", ["messaging", "stock_reports"]], ["/sales/rc/", ["stock_reports", "reports"]],
  ["/purchases/rc/supplier-", ["reports", "suppliers"]], ["/purchases/rc/", ["stock_reports", "reports"]], ["/inv/rc/", ["stock_reports", "reports"]], ["/accounting/rc/", ["reports"]],
  ["/sales/invoice", ["sales_invoice"]], ["/sales/pos", ["sales_invoice"]], ["/pos", ["sales_invoice"]], ["/sales/return", ["sales_return"]],
  ["/sales/credit-note", ["sales_note"]], ["/sales/debit-note", ["sales_note"]], ["/sales/order", ["sales_order"]], ["/sales/quotation", ["sales_quote"]],
  ["/sales/customer-statement", ["reports", "customers"]], ["/sales/customer-balances", ["reports", "customers"]], ["/sales/customer-reports", ["stock_reports"]],
  ["/sales/customer", ["customers"]], ["/sales/invoices-report", ["stock_reports"]], ["/sales/items-reports", ["stock_reports"]], ["/sales/totals-reports", ["stock_reports"]],
  ["/sales/", ["sales_invoice", "stock_reports"]],
  ["/purchases/invoices", ["purchase_invoice"]], ["/purchases/returns", ["purchase_return"]], ["/purchases/orders", ["purchase_order"]], ["/purchases/quotes", ["purchase_order"]], ["/purchases/rpt", ["stock_reports"]],
  ["/purchases/supplier-statement", ["reports", "suppliers"]], ["/purchases/supplier-balances", ["reports", "suppliers"]], ["/purchases/supplier", ["suppliers"]],
  ["/inv/receipt", ["stock_receipt"]], ["/inv/issue", ["stock_issue"]],
  // Receiving transfers: whoever may decide one, or sent one; the server shows each only their own.
  ["/inv/transfer-approvals", []], ["/inv/transfer", ["stock_transfer"]], ["/inv/revaluation", ["stock_revaluation"]], ["/inv/count", ["inventory_count"]],
  ["/inv/stock-reports", ["stock_reports"]], ["/inv/voucher-reports", ["stock_reports"]], ["/inv/", ["products"]],
  ["/accounting/receipt", ["receipt_voucher"]], ["/accounting/payment", ["payment_voucher"]], ["/accounting/accounts", ["accounts"]], ["/accounting/cost-", ["accounts"]],
  ["/accounting/journal", ["journal_entry"]], ["/accounting/new-journal", ["journal_entry"]], ["/accounting/opening", ["journal_entry"]], ["/accounting/posting-center", ["posting_center"]], ["/accounting/approvals", []],
  ["/accounting/", ["reports"]],
  ["/hr/", ["hr"]], ["/assets/", ["assets"]], ["/mfg/", ["manufacturing"]],
  ["/cfg/users", [ADMIN]], ["/cfg/user-groups", [ADMIN]], ["/cfg/permissions", [ADMIN]], ["/cfg/fiscal", [ADMIN]], ["/cfg/backup", [ADMIN]], ["/cfg/sync", [ADMIN]], ["/cfg/sync-key", [ADMIN]], ["/cfg/sync-handover", [ADMIN]], ["/cfg/sync-status", [ADMIN]], ["/cfg/sync-log", [ADMIN]], ["/cfg/lan-access", [ADMIN]], ["/cfg/updates", [ADMIN]],
  ["/cfg/discounts", ["discounts"]], ["/cfg/loyalty", ["loyalty"]], ["/cfg/messaging", ["messaging"]], ["/cfg/reminders", []], ["/cfg/branding", ["branding", "settings"]], ["/cfg/license", []], ["/cfg/warehouses", ["warehouses"]], ["/cfg/", ["settings"]], ["/settings", ["settings", "warehouses", "discounts", "loyalty", "messaging", "branding"]],
  ["/apps", [ADMIN]], ["/cfg/apps", [ADMIN]], ["/sales-module", ["sales_invoice", "sales_return", "sales_note", "sales_order", "sales_quote", "customers"]],
  ["/purchases-module", ["purchase_invoice", "purchase_return", "purchase_order", "suppliers"]],
  ["/inventory-module", ["products", "stock_receipt", "stock_issue", "stock_transfer", "stock_revaluation", "inventory_count", "stock_reports"]],
  ["/accounting-module", ["journal_entry", "receipt_voucher", "payment_voucher", "accounts", "posting_center", "reports"]],
  ["/hr-module", ["hr"]], ["/assets-module", ["assets"]], ["/manufacturing-module", ["manufacturing"]],
];
const screensOf = (path: string) => PATHS.find(([prefix]) => path.startsWith(prefix))?.[1] ?? [];

/** The app a path belongs to, when it is closed here. */
export const closedApp = (path: string) => { const app = mine?.closedApps.length ? appOfPath(path) : undefined; return app && mine!.closedApps.includes(app.id) ? app : undefined; };

export function mayDo(path: string, ...rights: Right[]): boolean {
  // A closed app is closed to the administrator too.
  if (closedApp(path)) return false;
  if (!mine || mine.isAdmin) return true;
  const screens = screensOf(path);
  if (!screens.length) return true;
  return screens.some(screen => screen !== ADMIN && rights.some(right => mine!.screens[screen]?.includes(right)));
}
export const mayOpen = (path?: string) => !path || mayDo(path, "view");

/** A module's menu without the screens the user cannot open. */
export function openSections<T extends { path?: string; children?: Array<{ path?: string }> }>(sections: T[]): T[] {
  return sections
    .map(section => section.children ? { ...section, children: section.children.filter(child => mayOpen(child.path)
      // Open to all when the license asks for it, but listed only for who runs the settings.
      && (child.path !== "/cfg/license" || mayOpen("/cfg/company"))) } : section)
    .filter(section => section.children ? section.children.length > 0 : mayOpen(section.path));
}
