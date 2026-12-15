import { initTRPC, TRPCError } from '@trpc/server';
import superjson from 'superjson';
import type { Request, Response } from 'express';
import { getUserFromRequest } from './auth.js';
import type { User } from './schema.js';
import { getLicense } from './lib/license.js';
import { assertAppOpen } from './lib/apps.js';
import { assertAllowed, visibleTo } from './lib/permissions.js';
import { getTrialState, isTrialExpired, markTrialExpiredIfNeeded } from './lib/trial.js';
import { randomBytes } from 'node:crypto';
import { logger } from './logger.js';

export type Context = {
  req: Request;
  res: Response;
  user: User | null;
};

export async function createContext({ req, res }: { req: Request; res: Response }): Promise<Context> {
  const user = await getUserFromRequest(req);
  return { req, res, user };
}

/**
 * An error nobody meant (a fault, not a refusal) gets a reference, is written to the log with
 * it, and goes back with it: the program shows it in its error window, and the log has the rest.
 * Its technical trace goes back only to an administrator.
 */
const t = initTRPC.context<Context>().create({
  transformer: superjson,
  errorFormatter({ shape, error, path, ctx }) {
    if (error.code !== 'INTERNAL_SERVER_ERROR') return shape;
    const ref = randomBytes(4).toString('hex').toUpperCase();
    // The deepest cause is the database's or the system's own error: its words, and its code
    // (23505, ECONNREFUSED…) that the program explains. The query around it is for the log only.
    let cause: Error = error; while (cause.cause instanceof Error) cause = cause.cause;
    const code = String((cause as { code?: unknown }).code ?? '') || undefined;
    logger.error('api', `[${ref}] ${path ?? '?'}: ${cause.message}`, { ref, path, code, query: error.message === cause.message ? undefined : error.message.slice(0, 2000), user: ctx?.user?.id ?? null, org: ctx?.user?.orgId ?? null, stack: cause.stack });
    const admin = ctx?.user?.role === 'admin' || ctx?.user?.role === 'superadmin';
    // `code` is tRPC's own (INTERNAL_SERVER_ERROR): the database's goes beside it.
    return { ...shape, message: cause.message || shape.message, data: { ...shape.data, ref, dbCode: code, stack: admin ? cause.stack : undefined } };
  },
});

export const router = t.router;

/** SQLSTATE raised by onesoft_assert_journal_writable (migration 0101). */
export const JOURNAL_OWNERSHIP_SQLSTATE = 'OSJ01';

/** Finds the database error raised for a branch-owned journal, through any wrapping. */
export function findJournalOwnershipError(error: unknown): { message: string } | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 6; depth++) {
    const candidate = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (candidate.code === JOURNAL_OWNERSHIP_SQLSTATE && typeof candidate.message === 'string') {
      return { message: candidate.message };
    }
    current = candidate.cause;
  }
  return null;
}

// A write into a journal owned by another branch is refused by the database.
// Surface it as a clear FORBIDDEN message instead of a generic server error.
const journalOwnershipErrors = t.middleware(async ({ next }) => {
  const result = await next();
  if (!result.ok) {
    const failure = (result as { error?: unknown }).error;
    const ownership = findJournalOwnershipError(failure);
    if (ownership) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: ownership.message,
        cause: failure instanceof Error ? failure : undefined,
      });
    }
  }
  return result;
});

const baseProcedure = t.procedure.use(journalOwnershipErrors);
export const publicProcedure = baseProcedure;

const EXPIRED_TRIAL_ALLOWED_PROCEDURES = new Set([
  'auth.adminPasswordStatus',
]);

function assertTrialAccess(path: string): void {
  const persistedTrialState = getTrialState();
  const trialState = persistedTrialState
    ? markTrialExpiredIfNeeded(persistedTrialState)
    : null;
  const hasValidLicense = getLicense().valid;
  if (
    trialState &&
    isTrialExpired(trialState) &&
    !hasValidLicense &&
    !EXPIRED_TRIAL_ALLOWED_PROCEDURES.has(path)
  ) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'انتهت الفترة التجريبية. يرجى تفعيل الترخيص أو طلب التمديد.',
    });
  }
}

const requireAuth = t.middleware(async ({ ctx, next, path, type, getRawInput }) => {
  if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'يجب تسجيل الدخول أولاً' });
  assertTrialAccess(path);
  await assertAppOpen(ctx.user.orgId, path, type);
  await assertAllowed(ctx.user, path, type, getRawInput);
  const result = await next({ ctx: { ...ctx, user: ctx.user } });
  if (result.ok) result.data = await visibleTo(ctx.user, path, type, result.data);
  return result;
});

const requireAdmin = t.middleware(({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'يجب تسجيل الدخول أولاً' });
  if (!['superadmin', 'admin'].includes(ctx.user.role)) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });
  }
  assertTrialAccess('admin');
  return next({ ctx: { ...ctx, user: ctx.user } });
});

const requireSuperAdmin = t.middleware(({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'يجب تسجيل الدخول أولاً' });
  if (ctx.user.role !== 'superadmin') {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'هذه الصفحة للمدير العام فقط' });
  }
  assertTrialAccess('superadmin');
  return next({ ctx: { ...ctx, user: ctx.user } });
});

/**
 * ownerOnlyProcedure — مزدوج الحماية:
 *
 * 1. CLIENT_BUILD=true  → جميع الإجراءات تُرجع NOT_FOUND (كأن endpoint غير موجود)
 *    يُضبط هذا المتغير في بيئة Electron عند بناء نسخة العميل.
 *
 * 2. دور المستخدم       → فقط superadmin يُسمح له بالوصول (في بيئة المالك).
 *
 * هذا يضمن:
 * - في نسخة العميل: جميع LC endpoints تُرجع 404 حتى لو جرّب المطوّر الوصول
 * - في بيئة المالك (License Center): فقط superadmin يستطيع استخدامها
 */
const requireOwner = t.middleware(({ ctx, next }) => {
  // ── طبقة 1: منع الوصول الكامل في بيئة العميل ──────────────────────────
  if (process.env.CLIENT_BUILD === 'true') {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'هذه الخدمة غير متاحة في هذه البيئة',
    });
  }
  // ── طبقة 2: التحقق من الدور (superadmin فقط في بيئة المالك) ──────────
  if (!ctx.user) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'يجب تسجيل الدخول أولاً' });
  }
  if (ctx.user.role !== 'superadmin') {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'هذه الخدمة مخصصة لمالك النظام فقط' });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

export const protectedProcedure  = baseProcedure.use(requireAuth);
export const adminProcedure       = baseProcedure.use(requireAdmin);
export const superAdminProcedure  = baseProcedure.use(requireSuperAdmin);
export const ownerOnlyProcedure   = baseProcedure.use(requireOwner);

export const createCallerFactory  = t.createCallerFactory;
