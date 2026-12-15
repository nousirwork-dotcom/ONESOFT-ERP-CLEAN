/** The products a document can take: all but templates, whose variants (size, colour) are picked instead. Who may sell which: productLimits.ts. */
export const forDocuments = <P extends { isTemplate?: boolean }>(list: P[]) => list.filter((p) => !p.isTemplate);
