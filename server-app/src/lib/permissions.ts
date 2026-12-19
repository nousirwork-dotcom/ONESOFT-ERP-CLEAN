import { sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { readProductNotes } from '../../../client-app/src/shared/lib/productExtras.js';
import { db } from '../db.js';

/**
 * Who may do what. Every call of a signed-in user passes `assertAllowed`
 * (trpc.ts), so a screen that forgets to hide a button is still refused here.
 * A change (mutation) that has no rule below is for administrators only.
 */

/** `review`: on a branch server, editing or deleting a document another user added (before it is handed over). */
export const RIGHTS = ['view', 'add', 'edit', 'delete', 'print', 'post', 'unpost', 'review'] as const;
export type Right = typeof RIGHTS[number];
const RIGHT_LABELS: Record<Right, string> = { view: 'عرض', add: 'إضافة', edit: 'تعديل', delete: 'حذف', print: 'طباعة', post: 'اعتماد وترحيل', unpost: 'فك ترحيل', review: 'مراجعة في الفرع' };

const plain: Right[] = ['view', 'add', 'edit', 'delete', 'print'];
const document: Right[] = [...RIGHTS];
const order = plain;

export const SCREENS = {
  sales_invoice: ['المبيعات', 'فاتورة المبيعات ونقطة البيع', document], sales_return: ['المبيعات', 'مردود المبيعات', document],
  sales_note: ['المبيعات', 'الإشعارات الدائنة والمدينة', document], sales_order: ['المبيعات', 'أوامر البيع', order],
  sales_quote: ['المبيعات', 'عروض الأسعار', order], customers: ['المبيعات', 'العملاء', plain],
  purchase_invoice: ['المشتريات', 'فاتورة المشتريات', document], purchase_return: ['المشتريات', 'مردود المشتريات', document],
  purchase_order: ['المشتريات', 'أوامر الشراء', order], suppliers: ['المشتريات', 'الموردين', plain],
  products: ['المخزون', 'الأصناف والمجموعات والأسعار', plain], stock_receipt: ['المخزون', 'سند توريد مخزني', document],
  stock_issue: ['المخزون', 'سند صرف مخزني', document], stock_transfer: ['المخزون', 'التحويل بين المخازن', document],
  stock_revaluation: ['المخزون', 'تقييم المخزون', document],
  inventory_count: ['المخزون', 'جرد المخزون', document],
  journal_entry: ['الحسابات', 'القيود اليومية', document], receipt_voucher: ['الحسابات', 'سندات القبض', document],
  payment_voucher: ['الحسابات', 'سندات الصرف', document], accounts: ['الحسابات', 'دليل الحسابات ومراكز التكلفة', plain],
  posting_center: ['الحسابات', 'مركز الترحيل', ['view', 'post', 'unpost']],
  reports: ['الحسابات', 'التقارير المالية وكشوف الحساب', ['view']], stock_reports: ['التقارير', 'تقارير المبيعات والمشتريات والمخزون', ['view']],
  hr: ['الموارد البشرية', 'الموظفين وسنداتهم والرواتب', document], assets: ['الأصول الثابتة', 'ملفات الأصول ومستنداتها', document], manufacturing: ['التصنيع', 'أوامر التصنيع وقوائم المكونات', document],
  settings: ['الإعدادات', 'الإعدادات', plain], warehouses: ['الإعدادات', 'المخازن والفروع', plain],
  discounts: ['الإعدادات', 'الخصومات والعروض والكوبونات', ['view', 'edit', 'delete']],
  loyalty: ['الإعدادات', 'نقاط الولاء وكروت الهدايا', ['view', 'add', 'edit']],
  messaging: ['الإعدادات', 'مركز الرسائل: التقارير المجدولة والحملات والسجل', ['view', 'edit', 'delete']],
  branding: ['الإعدادات', 'تعديل هوية النظام', ['view']],
  hs_rentals: ['المساعدة والخدمات', 'الإيجارات والعقود', ['view']], hs_custody: ['المساعدة والخدمات', 'العهد والمصروفات', ['view']],
  hs_customers: ['المساعدة والخدمات', 'متابعة العملاء', ['view']], hs_tasks: ['المساعدة والخدمات', 'المهام والتذكيرات', ['view']],
  hs_gov_links: ['المساعدة والخدمات', 'الروابط والخدمات الحكومية', ['view', 'add', 'edit', 'delete']], hs_notes: ['المساعدة والخدمات', 'الملاحظات', ['view']],
  hs_internal_comm: ['المساعدة والخدمات', 'التواصل الداخلي', ['view']], hs_support: ['المساعدة والخدمات', 'طلب الدعم الفني', ['view', 'edit']],
  hs_real_estate: ['المساعدة والخدمات', 'المطور العقاري', ['view']], hs_re_purchases: ['المساعدة والخدمات', 'العقاري: بيان المشتريات', plain],
  hs_re_documents: ['المساعدة والخدمات', 'العقاري: أوراق المشروع', plain], hs_re_trial_balance: ['المساعدة والخدمات', 'العقاري: ميزان المراجعة', plain],
  hs_re_units: ['المساعدة والخدمات', 'العقاري: الوحدات', plain],
  ai_use: ['المساعد الذكي', 'استخدام المساعد الذكي', ['view']], ai_ask_customers: ['المساعد الذكي', 'سؤال عن العملاء', ['view']],
  ai_ask_rentals: ['المساعد الذكي', 'سؤال عن الإيجارات والعقود', ['view']], ai_ask_custody: ['المساعد الذكي', 'سؤال عن العهد والمصروفات', ['view']],
  ai_ask_projects: ['المساعد الذكي', 'سؤال عن المشروعات', ['view']], ai_ask_tasks: ['المساعد الذكي', 'سؤال عن المهام', ['view']],
  ai_draft_messages: ['المساعد الذكي', 'إنشاء مسودات رسائل', ['view']], ai_propose_tasks: ['المساعد الذكي', 'اقتراح مهام', ['view']],
  ai_confirm_tasks: ['المساعد الذكي', 'تأكيد إنشاء المهام', ['view']], ai_view_history: ['المساعد الذكي', 'عرض سجل المحادثات', ['view']],
  ai_delete_conversations: ['المساعد الذكي', 'حذف المحادثات', ['view']], ai_manage_settings: ['المساعد الذكي', 'إدارة إعدادات الذكاء الاصطناعي', ['view']],
} as const satisfies Record<string, readonly [string, string, readonly Right[]]>;
export type ScreenKey = keyof typeof SCREENS;
const SCREEN_KEYS = Object.keys(SCREENS) as ScreenKey[];
/** The documents that can be made to wait for someone to approve them. */
export const APPROVABLE = SCREEN_KEYS.filter((key) => (SCREENS[key][2] as readonly Right[]).includes('post') && key !== 'posting_center');

export const ACTIONS = {
  edit_price: 'تعديل سعر البيع', below_cost: 'البيع تحت التكلفة', credit_sale: 'البيع الآجل', backdate: 'تغيير تاريخ المستند', approve_discount: 'اعتماد خصم أعلى من حد البائع',
  approve_transfer: 'الموافقة على سندات التحويل الواردة',
} as const;
export type ActionKey = keyof typeof ACTIONS;
const ACTION_KEYS = Object.keys(ACTIONS) as ActionKey[];

/** Parts of screens that can be hidden. "prod_cost" never leaves the server either. */
export const FIELDS = {
  inv_based_on: ['الفواتير', 'بناءً على'], inv_currency: ['الفواتير', 'العملة وسعر الصرف'], inv_due: ['الفواتير', 'تاريخ الدفع / الاستحقاق'],
  inv_seller: ['الفواتير', 'البائع'], inv_note: ['الفواتير', 'الملاحظة'], inv_discount: ['الفواتير', 'أعمدة الخصم'], inv_zatca: ['الفواتير', 'تبويب الهيئة (ZATCA)'],
  prod_cost: ['كارت الصنف', 'التكلفة وسعر الشراء (في كل الشاشات)'], prod_prices: ['كارت الصنف', 'تبويب الأسعار'], prod_qty: ['كارت الصنف', 'تبويب الكميات'],
  prod_stats: ['كارت الصنف', 'تبويب الإحصائيات'], prod_extra: ['كارت الصنف', 'تبويب الوصف الإضافي'],
  cust_balance: ['كارت العميل', 'تبويب الأرصدة'], cust_pricing: ['كارت العميل', 'تبويب التسعير والضوابط'], cust_sales: ['كارت العميل', 'تبويب المبيعات والمشتريات'],
} as const;
export type FieldKey = keyof typeof FIELDS;
const FIELD_KEYS = Object.keys(FIELDS) as FieldKey[];

const percent = z.number().min(0).max(100);
const ids = z.array(z.number().int().positive()).max(1000);
export const rightsSchema = z.object({
  screens: z.partialRecord(z.enum(SCREEN_KEYS as [ScreenKey, ...ScreenKey[]]), z.array(z.enum(RIGHTS))),
  actions: z.array(z.enum(ACTION_KEYS as [ActionKey, ...ActionKey[]])),
  /** Documents that wait for approval instead of posting with saving. */
  approval: z.array(z.enum(APPROVABLE as [ScreenKey, ...ScreenKey[]])),
  /** Documents below this amount do not wait; 0 = all of them do. */
  approvalFrom: z.number().min(0).default(0),
  maxLineDiscount: percent,
  maxDocDiscount: percent,
  /** Higher limits once the document, before discount, reaches an amount. */
  tiers: z.array(z.object({ minAmount: z.number().min(0), maxLineDiscount: percent, maxDocDiscount: percent })).max(20),
  /** Empty: every branch, every book. */
  branches: ids,
  books: ids,
  hidden: z.array(z.enum(FIELD_KEYS as [FieldKey, ...FieldKey[]])).default([]),
  /** Screens taken away from one user, whatever the user's groups or role give. */
  off: z.array(z.enum(SCREEN_KEYS as [ScreenKey, ...ScreenKey[]])).default([]),
});
export type Rights = z.infer<typeof rightsSchema>;

const grant = (entries: Array<[ScreenKey[], Right[] | 'all']>): Rights['screens'] => Object.fromEntries(entries.flatMap(([keys, rights]) =>
  keys.map((key) => [key, rights === 'all' ? [...SCREENS[key][2]] : (SCREENS[key][2] as readonly Right[]).filter((right) => rights.includes(right))])));
const NONE: Rights = { screens: {}, actions: [], approval: [], approvalFrom: 0, maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [], books: [], hidden: [], off: [] };
const sales: ScreenKey[] = ['sales_invoice', 'sales_return', 'sales_note', 'sales_order', 'sales_quote', 'customers', 'discounts'];
const purchases: ScreenKey[] = ['purchase_invoice', 'purchase_return', 'purchase_order', 'suppliers'];
const stock: ScreenKey[] = ['products', 'stock_receipt', 'stock_issue', 'stock_transfer', 'stock_revaluation', 'inventory_count', 'warehouses'];
const books: ScreenKey[] = ['journal_entry', 'receipt_voucher', 'payment_voucher', 'accounts', 'posting_center', 'reports', 'stock_reports'];

/** What a role can do until its user's groups are given rights; also the starting points offered on the screen. */
export const ROLE_RIGHTS: Record<'manager' | 'accountant' | 'cashier' | 'warehouse_manager' | 'viewer', { label: string; rights: Rights }> = {
  manager: { label: 'مدير', rights: { ...NONE, screens: grant([[SCREEN_KEYS, 'all']]), actions: [...ACTION_KEYS], maxLineDiscount: 100, maxDocDiscount: 100 } },
  accountant: { label: 'محاسب', rights: { ...NONE, screens: grant([[[...sales, ...purchases, ...books], 'all'], [stock, ['view', 'print', 'post', 'unpost']], [['hr', 'assets', 'manufacturing'], ['view']]]),
    actions: ACTION_KEYS.filter((key) => key !== 'approve_discount' && key !== 'approve_transfer'), maxLineDiscount: 100, maxDocDiscount: 100 } },
  cashier: { label: 'بائع / كاشير', rights: { ...NONE, screens: grant([[['sales_invoice', 'sales_return', 'sales_order', 'sales_quote'], ['view', 'add', 'edit', 'print']],
    [['customers', 'receipt_voucher'], ['view', 'add', 'print']], [['products'], ['view']]]), actions: ['credit_sale'], maxLineDiscount: 10, maxDocDiscount: 10, hidden: ['prod_cost'] } },
  warehouse_manager: { label: 'أمين مخزن', rights: { ...NONE, screens: grant([[['products', 'stock_receipt', 'stock_issue', 'stock_transfer', 'inventory_count'], 'all'],
    [['warehouses', 'purchase_order', 'purchase_invoice', 'suppliers', 'stock_reports'], ['view', 'print']]]), actions: ['backdate', 'approve_transfer'] } },
  viewer: { label: 'مشاهد', rights: { ...NONE, screens: grant([[SCREEN_KEYS.filter((key) => key !== 'settings' && key !== 'messaging' && key !== 'branding' && !/^(hs|ai)_/.test(key)), ['view', 'print']]]) } },
};

export type PermissionUser = { id: number; orgId: number; role: string };
export const isAdmin = (user: { role: string }) => user.role === 'admin' || user.role === 'superadmin';

/** The groups a user is in, directly or through a group inside another. */
export async function groupIdsOf(user: { id: number; orgId: number }): Promise<number[]> {
  const { rows } = await db.execute(sql`
    WITH RECURSIVE mine AS (
      SELECT m.group_id FROM user_group_members m WHERE m.org_id = ${user.orgId} AND m.member_user_id = ${user.id}
      UNION
      SELECT m.group_id FROM user_group_members m JOIN mine ON m.member_group_id = mine.group_id WHERE m.org_id = ${user.orgId}
    )
    SELECT g.id FROM user_groups g JOIN mine ON mine.group_id = g.id WHERE g.is_active
  `);
  return rows.map((row) => Number(row.id));
}

const unique = <T>(values: T[]) => [...new Set(values)];
function combine(sets: Rights[], own: Rights[] = []): Rights {
  const shared = sets.filter((set) => !own.includes(set));
  const off = unique(own.flatMap((set) => set.off));
  return {
    // Hidden when all the groups hide it, or for this user alone.
    hidden: FIELD_KEYS.filter((key) => (shared.length > 0 && shared.every((set) => set.hidden.includes(key))) || own.some((set) => set.hidden.includes(key))),
    off,
    screens: Object.fromEntries(SCREEN_KEYS.filter((key) => !off.includes(key)).map((key) => [key, unique(sets.flatMap((set) => set.screens[key] ?? []))]).filter(([, rights]) => rights.length)),
    actions: unique(sets.flatMap((set) => set.actions)),
    // Enough for one group to trust the user's documents.
    approval: APPROVABLE.filter((key) => sets.length > 0 && sets.filter((set) => set.screens[key]?.length).every((set) => set.approval.includes(key)) && sets.some((set) => set.approval.includes(key))),
    approvalFrom: Math.max(0, ...sets.filter((set) => set.approval.length).map((set) => set.approvalFrom)),
    maxLineDiscount: Math.max(0, ...sets.map((set) => set.maxLineDiscount)),
    maxDocDiscount: Math.max(0, ...sets.map((set) => set.maxDocDiscount)),
    tiers: sets.flatMap((set) => set.tiers),
    branches: unique(sets.flatMap((set) => set.branches)),
    books: unique(sets.flatMap((set) => set.books)),
  };
}

/** With `inheritedOnly`, what the groups or the role give, before the user's own set. */
export async function rightsOf(user: PermissionUser, inheritedOnly = false): Promise<Rights> {
  if (isAdmin(user)) return ROLE_RIGHTS.manager.rights;
  const groups = await groupIdsOf(user);
  const { rows } = await db.execute(sql`
    SELECT group_id, rights FROM permission_sets WHERE org_id = ${user.orgId}
      AND (user_id = ${user.id} OR group_id = ANY(${`{${groups.join(',')}}`}::int[]))
  `);
  const sets = rows.map((row) => ({ own: row.group_id === null, rights: { ...NONE, ...(row.rights as Partial<Rights>) } }));
  const role = ROLE_RIGHTS[user.role as keyof typeof ROLE_RIGHTS] ?? ROLE_RIGHTS.viewer;
  const base = sets.filter((set) => !set.own).map((set) => set.rights);
  const own = inheritedOnly ? [] : sets.filter((set) => set.own).map((set) => set.rights);
  return combine([...(base.length ? base : [role.rights]), ...own], own);
}

/** The names the help-services, AI and branding code asks for, answered from the same rights. */
export async function servicePermissions(user: PermissionUser): Promise<Record<string, boolean>> {
  const { screens } = await rightsOf(user);
  const names = Object.entries(screens).flatMap(([key, rights]) => {
    if (key === 'branding') return ['manage_branding'];
    if (key.startsWith('ai_')) return ['ai_use', key];
    if (!key.startsWith('hs_')) return [];
    const name = key === 'hs_gov_links' ? 'hs_links' : key;
    const more: Partial<Record<Right, string[]>> = {
      add: ['add', 'import'], edit: ['edit', 'manage', 'manage_sections', 'chart', 'review', 'settlement'], delete: ['delete'], print: ['print', 'export'],
    };
    return ['help_services', key, ...(rights ?? []).flatMap((right) => (more[right] ?? []).map((part) => `${name}_${part}`))];
  });
  return Object.fromEntries(names.map((name) => [name, true]));
}

const COST_KEY = /cost(?!center)|purchasePrice/i;
const COST_ROUTERS = /^(products|stockVouchers|reports|inventoryCount|sales|salesInvoices|documentTools|freeProducts)\./;
function blankCosts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(blankCosts);
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    COST_KEY.test(key) && (typeof item === 'string' || typeof item === 'number') ? (typeof item === 'number' ? 0 : '0') : blankCosts(item)]));
}
export const hidesCost = async (user: PermissionUser) => !isAdmin(user) && (await rightsOf(user)).hidden.includes('prod_cost');

/** What a call answers, without costs for a user who may not see them. */
export async function visibleTo(user: PermissionUser, path: string, type: string, data: unknown): Promise<unknown> {
  return type === 'query' && COST_ROUTERS.test(path) && await hidesCost(user) ? blankCosts(data) : data;
}

// ── Books ─────────────────────────────────────────────────────────────────────

type Book = { id: number; warehouseId: number | null; siteId?: number | null; allowedUserId: number | null; allowedUserGroup: string | null };

/**
 * Which books a user may use. A book belongs to whoever it is given to, in its
 * own "limits of use" (a group or a user) or ticked on the permissions screen:
 * nobody else sees it. A book given to no one is open, except to users who are
 * given books of their own.
 */
async function bookAccess(user: PermissionUser): Promise<(book: Book) => boolean> {
  if (isAdmin(user)) return () => true;
  const rights = await rightsOf(user);
  const groups = await groupIdsOf(user);
  const [{ rows: sets }, { rows: names }] = await Promise.all([
    db.execute(sql`SELECT rights -> 'books' AS books FROM permission_sets WHERE org_id = ${user.orgId}`),
    db.execute(sql`SELECT id, code, name FROM user_groups WHERE id = ANY(${`{${groups.join(',')}}`}::int[])`),
  ]);
  const given = new Set(sets.flatMap((row) => (row.books as number[] | null) ?? []));
  const mine = new Set(names.flatMap((row) => [String(row.id), String(row.code), String(row.name)]));
  return (book) => {
    if (book.warehouseId && rights.branches.length && !rights.branches.includes(book.warehouseId)) return false;
    if (rights.books.includes(book.id) || book.allowedUserId === user.id) return true;
    const group = book.allowedUserGroup?.trim();
    if (group && mine.has(group)) return true;
    return !book.allowedUserId && !group && !given.has(book.id) && !rights.books.length;
  };
}

/**
 * The books to offer a user here: a book belongs to a site (its own, or its
 * warehouse's), and is used only from that site's database. Only the offer is
 * made here; saving is refused by the database itself (0163), which still lets
 * the head office post branch documents.
 */
export async function booksHere<T extends Book>(user: PermissionUser, books: T[]): Promise<T[]> {
  if (isAdmin(user)) return books;
  const [allowed, { rows: [node] }, { rows: stores }, { rows: sites }] = await Promise.all([
    bookAccess(user),
    db.execute(sql`SELECT role, site_id FROM sync_node WHERE id = 1`),
    db.execute(sql`SELECT id, site_id FROM warehouses WHERE site_id IS NOT NULL`),
    db.execute(sql`SELECT id FROM sync_sites WHERE node_id IS NOT NULL`),
  ]);
  const siteOfStore = new Map(stores.map((row) => [Number(row.id), Number(row.site_id)]));
  const registered = new Set(sites.map((row) => Number(row.id)));
  const self = Number(node?.site_id ?? 0);
  return books.filter((book) => {
    const site = book.siteId ?? (book.warehouseId ? siteOfStore.get(book.warehouseId) : undefined) ?? 0;
    const here = !node || node.role === 'standalone'
      || (node.role === 'branch' ? site === self && self !== 0 : site === 0 || !registered.has(site));
    return here && allowed(book);
  });
}

async function findBook(user: PermissionUser, journalId: number) {
  const { rows: [row] } = await db.execute(sql`
    SELECT id, name, warehouse_id AS "warehouseId", allowed_user_id AS "allowedUserId", allowed_user_group AS "allowedUserGroup"
    FROM document_journals WHERE id = ${journalId} AND org_id = ${user.orgId}
  `);
  return row as (Book & { name: string }) | undefined;
}

export async function canUseBook(user: PermissionUser, journalId: number | null | undefined): Promise<boolean> {
  if (!journalId || isAdmin(user)) return true;
  const book = await findBook(user, journalId);
  return !!book && (await bookAccess(user))(book);
}

export async function assertBook(user: PermissionUser, journalId: number | null | undefined) {
  if (!journalId || isAdmin(user)) return;
  const book = await findBook(user, journalId);
  if (!book) throw new TRPCError({ code: 'BAD_REQUEST', message: 'دفتر المستند غير موجود أو لا ينتمي للمؤسسة' });
  if (!(await bookAccess(user))(book)) throw forbid(`الدفتر «${book.name}» خارج صلاحياتك`);
}

export const forbid = (message: string) => new TRPCError({ code: 'FORBIDDEN', message });
export const can = (rights: Rights, screen: ScreenKey, right: Right) => rights.screens[screen]?.includes(right) ?? false;

// ── What each call needs ──────────────────────────────────────────────────────

type Input = Record<string, unknown>;
type Target = { screen: ScreenKey; warehouseId?: number | null; journalId?: number | null; date?: unknown };
const number = (value: unknown) => (typeof value === 'number' ? value : null);

export const salesScreen = (type: unknown): ScreenKey => (({ return: 'sales_return', credit_note: 'sales_note', debit_note: 'sales_note', order: 'sales_order', quote: 'sales_quote' } as Record<string, ScreenKey>)[String(type)] ?? 'sales_invoice');
export const purchaseScreen = (type: unknown): ScreenKey => (String(type ?? 'invoice') === 'invoice' ? 'purchase_invoice' : type === 'return' ? 'purchase_return' : 'purchase_order');

/** The document a call is about: what is sent, over what is stored. */
async function documentTarget(user: PermissionUser, table: 'sales_invoices' | 'purchase_invoices' | 'stock_vouchers', input: Input): Promise<Target[]> {
  const toTarget = (type: unknown, warehouse: unknown, journal: unknown, date?: unknown): Target => ({
    screen: table === 'sales_invoices' ? salesScreen(type) : table === 'purchase_invoices' ? purchaseScreen(type) : `stock_${type}` as ScreenKey,
    warehouseId: warehouse ? Number(warehouse) : null, journalId: journal ? Number(journal) : null, date,
  });
  const id = number(input.id) ?? number(input.invoiceId);
  if (!id) return [toTarget(input.invoiceType ?? input.type, input.warehouseId, input.journalId ?? input.sourceJournalId, input.invoiceDate ?? input.voucherDate)];
  const typeColumn = table === 'stock_vouchers' ? sql`type` : sql`invoice_type`;
  const bookColumn = table === 'stock_vouchers' ? sql`NULL::int` : sql`journal_id`;
  const { rows: [row] } = await db.execute(sql`SELECT ${typeColumn}::text AS type, warehouse_id, ${bookColumn} AS journal_id FROM ${sql.identifier(table)} WHERE id = ${id} AND org_id = ${user.orgId}`);
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });
  const stored = toTarget(row.type, row.warehouse_id, row.journal_id);
  // An update cannot move a document into another type, branch or book either.
  return [stored, toTarget(input.invoiceType ?? row.type, input.warehouseId ?? row.warehouse_id, input.journalId ?? row.journal_id)];
}

type Rule = ScreenKey | 'anyone' | ((user: PermissionUser, input: Input) => Promise<Target[]>);
const voucher = (screen: ScreenKey): Rule => async (_user, input) => [{ screen, journalId: number(input.journalId), date: input.voucherDate ?? input.entryDate }];
const salesDocument: Rule = (user, input) => documentTarget(user, 'sales_invoices', input);
const purchaseDocument: Rule = (user, input) => documentTarget(user, 'purchase_invoices', input);

/** By router, or by "router.procedure" where one differs. Help services, chat and the assistant check for themselves. */
const CHANGES: Record<string, Rule> = {
  sales: salesDocument, salesInvoices: salesDocument, purchases: purchaseDocument,
  'posting.postSalesInvoice': salesDocument, 'posting.unpostSalesInvoice': salesDocument,
  'posting.postPurchaseInvoice': purchaseDocument, 'posting.unpostPurchaseInvoice': purchaseDocument,
  posting: 'posting_center', dailyPosting: 'posting_center',
  stockVouchers: (user, input) => documentTarget(user, 'stock_vouchers', input), 'stockVouchers.reserveNumber': 'anyone',
  // Receiving a transfer (0185) is the receiving warehouse's, checked by «الموافقة على سندات التحويل الواردة» in services/transferReceipt.ts.
  'stockVouchers.acceptIncoming': 'anyone', 'stockVouchers.rejectIncoming': 'anyone', 'stockVouchers.cancelIncoming': 'anyone',
  fixedAssets: 'assets', hr: 'hr',
  // Opening a party's account is part of keeping its file; the gathering accounts are the chart's.
  ownAccounts: 'accounts', 'ownAccounts.open': async (_user, input) => [{ screen: input.kind === 'customer' ? 'customers' : input.kind === 'supplier' ? 'suppliers' : input.kind === 'asset' ? 'assets' : 'hr' }],
  inventoryCount: async (_user, input) => [{ screen: 'inventory_count', warehouseId: number(input.warehouseId) }],
  journal: voucher('journal_entry'), receiptVouchers: voucher('receipt_voucher'), paymentVouchers: voucher('payment_voucher'), vouchers: voucher('receipt_voucher'),
  // Production orders and bills of materials: add an order, edit (plan, issue, receive, close), undo the last step.
  manufacturing: 'manufacturing',
  discounts: 'discounts', loyalty: 'loyalty', 'sales.requestDiscount': 'anyone', 'salesInvoices.requestDiscount': 'anyone', customerGroups: 'discounts', customers: 'customers', suppliers: 'suppliers', partyAccounts: 'accounts', accounts: 'accounts', costCenters: 'accounts', analyticCodes: 'accounts', costAllocation: 'accounts', productionCost: 'accounts',
  products: 'products', attributes: 'products', 'attributes.variant': 'anyone', combos: 'products', categories: 'products', productGroups: 'products', units: 'products', freeProducts: 'products',
  warehouses: 'warehouses', 'warehouses.accountLinks': 'warehouses', branches: 'warehouses',
  alerts: 'settings', documentJournals: 'settings', 'documentJournals.nextNumber': 'anyone', documentTemplates: 'settings', documentTypes: 'settings', fieldDictionary: 'settings',
  paymentMethods: 'settings', taxDefinitions: 'settings', currencies: 'settings', qrSettings: 'settings', postingDefinitions: 'settings', zatca: 'settings',
  pos: 'anyone', 'pos.saveRegister': 'settings', 'pos.removeRegister': 'settings', 'pos.saveTables': 'settings', 'pos.saveLists': 'settings', 'pos.saveCategories': 'settings', 'pos.setProduct': 'products', 'pos.enterDifference': 'journal_entry', 'pos.sendReport': 'settings', printDesigns: 'settings', printCenter: 'settings', 'printCenter.submit': 'anyone', 'printCenter.hello': 'anyone', 'printCenter.claim': 'anyone', 'printCenter.report': 'anyone', printLibrary: 'settings', 'printLibrary.preview': 'anyone', 'printLibrary.pdf': 'anyone', reminders: 'anyone', portal: 'customers', 'portal.saveSettings': 'settings', messaging: 'messaging', 'messaging.saveChannel': 'settings', 'messaging.checkChannel': 'settings', 'messaging.removeChannel': 'settings', 'messaging.sendDocument': salesDocument,
  'orgs.updateCurrent': 'settings', 'setup.updateCompanyInfo': 'settings',
  auth: 'anyone', recovery: 'anyone', 'users.changeMyPassword': 'anyone', 'users.setAdminPassword': 'anyone', 'uiPrefs.save': 'anyone', license: 'anyone', branding: 'anyone',
  approvals: 'anyone', chat: 'anyone', ai: 'anyone', supportTickets: 'anyone', custodyTracking: 'anyone', linksServices: 'anyone', 'helpServices.rentals': 'anyone', 'helpServices.followups': 'anyone', 'helpServices.notes': 'anyone',
  rePurchases: 'anyone', reDocuments: 'anyone', reTrialBalance: 'anyone', reUnits: 'anyone',
};
/** Never by a right: these reach beyond one screen. */
const ADMIN_ONLY = new Set(['documentJournals.resetNumbering', 'documentJournals.resetDraftNumbering']);

const anySales = ['sales_invoice', 'sales_return', 'sales_note', 'sales_order', 'sales_quote', 'stock_reports'] as const;
const anyPurchase = ['purchase_invoice', 'purchase_return', 'purchase_order', 'stock_reports'] as const;
/** Reading is open, so lists can be chosen from, except what these show. */
const READS: Record<string, readonly ScreenKey[]> = {
  'sales.list': anySales, 'sales.get': anySales, 'sales.getByNumber': anySales, 'salesInvoices.list': anySales, 'salesInvoices.get': anySales, 'salesInvoices.getByNumber': anySales,
  'purchases.list': anyPurchase, 'purchases.get': anyPurchase,
  'journal.list': ['journal_entry', 'reports'], 'journal.get': ['journal_entry', 'reports'], 'journal.getByNumber': ['journal_entry', 'reports'],
  'receiptVouchers.list': ['receipt_voucher', 'reports'], 'paymentVouchers.list': ['payment_voucher', 'reports'], 'vouchers.list': ['receipt_voucher', 'payment_voucher', 'reports'],
  'accounting.trialBalance': ['reports'], 'accounting.accountStatement': ['reports'],
  'partyAccounts.statement': ['reports', 'customers', 'suppliers'], 'partyAccounts.balances': ['reports', 'customers', 'suppliers'],
  'discounts.list': ['discounts'], 'loyalty.points': ['loyalty'], 'loyalty.cards': ['loyalty'], 'loyalty.moves': ['loyalty'], 'discounts.log': ['discounts'], 'discounts.tiers': ['discounts'], 'dailyPosting.preview': ['posting_center'], 'stockVouchers.get': ['stock_receipt', 'stock_issue', 'stock_transfer', 'stock_reports'],
  'pos.orders': anySales, 'pos.sessions': anySales, 'pos.report': anySales, 'pos.returnable': ['sales_return'], 'pos.till': ['sales_invoice'], 'pos.held': ['sales_invoice'], 'pos.session': ['sales_invoice'], 'pos.registers': [...anySales, 'settings'],
  'printCenter.overview': ['settings'], 'printCenter.jobs': ['settings'], 'portal.customers': ['customers', 'reports'], 'portal.link': ['customers', 'reports'], 'messaging.channels': ['messaging', 'settings'], 'messaging.recipients': ['messaging'], 'messaging.reports': ['messaging'], 'messaging.campaigns': ['messaging'], 'messaging.audience': ['messaging'],
  'messaging.templates': ['messaging'], 'messaging.log': ['messaging'], 'messaging.forDocument': anySales,
  'reports.stockByWarehouse': ['stock_reports', 'products'], 'reports.voucherSummary': ['stock_reports', 'products'],
};

/**
 * Where a procedure's name does not say its right: a production order's issue and receipt move stock, so they are posted
 * by whoever holds «ترحيل» on manufacturing, apart from whoever edits its plan; undoing one is «فك الترحيل».
 */
const RIGHT_OF: Record<string, Right> = {
  'manufacturing.issue': 'post', 'manufacturing.receive': 'post', 'manufacturing.undoLast': 'unpost',
};

function rightFor(procedure: string): Right {
  if (/^(unpost|undo|reopen)/.test(procedure)) return 'unpost';
  if (/^(post|run|stop|repost|confirm)/.test(procedure)) return 'post';
  if (/^(delete|remove)/.test(procedure)) return 'delete';
  if (/^(create|add|import|bulkImport|clone)/.test(procedure)) return 'add';
  if (procedure === 'sendDocument') return 'print';
  return 'edit';
}

/** null: administrators only. */
export function ruleOf(path: string): Rule | null {
  if (ADMIN_ONLY.has(path)) return null;
  const at = path.lastIndexOf('.');
  // Filling in missing defaults happens by itself when a screen opens.
  if (/^seedDefaults?$/.test(path.slice(at + 1))) return 'anyone';
  return CHANGES[path] ?? CHANGES[path.slice(0, at)] ?? null;
}

const localDay = () => new Date().toLocaleDateString('en-CA');
const today = () => [localDay(), new Date().toISOString().slice(0, 10)];

export async function assertAllowed(user: PermissionUser, path: string, type: string, rawInput: () => Promise<unknown>) {
  if (isAdmin(user)) return;
  if (type !== 'mutation') {
    const screens = READS[path];
    if (!screens) return;
    const rights = await rightsOf(user);
    if (!screens.some((screen) => can(rights, screen, 'view'))) throw forbid(`ليس لديك صلاحية عرض «${SCREENS[screens[0]][1]}»`);
    return;
  }
  const rule = ruleOf(path);
  if (rule === 'anyone') return;
  if (!rule) throw forbid('هذه العملية لمدير النظام فقط');
  const input = await rawInput();
  const targets = typeof rule === 'string' ? [{ screen: rule } as Target] : await rule(user, (input ?? {}) as Input);
  const right = RIGHT_OF[path] ?? rightFor(path.slice(path.lastIndexOf('.') + 1));
  const rights = await rightsOf(user);
  for (const { screen, warehouseId, journalId, date } of targets) {
    if (!can(rights, screen, right)) throw forbid(`ليس لديك صلاحية «${RIGHT_LABELS[right]}» في «${SCREENS[screen][1]}»`);
    if (warehouseId && rights.branches.length && !rights.branches.includes(warehouseId)) throw forbid('هذا الفرع خارج صلاحياتك');
    await assertBook(user, journalId);
    if (date && right === 'add' && !rights.actions.includes('backdate')) {
      const day = (date instanceof Date ? date.toISOString() : String(date)).slice(0, 10);
      if (!today().includes(day)) throw forbid(`ليس لديك صلاحية تغيير التاريخ؛ المستند يُسجَّل بتاريخ اليوم ${localDay()}`);
    }
  }
  if (right === 'edit' || right === 'delete') await assertReview(user, path, (input ?? {}) as Input, targets, rights);
}

/** The document table each router changes, for the review right. */
const REVIEWED_TABLES: Record<string, string> = {
  sales: 'sales_invoices', salesInvoices: 'sales_invoices', purchases: 'purchase_invoices', stockVouchers: 'stock_vouchers',
  journal: 'journal_entries', receiptVouchers: 'receipt_vouchers', paymentVouchers: 'payment_vouchers', inventoryCount: 'inventory_counts',
};

/**
 * On a branch server, a document another user added is edited or deleted
 * (before its handover) only with «مراجعة في الفرع» on its screen. One's own
 * documents need only «تعديل» or «حذف». Elsewhere nothing changes.
 */
async function assertReview(user: PermissionUser, path: string, input: Input, targets: Target[], rights: Rights) {
  const table = REVIEWED_TABLES[path.slice(0, path.indexOf('.'))];
  const id = number(input.id) ?? number(input.invoiceId) ?? number(input.voucherId) ?? number(input.entryId) ?? number(input.countId);
  if (!table || !id) return;
  const { rows: [row] } = await db.execute(sql`
    SELECT d.user_id, n.role FROM ${sql.identifier(table)} d, sync_node n WHERE d.id = ${id} AND d.org_id = ${user.orgId} AND n.id = 1`);
  if (!row || row.role !== 'branch' || row.user_id == null || Number(row.user_id) === user.id) return;
  const missing = targets.find((target) => !can(rights, target.screen, 'review'));
  if (missing) throw forbid(`المستند أضافه مستخدم آخر: تعديله أو حذفه في الفرع يحتاج صلاحية «مراجعة في الفرع» في «${SCREENS[missing.screen][1]}»`);
}

export async function worksIn(user: PermissionUser, warehouseId: number): Promise<boolean> {
  const { branches } = await rightsOf(user);
  return !branches.length || branches.includes(warehouseId);
}

/** Keeps the rows of the user's branches; rows of no branch stay visible. */
export async function inBranches<T>(user: PermissionUser, rows: T[], branchOf: (row: T) => number | null | undefined): Promise<T[]> {
  const { branches } = await rightsOf(user);
  return branches.length ? rows.filter((row) => { const id = branchOf(row); return !id || branches.includes(id); }) : rows;
}

export async function approvalNeeded(user: PermissionUser, screen: ScreenKey, amount: number | null): Promise<boolean> {
  if (isAdmin(user)) return false;
  const rights = await rightsOf(user);
  // Without a value there is nothing to compare, so it waits.
  return rights.approval.includes(screen) && (!amount || Math.abs(amount) >= rights.approvalFrom);
}

// ── Selling ───────────────────────────────────────────────────────────────────

type SaleLine = { productId?: number | null; productName?: string | null; quantity: string; unitPrice: string; discountPercent?: string | null; discountAmount?: string | null; /** An offer gave it; the router checks it did. */ isFree?: boolean };
type Sale = {
  id?: number;
  invoiceType: string; status?: string | null; warehouseId?: number | null; customerId?: number | null; sourceDocumentId?: number | null;
  exchangeRate?: string | null; discountAmount?: string | null; paymentMethod?: string | null; remainingAmount?: string | null;
};
const EPS = 0.01;

/** How far a sale goes over its seller's discount limits, in percent above the rules, and the approved request that covers it. */
export type Excess = { linePct: number; docPct: number; amount: number; requestId: number | null };

async function approvedRequest(user: PermissionUser, sale: Sale, excess: Omit<Excess, 'requestId'>): Promise<number | null> {
  const { rows: [row] } = await db.execute(sql`
    SELECT id FROM discount_requests WHERE org_id = ${user.orgId} AND requested_by = ${user.id} AND status = 'approved' AND customer_id IS NOT DISTINCT FROM ${sale.customerId ?? null}::int
      AND line_pct >= ${excess.linePct.toFixed(6)}::numeric - ${EPS} AND doc_pct >= ${excess.docPct.toFixed(6)}::numeric - ${EPS}
      AND (used_invoice_id = ${sale.id ?? 0} OR (used_invoice_id IS NULL AND valid_until >= now()))
    ORDER BY used_invoice_id NULLS LAST, line_pct, doc_pct LIMIT 1`);
  return row ? Number(row.id) : null;
}

/** Ties the request to the sale it was used for; once, whoever saves first. */
export async function useRequest(tx: { execute: typeof db.execute }, requestId: number | null | undefined, invoiceId: number) {
  if (!requestId) return;
  const { rows } = await tx.execute(sql`UPDATE discount_requests SET used_invoice_id = ${invoiceId} WHERE id = ${requestId} AND (used_invoice_id IS NULL OR used_invoice_id = ${invoiceId}) RETURNING id`);
  if (!rows.length) throw forbid('موافقة الخصم اتستخدمت في فاتورة تانية');
}

/**
 * The seller's limits on discount, price, cost and credit. Returns and notes
 * follow their invoice. `automatic` is what the discount rules give each line,
 * in percent: that much is not the seller's.
 */
export async function assertSaleLimits(user: PermissionUser, sale: Sale, lines: SaleLine[], automatic: number[] = [], asking = false): Promise<Excess | null> {
  if (!['sale', 'order', 'quote'].includes(sale.invoiceType) || isAdmin(user)) return null;
  const rights = await rightsOf(user);
  const priced = lines.map((line, index) => {
    const quantity = Number(line.quantity) || 0;
    const price = Number(line.unitPrice) || 0;
    const gross = quantity * price;
    return { ...line, quantity, price, gross, byRules: gross * (automatic[index] ?? 0) / 100, discount: Math.max(Number(line.discountAmount) || 0, gross * (Number(line.discountPercent) || 0) / 100) };
  }).filter((line) => !line.isFree);
  if (sale.invoiceType === 'sale' && sale.sourceDocumentId) {
    // What its quotation or order already gave the customer is not the seller's either.
    const { rows } = await db.execute(sql`
      SELECT i.product_id, max(i.discount_percent) AS percent FROM sales_invoice_items i JOIN sales_invoices d ON d.id = i.invoice_id
      WHERE d.id = ${sale.sourceDocumentId} AND d.org_id = ${user.orgId} AND d.invoice_type IN ('quote', 'order') GROUP BY i.product_id`);
    const agreed = new Map(rows.map((row) => [Number(row.product_id), Number(row.percent)]));
    for (const line of priced) line.byRules = Math.max(line.byRules, line.gross * (agreed.get(line.productId ?? 0) ?? 0) / 100);
  }
  const gross = priced.reduce((sum, line) => sum + line.gross, 0);
  const onLines = priced.reduce((sum, line) => sum + line.discount, 0);
  // Screens send the document discount with the lines' discounts in it.
  const discount = Math.max(Number(sale.discountAmount) || 0, onLines);
  const rate = Number(sale.exchangeRate) || 1;
  const tiers = rights.tiers.filter((tier) => gross * rate >= tier.minAmount);
  const lineLimit = Math.max(rights.maxLineDiscount, ...tiers.map((tier) => tier.maxLineDiscount));
  let docLimit = Math.max(rights.maxDocDiscount, ...tiers.map((tier) => tier.maxDocDiscount));
  if (sale.customerId) {
    const { rows: [customer] } = await db.execute(sql`SELECT max_discount_pct FROM customers WHERE id = ${sale.customerId} AND org_id = ${user.orgId}`);
    if (Number(customer?.max_discount_pct) > 0) docLimit = Math.min(docLimit, Number(customer.max_discount_pct));
  }
  // The product's own limit and the general one hold for everyone but administrators.
  const { rows: limits } = await db.execute(sql`
    SELECT p.id, LEAST(COALESCE(p.max_discount, 100), COALESCE((SELECT (s.settings ->> 'cap')::numeric FROM discount_settings s WHERE s.org_id = p.org_id), 100)) AS most
    FROM products p WHERE p.org_id = ${user.orgId} AND p.id = ANY(${`{${priced.flatMap((line) => line.productId ?? []).join(',')}}`}::int[])`);
  const mostOf = new Map(limits.map((row) => [Number(row.id), Number(row.most)]));
  let refusal: string | null = null;
  let linePct = 0;
  for (const line of priced) {
    const most = mostOf.get(line.productId ?? 0) ?? 100;
    if (line.gross > 0 && line.discount / line.gross * 100 > most + EPS) throw forbid(`أقصى خصم مسموح على «${line.productName ?? ''}» هو ${most}%`);
    const given = line.gross - line.byRules;
    const over = given > EPS ? (line.discount - line.byRules) / given * 100 : 0;
    if (over > lineLimit + EPS) {
      linePct = Math.max(linePct, over);
      refusal ??= `خصم «${line.productName ?? ''}» أكبر من المسموح لك (${lineLimit}%${line.byRules > EPS ? ' فوق الخصم التلقائي' : ''})`;
    }
  }
  const own = discount - priced.reduce((sum, line) => sum + Math.min(line.discount, line.byRules), 0);
  const docPct = gross > 0 && own / gross * 100 > docLimit + EPS ? own / gross * 100 : 0;
  if (docPct) refusal ??= `إجمالي الخصم ${(discount / gross * 100).toFixed(1)}% أكبر من المسموح (${docLimit}%)`;
  const excess = refusal ? { linePct, docPct, amount: gross * rate } : null;
  if (asking) return excess && { ...excess, requestId: null };
  const requestId = excess && await approvedRequest(user, sale, excess);
  if (excess && !requestId) throw forbid(`${refusal}. اطلب موافقة على الخصم`);

  if (sale.invoiceType === 'sale' && sale.status !== 'draft' && !rights.actions.includes('credit_sale')
    && (sale.paymentMethod === 'credit' || Number(sale.remainingAmount) > EPS)) throw forbid('ليس لديك صلاحية البيع الآجل؛ الفاتورة لازم تتسدد بالكامل');

  const products = priced.filter((line) => line.productId && line.quantity > 0);
  const covered = excess && { ...excess, requestId };
  if (!products.length) return covered;
  const { rows } = await db.execute(sql`
    SELECT p.id, p.sale_price, p.branch_prices ->> ${String(sale.warehouseId ?? '')} AS branch_price, p.price_tax_included AS included, p.notes,
      (SELECT t.value FROM tax_definitions t WHERE t.id = p.tax_id AND t.org_id = p.org_id) AS tax,
      (SELECT i.avg_cost FROM inventory i WHERE i.product_id = p.id AND i.org_id = p.org_id AND i.warehouse_id IS NOT DISTINCT FROM ${sale.warehouseId ?? null}::int LIMIT 1) AS cost,
      (SELECT json_agg(s.unit_price) FROM sales_invoice_items s JOIN sales_invoices d ON d.id = s.invoice_id
        WHERE d.id = ${sale.sourceDocumentId ?? null}::int AND d.org_id = p.org_id AND s.product_id = p.id) AS agreed
    FROM products p WHERE p.org_id = ${user.orgId} AND p.id = ANY(${`{${products.map((line) => line.productId).join(',')}}`}::int[])
  `);
  const share = gross > 0 ? (discount - onLines) / gross : 0; // the document's own discount, spread
  for (const line of products) {
    const product = rows.find((row) => Number(row.id) === line.productId);
    if (!product) continue;
    // A price that holds its tax goes on the document before tax.
    const untaxed = (price: number) => (product.included === true ? price / (1 + (Number(product.tax) || 0) / 100) : price);
    if (!rights.actions.includes('edit_price')) {
      // The list price, the branch's, or what its quotation or order agreed; foreign prices are rounded.
      const listed = [untaxed(Number(product.sale_price)) / rate, untaxed(Number(product.branch_price)), ...((product.agreed as string[] | null) ?? []).map(Number)].filter((price) => price > 0);
      if (listed.length && !listed.some((price) => Math.abs(price - line.price) <= Math.max(EPS, price * 0.002))) throw forbid(`ليس لديك صلاحية تعديل السعر: «${line.productName ?? ''}» سعره ${listed[0].toFixed(2)}`);
    }
    const net = (line.price - line.discount / line.quantity - line.price * share) * rate;
    // The card's lowest sale price holds for everyone but administrators.
    const lowest = untaxed(Number(readProductNotes(product.notes).minSalePrice) || 0);
    if (lowest > 0 && net < lowest - EPS) throw forbid(`سعر «${line.productName ?? ''}» أقل من أقل سعر بيع له (${(product.included === true ? lowest * (1 + (Number(product.tax) || 0) / 100) : lowest).toFixed(2)})`);
    if (!rights.actions.includes('below_cost') && Number(product.cost) > 0 && net < Number(product.cost) - EPS) throw forbid(`«${line.productName ?? ''}» أقل من التكلفة، وليس لديك صلاحية البيع تحت التكلفة`);
  }
  return covered;
}
