import type { Request, Response } from 'express';
import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getUserFromRequest } from '../auth.js';
import { db } from '../db.js';

/** Pictures of products and of the till's categories, at /api/pictures/<kind>/<id>. */
export type PictureKind = 'product' | 'category';
const TABLES = { product: sql`products`, category: sql`pos_categories` };
const NEW = /^data:image\/(png|jpeg|webp);base64,([A-Za-z\d+/]+={0,2})$/; const KEPT = /^\/api\/pictures\/(product|category)\/(\d{1,9})(\?|$)/;
/** A new picture, the address of one already here, or null for none. Left out: unchanged. */
export const pictureInput = z.string().max(4_000_000, 'الصورة كبيرة').nullable().optional();
export const pictureUrl = (kind: PictureKind, id: number, at: unknown) => (at ? `/api/pictures/${kind}/${id}?v=${new Date(at as string).getTime()}` : null);

export async function savePicture(client: Pick<typeof db, 'execute'>, kind: PictureKind, orgId: number, id: number, image: string | null | undefined): Promise<void> {
  if (image === undefined) return; const stamp = (on: boolean) => client.execute(sql`UPDATE ${TABLES[kind]} SET picture_at = ${on ? sql`now()` : sql`NULL`} WHERE id = ${id} AND org_id = ${orgId}`);
  if (!image) { await client.execute(sql`DELETE FROM pictures WHERE kind = ${kind} AND ref_id = ${id} AND org_id = ${orgId}`); await stamp(false); return; }
  const kept = KEPT.exec(image); if (kept && kept[1] === kind && Number(kept[2]) === id) return;
  // A copied card brings its picture along.
  if (kept) { const { rows } = await client.execute(sql`INSERT INTO pictures (kind, ref_id, org_id, type, data) SELECT ${kind}, ${id}, org_id, type, data FROM pictures WHERE kind = ${kept[1]} AND ref_id = ${Number(kept[2])} AND org_id = ${orgId} ON CONFLICT (kind, ref_id) DO UPDATE SET type = EXCLUDED.type, data = EXCLUDED.data RETURNING ref_id`); if (rows.length) await stamp(true); return; }
  const found = NEW.exec(image); if (!found) throw new TRPCError({ code: 'BAD_REQUEST', message: 'الملف ليس صورة صالحة' });
  await client.execute(sql`INSERT INTO pictures (kind, ref_id, org_id, type, data) VALUES (${kind}, ${id}, ${orgId}, ${`image/${found[1]}`}, decode(${found[2]}, 'base64')) ON CONFLICT (kind, ref_id) DO UPDATE SET type = EXCLUDED.type, data = EXCLUDED.data`); await stamp(true);
}

export async function pictureHandler(req: Request, res: Response) {
  const user = await getUserFromRequest(req).catch(() => null); if (!user) return void res.status(401).end(); const id = Number(req.params.id); const { kind } = req.params; if (!Number.isInteger(id) || id < 1 || id > 2_000_000_000 || (kind !== 'product' && kind !== 'category')) return void res.status(404).end();
  const { rows: [row] } = await db.execute(sql`SELECT type, data FROM pictures WHERE kind = ${kind} AND ref_id = ${id} AND org_id = ${user.orgId}`); if (!row) return void res.status(404).end();
  // Its address changes with the picture.
  res.set({ 'Content-Type': String(row.type), 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).send(row.data as Buffer);
}

/** An asset's photo, at /api/asset-photos/<id>: for a signed-in user of its organization. */
export async function assetPhotoHandler(req: Request, res: Response) {
  const user = await getUserFromRequest(req).catch(() => null); if (!user) return void res.status(401).end();
  const id = Number(req.params.id); if (!Number.isInteger(id) || id < 1 || id > 2_000_000_000) return void res.status(404).end();
  const { rows: [row] } = await db.execute(sql`SELECT type, data FROM asset_photos WHERE id = ${id} AND org_id = ${user.orgId}`); if (!row) return void res.status(404).end();
  // A photo never changes under its address: a new one is a new address.
  res.set({ 'Content-Type': String(row.type), 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).send(row.data as Buffer);
}
