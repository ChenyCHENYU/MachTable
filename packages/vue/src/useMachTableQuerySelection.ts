import { computed, customRef, reactive, watch, type Ref } from "vue";
import type { GridApi } from "@agile-team/mach-table";
import { createRemoteSelection, type StagedRemotePage } from "@agile-team/mach-table/adapter";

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
  let updatingSelectedRefs = false;
  const selection = createRemoteSelection(rowId, () => view.value.rows, getApi, () => pageOnly, () => publish());

  function publish({ page, rows, total }: Pick<RemoteQuerySnapshot<TData>, "page" | "rows" | "total"> = view.value): void {
    const { selectedKeys, selectedRows, selectionState } = selection.snapshot(true);
    updatingSelectedRefs = true;
    try {
      view.value = { page, rows, total, selectedKeys: reactive(selectedKeys), selectedRows, selectionState };
    } finally {
      updatingSelectedRefs = false;
    }
  }

  const selectedKeys = remoteQueryField(view, "selectedKeys", selection.setKeys);
  const selectedRows = remoteQueryField(view, "selectedRows");
  const selectionState = computed(() => view.value.selectionState);

  const acceptPage = (page: StagedRemotePage<TData, unknown>): void => {
    selection.acceptPage(page.pageRows);
    publish(page);
  };

  // Keep direct array changes compatible without reacting to unrelated page fields.
  watch(() => selectedKeys.value.slice(), (keys, previous) => {
    if (updatingSelectedRefs || (keys.length === previous.length && keys.every((key, index) => key === previous[index]))) return;
    selection.setKeys(keys);
  }, { flush: "sync" });

  return {
    state: {
      selectedKeys,
      selectedRows,
      selectionState,
      clearSelection: selection.clearSelection,
      selectAllMatching: selection.selectAllMatching,
      applySelectionState: selection.applySelectionState
    },
    acceptPage,
    syncVisibleSelection: selection.syncVisibleSelection,
    onSelectionChanged: selection.onSelectionChanged
  };
}
