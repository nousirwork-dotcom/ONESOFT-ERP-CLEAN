/**
 * «توقيف وإخفاء الأصناف», for the server and the screens alike. A limit is on
 * everyone, on one user, or on one branch (whoever works in it). Stopped: the
 * product is seen, and not sold or bought. Hidden: it is not seen at all.
 */
export type UseLimit = { kind: "stop" | "hide"; userId: number | null; warehouseId: number | null; reason: string; by: string; at: string };

export const sameTarget = (a: Pick<UseLimit, "userId" | "warehouseId">, b: Pick<UseLimit, "userId" | "warehouseId">) => a.userId === b.userId && a.warehouseId === b.warehouseId;

/** The limit a user meets on a document of a branch: the stricter, when there are two. A branch's own applies once the branch is known. */
export function limitFor(limits: UseLimit[] | null | undefined, who: { userId?: number; warehouseId?: number | null }): UseLimit | null {
  const met = (limits ?? []).filter(l => (l.userId === null || who.userId === undefined || l.userId === who.userId) && (l.warehouseId === null || l.warehouseId === who.warehouseId));
  return met.find(l => l.kind === "hide") ?? met[0] ?? null;
}

export const stoppedMessage = (product: { name: string }, limit: UseLimit) => `الصنف «${product.name}» موقوف عن الاستخدام${limit.reason ? `: ${limit.reason}` : ""}`;

/** The products a document of a branch offers: without the hidden ones, and the stopped ones marked with why. */
export function offeredIn<P extends { name: string; useLimits?: UseLimit[] | null }>(list: P[], warehouseId: number | null | undefined, takesStopped = false): Array<P & { stopped?: string }> {
  return list.flatMap(product => {
    const limit = limitFor(product.useLimits, { warehouseId });
    if (limit?.kind === "hide") return [];
    return [limit && !takesStopped ? { ...product, stopped: stoppedMessage(product, limit) } : product];
  });
}

/** For a list that knows no branch yet: what is on everyone, or on the user. */
export const withoutHidden = <P extends { name: string; useLimits?: UseLimit[] | null }>(list: P[]) => offeredIn(list, null);
