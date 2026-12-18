/**
 * The program's other databases (one per business), as the server lists them in databases.json in its data folder
 * (server-app/src/lib/databases.ts writes it). The upgrade brings each of them up to date with the main one.
 */
import * as fs from 'fs';
import * as path from 'path';

export type ExtraDatabase = { key: string; label: string; name: string };
const KEY = /^[a-z][a-z0-9_]{0,30}$/;
const NAME = /^[a-z][a-z0-9_]{0,62}$/;

export function registryFile(): string {
  const dataDir = process.env['ONESOFT_DATA_DIR'] || (process.platform === 'win32'
    ? path.join(process.env['PROGRAMDATA'] || process.env['ProgramData'] || 'C:\\ProgramData', 'OneSoft')
    : path.join(process.env['HOME'] ?? '/tmp', '.onesoft'));
  return path.join(dataDir, 'databases.json');
}

/** The listed databases other than the main one; a list that cannot be read stops the upgrade rather than skip them. */
export function readExtraDatabases(mainName: string, file = registryFile()): ExtraDatabase[] {
  if (!fs.existsSync(file)) return [];
  let raw: { databases?: unknown };
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { throw new Error(`تعذّرت قراءة قائمة قواعد البيانات ${file}: ${(error as Error).message}`); }
  const seen = new Set<string>([mainName]);
  const list: ExtraDatabase[] = [];
  for (const item of Array.isArray(raw.databases) ? raw.databases : []) {
    const key = String((item as any)?.key ?? '');
    const name = String((item as any)?.name ?? '');
    if (key === 'main' || !KEY.test(key) || !NAME.test(name) || seen.has(name)) continue;
    seen.add(name);
    list.push({ key, label: String((item as any)?.label ?? key), name });
  }
  return list;
}
