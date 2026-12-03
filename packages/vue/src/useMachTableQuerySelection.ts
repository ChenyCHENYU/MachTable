import { computed, customRef, reactive, watch, type Ref } from "vue";
import type { GridApi, SelectionChangedEvent } from "@agile-team/mach-table";
import { reconcileRemotePageSelection, type StagedRemotePage } from "@agile-team/mach-table/adapter";

export type MachTableRemoteSelectionState =
  | { mode: "explicit"; selectedKeys: string[] }
  | { mode: "allMatching"; excludedKeys: string[] };

export interface RemoteQuerySnapshot<TData> {
  page: number;
  rows: TData[];
  total: number;
  selectedKeys: string[];
  selectedRows: TData[];
  selectionState: MachTableRemoteSelectionState;
}

/** Read the shared snapshot directly. Independently cached computed fields can lag in Vue 3.2 sync watchers. */
export function remoteQueryField<TData, Key extends keyof RemoteQuerySnapshot<TData>>(
  view: Ref<RemoteQuerySnapshot<TData>>, key: Key,
  set = (value: RemoteQuerySnapshot<TData>[Key]): void => { view.value = { ...view.value, [key]: value }; }
): Ref<RemoteQuerySnapshot<TData>[Key]> {
  return customRef(() => ({ get: () => view.value[key], set }));
}

/** Owns query-wide selection and projects it into the grid's current page. */
export function useMachTableQuerySelection<TData>(
  view: Ref<RemoteQuerySnapshot<TData>>,
  rowId: (row: TData) => string,
  pageOnly: boolean,
  getApi: () => GridApi<TData> | null
) {
  // Explicit mode stores selected IDs, and allMatching mode stores exclusions.
  let selectionIds = new Set<string>();
  const selectedById = new Map<string, TData>();
  let allMatching = false;
  let updatingSelectedRefs = false;
  let suppressSelectionEvents = false;

  const isSelectedId = (id: string): boolean => selectionIds.has(id) !== allMatching;

  const publish = (page: Pick<RemoteQuerySnapshot<TData>, "page" | "rows" | "total"> = view.value): void => {
    const keys = allMatching ? [] : [...selectionIds];
    const snapshots = allMatching
      ? [...selectedById.values()]
      : keys.map((id) => selectedById.get(id));
    updatingSelectedRefs = true;
    try {
      view.value = {
        page: page.page, rows: page.rows, total: page.total,
        selectedKeys: reactive(keys),
        selectedRows: snapshots.filter((row) => row !== undefined),
        selectionState: allMatching
          ? { mode: "allMatching", excludedKeys: [...selectionIds] }
          : { mode: "explicit", selectedKeys: keys.slice() }
      };
    } finally {
      updatingSelectedRefs = false;
    }
  };

  const syncVisibleSelection = (): void => {
    const api = getApi();
    if (!api || api.isDestroyed()) return;
    const selected = view.value.rows.filter((row) => isSelectedId(rowId(row)));
    suppressSelectionEvents = true;
    try {
      api.selection.setRows(selected, true);
    } finally {
      suppressSelectionEvents = false;
    }
  };

  const cacheVisibleSelection = (): void => {
    for (const row of view.value.rows) {
      const id = rowId(row);
      if (isSelectedId(id)) selectedById.set(id, row);
    }
  };

  const replaceSelection = (matching: boolean, ids: readonly string[], retainSnapshots = false): void => {
    allMatching = matching;
    selectionIds = new Set(ids.map(String));
    if (retainSnapshots) {
      for (const id of selectedById.keys()) {
        if (!selectionIds.has(id)) selectedById.delete(id);
      }
    } else {
      selectedById.clear();
    }
    cacheVisibleSelection();
    publish();
    syncVisibleSelection();
  };

  const selectedKeys = remoteQueryField(view, "selectedKeys", (keys) => replaceSelection(false, keys, true));
  const selectedRows = remoteQueryField(view, "selectedRows");
  const selectionState = computed(() => view.value.selectionState);

  const acceptPage = (page: StagedRemotePage<TData, unknown>): void => {
    reconcileRemotePageSelection(page.pageRows, selectionIds, selectedById, allMatching, pageOnly, isSelectedId);
    publish(page);
  };

  const onSelectionChanged = (event: SelectionChangedEvent<TData>): void => {
    if (suppressSelectionEvents || event.source === "data") return;
    const selected = event.selectedRows;
    if (allMatching) {
      selectedById.clear();
      const visibleIds = new Set(selected.map(rowId));
      for (const row of view.value.rows) {
        const id = rowId(row);
        if (visibleIds.has(id)) {
          selectionIds.delete(id);
          selectedById.set(id, row);
        } else {
          selectionIds.add(id);
        }
      }
    } else {
      if (pageOnly) {
        selectionIds.clear();
        selectedById.clear();
      } else {
        for (const row of view.value.rows) {
          const id = rowId(row);
          selectionIds.delete(id);
          selectedById.delete(id);
        }
      }
      for (const row of selected) {
        const id = rowId(row);
        selectionIds.add(id);
        selectedById.set(id, row);
      }
    }
    publish();
  };

  // Keep direct array changes compatible without reacting to unrelated page fields.
  watch(() => selectedKeys.value.slice(), (keys, previous) => {
    if (updatingSelectedRefs || (keys.length === previous.length && keys.every((key, index) => key === previous[index]))) return;
    replaceSelection(false, keys, true);
  }, { flush: "sync" });

  return {
    state: {
      selectedKeys,
      selectedRows,
      selectionState,
      clearSelection: () => replaceSelection(false, []),
      selectAllMatching: () => replaceSelection(true, []),
      applySelectionState: (state: MachTableRemoteSelectionState) => {
        if (state.mode === "allMatching") replaceSelection(true, state.excludedKeys);
        else replaceSelection(false, state.selectedKeys);
      }
    },
    acceptPage,
    syncVisibleSelection,
    onSelectionChanged
  };
}
