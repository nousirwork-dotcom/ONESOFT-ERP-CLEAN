import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** In the public source, so it signs nothing outside development. */
const DEVELOPMENT = 'onesoft-erp-secret-2024';
const good = (value: string | undefined): value is string => !!value && value.length >= 32 && value !== DEVELOPMENT;

/** What sign-ins are signed with: the one given, or this computer's own, made once and kept beside its settings. */
export function sessionSecret(production: boolean, env: NodeJS.ProcessEnv = process.env): string {
  if (good(env['JWT_SECRET'])) return env['JWT_SECRET'];
  if (!production) return env['JWT_SECRET'] || DEVELOPMENT;
  const folder = env['ONESOFT_DATA_DIR'] || (process.platform === 'win32' ? path.join(env['PROGRAMDATA'] || 'C:\\ProgramData', 'OneSoft') : process.cwd()); const file = path.join(folder, 'session.key');
  const read = () => { try { const kept = fs.readFileSync(file, 'utf8').trim(); return good(kept) ? kept : null; } catch { return null; } };
  const kept = read(); if (kept) return kept;
  const made = crypto.randomBytes(48).toString('base64url');
  // Two starting at once keep the first one's; an unusable file is replaced.
  try { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(file, made, { flag: fs.existsSync(file) ? 'w' : 'wx', mode: 0o600 }); } catch { const other = read(); if (other) return other; console.warn('[OneSoft] session.key could not be kept: users sign in again after each restart'); }
  return made;
}
