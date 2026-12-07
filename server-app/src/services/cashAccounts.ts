type Account = { id: number; parentId: number | null; name: string; accountType: string };

const CASH = /نقدي|صندوق|خزين|خزن[ةه]|بنك|بنوك|\bcash\b|\bbanks?\b/i;
/** Never cash, nor is anything under them: a customer or a building may have a bank's name. */
const NOT_CASH = /عملاء|ذمم|مدين|قبض|عهد|سلف|مخز[ون]|ثابت|استثمار|شيك|receivable|customer|inventory|fixed|invest|cheque/i;

/** Safes and banks: asset accounts recognised by their own name or a parent's, plus the ones the books receive cash in. */
export function cashAccountIds(accounts: Account[], bookCashIds: number[]): Set<number> {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const chosen = new Set(bookCashIds);
  const isCash = (account: Account): boolean => {
    if (chosen.has(account.id)) return true;
    const names: string[] = [];
    const seen = new Set<number>();
    for (let at: Account | undefined = account; at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
      seen.add(at.id);
      names.push(at.name);
    }
    return names.some((name) => CASH.test(name)) && !names.some((name) => NOT_CASH.test(name));
  };
  return new Set(accounts.filter((account) => ['assets', 'asset'].includes(account.accountType) && isCash(account)).map((account) => account.id));
}
