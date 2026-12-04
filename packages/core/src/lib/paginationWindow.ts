export type PaginationWindowItem = number | { jumpTo: number };

/** Two boundary pages, three middle pages and two gap slots keep every window bounded to seven. */
export function paginationWindow(page: number, pageCount: number): PaginationWindowItem[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
  const start = Math.max(3, Math.min(page - 1, pageCount - 4));
  const end = start + 2;
  return [
    1, start === 3 ? 2 : { jumpTo: start - 1 }, start, start + 1, end,
    end === pageCount - 2 ? pageCount - 1 : { jumpTo: end + 1 }, pageCount
  ];
}
