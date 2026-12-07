/** The income statement and the balance sheet, worked out from the trial balance. */

export type BalanceRow = {
  accountId: number; code: string; name: string; parentId: number | null; accountType: string;
  openingBalance: number; openingBalanceType: string; movementDebit: number; movementCredit: number;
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
