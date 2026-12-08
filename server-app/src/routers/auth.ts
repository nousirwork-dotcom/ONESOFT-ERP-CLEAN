import { z } from 'zod';
import { router, publicProcedure, protectedProcedure } from '../trpc.js';
import { TRPCError } from '@trpc/server';
import { db } from '../db.js';
import { closedFor } from '../lib/apps.js';
import { isAdmin, rightsOf } from '../lib/permissions.js';
import { users, organizations, appSettings, userGroups, userGroupMembers } from '../schema.js';
import { and, eq } from 'drizzle-orm';
import { verifyPassword, getAuthCookieOptions } from '../auth.js';
import { ENV } from '../env.js';
import { ensureTrialState, isTrialExpired, markTrialExpiredIfNeeded } from '../lib/trial.js';

export const authRouter = router({

  me: publicProcedure.query(async ({ ctx }) => {
    if (!ctx.user) return null;
    const [groups, directPermissions] = await Promise.all([
      db.select({
        id: userGroups.id,
        code: userGroups.code,
        name: userGroups.name,
      })
        .from(userGroupMembers)
        .innerJoin(userGroups, eq(userGroups.id, userGroupMembers.groupId))
        .where(and(
          eq(userGroupMembers.orgId, ctx.user.orgId),
          eq(userGroupMembers.memberType, 'user'),
          eq(userGroupMembers.memberUserId, ctx.user.id),
          eq(userGroups.isActive, true),
        ))
        .orderBy(userGroups.name),
      Promise.resolve((ctx.user.extraPermissions ?? {}) as Record<string, boolean>),
    ]);
    return {
      id:               ctx.user.id,
      name:             ctx.user.name,
      username:         ctx.user.username,
      role:             ctx.user.role,
      orgId:            ctx.user.orgId,
      groups,
      extraPermissions: directPermissions,
      permissions: {
        ...directPermissions,
        ...(ctx.user.role === 'admin' || ctx.user.role === 'superadmin'
          ? { users_view: true, users_create: true, users_edit: true, permissions_manage: true, company_view: true, company_edit: true, zatca_manage: true }
          : {}),
      },
      canBeSalesperson: ctx.user.canBeSalesperson ?? false,
      mustChangePassword: ctx.user.forcePasswordChange === true,
      rights: { isAdmin: isAdmin(ctx.user), closedApps: await closedFor(ctx.user.orgId), ...await rightsOf(ctx.user) },
      defaultWarehouseId: ctx.user.defaultWarehouseId ?? null,
    };
  }),

  // ── حالة كلمة مرور المدير (هل تم تعيينها؟) ──────────────────────────────
  adminPasswordStatus: protectedProcedure.query(async ({ ctx }) => {
    const [user, org] = await Promise.all([
      db.query.users.findFirst({ where: eq(users.id, ctx.user.id) }),
      db.query.organizations.findFirst({
        where: eq(organizations.id, ctx.user.orgId),
        columns: { status: true, createdAt: true, subscriptionExpiry: true },
      }),
    ]);

    let trialDaysLeft: number | null = null;
    let isTrial = false;
    if (org?.status === 'trial') {
      const trialState = markTrialExpiredIfNeeded(ensureTrialState(org.createdAt));
      isTrial = true;
      const msLeft = new Date(trialState.trialExpiresAt).getTime() - Date.now();
      trialDaysLeft = Math.max(0, Math.ceil(msLeft / (1000 * 60 * 60 * 24)));
      if (isTrialExpired(trialState)) trialDaysLeft = 0;
    }

    return {
      passwordStatus: (user?.passwordStatus ?? 'set') as 'not_set' | 'set',
      isAdmin:        ctx.user.role === 'admin' || ctx.user.role === 'superadmin',
      isTrial,
      trialDaysLeft,
    };
  }),

  // ── تسجيل الخروج ─────────────────────────────────────────────────────────────
  logout: publicProcedure.mutation(({ ctx }) => {
    ctx.res.clearCookie(ENV.cookieName, getAuthCookieOptions(ctx.req));
    return { success: true };
  }),

  // ── إعدادات تسجيل الدخول (عامة — لشاشة الدخول) ─────────────────────────────
  getLoginSettings: publicProcedure
    .input(z.object({ orgCode: z.string().optional() }))
    .query(async ({ input }) => {
      const dflt = 'username' as const;
      if (!input.orgCode) return { loginMethod: dflt };
      try {
        const org = await db.query.organizations.findFirst({
          where: eq(organizations.code, input.orgCode.toUpperCase()),
          columns: { id: true },
        });
        if (!org) return { loginMethod: dflt };
        const row = await db.query.appSettings.findFirst({
          where: and(eq(appSettings.orgId, org.id), eq(appSettings.key, 'security.login_method')),
        });
        if (!row?.value) return { loginMethod: dflt };
        return { loginMethod: JSON.parse(row.value) as 'username' | 'username_or_email' | 'email' };
      } catch {
        return { loginMethod: dflt };
      }
    }),

  // ── التحقق من صلاحية المسؤول (بدون إنشاء جلسة) ────────────────────────────
  // يُستخدم لحماية زر "تغيير المؤسسة" في شاشة الدخول
  verifyAdminPassword: publicProcedure
    .input(z.object({
      username: z.string().min(1),
      password: z.string(),
    }))
    .mutation(async ({ input }) => {
      const user = await db.query.users.findFirst({
        where: and(
          eq(users.username, input.username),
          eq(users.isActive, true),
        ),
      });

      if (!user || (user.role !== 'admin' && user.role !== 'superadmin')) {
        throw new TRPCError({
          code:    'UNAUTHORIZED',
          message: 'المستخدم غير موجود أو لا يملك صلاحية المسؤول',
        });
      }

      const valid = await verifyPassword(input.password, user.passwordHash);
      if (!valid) {
        throw new TRPCError({
          code:    'UNAUTHORIZED',
          message: 'كلمة المرور غير صحيحة',
        });
      }

      return { ok: true, name: user.name };
    }),
});
