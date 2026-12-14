/** The products a document can take: all but templates, whose variants (size, colour) are picked instead. */
export const forDocuments = <P extends { isTemplate?: boolean }>(list: P[]) => list.filter((p) => !p.isTemplate);

type Stoppable = { name: string; stoppedAt?: string | Date | null; stopReason?: string | null };
/** Those a new sale or purchase is offered: all but the ones out of use («توقيف الاستخدام»). */
export const inUse = <P extends Pick<Stoppable, "stoppedAt">>(list: P[]) => list.filter((p) => !p.stoppedAt);
export const stoppedMessage = (p: Stoppable) => `الصنف «${p.name}» موقوف عن الاستخدام${p.stopReason ? `: ${p.stopReason}` : ""}`;
export const forNewDocuments = <P extends { isTemplate?: boolean; stoppedAt?: string | Date | null }>(list: P[]) => inUse(forDocuments(list));
