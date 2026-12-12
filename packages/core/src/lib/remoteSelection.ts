import type { GridApi } from "../types/api";
import type { SelectionChangedEvent } from "../types/events";
import { reconcileRemotePageSelection } from "./remoteQuery";

type SelectionState =
  | { mode: "explicit"; selectedKeys: string[] }
  | { mode: "allMatching"; excludedKeys: string[] };

/** Query-wide intent is independent of the current page and of framework rendering order. */
export function createRemoteSelection<T>(
  rowId: (row: T) => string,
  rows: () => readonly T[],
  grid: () => GridApi<T> | null,
  pageOnly: () => boolean,
  publish: () => void
) {
  // In allMatching mode only explicit user exclusions persist across requests.
  let ids = new Set<string>();
  const cache = new Map<string, T>();
  let matching = false;
  let syncing = false;
  const selected = (id: string) => ids.has(id) !== matching;

  function snapshot(byKey = false) {
    const selectedKeys = matching ? [] : [...ids];
    const selectionState: SelectionState = matching
      ? { mode: "allMatching", excludedKeys: [...ids] }
      : { mode: "explicit", selectedKeys: byKey ? selectedKeys.slice() : selectedKeys };
    // Vue exposes a writable key ref. React historically preserves cache insertion order.
    const selectedRows = byKey && !matching
      ? selectedKeys.map(id => cache.get(id)).filter((row): row is T => row !== undefined)
      : [...cache.values()];
    return { selectedKeys, selectedRows, selectionState };
  }

  function acceptPage(pageRows: ReadonlyMap<string, T>): void {
    reconcileRemotePageSelection(pageRows, ids, cache, matching, pageOnly(), selected);
  }

  // Core alone evaluates selectable callbacks. A previous page may still be
  // mounted while a framework commits its props, so compare row identity too.
  function removeRejected(api: GridApi<T>, requested: T[]): boolean {
    if (!requested.length || api.selection.getMode() === "none") return false;
    let rejected = 0;
    for (const row of requested) {
      const id = rowId(row);
      const node = api.rows.getById(id);
      if (!node || node.data !== row || node.selected) continue;
      if (!matching) ids.delete(id);
      cache.delete(id);
      rejected++;
    }
    // Selecting an invalid target normally keeps the old selection. Here the
    // controller owns a complete replacement, not a user click.
    if (rejected === requested.length && api.selection.getIds().length) api.selection.clear();
    return rejected > 0;
  }

  function projectSelection(): boolean {
    const api = grid();
    if (!api || api.isDestroyed()) return false;
    const requested = rows().filter(row => selected(rowId(row)));
    syncing = true;
    try {
      api.selection.setRows(requested, true);
      return removeRejected(api, requested);
    } finally {
      syncing = false;
    }
  }

  function replace(matched: boolean, keys: readonly string[], retainSnapshots = false): void {
    matching = matched;
    ids = new Set(keys.map(String));
    if (retainSnapshots) {
      for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
    } else {
      cache.clear();
    }
    for (const row of rows()) {
      const id = rowId(row);
      if (selected(id)) cache.set(id, row);
    }
    projectSelection();
    publish();
  }

  function clearSelection(): void {
    syncing = true;
    try {
      grid()?.selection.clear();
    } finally {
      syncing = false;
    }
    if (!matching && !ids.size) return;
    matching = false;
    ids.clear();
    cache.clear();
    publish();
  }

  function onSelectionChanged(event: SelectionChangedEvent<T>): void {
    if (syncing || event.source === "data") return;
    if (matching) {
      const visibleIds = new Set(event.selectedRows.map(rowId));
      // Only a previously selected row can become a user exclusion.
      for (const id of cache.keys()) if (!visibleIds.has(id)) ids.add(id);
      cache.clear();
      for (const row of rows()) {
        const id = rowId(row);
        if (visibleIds.has(id)) {
          ids.delete(id);
          cache.set(id, row);
        }
      }
    } else {
      if (pageOnly()) {
        ids.clear();
        cache.clear();
      } else {
        for (const row of rows()) {
          const id = rowId(row);
          ids.delete(id);
          cache.delete(id);
        }
      }
      for (const row of event.selectedRows) {
        const id = rowId(row);
        ids.add(id);
        cache.set(id, row);
      }
    }
    publish();
  }

  return {
    snapshot, acceptPage, onSelectionChanged,
    syncVisibleSelection: () => { if (projectSelection()) publish(); },
    setKeys: (keys: string[]) => replace(false, keys, true),
    clearSelection,
    selectAllMatching: () => replace(true, []),
    applySelectionState: (state: SelectionState) =>
      state.mode === "allMatching" ? replace(true, state.excludedKeys) : replace(false, state.selectedKeys)
  };
}
