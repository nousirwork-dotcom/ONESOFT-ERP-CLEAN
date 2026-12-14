/**
 * A chart of accounts from a plain list: codes and names, as a company keeps
 * them in a sheet. Where an account stands comes from its code: under the
 * longest group code its own starts with. Shared by the base chart, the window
 * that replaces a chart, and the server that does it.
 */
export type AccountType = "assets" | "liabilities" | "equity" | "revenue" | "expenses";
export type Nature = "debit" | "credit";
/** `isGroup` unsaid: it gathers if other accounts fall under it. */
export type ChartRow = { code: string; name: string; nameEn?: string; isGroup?: boolean; type?: AccountType; nature?: Nature };
export type ChartAccount = { code: string; name: string; nameEn: string | null; parentCode: string | null; level: number; isParent: boolean; type: AccountType; nature: Nature };

const BY_DIGIT: Record<string, AccountType> = { 1: "assets", 2: "liabilities", 3: "equity", 4: "revenue", 5: "expenses" };
export const natureOf = (type: AccountType): Nature => (type === "assets" || type === "expenses" ? "debit" : "credit");
const other = (nature: Nature): Nature => (nature === "debit" ? "credit" : "debit");

/**
 * What stands against its own side by what it is called: the wear of assets,
 * input tax, returns and allowed discounts of sales, and those of purchases.
 */
function isContra(type: AccountType, name: string): boolean {
  if (type === "assets") return /^مجمع|^مخصص/.test(name);
  if (type === "liabilities") return /مدخلات|المدخلات/.test(name);
  if (type === "revenue") return /^مردود|خصم مسموح|الخصم المسموح/.test(name);
  if (type === "expenses") return /^مردود|^خصم مكتسب|^الخصم المكتسب|^فائض/.test(name);
  return false;
}

/** The chart, a group before what is under it. Throws what is wrong with the list, in words for the user. */
export function buildChart(rows: ChartRow[]): ChartAccount[] {
  const list = rows.map(row => ({ ...row, code: row.code.trim(), name: row.name.replace(/\s+/g, " ").trim() })).filter(row => row.code || row.name);
  const seen = new Set<string>();
  for (const row of list) {
    if (!row.code) throw new Error(`الحساب «${row.name}» بلا كود`);
    if (!row.name) throw new Error(`الكود ${row.code} بلا اسم`);
    if (row.code.length > 50) throw new Error(`الكود ${row.code} أطول من 50 خانة`);
    if (seen.has(row.code)) throw new Error(`الكود ${row.code} مكرر`);
    seen.add(row.code);
  }
  // Named groups gather, and nothing else does; with none named, whatever has accounts under it.
  const named = list.some(row => row.isGroup);
  const gathers = new Set(named ? list.filter(row => row.isGroup).map(row => row.code) : list.map(row => row.code));
  const parentOf = (code: string) => { for (let length = code.length - 1; length > 0; length--) if (gathers.has(code.slice(0, length))) return code.slice(0, length); return null; };
  const parents = new Map(list.map(row => [row.code, parentOf(row.code)]));
  const hasUnder = new Set([...parents.values()].filter((code): code is string => code !== null));
  const made = new Map<string, ChartAccount>();
  for (const row of [...list].sort((a, b) => a.code.length - b.code.length || (a.code < b.code ? -1 : 1))) {
    const parentCode = parents.get(row.code)!;
    const parent = parentCode ? made.get(parentCode)! : null;
    const type = parent?.type ?? row.type ?? BY_DIGIT[row.code[0]];
    if (!type) throw new Error(`لا يُعرف نوع الحساب ${row.code} «${row.name}»: أضف عمود النوع، أو ابدأ الكود برقم من 1 إلى 5`);
    // Under a group that stands against its side, so does what is in it.
    const nature = row.nature ?? (isContra(type, row.name) ? other(natureOf(type)) : parent?.nature ?? natureOf(type));
    made.set(row.code, { code: row.code, name: row.name, nameEn: row.nameEn?.trim() || null, parentCode, level: parent ? parent.level + 1 : 1, isParent: named ? Boolean(row.isGroup) : hasUnder.has(row.code), type, nature });
  }
  return [...made.values()];
}

const plain = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\s_]+/g, " ");
const HEADS = {
  code: ["code", "رمز", "الرمز", "كود", "الكود", "كود الحساب", "رقم الحساب", "account code"],
  prefix: ["بدايه بادئه الكود", "code prefix start", "code prefix"],
  prefixEnd: ["نهايه بادئه الكود", "code prefix end"],
  name: ["name", "الاسم", "اسم", "اسم الحساب", "account name"],
  nameEn: ["name en", "الاسم بالانجليزيه", "اسم الحساب انجليزي", "english name"],
  type: ["account type", "النوع", "نوع الحساب", "التصنيف", "type"],
  nature: ["nature", "الطبيعه", "طبيعه الحساب"],
  group: ["is parent", "رئيسي", "مجموعه", "تجميعي"],
};
const TYPES: Record<string, AccountType> = { assets: "assets", asset: "assets", "اصول": "assets", liabilities: "liabilities", liability: "liabilities", "خصوم": "liabilities", equity: "equity", "حقوق ملكيه": "equity", "حقوق الملكيه": "equity", revenue: "revenue", income: "revenue", "ايرادات": "revenue", expenses: "expenses", expense: "expenses", "مصروفات": "expenses" };
const NATURES: Record<string, Nature> = { debit: "debit", "مدين": "debit", credit: "credit", "دائن": "credit" };
const YES = ["true", "1", "نعم", "yes"];

/** The rows of one sheet: a list of accounts, or Odoo's account groups with their code prefixes. Null when it is neither. */
export function chartRowsOf(sheet: unknown[][]): ChartRow[] | null {
  const at = sheet.findIndex(row => row.some(cell => [...HEADS.code, ...HEADS.prefix].includes(plain(cell))) && row.some(cell => HEADS.name.includes(plain(cell))));
  if (at < 0) return null;
  const heads = sheet[at].map(plain);
  const column = (names: string[]) => heads.findIndex(head => names.includes(head));
  const [prefix, end, code, name, nameEn, type, nature, group] = [HEADS.prefix, HEADS.prefixEnd, HEADS.code, HEADS.name, HEADS.nameEn, HEADS.type, HEADS.nature, HEADS.group].map(column);
  const text = (row: unknown[], index: number) => (index < 0 ? "" : String(row[index] ?? "").trim());
  return sheet.slice(at + 1).flatMap((row): ChartRow[] => {
    if (prefix >= 0) {
      const [from, to] = [text(row, prefix), text(row, end)];
      if (!from) return [];
      // 530100 to 530199 is the group of the codes that start with 5301.
      let common = 0; while (to && common < from.length && from[common] === to[common]) common++;
      return [{ code: to && to !== from ? from.slice(0, common) : from, name: text(row, name), isGroup: true }];
    }
    const value = text(row, code);
    if (!value) return [];
    const said = plain(text(row, group));
    return [{ code: value, name: text(row, name), nameEn: text(row, nameEn) || undefined, type: TYPES[plain(text(row, type))], nature: NATURES[plain(text(row, nature))], ...(said ? { isGroup: YES.includes(said) } : {}) }];
  });
}
