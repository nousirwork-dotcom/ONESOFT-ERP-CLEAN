/** The income statement, the balance sheet and the cash flows, worked out from the trial balance. */

export type BalanceRow = {
  accountId: number; code: string; name: string; parentId: number | null; accountType: string;
  openingBalance: number; openingBalanceType: string; movementDebit: number; movementCredit: number;
  isCash: boolean; cashFlow: number;
};

export type StatementLine = {
  key: string; label: string; kind: "title" | "account" | "total" | "result";
  depth: number; value?: number; previous?: number; code?: string; accountId?: number;
};

type Amount = (row: BalanceRow) => number; // debit side positive
type Node = { row: BalanceRow; own: [number, number]; total: [number, number]; children: Node[] };

const opening: Amount = row => (row.openingBalanceType === "debit" ? 1 : -1) * row.openingBalance;
const movement: Amount = row => row.movementDebit - row.movementCredit;
const closing: Amount = row => opening(row) + movement(row);
const isZero = (value: number) => Math.abs(value) < 0.005;

const REVENUE = ["revenue", "income"];
const EXPENSE = ["expenses", "expense", "cogs"];
const isCost = (node: Node) => node.row.accountType === "cogs" || /تكلفة|مشتريات|cost|purchase/i.test(node.row.name);
const isOther = (node: Node) => /أخرى|اخرى|other/i.test(node.row.name);

const sum = (nodes: Node[]): [number, number] => nodes.reduce<[number, number]>((t, n) => [t[0] + n.total[0], t[1] + n.total[1]], [0, 0]);
const add = (...pairs: [number, number][]): [number, number] => pairs.reduce<[number, number]>((t, p) => [t[0] + p[0], t[1] + p[1]], [0, 0]);

/** The main groups of some account types (the level under the root), each with its accounts. */
function groupsOf(rows: BalanceRow[], previous: BalanceRow[], types: string[], amount: Amount, sign: 1 | -1): Node[] {
  const before = new Map(previous.map(row => [row.accountId, row]));
  const nodes = new Map(rows.filter(row => types.includes(row.accountType)).map((row): [number, Node] => {
    const old = before.get(row.accountId);
    const own: [number, number] = [sign * amount(row), old ? sign * amount(old) : 0];
    return [row.accountId, { row, own, total: own, children: [] }];
  }));
  const roots: Node[] = [];
  for (const node of nodes.values()) (nodes.get(node.row.parentId ?? -1)?.children ?? roots).push(node);
  const total = (node: Node): [number, number] => (node.total = add(node.own, ...node.children.map(total)));
  roots.forEach(total);
  return roots.flatMap(root => {
    if (!root.children.length) return [root];
    // Something recorded on the root itself still counts.
    return root.own.every(isZero) ? root.children : [{ ...root, total: root.own, children: [] }, ...root.children];
  }).sort((a, b) => a.row.code.localeCompare(b.row.code));
}

function lines(nodes: Node[], detailed: boolean, depth = 1): StatementLine[] {
  return nodes.filter(node => !node.total.every(isZero)).flatMap(node => [
    {
      key: `${depth}-${node.row.accountId}`, label: node.row.name, code: node.row.code, kind: "account" as const, depth,
      value: node.total[0], previous: node.total[1], accountId: node.children.length ? undefined : node.row.accountId,
    },
    ...(detailed ? lines(node.children, true, depth + 1) : []),
  ]);
}

const title = (label: string): StatementLine => ({ key: `t-${label}`, label, kind: "title", depth: 0 });
const total = (label: string, [value, previous]: [number, number], kind: "total" | "result" = "total"): StatementLine =>
  ({ key: `s-${label}`, label, kind, depth: 0, value, previous });
const section = (label: string, nodes: Node[], detailed: boolean, sumLabel: string) =>
  [title(label), ...lines(nodes, detailed), total(sumLabel, sum(nodes))];

export function incomeStatement(rows: BalanceRow[], previous: BalanceRow[], detailed: boolean) {
  const revenue = groupsOf(rows, previous, REVENUE, movement, -1);
  const expenses = groupsOf(rows, previous, EXPENSE, movement, 1);
  const negative = ([a, b]: [number, number]): [number, number] => [-a, -b];
  const other = revenue.filter(isOther);
  const gross = add(sum(revenue.filter(n => !isOther(n))), negative(sum(expenses.filter(isCost))));
  const net = add(gross, sum(other), negative(sum(expenses.filter(n => !isCost(n)))));
  const hasOther = lines(other, false).length > 0;
  return {
    net,
    lines: [
      ...section("الإيرادات", revenue.filter(n => !isOther(n)), detailed, "إجمالي الإيرادات"),
      ...section("تكلفة المبيعات", expenses.filter(isCost), detailed, "إجمالي التكلفة"),
      total("مجمل الربح", gross, "result"),
      ...(hasOther ? section("إيرادات أخرى", other, detailed, "إجمالي الإيرادات الأخرى") : []),
      ...section("المصروفات", expenses.filter(n => !isCost(n)), detailed, "إجمالي المصروفات"),
      total(net[0] < 0 ? "صافي الخسارة" : "صافي الربح", net, "result"),
    ],
  };
}

/** `rows` run from the start of the year to the date shown. */
export function balanceSheet(rows: BalanceRow[], previous: BalanceRow[], detailed: boolean) {
  const assets = groupsOf(rows, previous, ["assets", "asset"], closing, 1);
  const liabilities = groupsOf(rows, previous, ["liabilities", "liability"], closing, -1);
  const equity = groupsOf(rows, previous, ["equity"], closing, -1);
  const profit = [...REVENUE, ...EXPENSE];
  const thisYear = sum(groupsOf(rows, previous, profit, movement, -1));
  const notClosed = sum(groupsOf(rows, previous, profit, opening, -1));
  const equityTotal = add(sum(equity), thisYear, notClosed);
  const funding = add(sum(liabilities), equityTotal);
  const profitLine = (label: string, value: [number, number]): StatementLine[] =>
    value.every(isZero) ? [] : [{ key: `p-${label}`, label, kind: "account", depth: 1, value: value[0], previous: value[1] }];
  const difference = sum(assets)[0] - funding[0];
  return {
    difference: isZero(difference) ? 0 : difference,
    assets: [
      title("الأصول"), ...lines(assets, detailed), total("إجمالي الأصول", sum(assets), "result"),
    ],
    funding: [
      ...section("الخصوم", liabilities, detailed, "إجمالي الخصوم"),
      title("حقوق الملكية"), ...lines(equity, detailed),
      ...profitLine("أرباح (خسائر) السنة", thisYear),
      ...profitLine("أرباح (خسائر) سنوات لم تُقفل", notClosed),
      total("إجمالي حقوق الملكية", equityTotal),
      total("إجمالي الخصوم وحقوق الملكية", funding, "result"),
    ],
  };
}

const FLOWS = [
  ["customers", "المحصّل من العملاء والمبيعات"], ["suppliers", "المدفوع للموردين والمشتريات"], ["expenses", "المصروفات المدفوعة"],
  ["tax", "الضرائب"], ["other", "بنود تشغيلية أخرى"], ["investing", "الأصول الثابتة والاستثمارات"], ["financing", "رأس المال والشركاء والقروض"],
] as const;
type Flow = typeof FLOWS[number][0];

/** Which flow an account belongs to, from its type and its own and parents' names. */
function flowOf(type: string, names: string): Flow {
  if (type === "equity") return "financing";
  if (REVENUE.includes(type)) return /بيع.*(أصل|أصول|اصول)/.test(names) ? "investing" : "customers";
  if (EXPENSE.includes(type)) return type === "cogs" || /تكلفة|مشتريات|cost of|purchase/i.test(names) ? "suppliers" : "expenses";
  if (/عملاء|القبض|شيكات|customer|receivable/i.test(names)) return "customers";
  if (/مورد|الدفع|مخزون|بضاع|supplier|payable|inventory/i.test(names)) return "suppliers";
  if (/ضريب|زكا[ةه]|\b(vat|tax)\b/i.test(names)) return "tax";
  if (/مصروف|رواتب|أجور|salar|expense/i.test(names)) return "expenses";
  if (type.startsWith("asset") && /ثابت|تحت التنفيذ|استثمار|fixed|invest/i.test(names)) return "investing";
  if (type.startsWith("liabilit") && /قرض|قروض|طويلة|loan/i.test(names)) return "financing";
  return "other";
}

export function cashFlows(rows: BalanceRow[], previous: BalanceRow[], detailed: boolean) {
  const byId = new Map(rows.map(row => [row.accountId, row]));
  const before = new Map(previous.map(row => [row.accountId, row]));
  const names = (row: BalanceRow) => {
    const list: string[] = [];
    for (let at: BalanceRow | undefined = row; at && list.length < 20; at = byId.get(at.parentId ?? -1)) list.push(at.name);
    return list.join(" / ");
  };
  const pair = (amount: Amount, of: BalanceRow[]) => of.reduce<[number, number]>((t, row) => {
    const old = before.get(row.accountId);
    return [t[0] + amount(row), t[1] + (old ? amount(old) : 0)];
  }, [0, 0]);
  const accountLine = (amount: Amount, depth: number) => (row: BalanceRow): StatementLine[] => {
    const [value, old] = pair(amount, [row]);
    return isZero(value) && isZero(old) ? [] : [{ key: `${depth}-${row.accountId}`, label: row.name, code: row.code, kind: "account", depth, value, previous: old, accountId: row.accountId }];
  };
  const flow: Amount = row => row.cashFlow;
  const cash = rows.filter(row => row.isCash);
  const change = pair(movement, cash);
  const grouped = new Map<Flow, BalanceRow[]>(FLOWS.map(([id]) => [id, []]));
  for (const row of rows) {
    if (!isZero(row.cashFlow) || !isZero(before.get(row.accountId)?.cashFlow ?? 0)) grouped.get(flowOf(row.accountType, names(row)))!.push(row);
  }
  const explained = pair(flow, [...grouped.values()].flat());
  // Entries with a line on no account: their cash moved, so it is still shown.
  const missing: [number, number] = [change[0] - explained[0], previous.length ? change[1] - explained[1] : 0];
  const group = (label: string, ids: Flow[], sumLabel: string, rest: [number, number] = [0, 0]): StatementLine[] => [
    title(label),
    ...FLOWS.filter(([id]) => ids.includes(id)).flatMap(([id, name]): StatementLine[] => {
      const accounts = grouped.get(id)!;
      if (!accounts.length) return [];
      const [value, old] = pair(flow, accounts);
      return [{ key: `f-${id}`, label: name, kind: "account", depth: 1, value, previous: old }, ...(detailed ? accounts.flatMap(accountLine(flow, 2)) : [])];
    }),
    ...(rest.every(isZero) ? [] : [{ key: "f-missing", label: "قيود فيها سطر من غير حساب", kind: "account" as const, depth: 1, value: rest[0], previous: rest[1] }]),
    total(sumLabel, add(pair(flow, ids.flatMap(id => grouped.get(id)!)), rest)),
  ];
  return {
    lines: [
      ...group("الأنشطة التشغيلية", ["customers", "suppliers", "expenses", "tax", "other"], "صافي النقدية من التشغيل", missing),
      ...group("الأنشطة الاستثمارية", ["investing"], "صافي النقدية من الاستثمار"),
      ...group("الأنشطة التمويلية", ["financing"], "صافي النقدية من التمويل"),
      total("صافي التغير في النقدية", change, "result"),
      total("رصيد النقدية أول الفترة", pair(opening, cash)),
      total("رصيد النقدية آخر الفترة", pair(closing, cash), "result"),
      ...(detailed ? cash.flatMap(accountLine(closing, 1)) : []),
    ].map((line, index) => ({ ...line, key: `${index}-${line.key}` })),
  };
}
