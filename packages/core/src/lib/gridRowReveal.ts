import type { GridApi } from "../types/api";
import { getClientRowIndex } from "./adapterLifecycle";

/**
 * A node can retain its previous page's rowIndex. Resolve client pages by
 * identity; revealing never loads another remote page or clears user filters.
 */
export function revealGridRowIndex<TData>(
  api: GridApi<TData>,
  rowId: string,
  ownsApi: () => boolean,
  position: "middle" | "nearest" = "middle"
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
  api.view.scrollToRow(index, position);
  return current() ? index : -1;
}

export function revealGridRow<TData>(
  getApi: () => GridApi<TData> | null,
  rowId: string,
  colId?: string,
  edit = false
): boolean {
  const api = getApi();
  if (!api) return false;
  const rowIndex = revealGridRowIndex(api, rowId, () => getApi() === api);
  return rowIndex >= 0 && (!colId || !edit || api.editing.startCell({ rowIndex, colId }));
}
