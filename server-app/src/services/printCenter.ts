import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../db.js';

/**
 * Print jobs and who prints them. A printer belongs to a computer, and that
 * computer takes its jobs from here: the desktop program, or OneSoft DeviceHub
 * where the program is open in a browser. DeviceHub speaks the protocol it has
 * with the Odoo module (onesoft_universal_print), so it needs no change.
 */

type Tx = Pick<typeof db, 'execute'>;
export const hashOf = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
export const desktopHash = (orgId: number, key: string) => hashOf(`${orgId}:${key}`);
const list = (ids: number[]) => `{${ids.join(',')}}`;

/** What no one took in time must not come out later; pages are kept a week to print again. */
export async function tidyJobs(orgId: number) {
  await db.execute(sql`UPDATE print_jobs SET status = 'expired', error = 'لم يستلم جهاز الطابعة المستند خلال المهلة', updated_at = now() WHERE org_id = ${orgId} AND status IN ('queued', 'claimed', 'retrying', 'failed_pre_send') AND NOT authorized AND expires_at < now()`);
  await db.execute(sql`UPDATE print_jobs j SET status = 'ambiguous', error = 'أُغلق البرنامج قبل تأكيد الطباعة', updated_at = now() FROM print_devices d WHERE d.id = j.device_id AND d.kind = 'desktop' AND j.org_id = ${orgId} AND j.status = 'sending' AND j.updated_at < now() - interval '5 minutes'`);
  await db.execute(sql`UPDATE print_jobs SET html = NULL, pdf = NULL WHERE org_id = ${orgId} AND created_at < now() - interval '7 days' AND (html IS NOT NULL OR pdf IS NOT NULL)`);
  await db.execute(sql`DELETE FROM print_jobs WHERE org_id = ${orgId} AND created_at < now() - interval '90 days'`);
}

/** Taken once, whoever asks first. */
export async function takeJobs(tx: Tx, where: SQL, limit: number, status: 'claimed' | 'sending'): Promise<number[]> {
  const { rows } = await tx.execute(sql`
    UPDATE print_jobs SET status = ${status}, authorized = ${status === 'sending'}, token = gen_random_uuid()::text, attempt_id = '', updated_at = now()
    WHERE id IN (SELECT id FROM print_jobs WHERE status = 'queued' AND expires_at > now() AND ${where} ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED) RETURNING id`);
  return rows.map((row) => Number(row.id)).sort((a, b) => a - b);
}

// ── DeviceHub ─────────────────────────────────────────────────────────────────

const CAPABILITIES = ['capacity_claim_v2', 'execution_fencing_v2', 'safe_retry_state_machine_v1', 'content_capability_negotiation_v1'];
const NEXT: Record<string, string[]> = {
  claimed: ['sending', 'cancelled'], sending: ['sent', 'accepted_by_transport', 'failed_pre_send', 'failed', 'cancelled', 'ambiguous'],
  sent: ['confirmed', 'failed', 'ambiguous'], accepted_by_transport: ['confirmed', 'failed', 'ambiguous'], failed_pre_send: ['retrying', 'cancelled'], retrying: ['sending', 'cancelled'],
};
const STATUSES = new Set(Object.values(NEXT).flat());
type Answer = [number, object];
type Hub = { id: number; org_id: number };
const refuse = (status: number, error: string, more = {}): Answer => [status, { error, ...more }];
const whole = (value: unknown, least: number): value is number => Number.isSafeInteger(value) && (value as number) >= least && (value as number) <= 2_147_483_647;

async function hubOf(req: Request): Promise<Hub | null> {
  const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
  if (!token) return null;
  const { rows: [hub] } = await db.execute(sql`SELECT id, org_id, last_seen < now() - interval '20 seconds' AS stale FROM print_devices WHERE key_hash = ${hashOf(token)} AND kind = 'hub'`);
  // It asks four times a second.
  if (hub?.stale) await db.execute(sql`UPDATE print_devices SET last_seen = now() WHERE id = ${hub.id}`);
  return (hub as Hub | undefined) ?? null;
}

const misses = new Map<string, { count: number; until: number }>();
async function register(req: Request): Promise<Answer> {
  const from = req.socket.remoteAddress ?? ''; const missed = misses.get(from); const now = Date.now();
  if (missed && missed.until < now) misses.delete(from); else if (missed && missed.count >= 10) return refuse(429, 'rate_limited', { message: 'محاولات كثيرة. أعد المحاولة بعد 15 دقيقة.' });
  const code = String(req.body?.pairing_code ?? '').trim().toUpperCase();
  const { rows: [pairing] } = await db.execute(sql`DELETE FROM print_pairing_codes WHERE code_hash = ${hashOf(code)} RETURNING org_id, expires_at > now() AS valid`);
  if (!pairing?.valid) {
    if (misses.size > 1000) misses.clear();
    misses.set(from, { count: (misses.get(from)?.count ?? 0) + 1, until: now + 15 * 60_000 });
    return refuse(400, 'invalid_pairing_code', { message: 'رمز الربط غير صحيح أو منتهٍ أو مستخدم من قبل' });
  }
  const token = crypto.randomBytes(32).toString('base64url'); const name = String(req.body?.hostname ?? '').trim().slice(0, 200) || 'DeviceHub';
  const { rows: [hub] } = await db.execute(sql`INSERT INTO print_devices (org_id, kind, name, key_hash) VALUES (${pairing.org_id}, 'hub', ${name}, ${hashOf(token)}) RETURNING uuid`);
  return [201, { agent_uuid: hub.uuid, agent_token: token, branch_id: 1, server_capabilities: CAPABILITIES }];
}

async function heartbeat(hub: Hub): Promise<Answer> {
  const { rows } = await db.execute(sql`SELECT id, windows_name FROM print_printers WHERE device_id = ${hub.id} ORDER BY id`);
  return [200, { ok: true, server_time: new Date().toISOString(), server_capabilities: CAPABILITIES, assigned_printers: rows.map((p) => ({ odoo_printer_id: p.id, profile_code: `ONESOFT-${p.id}`, local_name: p.windows_name, windows_printer_name: p.windows_name, enabled: true })) }];
}

/** Paired again on the same computer: the new identity takes the old one's printers and rules. */
async function retire(hub: Hub, body: any): Promise<Answer> {
  return db.transaction(async (tx): Promise<Answer> => {
    const { rows: [next] } = await tx.execute(sql`SELECT id FROM print_devices WHERE uuid::text = ${String(body?.reassign_to_agent_uuid ?? '')} AND org_id = ${hub.org_id} AND kind = 'hub' AND id <> ${hub.id}`);
    if (!next) return refuse(404, 'new_agent_not_found');
    const moved = await tx.execute(sql`UPDATE print_printers p SET device_id = ${next.id} WHERE device_id = ${hub.id} AND NOT EXISTS (SELECT 1 FROM print_printers o WHERE o.device_id = ${next.id} AND o.windows_name = p.windows_name)`);
    await tx.execute(sql`UPDATE print_rules SET device_id = ${next.id} WHERE device_id = ${hub.id}`);
    await tx.execute(sql`UPDATE print_jobs SET device_id = ${next.id} WHERE device_id = ${hub.id}`);
    await tx.execute(sql`DELETE FROM print_devices WHERE id = ${hub.id}`);
    return [200, { ok: true, reassigned_printers: moved.rowCount ?? 0 }];
  });
}

async function claim(hub: Hub, body: any): Promise<Answer> {
  if (body?.protocol_version !== 2) return refuse(400, 'protocol_v2_required');
  const max = body.max ?? 10; const asked = (body.printers ?? []) as Array<{ printer_id: number; available_slots: number }>;
  if (!whole(max, 0) || !Number.isSafeInteger(body.request_seq) || body.request_seq < 1 || !Array.isArray(asked) || asked.some((p) => !whole(p?.printer_id, 1) || !whole(p?.available_slots, 0)) || new Set(asked.map((p) => p.printer_id)).size !== asked.length) return refuse(400, 'invalid_request');
  const digest = hashOf(JSON.stringify([max, asked.map((p) => [p.printer_id, p.available_slots]).sort((a, b) => a[0] - b[0])]));
  return db.transaction(async (tx): Promise<Answer> => {
    const { rows: [last] } = await tx.execute(sql`SELECT request_seq, request_digest, request_jobs FROM print_devices WHERE id = ${hub.id} FOR UPDATE`);
    if (!last) return refuse(401, 'unauthorized');
    const { rows: own } = await tx.execute(sql`SELECT id FROM print_printers WHERE device_id = ${hub.id}`);
    const foreign = asked.map((p) => p.printer_id).filter((id) => !own.some((p) => p.id === id));
    if (foreign.length) return refuse(403, 'unauthorized_printer', { unauthorized_printer_ids: foreign.sort((a, b) => a - b) });
    const seq = Number(last.request_seq); let ids: number[] = [];
    if (body.request_seq < seq) return refuse(409, 'stale_request_seq');
    if (body.request_seq === seq) {
      if (last.request_digest !== digest) return refuse(409, 'request_conflict');
      ids = last.request_jobs as number[];
    } else {
      // Starts from another printer each time, so a busy one does not hold the rest.
      const start = asked.length ? body.request_seq % asked.length : 0; let left = Math.min(max, 50);
      for (const p of [...asked.slice(start), ...asked.slice(0, start)]) {
        const take = Math.min(p.available_slots, left); if (!take) continue;
        const taken = await takeJobs(tx, sql`printer_id = ${p.printer_id}`, take, 'claimed'); ids.push(...taken); left -= taken.length;
      }
      await tx.execute(sql`UPDATE print_devices SET request_seq = ${body.request_seq}, request_digest = ${digest}, request_jobs = ${list(ids)}::int[] WHERE id = ${hub.id}`);
    }
    if (!ids.length) return [200, { jobs: [] }];
    const { rows } = await tx.execute(sql`SELECT * FROM print_jobs WHERE id = ANY(${list(ids)}::int[]) AND pdf IS NOT NULL AND printer_id IS NOT NULL ORDER BY id`);
    return [200, { jobs: rows.map((job) => ({
      schema_version: 1, id: job.id, job_uuid: job.uuid, branch_id: 1, pos_config_id: null, printer_id: job.printer_id, job_type: 'print_a4', payload_format: 'pdf', content_schema_version: 1, content: null,
      pdf_data_base64: (job.pdf as Buffer).toString('base64'), document_name: job.name, expires_at: new Date(job.expires_at as string).toISOString(), idempotency_key: `onesoft:${job.uuid}`, copies: job.copies, manual_reprint: false, server_execution_token: job.token,
    })) }];
  });
}

/** `change` sees the job locked. Past its time and not yet sent, it is closed instead. */
async function withJob(hub: Hub, id: number, starting: boolean, change: (tx: Tx, job: Record<string, any>) => Promise<Answer>): Promise<Answer> {
  return db.transaction(async (tx): Promise<Answer> => {
    const { rows: [job] } = await tx.execute(sql`SELECT id, status, token, attempt_id, authorized, expires_at < now() AS late FROM print_jobs WHERE id = ${id} AND device_id = ${hub.id} FOR UPDATE`);
    if (!job) return refuse(404, 'not_found');
    if (starting && job.late && !job.authorized && ['claimed', 'retrying', 'failed_pre_send'].includes(job.status as string)) {
      await tx.execute(sql`UPDATE print_jobs SET status = 'expired', error = 'انتهت المهلة قبل الطباعة', updated_at = now() WHERE id = ${id}`);
      return refuse(409, 'job_expired');
    }
    return change(tx, job);
  });
}
const begin = (hub: Hub, id: number, body: any) => withJob(hub, id, true, async (tx, job) => {
  const { expected_execution_token: expected, attempt_id: attempt } = body ?? {};
  if (typeof expected !== 'string' || !expected || typeof attempt !== 'string' || !attempt || attempt.length > 100) return refuse(400, 'invalid_request');
  if (job.attempt_id === attempt) return [200, { server_execution_token: job.token, attempt_id: attempt, status: job.status }];
  if (job.token !== expected) return refuse(409, 'stale_execution');
  if (!['claimed', 'retrying'].includes(job.status)) return refuse(409, 'invalid_transition');
  const token = crypto.randomUUID();
  await tx.execute(sql`UPDATE print_jobs SET token = ${token}, attempt_id = ${attempt}, updated_at = now() WHERE id = ${id}`);
  return [200, { server_execution_token: token, attempt_id: attempt, status: job.status }];
});
const report = (hub: Hub, id: number, body: any) => withJob(hub, id, body?.status === 'sending', async (tx, job) => {
  const status = String(body?.status ?? '');
  if (!STATUSES.has(status)) return refuse(400, 'invalid_status');
  if (!body.execution_token) return refuse(409, 'execution_token_required');
  if (body.execution_token !== job.token) return refuse(409, 'stale_execution');
  const done = { ok: true, job_id: id, attempt_id: job.attempt_id, execution_token: job.token };
  if (status === job.status) return [200, { ...done, idempotent: true }];
  if (!NEXT[job.status]?.includes(status)) return refuse(409, 'invalid_transition');
  const error = ['failed', 'failed_pre_send', 'ambiguous'].includes(status) ? String(body.error_message || body.error_code || '').slice(0, 500) : '';
  // A failure before sending is certain: no paper came out, so its time limit counts again.
  await tx.execute(sql`UPDATE print_jobs SET status = ${status}, error = ${error}, authorized = ${status === 'failed_pre_send' ? false : job.authorized || status === 'sending'}, updated_at = now() WHERE id = ${id}`);
  return [200, done];
});

export const hubApi = Router();
const answer = (work: (req: Request) => Promise<Answer>) => async (req: Request, res: Response) => {
  try { const [status, body] = await work(req); res.status(status).json(body); } catch (error) { console.error('[print-center]', error); res.status(500).json({ error: 'server_error' }); }
};
const forHub = (work: (hub: Hub, req: Request) => Promise<Answer>) => answer(async (req) => { const hub = await hubOf(req); return hub ? work(hub, req) : refuse(401, 'unauthorized'); });
hubApi.post('/agent/register', answer(register));
hubApi.post('/agent/heartbeat', forHub(heartbeat));
hubApi.post('/agent/retire', forHub((hub, req) => retire(hub, req.body)));
hubApi.post('/jobs/claim', forHub((hub, req) => claim(hub, req.body)));
hubApi.post('/jobs/:id/execution/begin', forHub(async (hub, req) => (whole(Number(req.params.id), 1) ? begin(hub, Number(req.params.id), req.body) : refuse(404, 'not_found'))));
hubApi.post('/jobs/:id/status', forHub(async (hub, req) => (whole(Number(req.params.id), 1) ? report(hub, Number(req.params.id), req.body) : refuse(404, 'not_found'))));
