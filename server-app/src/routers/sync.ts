import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure, adminProcedure } from '../trpc.js';
import { db } from '../db.js';
import { activateBranch, CLOCK_WARNING_SECONDS, createBranchDatabase, issueBranchToken, syncOnce } from '../services/syncTransport.js';

/**
 * Branch sync settings and status (migrations 0100, 0101 and 0163).
 *
 * This database's role, the sites (the head office and the branches), the site
 * of each warehouse (and so of its books: only the site's database adds in
 * them), and the state of the change queue. Sending the queue is the sync
 * service (a later phase); until then the queue only grows.
 */

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  const value = result as { rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
  return Array.isArray(value) ? value : (value.rows ?? []);
}

const iso = (value: unknown) => (value ? new Date(String(value)).toISOString() : null);

/** The documents a branch owns until it hands them over (0164). */
const DOCUMENT_TABLES = {
  sale: 'sales_invoices', purchase: 'purchase_invoices', entry: 'journal_entries', stock: 'stock_vouchers',
  receipt: 'receipt_vouchers', payment: 'payment_vouchers', count: 'inventory_counts',
} as const;

/** Each document table's number, date and book columns. */
const DOC_COLUMNS: Record<keyof typeof DOCUMENT_TABLES, { number: string; date: string; book: string }> = {
  sale: { number: 'invoice_number', date: 'invoice_date', book: 'journal_id' },
  purchase: { number: 'invoice_number', date: 'invoice_date', book: 'journal_id' },
  entry: { number: 'entry_number', date: 'entry_date', book: 'journal_id' },
  stock: { number: 'voucher_number', date: 'voucher_date', book: 'source_journal_id' },
  receipt: { number: 'voucher_number', date: 'voucher_date', book: 'journal_id' },
  payment: { number: 'voucher_number', date: 'voucher_date', book: 'journal_id' },
  count: { number: 'count_number', date: 'created_at', book: 'journal_id' },
};
const docTable = z.enum(Object.keys(DOCUMENT_TABLES) as [keyof typeof DOCUMENT_TABLES, ...Array<keyof typeof DOCUMENT_TABLES>]);

/** Sites are set at the head office; a branch database only shows them. */
async function assertHeadOffice() {
  const [node] = rowsOf(await db.execute(sql`SELECT role FROM sync_node WHERE id = 1`));
  if (node?.role === 'branch') throw new Error('المواقع ومواقع المخازن تُحدَّد في المركز الرئيسي فقط. هذا الجهاز سيرفر فرع.');
}

const siteId = z.number().int().min(1).max(32000);

export const syncRouter = router({
  status: protectedProcedure.query(async ({ ctx }) => {
    const [node] = rowsOf(await db.execute(sql`
      SELECT n.node_id, n.role, n.center_url, n.registered_at, n.site_id, s.name AS site_name, s.code AS site_code,
             n.last_push_at, n.last_pull_at, n.last_error, n.clock_skew_seconds, s.status AS site_status
      FROM sync_node n LEFT JOIN sync_sites s ON s.id = n.site_id WHERE n.id = 1
    `));
    const [outbox] = rowsOf(await db.execute(sql`
      SELECT
        count(*) FILTER (WHERE sent_at IS NULL)                        AS pending,
        count(*) FILTER (WHERE sent_at IS NOT NULL)                    AS sent,
        count(*) FILTER (WHERE sent_at IS NULL AND last_error IS NOT NULL) AS failing,
        min(created_at) FILTER (WHERE sent_at IS NULL)                 AS oldest_pending,
        max(sent_at)                                                   AS last_sent
      FROM sync_outbox
    `));
    const [inbox] = rowsOf(await db.execute(sql`
      SELECT count(*) AS applied, max(applied_at) AS last_applied FROM sync_inbox
    `));
    const pendingByTable = rowsOf(await db.execute(sql`
      SELECT table_name, count(*) AS pending
      FROM sync_outbox WHERE sent_at IS NULL
      GROUP BY table_name ORDER BY count(*) DESC
    `)).map((row) => ({ table: String(row.table_name), pending: Number(row.pending) }));
    const warehouses = rowsOf(await db.execute(sql`
      SELECT w.id, w.code, w.name, w.site_id,
             (SELECT count(*) FROM document_journals j WHERE j.warehouse_id = w.id AND j.is_active AND j.site_id IS NULL) AS books
      FROM warehouses w
      WHERE w.org_id = ${ctx.user.orgId}
      ORDER BY w.code, w.id
    `)).map((row) => ({
      id: Number(row.id),
      code: String(row.code ?? ''),
      name: String(row.name ?? ''),
      siteId: row.site_id == null ? 0 : Number(row.site_id),
      books: Number(row.books),
    }));
    const sites = rowsOf(await db.execute(sql`
      SELECT s.id, s.code, s.name, s.node_id, s.status, s.registered_at, s.last_seen_at, s.clock_skew_seconds, s.key_hash IS NOT NULL AS has_key,
             (SELECT count(*) FROM warehouses w WHERE COALESCE(w.site_id, 0) = s.id AND w.org_id = ${ctx.user.orgId}) AS warehouses,
             (SELECT count(*) FROM document_journals j LEFT JOIN warehouses w ON w.id = j.warehouse_id
               WHERE j.org_id = ${ctx.user.orgId} AND j.is_active AND COALESCE(j.site_id, w.site_id, 0) = s.id) AS books
      FROM sync_sites s ORDER BY s.id
    `)).map((row) => ({
      id: Number(row.id),
      code: String(row.code),
      name: String(row.name),
      registered: row.node_id != null,
      self: row.node_id != null && String(row.node_id) === String(node?.node_id),
      status: String(row.status) as 'active' | 'stopped',
      registeredAt: iso(row.registered_at),
      lastSeenAt: iso(row.last_seen_at),
      clockSkew: row.clock_skew_seconds == null ? null : Number(row.clock_skew_seconds),
      hasKey: row.has_key === true,
      warehouses: Number(row.warehouses),
      books: Number(row.books),
    }));
    const role = String(node?.role ?? 'standalone') as 'standalone' | 'center' | 'branch';
    return {
      node: {
        nodeId: String(node?.node_id ?? ''),
        role,
        siteId: Number(node?.site_id ?? 0),
        siteName: node?.site_name ? String(node.site_name) : 'المركز الرئيسي',
        siteCode: node?.site_code ? String(node.site_code) : 'HQ',
        centerUrl: node?.center_url ? String(node.center_url) : null,
        registeredAt: iso(node?.registered_at),
        lastPushAt: iso(node?.last_push_at),
        lastPullAt: iso(node?.last_pull_at),
        lastError: node?.last_error ? String(node.last_error) : null,
        clockSkew: node?.clock_skew_seconds == null ? null : Number(node.clock_skew_seconds),
        stopped: node?.site_status === 'stopped',
      },
      clockWarningSeconds: CLOCK_WARNING_SECONDS,
      /** Sites and warehouse sites are set here only at the head office. */
      canManage: role !== 'branch',
      outbox: {
        pending: Number(outbox?.pending ?? 0),
        sent: Number(outbox?.sent ?? 0),
        failing: Number(outbox?.failing ?? 0),
        oldestPendingAt: iso(outbox?.oldest_pending),
        lastSentAt: iso(outbox?.last_sent),
      },
      inbox: {
        applied: Number(inbox?.applied ?? 0),
        lastAppliedAt: iso(inbox?.last_applied),
      },
      pendingByTable,
      sites,
      warehouses,
      // Branch servers send and receive every 30 seconds (services/syncTransport.ts).
      serviceAvailable: true,
    };
  }),

  /**
   * Sets this database's role. Not offered on the screen: a branch database
   * comes from the head office's branch package (a later phase). Kept for
   * tests and support. A branch names its site.
   */
  setRole: adminProcedure
    .input(z.object({
      role: z.enum(['standalone', 'center', 'branch']),
      centerUrl: z.string().trim().max(500).optional().nullable(),
      siteId: siteId.optional(),
    }))
    .mutation(async ({ input }) => {
      if (input.role === 'branch' && !input.centerUrl) {
        throw new Error('سيرفر الفرع يحتاج عنوان المركز الرئيسي');
      }
      if (input.role === 'branch' && input.siteId) {
        const [site] = rowsOf(await db.execute(sql`SELECT id FROM sync_sites WHERE id = ${input.siteId}`));
        if (!site) throw new Error('الموقع غير موجود');
      }
      await db.execute(sql`
        UPDATE sync_node
        SET role = ${input.role},
            center_url = ${input.role === 'branch' ? input.centerUrl ?? null : null},
            site_id = ${input.role === 'branch' ? input.siteId ?? 0 : 0}
        WHERE id = 1
      `);
      if (input.role === 'branch' && input.siteId) {
        await db.execute(sql`
          UPDATE sync_sites SET node_id = (SELECT node_id FROM sync_node WHERE id = 1), registered_at = COALESCE(registered_at, now())
          WHERE id = ${input.siteId}
        `);
      }
      return { success: true };
    }),

  /** At the head office: a branch's key, as a token to activate its server with (a new key stops the old one). */
  issueBranchToken: adminProcedure
    .input(z.object({ siteId, centerUrl: z.string().trim().url('اكتب عنوان المركز الرئيسي كاملًا، مثل https://hq.example.com:3000').max(500) }))
    .mutation(async ({ input }) => ({ token: await issueBranchToken(input.siteId, input.centerUrl) })),

  /** On a branch server (a restored copy of the head office's database): becomes its site's server. */
  /** «سجل عمليات المزامنة»: the latest 200 entries. */
  log: adminProcedure.query(async () => {
    const found = ((await db.execute(sql`
      SELECT l.id, l.at, l.site_id, s.name AS site_name, l.event, l.sent, l.received, l.ok, l.detail
      FROM sync_log l LEFT JOIN sync_sites s ON s.id = l.site_id ORDER BY l.id DESC LIMIT 200`)) as unknown as { rows: Array<Record<string, unknown>> }).rows;
    return found.map((r) => ({ id: Number(r.id), at: new Date(String(r.at)).toISOString(), site: r.site_name ? String(r.site_name) : r.site_id == null ? null : String(r.site_id),
      event: String(r.event), sent: Number(r.sent), received: Number(r.received), ok: r.ok === true, detail: r.detail ? String(r.detail) : null }));
  }),

  /** «إنشاء قاعدة الفرع»: one file, the backup with its key, for the branch server. */
  createBranchDatabase: adminProcedure
    .input(z.object({ siteId, centerUrl: z.string().trim().url('اكتب عنوان المركز الرئيسي كاملًا، مثل https://hq.example.com:3000').max(500) }))
    .mutation(({ ctx, input }) => createBranchDatabase(input.siteId, input.centerUrl, ctx.user?.id ?? null)),

  activateBranch: adminProcedure
    .input(z.object({ token: z.string().trim().min(20).max(4000) }))
    .mutation(({ input }) => activateBranch(input.token)),

  /** On a branch server: exchange with the head office now. */
  syncNow: protectedProcedure.mutation(() => syncOnce()),

  /** Adds a site, or renames one (the head office's code stays HQ). */
  saveSite: adminProcedure
    .input(z.object({
      id: z.number().int().min(0).optional(),
      code: z.string().trim().min(1, 'اكتب كود الموقع').max(10).regex(/^[A-Za-z0-9_-]+$/, 'كود الموقع حروف إنجليزية وأرقام فقط'),
      name: z.string().trim().min(1, 'اكتب اسم الموقع').max(150),
    }))
    .mutation(async ({ input }) => {
      await assertHeadOffice();
      const code = input.id === 0 ? 'HQ' : input.code.toUpperCase();
      const [taken] = rowsOf(await db.execute(sql`
        SELECT id FROM sync_sites WHERE upper(code) = ${code} AND id <> ${input.id ?? -1}
      `));
      if (taken) throw new Error(`الكود ${code} مستخدم لموقع آخر`);
      if (input.id != null) {
        const updated = rowsOf(await db.execute(sql`
          UPDATE sync_sites SET code = ${code}, name = ${input.name} WHERE id = ${input.id} RETURNING id
        `));
        if (!updated.length) throw new Error('الموقع غير موجود');
        return { id: input.id };
      }
      // The next number, taken while no other site is being added. At most 20 branches (their id ranges).
      const [made] = await db.transaction(async (tx) => {
        await tx.execute(sql`LOCK TABLE sync_sites IN SHARE ROW EXCLUSIVE MODE`);
        const [top] = rowsOf(await tx.execute(sql`SELECT COALESCE(max(id), 0) AS id FROM sync_sites`));
        if (Number(top.id) >= 20) throw new Error('الحد الأقصى 20 فرعًا');
        return rowsOf(await tx.execute(sql`
        INSERT INTO sync_sites (id, code, name)
        VALUES ((SELECT COALESCE(max(id), 0) + 1 FROM sync_sites), ${code}, ${input.name})
        RETURNING id
      `));
      });
      return { id: Number(made.id) };
    }),

  /** Removes a branch site that nothing uses and no database is registered on. */
  removeSite: adminProcedure
    .input(z.object({ id: siteId }))
    .mutation(async ({ input }) => {
      await assertHeadOffice();
      const [site] = rowsOf(await db.execute(sql`
        SELECT node_id,
               (SELECT count(*) FROM warehouses WHERE site_id = ${input.id}) AS stores,
               (SELECT count(*) FROM document_journals WHERE site_id = ${input.id}) AS books
        FROM sync_sites WHERE id = ${input.id}
      `));
      if (!site) throw new Error('الموقع غير موجود');
      if (site.node_id) throw new Error('لا يُحذف موقع مسجَّل عليه سيرفر فرع');
      if (Number(site.stores) || Number(site.books)) throw new Error('لا يُحذف موقع له مخازن أو دفاتر: انقلها لموقع آخر أولًا');
      await db.execute(sql`DELETE FROM sync_sites WHERE id = ${input.id}`);
      return { success: true };
    }),

  /** Stops a branch site, or lets it work again. */
  setSiteStatus: adminProcedure
    .input(z.object({ id: siteId, status: z.enum(['active', 'stopped']) }))
    .mutation(async ({ input }) => {
      await assertHeadOffice();
      const updated = rowsOf(await db.execute(sql`
        UPDATE sync_sites SET status = ${input.status} WHERE id = ${input.id} RETURNING id
      `));
      if (!updated.length) throw new Error('الموقع غير موجود');
      return { success: true };
    }),

  /**
   * A branch hands documents it owns over to the head office, which then
   * reviews, edits and posts them; the branch only reads them from then on.
   * The database refuses anything but the owning branch (0164).
   */
  transferToHeadOffice: protectedProcedure
    .input(z.object({
      table: docTable,
      ids: z.array(z.number().int().positive()).min(1).max(5000),
    }))
    .mutation(async ({ ctx, input }) => {
      const table = DOCUMENT_TABLES[input.table];
      const [mine] = rowsOf(await db.execute(sql`
        SELECT count(*) AS n FROM ${sql.identifier(table)} WHERE id IN ${sql`(${sql.join(input.ids.map((id) => sql`${id}`), sql`, `)})`} AND org_id = ${ctx.user.orgId}
      `));
      if (Number(mine?.n ?? 0) !== new Set(input.ids).size) throw new Error('بعض المستندات غير موجودة');
      return db.transaction(async (tx) => {
        let transferred = 0;
        for (const id of input.ids) {
          const [row] = rowsOf(await tx.execute(sql`SELECT onesoft_transfer_to_head_office(${table}, ${id}, ${ctx.user.id}) AS moved`));
          if (row?.moved === true) transferred++;
        }
        return { transferred, already: input.ids.length - transferred };
      });
    }),

  /**
   * Who owns a document, as its screen shows it: here (editable), the head
   * office (handed over) or a branch (not handed over yet), and when it goes.
   */
  ownership: protectedProcedure
    .input(z.object({ table: docTable, id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const table = sql.identifier(DOCUMENT_TABLES[input.table]);
      const [row] = rowsOf(await db.execute(sql`
        SELECT d.owner_site_id, d.transfer_due_at, d.transferred_at, s.name AS owner_name,
               onesoft_self_site() AS self_site, n.role, now() AS now
        FROM ${table} d LEFT JOIN sync_sites s ON s.id = d.owner_site_id, sync_node n
        WHERE d.id = ${input.id} AND d.org_id = ${ctx.user.orgId} AND n.id = 1
      `));
      if (!row) return null;
      const owner = Number(row.owner_site_id);
      const self = Number(row.self_site);
      const due = iso(row.transfer_due_at);
      return {
        role: String(row.role) as 'standalone' | 'center' | 'branch',
        owner,
        ownerName: String(row.owner_name ?? 'المركز الرئيسي'),
        here: owner === self && !(row.role === 'branch' && due && new Date(due) < new Date(String(row.now))),
        dueAt: due,
        transferredAt: iso(row.transferred_at),
        serverNow: iso(row.now),
      };
    }),

  /** Ownership of many documents at once, for the badges in a document list. */
  ownershipOf: protectedProcedure
    .input(z.object({ table: docTable, ids: z.array(z.number().int().positive()).max(2000) }))
    .query(async ({ ctx, input }) => {
      const [node] = rowsOf(await db.execute(sql`SELECT role, onesoft_self_site() AS self, now() AS now FROM sync_node WHERE id = 1`));
      const role = String(node?.role ?? 'standalone') as 'standalone' | 'center' | 'branch';
      if (role === 'standalone' || !input.ids.length) return { role, rows: [] };
      const table = sql.identifier(DOCUMENT_TABLES[input.table]);
      const self = Number(node.self); const now = new Date(String(node.now));
      const rows = rowsOf(await db.execute(sql`
        SELECT d.id, d.owner_site_id, d.transfer_due_at, d.transferred_at, s.name AS owner_name
        FROM ${table} d LEFT JOIN sync_sites s ON s.id = d.owner_site_id
        WHERE d.org_id = ${ctx.user.orgId} AND d.id IN (${sql.join(input.ids.map((id) => sql`${id}`), sql`, `)})
      `)).map((row) => {
        const owner = Number(row.owner_site_id); const due = iso(row.transfer_due_at);
        return { id: Number(row.id), owner, ownerName: String(row.owner_name ?? ''), dueAt: due, transferredAt: iso(row.transferred_at),
          here: owner === self && !(role === 'branch' && due && new Date(due) < now) };
      });
      return { role, rows };
    }),

  /** A branch's documents not handed over yet, to hand over by book, period or number range. */
  pendingHandover: protectedProcedure
    .input(z.object({
      table: docTable,
      journalId: z.number().int().positive().optional(),
      fromDate: z.string().optional(),
      toDate: z.string().optional(),
      fromNumber: z.string().trim().max(100).optional(),
      toNumber: z.string().trim().max(100).optional(),
    }))
    .query(async ({ ctx, input }) => {
      const c = DOC_COLUMNS[input.table];
      const t = sql.identifier(DOCUMENT_TABLES[input.table]);
      const num = sql.identifier(c.number); const day = sql.identifier(c.date); const book = sql.identifier(c.book);
      const rows = rowsOf(await db.execute(sql`
        SELECT d.id, d.${num} AS number, to_char(d.${day}, 'YYYY-MM-DD') AS day, d.transfer_due_at, j.name AS book, d.${book} AS journal_id
        FROM ${t} d LEFT JOIN document_journals j ON j.id = d.${book}
        WHERE d.org_id = ${ctx.user.orgId}
          AND d.owner_site_id = onesoft_self_site() AND d.owner_site_id <> 0
          ${input.journalId ? sql`AND d.${book} = ${input.journalId}` : sql``}
          ${input.fromDate ? sql`AND d.${day}::date >= ${input.fromDate}::date` : sql``}
          ${input.toDate ? sql`AND d.${day}::date <= ${input.toDate}::date` : sql``}
        ORDER BY d.${day}, d.id
        LIMIT 5000
      `));
      // Number range compared naturally (S9 before S10).
      const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
      return rows
        .map((row) => ({ id: Number(row.id), number: String(row.number ?? ''), day: String(row.day ?? ''), book: String(row.book ?? ''), journalId: row.journal_id == null ? null : Number(row.journal_id), dueAt: iso(row.transfer_due_at) }))
        .filter((row) => (!input.fromNumber || natural(row.number, input.fromNumber) >= 0) && (!input.toNumber || natural(row.number, input.toNumber) <= 0));
    }),

  /** Hands over now what is due (the branch server also does this every minute). */
  transferDue: protectedProcedure.mutation(async () => {
    const [row] = rowsOf(await db.execute(sql`SELECT onesoft_transfer_due() AS moved`));
    return { transferred: Number(row?.moved ?? 0) };
  }),

  /** The site of a warehouse, and so of its books (0 = the head office). */
  setWarehouseSite: adminProcedure
    .input(z.object({ warehouseId: z.number().int().positive(), siteId: z.number().int().min(0) }))
    .mutation(async ({ ctx, input }) => {
      await assertHeadOffice();
      const [warehouse] = rowsOf(await db.execute(sql`
        SELECT id FROM warehouses WHERE id = ${input.warehouseId} AND org_id = ${ctx.user.orgId}
      `));
      if (!warehouse) throw new Error('المخزن غير موجود');
      if (input.siteId) {
        const [site] = rowsOf(await db.execute(sql`SELECT id FROM sync_sites WHERE id = ${input.siteId}`));
        if (!site) throw new Error('الموقع غير موجود');
      }
      await db.execute(sql`
        UPDATE warehouses SET site_id = ${input.siteId || null} WHERE id = ${input.warehouseId}
      `);
      return { success: true };
    }),
});
