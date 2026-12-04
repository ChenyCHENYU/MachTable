import type { GridApi } from "../types/api";
import { getClientRowIndex } from "./adapterLifecycle";

type GridRowRevealPosition = "middle" | "nearest";

export interface GridRowRevealOptions {
  colId?: string;
  edit?: boolean;
  position?: GridRowRevealPosition;
  /** Override the scroll alignment only when a client page must change. */
  positionOnPageChange?: GridRowRevealPosition;
}

/**
 * A node can retain its previous page's rowIndex. Resolve client pages by
 * identity; revealing never loads another remote page or clears user filters.
 */
export function revealGridRowIndex<TData>(
  api: GridApi<TData>,
  rowId: string,
  ownsApi: () => boolean,
  position: () => GridRowRevealPosition
): number {
  if (api.isDestroyed()) return -1;
  const node = api.rows.getById(rowId);
  if (!node) return -1;
  let index = node.rowIndex;
  if (api.rows.getAt(index) !== node) {
    index = getClientRowIndex(api, node);
    if (index < 0) return -1;
    const size = api.pagination.getPageSize();
    api.pagination.setPage(Math.floor(index / size) + 1);
    index %= size;
  }
  // Pagination and scroll callbacks may synchronously replace data, the API,
  // or the current page. Only the exact requested node may receive focus.
  const current = (): boolean => ownsApi() && !api.isDestroyed() &&
    api.rows.getById(rowId) === node && api.rows.getAt(index) === node;
  if (!current()) return -1;
  api.view.scrollToRow(index, position());
  return current() ? index : -1;
}

export function revealGridRow<TData>(
  getApi: () => GridApi<TData> | null,
  rowId: string,
  columnOrOptions?: string | GridRowRevealOptions,
  edit = false
): boolean {
  const api = getApi();
  if (!api || api.isDestroyed()) return false;
  const options = typeof columnOrOptions === "string"
    ? { colId: columnOrOptions, edit }
    : columnOrOptions ?? {};
  const { colId, position = "middle", positionOnPageChange = position } = options;
  const page = api.pagination.getPage();
  const rowIndex = revealGridRowIndex(
    api, rowId, () => getApi() === api,
    () => api.pagination.getPage() === page ? position : positionOnPageChange
  );
  return rowIndex >= 0 && (!colId || !options.edit || api.editing.startCell({ rowIndex, colId }));
}
