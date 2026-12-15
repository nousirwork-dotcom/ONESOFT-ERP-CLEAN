export type SupplyReceiptLineShape = {
  productId?: number;
  productCode: string;
  productName: string;
  unit: string;
  batchNumber: string;
  expiryDate: string;
  // Future product metadata should add tracksBatch/requiresBatch and requiresExpiryDate.
  // These fields will make batch/expiry validation and keyboard skipping product-specific.
};

export function lineHasContent(line: SupplyReceiptLineShape) {
  return Boolean(
    line.productId ||
    line.productCode.trim() ||
    line.productName.trim() ||
    line.unit.trim() ||
    line.batchNumber.trim() ||
    line.expiryDate.trim(),
  );
}

/** The lines in use; with none, one empty line to start in. No empty line waits at the end (lib/lineGrid.ts). */
export function withoutBlankLines<T extends SupplyReceiptLineShape>(lines: T[], emptyLine: () => T) {
  const used = lines.filter(lineHasContent);
  return used.length ? used : [emptyLine()];
}

/** A new line after the last one, which must be in use. */
export function appendBlankLine<T extends SupplyReceiptLineShape>(lines: T[], emptyLine: () => T) {
  return [...lines.filter(lineHasContent), emptyLine()];
}

/** Ctrl+Insert: an empty line at the requested position, the only empty one. */
export function insertBlankLine<T extends SupplyReceiptLineShape>(
  lines: T[],
  index: number,
  emptyLine: () => T,
) {
  const usedLines = lines.filter(lineHasContent);
  const next = [...usedLines];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, emptyLine());
  return next;
}

export const SUPPLY_RECEIPT_NAVIGATION_COLUMNS = [
  "code",
  "name",
  "unit",
  "quantity",
  "unitCost",
  "batchNumber",
  "expiryDate",
] as const;

export function nextSupplyReceiptCell(
  row: number,
  column: number,
  rowCount: number,
  backwards = false,
  /** An issue or a transfer has no cost, batch or expiry: its lines end at the quantity. */
  columnCount: number = SUPPLY_RECEIPT_NAVIGATION_COLUMNS.length,
) {
  const lastColumn = columnCount - 1;
  if (backwards) {
    if (column > 0) return { row, column: column - 1 };
    return row > 0 ? { row: row - 1, column: lastColumn } : null;
  }
  if (column < lastColumn) return { row, column: column + 1 };
  return row + 1 < rowCount ? { row: row + 1, column: 0 } : null;
}