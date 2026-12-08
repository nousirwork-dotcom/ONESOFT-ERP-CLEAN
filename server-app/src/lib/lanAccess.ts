import { execFile } from 'node:child_process';
import os from 'node:os';
import type { Request } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { ENV } from '../env.js';

/**
 * Tablets and other computers of the shop open the program by the server's
 * address, over plain http. That is off until an administrator allows it,
 * and then only from the local network.
 */
const KEY = 'security.lan_login';
const address = (req: Pick<Request, 'socket'>) => (req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');
export const isPrivateAddress = (ip: string) => /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);
const isHere = (ip: string) => ip === '::1' || ip.startsWith('127.');
const isHttps = (req: Request) => req.secure || String(req.headers?.['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';

/** Another computer without https, in an installed program. */
export const isPlainRemote = (req: Request | undefined) => !!req?.socket && ENV.nodeEnv === 'production' && !isHttps(req) && !isHere(address(req));

const known = new Map<number, { allowed: boolean; at: number }>();
export async function lanAllowed(orgId: number): Promise<boolean> {
  const was = known.get(orgId); if (was && Date.now() - was.at < 30_000) return was.allowed;
  const { rows: [row] } = await db.execute(sql`SELECT value FROM app_settings WHERE org_id = ${orgId} AND key = ${KEY}`);
  const allowed = row?.value === 'true'; known.set(orgId, { allowed, at: Date.now() }); return allowed;
}
/** Whether this request may be signed in as a user of the company. */
export const mayUseFrom = async (req: Request, orgId: number) => !isPlainRemote(req) || (isPrivateAddress(address(req)) && await lanAllowed(orgId));

export async function allowLan(orgId: number, allowed: boolean) {
  await db.execute(sql`INSERT INTO app_settings (org_id, key, value) VALUES (${orgId}, ${KEY}, ${String(allowed)}) ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
  known.delete(orgId);
}

const netsh = (args: string[]) => new Promise<boolean>((resolve) => { execFile('netsh', ['advfirewall', 'firewall', ...args], { windowsHide: true, timeout: 15_000 }, (error) => resolve(!error)); });
// The uninstaller removes a rule of this name.
const RULE = 'name=OneSoft ERP';
const rule = () => ['add', 'rule', RULE, 'dir=in', 'action=allow', 'protocol=TCP', `localport=${ENV.port}`, 'remoteip=localsubnet', 'profile=private,domain'];
/** Opens the program's port to the local network, or closes it. The installed service may do that; false when Windows refused. */
export async function setFirewall(open: boolean): Promise<boolean> {
  if (process.platform !== 'win32' || ENV.nodeEnv !== 'production') return false;
  await netsh(['delete', 'rule', RULE]); return open ? netsh(rule()) : true;
}
export const firewallCommand = () => `netsh advfirewall firewall add rule name="OneSoft ERP" dir=in action=allow protocol=TCP localport=${ENV.port} remoteip=localsubnet profile=private,domain`;

/** The server's addresses in the shop's network, real adapters first. */
export function lanAddresses(): Array<{ name: string; url: string }> {
  const virtual = /virtual|vmware|vethernet|hyper-v|wsl|docker|loopback|radmin|hamachi|vpn|tailscale|zerotier/i;
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter((one) => one.family === 'IPv4' && !one.internal && isPrivateAddress(one.address) && !one.address.startsWith('169.254.')).map((one) => ({ name, url: `http://${one.address}:${ENV.port}` }))).sort((a, b) => Number(virtual.test(a.name)) - Number(virtual.test(b.name)));
}
