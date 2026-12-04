export function bentoRows<T>(items: readonly T[], startWithWide = false): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length;) {
    const remaining = items.length - index;
    const preferWide = rows.length % 2 === (startWithWide ? 0 : 1);
    const rowSize = remaining === 1 || (preferWide && remaining > 2) ? 1 : 2;
    rows.push(items.slice(index, index + rowSize));
    index += rowSize;
  }
  return rows;
}
