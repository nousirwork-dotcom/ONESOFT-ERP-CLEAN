import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { adminProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { ACTIONS, APPROVABLE, FIELDS, groupIdsOf, isAdmin, RIGHTS, ROLE_RIGHTS, rightsOf, rightsSchema, SCREENS, type Rights } from '../lib/permissions.js';

const target = z.object({ kind: z.enum(['group', 'user']), id: z.number().int().positive() });
type Target = z.infer<typeof target>;

/** The group or user must belong to the organization. */
async function assertTarget(orgId: number, { kind, id }: Target) {
  const { rows: [row] } = await db.execute(kind === 'group'
    ? sql`SELECT name, '' AS role FROM user_groups WHERE id = ${id} AND org_id = ${orgId} AND is_active`
    : sql`SELECT name, role::text FROM users WHERE id = ${id} AND org_id = ${orgId}`);
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: kind === 'group' ? 'المجموعة غير موجودة' : 'المستخدم غير موجود' });
  return { name: String(row.name), role: String(row.role) };
}

const stored = async ({ kind, id }: Target): Promise<Rights | null> => {
  const { rows: [row] } = await db.execute(sql`SELECT rights FROM permission_sets WHERE ${kind === 'group' ? sql`group_id` : sql`user_id`} = ${id}`);
  return (row?.rights as Rights | undefined) ?? null;
};

/** The permissions screen. Rights are enforced in lib/permissions.ts. */
export const permissionsRouter = router({
  catalog: adminProcedure.query(() => ({
    screens: Object.entries(SCREENS).map(([key, [section, label, rights]]) => ({ key, section, label, rights: [...rights], approvable: (APPROVABLE as string[]).includes(key) })),
    rights: [...RIGHTS],
    actions: Object.entries(ACTIONS).map(([key, label]) => ({ key, label })),
    fields: Object.entries(FIELDS).map(([key, [section, label]]) => ({ key, section, label })),
    templates: Object.entries(ROLE_RIGHTS).map(([key, { label, rights }]) => ({ key, label, rights })),
  })),

  targets: adminProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT 'group' AS kind, g.id, g.name, g.code, s.id IS NOT NULL AS configured, NULL AS role,
        (SELECT count(*)::int FROM user_group_members m WHERE m.group_id = g.id) AS members
      FROM user_groups g LEFT JOIN permission_sets s ON s.group_id = g.id WHERE g.org_id = ${ctx.user.orgId} AND g.is_active
      UNION ALL
      SELECT 'user', u.id, u.name, u.username, s.id IS NOT NULL, u.role::text, 0
      FROM users u LEFT JOIN permission_sets s ON s.user_id = u.id WHERE u.org_id = ${ctx.user.orgId} AND u.is_active
      ORDER BY 1, 3
    `);
    return rows.map((row) => ({
      kind: row.kind as 'group' | 'user', id: Number(row.id), name: String(row.name), code: String(row.code ?? ''), configured: row.configured === true,
      members: Number(row.members), isAdmin: row.role === 'admin' || row.role === 'superadmin',
    }));
  }),

  get: adminProcedure.input(target).query(async ({ ctx, input }) => {
    const { name, role } = await assertTarget(ctx.user.orgId, input);
    const groups = input.kind === 'user' ? await groupIdsOf({ id: input.id, orgId: ctx.user.orgId }) : [];
    const { rows } = await db.execute(sql`SELECT name FROM user_groups WHERE id = ANY(${`{${groups.join(',')}}`}::int[]) ORDER BY name`);
    return {
      name, isAdmin: isAdmin({ role }), rights: await stored(input), groups: rows.map((row) => String(row.name)),
      /** What the user can really do now, groups included. */
      effective: input.kind === 'user' ? await rightsOf({ id: input.id, orgId: ctx.user.orgId, role }) : null,
      inherited: input.kind === 'user' ? (await rightsOf({ id: input.id, orgId: ctx.user.orgId, role }, true)).screens : {},
    };
  }),

  save: adminProcedure.input(target.extend({ rights: rightsSchema })).mutation(async ({ ctx, input }) => {
    await assertTarget(ctx.user.orgId, input);
    const column = input.kind === 'group' ? sql`group_id` : sql`user_id`;
    await db.execute(sql`
      INSERT INTO permission_sets (org_id, ${column}, rights, updated_by) VALUES (${ctx.user.orgId}, ${input.id}, ${JSON.stringify(input.rights)}::jsonb, ${ctx.user.id})
      ON CONFLICT (${column}) DO UPDATE SET rights = EXCLUDED.rights, updated_by = EXCLUDED.updated_by, updated_at = now()
    `);
    return { success: true };
  }),

  /** A group or user back to having none of its own. */
  clear: adminProcedure.input(target).mutation(async ({ ctx, input }) => {
    await assertTarget(ctx.user.orgId, input);
    await db.execute(sql`DELETE FROM permission_sets WHERE ${input.kind === 'group' ? sql`group_id` : sql`user_id`} = ${input.id}`);
    return { success: true };
  }),
});
