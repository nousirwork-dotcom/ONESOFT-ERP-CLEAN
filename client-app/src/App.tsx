import { Toaster } from "@/core/ui/sonner";
import { FocusedEntityProvider } from "@/components/unified-toolbar/FocusedEntityRegistry";
import { useSmartCopy } from "@/shared/hooks/useSmartCopy";
import { useGlobalDesktopFields } from "@/shared/hooks/useGlobalDesktopFields";
import { useGlobalEnterNavigation } from "@/shared/hooks/useGlobalEnterNavigation";
import { TooltipProvider } from "@/core/ui/tooltip";
import NotFound from "@/shared/components/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "@/shared/components/ErrorBoundary";
import DashboardLayout from "@/shared/components/DashboardLayout";
import { ThemeProvider } from "@/core/contexts/ThemeContext";
import { TabManagerProvider, useTabManager } from "@/core/contexts/TabManagerContext";
import { UiPrefsProvider, useUiPrefs } from "@/core/contexts/UiPrefsContext";
import AppsHome from "@/shared/components/AppsHome";
import TrialBanner from "@/shared/components/TrialBanner";
import ApplicationExitGuard from "@/shared/components/ApplicationExitGuard";
import { LanguageProvider } from "@/core/contexts/LanguageContext";
import Dashboard from "@/modules/dashboard/pages/Dashboard";
import AppsPage from "@/modules/settings/pages/AppsPage";
import PosApp from "@/modules/pos/PosApp";
import Invoices from "@/modules/sales/pages/Invoices";
import PurchasesModule, {
  PurchaseSuppliersPage, PurchaseSupplierGroupsPage, PurchaseOrdersPage, PurchaseQuotesPage,
  PurchaseInvoicesPage, PurchaseReturnsPage, PurchaseRptSupplierPage, PurchaseRptItemPage,
} from "@/modules/purchases/pages/PurchasesModule";
import SalesModule, {
  SalesTransactionsTab,
  SalesInvoiceTab, SalesReturnTab, SalesCreditNoteTab, SalesDebitNoteTab, SalesQuotationTab,
  SalesOrderTab,
  SalesCustomersTab, SalesCustomerGroupsTab, SalesCustomerBalancesTab,
  SalesCustomerStatementTab, SalesCustomerReportsTab,
  SalesTotalsReportsTab, SalesInvoicesReportTab, SalesItemsReportsTab,
} from "@/modules/sales/pages/SalesModule";
import Users from "@/modules/settings/pages/Users";
import ManufacturingModule, { MfgNewOrderTab, MfgOrdersTab, MfgBomTab } from "@/modules/manufacturing/pages/ManufacturingModule";
import AccountingModule, {
  AccJournalTab, AccReceiptTab, AccPaymentTab, AccNewJournalTab, AccOpeningTab, AccClosingTab,
  AccAccountsTab, AccLedgerTab, AccCostCentersTab, AccAnalyticCodesTab, AccProductionCostTab, AccCostAllocationTab,
  AccTrialBalanceTab, AccIncomeTab, AccBalanceSheetTab, AccCashFlowTab,
} from "@/modules/accounting/pages/AccountingModule";
import HRModule, {
  HREmployeesTab, HRDepartmentsTab, HRPositionsTab, HRSettingsTab, HRAdvancesTab, HRAdvanceBalancesTab,
  HRLeavesTab, HRRewardsTab, HRPenaltiesTab, HRTerminationTab, HRPayrollTab, HRPayrollListTab,
  HREndOfServiceTab, HROpeningTab, HRBrowseTab, HRReportsTab, HRDocumentReportsTab,
} from "@/modules/hr/pages/HRModule";
import HelpServicesModule from "@/modules/helpservices/pages/HelpServicesModule";
import AssetsModule, {
  AssetsListTab, AssetsCategoriesTab, AssetsPropertiesTab, AssetsDisposalTab, AssetsDepreciationTab,
  AssetsDepreciationDocTab, AssetsOpeningTab, AssetsBrowseTab, AssetsReportsTab, AssetsDocumentReportsTab,
} from "@/modules/assets/pages/AssetsModule";
import InventoryModule, {
  InvProductsTab, InvUnitsTab, InvGroupsTab, InvCategoriesTab, InvAttributesTab, InvVariantsTab, InvCombosTab,
  InvPricingTab, InvFreeProductsTab, InvStoppedProductsTab, InvTransferTab, InvTransferApprovalsTab, InvReceiptTab, InvIssueTab, InvRevaluationTab,
  InvCountTab, InvStockReportsTab, InvVoucherReportsTab,
} from "@/modules/inventory/pages/InventoryModule";
import SettingsModule, {
  CfgCompanyTab, CfgCurrenciesTab, CfgTaxesTab, CfgFiscalTab,
  CfgUsersTab, CfgUserGroupsTab, CfgPermissionsTab,
  CfgWarehousesTab,
  CfgDocTypesTab, CfgDocBooksTab, CfgDocumentJournalsTab, CfgDocumentTemplatesTab, CfgStockRuleTab, CfgLanAccessTab, CfgAppsTab,
  CfgFieldDesignTab, CfgBackupTab, CfgAuditLogTab, CfgQrSettingsTab,
     
    CfgTestSetupTab, CfgTestEditTab, CfgFieldSpecsTab,
  
 
  CfgAiAssistantTab,
  CfgLogoStampTab, CfgSignaturesTab,
  CfgFieldDictionaryTab, CfgPaymentMethodsTab,
  CfgElectronicInvoicingCenterTab, CfgElectronicInvoicingQrTab, CfgElectronicInvoicingZatcaTab,
  CfgZatcaCenterTab,
  CfgSystemInfoTab,
  CfgServiceManagementTab,
  CfgUpdatesTab,
} from "@/modules/settings/pages/SettingsModule";
import { SupplierBalancesPage, SupplierStatementPage } from "@/modules/accounting/pages/PartyAccountsPage";
import { REPORT_CENTER_PAGES } from "@/shared/reportCenter/ReportCenter";
import PostingCenterPage, { PostingRulesPage } from "@/modules/accounting/pages/PostingCenterPage";
import ApprovalsPage from "@/modules/accounting/pages/ApprovalsPage";
import DiscountsPage from "@/modules/sales/pages/DiscountsPage";
import LoyaltyPage from "@/modules/sales/pages/LoyaltyPage";
import MessagingPage from "@/modules/settings/pages/MessagingPage";
import PortalPage from "@/modules/settings/pages/PortalPage";
import PrintLibraryPage from "@/modules/settings/pages/PrintLibraryPage";
import PrintCenterPage from "@/modules/settings/pages/PrintCenterPage";
import PrintAgent from "@/shared/components/PrintAgent";
import RemindersPage from "@/modules/settings/pages/RemindersPage";
import { AlertSettingsTab } from "@/modules/settings/pages/AlertSettingsPage";
import SyncLogPage, { SyncHandoverPage, SyncKeyPage, SyncSitesPage, SyncStatusPage } from "@/modules/settings/pages/SyncLogPage";
import PostingOperationsPage from "@/modules/accounting/pages/PostingOperationsPage";
import LoginPage from "@/core/auth/LoginPage";
import BrandingSettingsPage from "@/modules/settings/pages/BrandingSettingsPage";
import {
  HsRentalsPage, HsCustodyPage, HsCustomersPage, HsTasksPage,
  HsNotesPage, HsInternalCommPage,
} from "@/modules/helpservices/pages/HsPages";
import LinksServicesPage from "@/modules/helpservices/pages/LinksServicesPage";
import AIAssistantPage from "@/modules/helpservices/pages/AIAssistantPage";
import SupportRequestPage from "@/modules/helpservices/pages/SupportRequestPage";
import CustodyTrackingPage from "@/modules/helpservices/pages/CustodyTrackingPage";
import CustodyRecordPage from "@/modules/helpservices/pages/CustodyRecordPage";
import RealEstatePage from "@/modules/helpservices/pages/RealEstatePage";
import RePurchasesPage from "@/modules/helpservices/pages/RePurchasesPage";
import { ReDocumentsPage, ReTrialBalancePage } from "@/modules/helpservices/pages/ReSubPages";
import ReUnitsPage from "@/modules/helpservices/pages/ReUnitsPage";
import { TabPathContext } from "@/core/contexts/TabPathContext";
import { hiddenFieldsCss, mayOpen, closedApp, setMyRights } from "@/shared/lib/rights";
import ChangeMyPasswordDialog from "@/shared/components/ChangeMyPasswordDialog";
import LicenseActivationPage from "@/modules/license/pages/LicenseActivationPage";
import SuperAdminPage from "@/core/admin/SuperAdminPage";
import SourceCodeViewerPage from "@/core/dev/SourceCodeViewerPage";
import FirstRunWizard from "@/core/auth/FirstRunWizard";
import { BrandingProvider, BrandingErrorBoundary } from "@/core/contexts/BrandingContext";
import { createElement, lazy, Suspense, useEffect, useState } from "react";

import { trpc } from "@/shared/lib/trpc";
import { Settings } from "lucide-react";
import AppWindow from "@/shared/components/AppWindow";
import UpdateDialog from "@/shared/components/UpdateDialog";
import UpdateProgressBadge from "@/shared/components/UpdateProgressBadge";
import { useIsMandatoryBlocked } from "@/shared/lib/update-store";

// ─── Dev-only previews ────────────────────────────────────────────────────────
const _DevLicensePreview = import.meta.env.DEV
  ? lazy(() => import("@/modules/license/pages/LicensePreviewPage"))
  : null;
const _DevUpdatePreview = import.meta.env.DEV
  ? lazy(() => import("@/modules/update/pages/UpdatePreviewPage"))
  : null;

// ─── خريطة المسارات إلى المكونات ──────────────────────────────────────────
const PAGE_MAP: Record<string, React.ComponentType<any>> = {
  ...REPORT_CENTER_PAGES,
  "/":                     Dashboard,
  "/pos":                  PosApp,
  "/apps":                 AppsPage,
  "/invoices":             Invoices,
  "/inventory-module":     InventoryModule,
  "/purchases-module":     PurchasesModule,
  "/sales-module":         SalesModule,
  "/users":                Users,
  "/settings":             SettingsModule,
  "/manufacturing-module": ManufacturingModule,
  "/accounting-module":    AccountingModule,
  "/hr-module":            HRModule,
  "/assets-module":        AssetsModule,
  "/help-services-module": HelpServicesModule,
  // المساعدة والخدمات
  "/hs/rentals":       HsRentalsPage,
  "/hs/custody":          HsCustodyPage,
  "/hs/custody-tracking": CustodyTrackingPage,
  "/hs/customers":     HsCustomersPage,
  "/hs/tasks":         HsTasksPage,
  "/hs/gov-links":     LinksServicesPage,
  "/hs/notes":         HsNotesPage,
  "/hs/internal-comm": HsInternalCommPage,
  "/hs/ai-assistant":  AIAssistantPage,
  "/hs/support":       SupportRequestPage,
  // المطور العقاري
  "/hs/real-estate":   RealEstatePage,
  "/hs/re-purchases":  RePurchasesPage,
  "/hs/re-documents":  ReDocumentsPage,
  "/hs/re-trial-balance": ReTrialBalancePage,
  "/hs/re-units":      ReUnitsPage,
  "/purchases/suppliers":         PurchaseSuppliersPage,
  "/purchases/supplier-groups":  PurchaseSupplierGroupsPage,
  "/purchases/supplier-balances":  SupplierBalancesPage,
  "/purchases/supplier-statement": SupplierStatementPage,
  "/purchases/orders":           PurchaseOrdersPage,
  "/purchases/quotes":           PurchaseQuotesPage,
  "/purchases/invoices":     PurchaseInvoicesPage,
  "/purchases/returns":      PurchaseReturnsPage,
  "/purchases/rpt-supplier": PurchaseRptSupplierPage,
  "/purchases/rpt-item":     PurchaseRptItemPage,
  "/sales/transactions":      SalesTransactionsTab,
  "/sales/invoice":           SalesInvoiceTab,
  "/sales/return":            SalesReturnTab,
  "/sales/credit-note":       SalesCreditNoteTab,
  "/sales/debit-note":        SalesDebitNoteTab,
  "/sales/quotation":         SalesQuotationTab,
  "/sales/order":             SalesOrderTab,
  "/sales/pos":               PosApp,
  "/sales/customers":         SalesCustomersTab,
  "/sales/customer-groups":   SalesCustomerGroupsTab,
  "/sales/customer-balances": SalesCustomerBalancesTab,
  "/sales/customer-statement":SalesCustomerStatementTab,
  "/sales/customer-reports":  SalesCustomerReportsTab,
  "/sales/totals-reports":    SalesTotalsReportsTab,
  "/sales/invoices-report":   SalesInvoicesReportTab,
  "/sales/items-reports":     SalesItemsReportsTab,
  // Manufacturing
  "/mfg/new-order":           MfgNewOrderTab,
  "/mfg/orders":              MfgOrdersTab,
  "/mfg/bom":                 MfgBomTab,
  // Screens that were only promised: a tab left open on one opens the orders, or the cards.
  "/mfg/new-bom":             MfgBomTab,
  "/mfg/tracking":            MfgOrdersTab,
  "/mfg/cost":                AccProductionCostTab,
  "/mfg/cost-reports":        AccProductionCostTab,
  "/mfg/stages":              MfgOrdersTab,
  "/mfg/workcenters":         MfgOrdersTab,
  "/mfg/production-report":   MfgOrdersTab,
  "/mfg/efficiency":          MfgOrdersTab,
  "/mfg/waste":               MfgOrdersTab,
  // Accounting
  "/accounting/journal":          AccJournalTab,
  "/accounting/receipt":          AccReceiptTab,
  "/accounting/payment":          AccPaymentTab,
  "/accounting/new-journal":      AccNewJournalTab,
  "/accounting/opening":          AccOpeningTab,
  "/accounting/closing":          AccClosingTab,
  "/accounting/accounts":         AccAccountsTab,
  "/accounting/ledger":           AccLedgerTab,
  "/accounting/cost-centers":     AccCostCentersTab,
  "/accounting/cost-allocation":  AccCostAllocationTab,
  "/accounting/analytic-codes":   AccAnalyticCodesTab,
  "/accounting/production-cost":  AccProductionCostTab,
  "/accounting/trial-balance":    AccTrialBalanceTab,
  "/accounting/income-statement": AccIncomeTab,
  "/accounting/balance-sheet":    AccBalanceSheetTab,
  "/accounting/cash-flow":        AccCashFlowTab,
  // HR
  "/hr/employees":          HREmployeesTab,
  "/hr/departments":        HRDepartmentsTab,
  "/hr/positions":          HRPositionsTab,
  "/hr/settings":           HRSettingsTab,
  "/hr/advances":           HRAdvancesTab,
  "/hr/advance-balances":   HRAdvanceBalancesTab,
  "/hr/leaves":             HRLeavesTab,
  "/hr/rewards":            HRRewardsTab,
  "/hr/penalties":          HRPenaltiesTab,
  "/hr/termination":        HRTerminationTab,
  "/hr/payroll":            HRPayrollTab,
  "/hr/payroll-list":       HRPayrollListTab,
  "/hr/eos":                HREndOfServiceTab,
  "/hr/opening":            HROpeningTab,
  "/hr/browse":             HRBrowseTab,
  "/hr/reports":            HRReportsTab,
  "/hr/document-reports":   HRDocumentReportsTab,
  // Addresses of the earlier screens, kept for tabs that were left open.
  "/hr/add-employee":       HREmployeesTab,
  "/hr/attendance":         HREmployeesTab,
  "/hr/attendance-report":  HRReportsTab,
  "/hr/schedule":           HREmployeesTab,
  "/hr/leave-request":      HRLeavesTab,
  "/hr/leave-balance":      HRReportsTab,
  "/hr/headcount":          HRReportsTab,
  "/hr/payroll-report":     HRReportsTab,
  "/hr/attendance-summary": HRReportsTab,
  // Assets
  "/assets/list":                 AssetsListTab,
  "/assets/categories":           AssetsCategoriesTab,
  "/assets/properties":           AssetsPropertiesTab,
  "/assets/disposal":             AssetsDisposalTab,
  "/assets/depreciation":         AssetsDepreciationTab,
  "/assets/depreciation-doc":     AssetsDepreciationDocTab,
  "/assets/opening":              AssetsOpeningTab,
  "/assets/browse":               AssetsBrowseTab,
  "/assets/reports":              AssetsReportsTab,
  "/assets/document-reports":     AssetsDocumentReportsTab,
  // Addresses of the earlier screens, kept for tabs that were left open.
  "/assets/add":                  AssetsListTab,
  "/assets/depreciation-schedule":AssetsReportsTab,
  "/assets/transfer":             AssetsListTab,
  "/assets/transfer-list":        AssetsListTab,
  "/assets/disposal-list":        AssetsDisposalTab,
  "/assets/summary":              AssetsReportsTab,
  "/assets/depreciation-report":  AssetsReportsTab,
  "/assets/movement":             AssetsReportsTab,
  // Inventory
  "/inv/products":        InvProductsTab,
  "/inv/units":           InvUnitsTab,
  "/inv/groups":          InvGroupsTab,
  "/inv/categories":      InvCategoriesTab,
  "/inv/pricing":         InvPricingTab,
  "/inv/free-products":   InvFreeProductsTab,
  "/inv/stopped-products": InvStoppedProductsTab,
  "/inv/attributes":      InvAttributesTab,
  "/inv/variants":        InvVariantsTab,
  "/inv/combos":          InvCombosTab,
  "/inv/transfer":        InvTransferTab,
  "/inv/transfer-approvals": InvTransferApprovalsTab,
  "/inv/receipt":         InvReceiptTab,
  "/inv/issue":           InvIssueTab,
  "/inv/revaluation":     InvRevaluationTab,
  "/inv/count":           InvCountTab,
  "/inv/stock-reports":   InvStockReportsTab,
  "/inv/voucher-reports": InvVoucherReportsTab,
  // Settings/Config
  "/cfg/company":           CfgCompanyTab,
  "/cfg/currencies":        CfgCurrenciesTab,
  "/cfg/taxes":             CfgTaxesTab,
  "/cfg/fiscal":            CfgFiscalTab,
  "/cfg/field-dictionary":  CfgFieldDictionaryTab,
  "/cfg/payment-methods":   CfgPaymentMethodsTab,
  "/cfg/users":             CfgUsersTab,
  "/cfg/user-groups":       CfgUserGroupsTab,
  "/cfg/permissions":       CfgPermissionsTab,
  "/cfg/discounts":         DiscountsPage,
  "/cfg/alerts":            AlertSettingsTab,
  "/cfg/warehouses":          CfgWarehousesTab,
  "/cfg/doc-types":           CfgDocTypesTab,
  "/cfg/doc-books":           CfgDocBooksTab,
  "/cfg/document-journals":   CfgDocumentJournalsTab,
  "/cfg/posting-settings":    PostingRulesPage,
  "/cfg/sync":                SyncSitesPage,
  "/cfg/sync-key":            SyncKeyPage,
  "/cfg/sync-handover":       SyncHandoverPage,
  "/cfg/sync-status":         SyncStatusPage,
  "/cfg/sync-log":            SyncLogPage,
  "/accounting/posting-center": PostingCenterPage,
  "/accounting/approvals": ApprovalsPage,
  "/accounting/posting-ops":  PostingOperationsPage,

  "/cfg/document-templates":  CfgDocumentTemplatesTab,
  "/cfg/stock-rule":          CfgStockRuleTab,
  "/cfg/lan-access":          CfgLanAccessTab,
  "/cfg/apps":                CfgAppsTab,
  "/cfg/qr-settings":       CfgQrSettingsTab,
  "/cfg/e-invoicing-center": CfgElectronicInvoicingCenterTab,
  "/cfg/e-invoicing-center/qr": CfgElectronicInvoicingQrTab,
  "/cfg/e-invoicing-center/zatca": CfgElectronicInvoicingZatcaTab,
  "/cfg/field-design":      CfgFieldDesignTab,
  "/cfg/backup":            CfgBackupTab,
  "/cfg/audit-log":         CfgAuditLogTab,
  "/cfg/test-setup":        CfgTestSetupTab,
  "/cfg/test-edit":         CfgTestEditTab,
  "/cfg/field-specs":       CfgFieldSpecsTab,
  "/cfg/loyalty":           LoyaltyPage,
  "/cfg/messaging":         MessagingPage,
  "/cfg/portal":            PortalPage,
  "/cfg/print-library":     PrintLibraryPage,
  "/cfg/print-center":      PrintCenterPage,
  "/cfg/reminders":         RemindersPage,
  "/cfg/ai-assistant":           CfgAiAssistantTab,
  "/cfg/logo-stamp":             CfgLogoStampTab,
  "/cfg/signatures":             CfgSignaturesTab,
  "/cfg/zatca-center":           CfgZatcaCenterTab,
  "/cfg/system-info":            CfgSystemInfoTab,
  "/cfg/service-management":     CfgServiceManagementTab,
  "/cfg/updates":                CfgUpdatesTab,
  // A developer's tool, not in a customer's program.
  ...(import.meta.env.DEV ? { "/dev/source-code": SourceCodeViewerPage } : {}),
  "/cfg/branding":               BrandingSettingsPage,
  "/cfg/license":                LicenseActivationPage,
};

// مسارات ZATCA الكلاسيكية تبقى معرّفة للتوافق مع التبويبات القديمة،
// لكن لا يجوز أن تفتح واجهة الكلاسيك بعد توحيد المركز.
const LEGACY_QR_PATH = "/cfg/qr-settings";
const LEGACY_ZATCA_PATHS = new Set([
  "/cfg/zatca",
  "/cfg/zatca-mon",
  "/cfg/zatca-inv",
  "/cfg/zatca-log",
  "/cfg/zatca-center",
]);
const ELECTRONIC_INVOICING_CENTER_PATH = "/cfg/e-invoicing-center";
const ELECTRONIC_INVOICING_QR_PATH = `${ELECTRONIC_INVOICING_CENTER_PATH}/qr`;
const ELECTRONIC_INVOICING_ZATCA_PATH = `${ELECTRONIC_INVOICING_CENTER_PATH}/zatca`;

// ─── مسارات لا تعرض شريط الأدوات الموحد ──────────────────────────────────
// صفحات التنقل والأقسام الرئيسية فقط — أي مسار آخر يرث showToolbar=true
const NO_TOOLBAR_PATHS = new Set<string>([
  "/",                    // الشاشة الرئيسية
  "/sales-module",        // قسم المبيعات
  "/purchases-module",    // قسم المشتريات
  "/inventory-module",    // قسم المخزون
  "/accounting-module",   // قسم المحاسبة
  "/hr-module",           // قسم الموارد البشرية
  "/assets-module",       // قسم الأصول
  "/manufacturing-module",// قسم التصنيع
  "/help-services-module",// قسم المساعدة والخدمات
  "/pos",
  "/sales/pos",
  "/apps",

  // ─── تقارير المبيعات ───────────────────────────────────────────────
  "/sales/items-reports",
  "/sales/invoices-report",
  "/sales/totals-reports",

  // ─── تقارير المخزون ─────────────────────────────────────────────────
  "/inv/stock-reports",
  "/inv/voucher-reports",

  // ─── تقارير الأصول ──────────────────────────────────────────────────
  "/assets/reports",
  "/assets/document-reports",

  // ─── أدوات تطوير ────────────────────────────────────────────────────
  "/dev/source-code",

  // ─── مركز التقارير ─────────────────────────────────────────────────
  ...Object.keys(REPORT_CENTER_PAGES),
]);

// ─── Auth Guard ───────────────────────────────────────────────────────────
// license_not_found ليس ضمن القائمة — جهاز بلا ملف ترخيص لكنه في فترة تجربة
// صالحة يجب ألا يُجبَر على شاشة التفعيل. التفعيل يظهر فقط عند انتهاء فعلي.
const LICENSE_BLOCKING_ERRORS = new Set([
  "expired",
  "trial_expired",           // فترة التجربة انتهت — يُوجَّه إلى /cfg/license
  "invalid_signature",
  "unknown_algorithm",
  "unknown_kid",
  "date_manipulation_suspected",
  "invalid_json",
  "read_error",
]);
// ملاحظة: trial_active و license_not_found ليسا في القائمة — يُسمح بالوصول الكامل

// ─── مفتاح علامة الجلسة ───────────────────────────────────────────────────────
// sessionStorage يُصفَّر تلقائياً عند إغلاق البرنامج (Electron) أو التبويب.
// لا يُصفَّر عند إعادة التحميل (F5) في نفس الجلسة — الجلسة تستمر.
const LAUNCH_STAMP_KEY = 'onesoft_login_launch';

// ── Electron Launch ID ────────────────────────────────────────────────────────
// في Electron: يُولَّد UUID جديد في main.js عند كل تشغيل ويُمرَّر عبر preload.
// القراءة متزامنة (صُفِّرت في preload عبر ipcRenderer.sendSync).
// في المتصفح العادي: لا يوجد electronAPI — نعود لقيمة null ونستخدم 'active'.
const ELECTRON_LAUNCH_ID: string | null = (() => {
  try {
    const api = (window as any).erpAPI;
    if (typeof api?.getLaunchId === 'function') return api.getLaunchId() as string;
  } catch { /* browser or preload not loaded */ }
  return null;
})();

/** هل علامة الجلسة في sessionStorage صالحة للتشغيل الحالي؟ */
function hasValidLaunchStamp(): boolean {
  const stored = sessionStorage.getItem(LAUNCH_STAMP_KEY);
  if (ELECTRON_LAUNCH_ID) {
    // Electron: يجب أن تطابق قيمة مُعيَّنة بعد آخر دخول ناجح في هذا التشغيل
    return stored === ELECTRON_LAUNCH_ID;
  }
  // Browser: نكتفي بالتحقق أن القيمة 'active' (تُمسح عند إغلاق التبويب)
  return stored === 'active';
}

function AuthGuard({ children }: { children: React.ReactNode }) {
  const [location, navigate] = useLocation();

  // ── Launch Guard ──────────────────────────────────────────────────────────────
  // تُقرأ من sessionStorage مرة واحدة عند كل render — قيمة متزامنة (sync).
  const hasLaunchStamp = hasValidLaunchStamp();

  // لا نستعلم الخادم أصلاً إذا لم يوجد stamp — لا حاجة لأي round-trip
  const meQuery   = trpc.auth.me.useQuery(undefined, { retry: false, enabled: hasLaunchStamp });
  setMyRights(meQuery.data?.rights); // before the screens below ask
  const firstRunQ = trpc.setup.isFirstRun.useQuery(undefined, { retry: false, enabled: !!meQuery.data });
  const licenseQ  = trpc.license.getStatus.useQuery(undefined, {
    retry:              false,
    enabled:            !!meQuery.data,
    staleTime:          60_000,
    refetchOnWindowFocus: false,
  });
  const [wizardDone, setWizardDone] = useState(false);

  // إعادة توجيه فورية إذا لا توجد علامة جلسة (تشغيل جديد / بعد خروج)
  useEffect(() => {
    if (!hasLaunchStamp) navigate('/login');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasLaunchStamp]);

  // التحقق من الجلسة النشطة (يعمل فقط عند وجود stamp)
  useEffect(() => {
    if (!hasLaunchStamp) return;
    if (meQuery.isLoading) return;
    if (!meQuery.data) {
      if (location !== "/login") navigate("/login");
    } else {
      if (location === "/login") navigate("/");
    }
  }, [hasLaunchStamp, meQuery.data, meQuery.isLoading, location]);

  // توجيه تلقائي عند انتهاء صلاحية الترخيص أو تلفه
  // لا يُوجَّه في حالة license_not_found (وضع التطوير — لا قيود)
  useEffect(() => {
    if (!meQuery.data) return;
    if (licenseQ.isLoading || licenseQ.data === undefined) return;
    const err = licenseQ.data?.error as string | null | undefined;
    if (err && LICENSE_BLOCKING_ERRORS.has(err) && location !== "/cfg/license") {
      navigate("/cfg/license");
    }
  }, [licenseQ.data, licenseQ.isLoading, meQuery.data, location]);

  // شاشة تحميل حتى اكتمال التحقق — تمنع أي flash للوحة التحكم
  if (!hasLaunchStamp || meQuery.isLoading) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-slate-400 text-sm">جاري التحقق من الجلسة...</p>
        </div>
      </div>
    );
  }

  const showFirstRun = !!meQuery.data && firstRunQ.data?.firstRun === true && !wizardDone;

  return (
    <>
      {showFirstRun && (
        <FirstRunWizard onComplete={() => { setWizardDone(true); firstRunQ.refetch(); }} />
      )}
      <style>{hiddenFieldsCss()}</style>
      {meQuery.data && <PrintAgent />}
      {meQuery.data?.mustChangePassword && <ChangeMyPasswordDialog open required onClose={() => { void meQuery.refetch(); }} />}
      {children}
    </>
  );
}

function NoAccess() {
  return <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground" dir="rtl">
    <p className="text-base font-semibold">ليس لديك صلاحية لفتح هذه الشاشة</p>
    <p className="text-sm">اطلبها من مدير النظام.</p>
  </div>;
}

// ─── نوافذ عائمة Windows-style ───────────────────────────────────────────
function TabContent() {
  const { tabs, dashboardVisible } = useTabManager();
  const { layoutMode } = useUiPrefs();
  const showDashboard = dashboardVisible || tabs.length === 0;
  // The home page, once shown, stays built and is only hidden behind the screens: going back to it is instant.
  const [homeBuilt, setHomeBuilt] = useState(showDashboard);
  useEffect(() => { if (showDashboard) setHomeBuilt(true); }, [showDashboard]);

  return (
    <>
      {(showDashboard || homeBuilt) && (
        <div className="absolute inset-0 overflow-auto" dir="rtl" hidden={!showDashboard}>
          {/* تنبيه النسخة التجريبية — يظهر مرة واحدة أعلى الشاشة الرئيسية فقط،
              ويختفي تلقائياً عند فتح أي شاشة أخرى لأن هذه الطبقة تُخفى */}
          <TrialBanner />
          {layoutMode === "apps" ? <AppsHome /> : <Dashboard />}
        </div>
      )}
      {tabs.map(tab => {
        const isLegacyQrTab = tab.path === LEGACY_QR_PATH;
        const isLegacyZatcaTab = LEGACY_ZATCA_PATHS.has(tab.path);
        const effectivePath = isLegacyQrTab
          ? ELECTRONIC_INVOICING_QR_PATH
          : isLegacyZatcaTab
            ? ELECTRONIC_INVOICING_ZATCA_PATH
            : tab.path;
        const isLegacyElectronicInvoicingTab = isLegacyQrTab || isLegacyZatcaTab;
        const effectiveTab = isLegacyElectronicInvoicingTab
          ? {
              ...tab,
              path: effectivePath,
              label: "مركز الفوترة الإلكترونية",
            }
          : tab;
        const Component = PAGE_MAP[effectivePath]
          ?? (tab.path.startsWith("/hs/custody-record/") ? CustodyRecordPage : null);
        const showToolbar = !NO_TOOLBAR_PATHS.has(effectivePath);
        return (
          <AppWindow key={tab.id} tab={effectiveTab} showToolbar={showToolbar}>
            <div style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column" }} dir="rtl">
              <TabPathContext.Provider value={effectivePath}>
                {closedApp(effectivePath) ? <div className="p-16 text-center"><p className="text-lg font-semibold">تطبيق «{closedApp(effectivePath)!.name}» غير مفعّل</p><p className="mt-2 text-muted-foreground">يفعّله مدير النظام من الإعدادات العامة ← التطبيقات.</p></div> : !mayOpen(effectivePath) ? <NoAccess /> : Component ? <Component /> : <NotFound />}
              </TabPathContext.Provider>
            </div>
          </AppWindow>
        );
      })}
    </>
  );
}

// ─── مسارات التطبيق ───────────────────────────────────────────────────────
function AppRoutes() {
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false });
  const user = meQuery.data;

  return (
    <Switch>
      {user?.role === 'superadmin' && (
        <Route path="/superadmin" component={SuperAdminPage} />
      )}
      <Route>
        <UiPrefsProvider>
          <DashboardLayout>
            <TabContent />
          </DashboardLayout>
        </UiPrefsProvider>
      </Route>
    </Switch>
  );
}

// ─── App Root ─────────────────────────────────────────────────────────────
function App() {
  useSmartCopy();
  useGlobalDesktopFields();
  useGlobalEnterNavigation();
  const mandatoryUpdateActive = useIsMandatoryBlocked();

  return (
    <ErrorBoundary>
      <LanguageProvider>
        <BrandingErrorBoundary>
        <BrandingProvider>
        <ThemeProvider defaultTheme="light">
          <TooltipProvider>
            <Toaster position="top-center" richColors />

            {/*
              نافذة التحديث التلقائي — دائماً مُركَّبة لاستقبال أحداث IPC.
              في حالة التحديث الإجباري تحجب الشاشة بالكامل وتمنع أي تفاعل.
            */}
            <UpdateDialog />
            <UpdateProgressBadge />

            {/*
              حجب جميع المسارات عند وجود تحديث إجباري:
              لا login — لا dashboard — لا أي صفحة أخرى.
              يُرفع الحجب تلقائياً بعد إعادة التشغيل مع الإصدار الجديد.
            */}
            <TabManagerProvider>
             <FocusedEntityProvider>
              <ApplicationExitGuard />
              {!mandatoryUpdateActive && (
                <Switch>
                <Route path="/login" component={LoginPage} />
                {/* صفحة التفعيل عامة — لا تحتاج تسجيل دخول (جهاز جديد بدون ترخيص) */}
                <Route path="/cfg/license" component={LicenseActivationPage} />
                {import.meta.env.DEV && _DevLicensePreview && (
                  <Route path="/dev/license-preview">
                    {() => (
                      <Suspense fallback={null}>
                        {_DevLicensePreview && createElement(_DevLicensePreview)}
                      </Suspense>
                    )}
                  </Route>
                )}
                {import.meta.env.DEV && _DevUpdatePreview && (
                  <Route path="/dev/update-preview">
                    {() => (
                      <Suspense fallback={null}>
                        {_DevUpdatePreview && createElement(_DevUpdatePreview)}
                      </Suspense>
                    )}
                  </Route>
                )}
                <Route>
                  <AuthGuard>
                    <AppRoutes />
                  </AuthGuard>
                </Route>
                </Switch>
              )}
             </FocusedEntityProvider>
            </TabManagerProvider>
          </TooltipProvider>
        </ThemeProvider>
        </BrandingProvider>
        </BrandingErrorBoundary>
      </LanguageProvider>
    </ErrorBoundary>
  );
}

export default App;
