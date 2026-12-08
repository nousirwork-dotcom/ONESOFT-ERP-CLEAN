import type { Rule, Settings, Tier } from "../../../../server-app/src/services/discounts";

/** The arithmetic of automatic discounts. The rules themselves are described in server-app/src/services/discounts.ts. */

/** `cost` is in the invoice's currency; 0 when unknown. */
export type Line = {
  productId: number | null; quantity: number; price: number; groupId?: number | null; cost?: number;
  ownDiscount?: number; maxDiscount?: number | null; noPromotions?: boolean;
};
/** `rate` is the base currency's worth of one unit of the invoice's. */
export type Context = {
  date: string; warehouseId: number | null; customerId: number | null; customerGroupId?: number | null; userId?: number; userGroupIds?: number[]; coupon?: string | null; rate: number; customerCap?: number;
  /** Money the customer's points are to take off, in the base currency. */
  points?: number;
};
/** Rule 0 is the product's own discount, and POINTS the customer's loyalty points. */
export const POINTS = -1;
export type Free = { productId: number; quantity: number; ruleId: number; name: string; /** What they would have cost. */ amount: number };
export type Result = { lines: Array<{ percent: number; sources: Array<{ ruleId: number; name: string; amount: number }> }>; free: Free[]; couponError: string | null };

const left = (values: number[]) => values.reduce((rest, value) => rest * (1 - value / 100), 1);
const floor6 = (value: number) => Math.floor(value * 1e6 + 1e-3) / 1e6;
export const tierFor = (tiers: Tier[], amount: number) => tiers.filter((tier) => amount >= tier.minAmount - 1e-6).sort((a, b) => b.minAmount - a.minAmount)[0];

/** Only arithmetic: `held` gives each tier rule the customer's purchases and the tier they keep. */
export function computeDiscounts(
  rules: Rule[], settings: Settings, context: Context, lines: Line[], held = new Map<number, { amount: number; kept?: Tier }>(),
): Result {
  const unusable = (rule: Rule): string | null => {
    const { from, to, branches, customers, customerGroups } = rule.terms;
    if (rule.state !== 'active') return 'موقوف';
    if (from && context.date < from) return `يبدأ من ${from}`;
    if (to && context.date > to) return `انتهى في ${to}`;
    if (branches.length && !branches.includes(context.warehouseId ?? 0)) return 'مش متاح في الفرع ده';
    if (customers.length + customerGroups.length && !customers.includes(context.customerId ?? 0) && !customerGroups.includes(context.customerGroupId ?? 0)) return 'مش متاح للعميل ده';
    const { users, userGroups } = rule.terms;
    if (users.length + userGroups.length && !users.includes(context.userId ?? 0) && !userGroups.some((id) => context.userGroupIds?.includes(id))) return 'مش متاح للمستخدم ده';
    return null;
  };
  const usable = rules.filter((rule) => !unusable(rule));
  const gross = lines.map((line) => Math.max(0, line.quantity * line.price));
  const total = gross.reduce((sum, value) => sum + value, 0);

  const matches = (terms: { products: number[]; groups: number[] }, line: Line) => terms.products.includes(line.productId ?? 0) || (!!line.groupId && terms.groups.includes(line.groupId));
  // By product, whatever lines it is bought on; the offer that gives the most.
  const free = [...new Set(lines.map((line) => line.productId))].flatMap((productId): Free[] => {
    const bought = lines.filter((line, index) => line.productId === productId && gross[index] > 0);
    if (!productId || !bought.length || bought[0].noPromotions) return [];
    const quantity = bought.reduce((sum, line) => sum + line.quantity, 0);
    return usable.flatMap((rule) => {
      if (rule.kind !== 'offer' || rule.terms.asDiscount || rule.terms.excluded.includes(productId) || !matches(rule.terms, bought[0])) return [];
      const given = Math.floor(quantity / rule.terms.buy + 1e-9) * rule.terms.free;
      return given ? [{ rule, given }] : [];
    }).sort((a, b) => b.given - a.given || a.rule.terms.priority - b.rule.terms.priority).slice(0, 1)
      .map(({ rule, given }) => ({ productId, quantity: given, ruleId: rule.id, name: rule.name, amount: given * bought[0].price }));
  });

  type Part = { ruleId: number; name: string; value: number };
  type Candidate = Part & { side: 'customer' | 'product'; exclusive: boolean; priority: number };
  const best = (from: Candidate[]) => [...from].sort((a, b) => b.value - a.value || a.priority - b.priority).slice(0, 1);
  const choose = (line: Line, index: number): Candidate[] => {
    if (!line.productId || line.noPromotions || gross[index] <= 0) return [];
    // Free goods that stand alone leave no discount beside them.
    if (free.some((item) => item.productId === line.productId && usable.some((rule) => rule.id === item.ruleId && rule.terms.exclusive))) return [];
    const found: Candidate[] = [];
    const add = (rule: Rule, side: Candidate['side'], value: number) => found.push({
      ruleId: rule.id, name: rule.name, side, value: Math.min(value, rule.terms.maxPct || 100), exclusive: rule.terms.exclusive, priority: rule.terms.priority,
    });
    for (const rule of usable) {
      if (rule.terms.excluded.includes(line.productId)) continue;
      if (rule.kind === 'customer') add(rule, 'customer', rule.terms.value);
      if (rule.kind === 'tier' && context.customerId) {
        const { amount, kept } = held.get(rule.id) ?? { amount: 0 };
        const reached = tierFor(rule.terms.tiers, amount + (rule.terms.includeCurrent ? total * context.rate : 0));
        const tier = kept && (!reached || kept.minAmount > reached.minAmount) ? kept : reached;
        if (tier) add(rule, 'customer', tier.value);
      }
      if (rule.kind === 'product' && matches(rule.terms, line) && line.quantity >= rule.terms.minQty) add(rule, 'product', rule.terms.value);
      if (rule.kind === 'offer' && rule.terms.asDiscount && matches(rule.terms, line)) {
        add(rule, 'product', ((Math.floor(line.quantity / (rule.terms.buy + rule.terms.free) + 1e-9) * rule.terms.free) / line.quantity) * 100);
      }
    }
    if (line.ownDiscount) found.push({ ruleId: 0, name: 'خصم الصنف', side: 'product', value: line.ownDiscount, exclusive: false, priority: 10 });
    const given = found.filter((item) => item.value > 0);
    const exclusive = given.filter((item) => item.exclusive);
    if (exclusive.length) return best(exclusive);
    const customer = best(given.filter((item) => item.side === 'customer'));
    const product = best(given.filter((item) => item.side === 'product'));
    if (settings.policy === 'highest') return best(given);
    if (settings.policy === 'customer_first') return customer.length ? customer : product;
    if (settings.policy === 'product_first') return product.length ? product : customer;
    return [...customer, ...product];
  };
  const parts: Part[][] = lines.map(choose);

  const limit = lines.map((line) => {
    const caps = [settings.cap, ...(context.customerCap ? [context.customerCap] : []), ...(line.maxDiscount == null ? [] : [line.maxDiscount])];
    if (!settings.belowCost && line.cost && line.price > 0) caps.push(Math.max(0, (1 - line.cost * (1 + settings.minMargin / 100) / line.price) * 100));
    return Math.min(...caps);
  });
  const floorOf = (index: number) => gross[index] * (1 - limit[index] / 100);
  const net = (index: number) => Math.max(floorOf(index), gross[index] * left(parts[index].map((part) => part.value)));

  /** What a discount on the whole invoice takes off each line it may touch. */
  type WholeInvoice = { id: number; name: string; terms: { valueType: 'percent' | 'fixed'; value: number; minAmount: number; excluded: number[]; maxPct: number } };
  const takeOff = (rule: WholeInvoice) => {
    if (total * context.rate < rule.terms.minAmount - 1e-6) return null;
    const open = lines.map((_line, index) => index).filter((index) => gross[index] > 0 && !lines[index].noPromotions && !rule.terms.excluded.includes(lines[index].productId ?? 0));
    const room = (index: number) => Math.max(0, Math.min(net(index) - floorOf(index), (net(index) * (rule.terms.maxPct || 100)) / 100));
    const base = open.reduce((sum, index) => sum + net(index), 0);
    if (base <= 0) return null;
    const off = new Map<number, number>();
    if (rule.terms.valueType === 'percent') {
      for (const index of open) off.set(index, Math.min(room(index), (net(index) * rule.terms.value) / 100));
    } else {
      // Shared by net value; what a full line cannot take goes to the others.
      let rest = Math.min(rule.terms.value / context.rate, base);
      let active = open;
      while (rest > 1e-9 && active.length) {
        const share = rest / active.reduce((sum, index) => sum + net(index), 0);
        const full = active.filter((index) => room(index) <= net(index) * share + 1e-12);
        for (const index of full.length ? full : active) {
          const amount = full.length ? room(index) : net(index) * share;
          off.set(index, amount);
          rest -= amount;
        }
        active = full.length ? active.filter((index) => !full.includes(index)) : [];
      }
    }
    return { off, amount: [...off.values()].reduce((sum, value) => sum + value, 0) };
  };
  const apply = (rule: { id: number; name: string }, { off }: { off: Map<number, number> }) => {
    for (const [index, value] of [...off].map(([index, amount]) => [index, net(index) > 0 ? (amount / net(index)) * 100 : 0])) {
      if (value > 0) parts[index] = [...parts[index], { ruleId: rule.id, name: rule.name, value }];
    }
  };
  const onInvoice = usable.flatMap((rule) => {
    const taken = rule.kind === 'invoice' ? takeOff(rule) : null;
    return taken ? [{ rule, taken }] : [];
  }).sort((a, b) => b.taken.amount - a.taken.amount || a.rule.terms.priority - b.rule.terms.priority)[0];
  if (onInvoice) apply(onInvoice.rule, onInvoice.taken);

  let couponError: string | null = null;
  const code = context.coupon?.trim().toUpperCase();
  if (code) {
    const coupon = couponOf(rules, code);
    const reason = coupon && unusable(coupon);
    const taken = coupon && !reason ? takeOff(coupon) : null;
    if (!coupon) couponError = 'الكوبون غير موجود';
    else if (reason) couponError = `الكوبون ${reason}`;
    else if (taken) apply(coupon, taken);
    else couponError = coupon.terms.minAmount ? `الكوبون للفواتير من ${coupon.terms.minAmount}` : 'الكوبون ما ينطبقش على أصناف الفاتورة';
  }

  if (context.points) {
    const points: WholeInvoice = { id: POINTS, name: 'نقاط الولاء', terms: { valueType: 'fixed', value: context.points, minAmount: 0, excluded: [], maxPct: 0 } };
    const taken = takeOff(points);
    if (taken) apply(points, taken);
  }

  return {
    couponError, free,
    lines: parts.map((items, index) => {
      const wanted = (1 - left(items.map((item) => item.value))) * 100;
      const value = floor6(Math.min(wanted, limit[index]));
      // Each rule's part of the money, shrunk together when a cap cut the total.
      let rest = gross[index];
      const sources = items.map((item) => {
        const amount = (rest * item.value) / 100;
        rest -= amount;
        return { ruleId: item.ruleId, name: item.name, amount: wanted > 0 ? (amount * value) / wanted : 0 };
      }).filter((source) => source.amount > 0);
      return { percent: value, sources };
    }),
  };
}

export const couponOf = (rules: Rule[], code: string) => rules.find((rule): rule is Extract<Rule, { kind: 'coupon' }> => rule.kind === 'coupon' && rule.terms.code.toUpperCase() === code);
