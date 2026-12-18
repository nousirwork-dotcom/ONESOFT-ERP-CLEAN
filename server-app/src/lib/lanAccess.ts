import { execFile } from 'node:child_process';
import os from 'node:os';
import type { Request } from 'express';
import { sql } from 'drizzle-orm';
import { db, inDatabase } from '../db.js';
import { ENV } from '../env.js';

/**
 * Tablets and other computers of the shop open the program by the server's
 * address, over plain http. That is off until an administrator allows it,
 * and then only from the local network — or, behind a switch of its own,
 * from devices of a VPN (a branch or the owner's home). A hosted (web) copy
 * is reached over https and is not concerned by either.
 */
const KEY = 'security.lan_login';
const VPN_KEY = 'security.vpn_login';
const address = (req: Pick<Request, 'socket'>) => (req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');
/** The server's own address the request came in on. */
const localAddress = (req: Pick<Request, 'socket'>) => (req.socket?.localAddress ?? '').replace(/^::ffff:/, '');
export const isPrivateAddress = (ip: string) => /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);
/** The networks VPN programs give their devices: Radmin VPN 26.0.0.0/8, Hamachi 25.0.0.0/8, Tailscale 100.64.0.0/10. */
const VPN_RANGES = '26.0.0.0/8,25.0.0.0/8,100.64.0.0/10';
export const isVpnAddress = (ip: string) => /^(26\.|25\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);
const isHere = (ip: string) => ip === '::1' || ip.startsWith('127.');
const isHttps = (req: Request) => req.secure || String(req.headers?.['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';

/** Another computer without https, in an installed program. */
export const isPlainRemote = (req: Request | undefined) => !!req?.socket && ENV.nodeEnv === 'production' && !isHttps(req) && !isHere(address(req));

const known = new Map<string, { allowed: boolean; at: number }>();
async function switchOn(orgId: number, key: string): Promise<boolean> {
  const was = known.get(inDatabase(`${orgId}:${key}`)); if (was && Date.now() - was.at < 30_000) return was.allowed;
  const { rows: [row] } = await db.execute(sql`SELECT value FROM app_settings WHERE org_id = ${orgId} AND key = ${key}`);
  const allowed = row?.value === 'true'; known.set(inDatabase(`${orgId}:${key}`), { allowed, at: Date.now() }); return allowed;
}
async function setSwitch(orgId: number, key: string, allowed: boolean) {
  await db.execute(sql`INSERT INTO app_settings (org_id, key, value) VALUES (${orgId}, ${key}, ${String(allowed)}) ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
  known.delete(inDatabase(`${orgId}:${key}`));
}
export const lanAllowed = (orgId: number) => switchOn(orgId, KEY);
export const vpnAllowed = (orgId: number) => switchOn(orgId, VPN_KEY);
export const allowLan = (orgId: number, allowed: boolean) => setSwitch(orgId, KEY, allowed);
export const allowVpn = (orgId: number, allowed: boolean) => setSwitch(orgId, VPN_KEY, allowed);

/**
 * Whether this request may be signed in as a user of the company. A VPN device counts only when the request also
 * came in on the server's own VPN address: an address of those ranges arriving any other way is not trusted.
 */
export async function mayUseFrom(req: Request, orgId: number): Promise<boolean> {
  if (!isPlainRemote(req)) return true;
  const ip = address(req);
  if (isPrivateAddress(ip)) return lanAllowed(orgId);
  if (isVpnAddress(ip) && isVpnAddress(localAddress(req))) return vpnAllowed(orgId);
  return false;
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

// Windows often marks a VPN adapter as a public network, so this rule is for every profile, limited to the VPN ranges.
const VPN_RULE = 'name=OneSoft ERP VPN';
const vpnRule = () => ['add', 'rule', VPN_RULE, 'dir=in', 'action=allow', 'protocol=TCP', `localport=${ENV.port}`, `remoteip=${VPN_RANGES}`, 'profile=any'];
/** Opens the program's port to VPN devices, or closes it; false when Windows refused. */
export async function setVpnFirewall(open: boolean): Promise<boolean> {
  if (process.platform !== 'win32' || ENV.nodeEnv !== 'production') return false;
  await netsh(['delete', 'rule', VPN_RULE]); return open ? netsh(vpnRule()) : true;
}
export const vpnFirewallCommand = () => `netsh advfirewall firewall add rule name="OneSoft ERP VPN" dir=in action=allow protocol=TCP localport=${ENV.port} remoteip=${VPN_RANGES} profile=any`;

/** The server's addresses in the VPNs it is part of. */
export function vpnAddresses(): Array<{ name: string; url: string }> {
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter((one) => one.family === 'IPv4' && !one.internal && isVpnAddress(one.address)).map((one) => ({ name, url: `http://${one.address}:${ENV.port}` })));
}

/** The server's addresses in the shop's network, real adapters first. */
export function lanAddresses(): Array<{ name: string; url: string }> {
  const virtual = /virtual|vmware|vethernet|hyper-v|wsl|docker|loopback|radmin|hamachi|vpn|tailscale|zerotier/i;
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter((one) => one.family === 'IPv4' && !one.internal && isPrivateAddress(one.address) && !one.address.startsWith('169.254.')).map((one) => ({ name, url: `http://${one.address}:${ENV.port}` }))).sort((a, b) => Number(virtual.test(a.name)) - Number(virtual.test(b.name)));
}
