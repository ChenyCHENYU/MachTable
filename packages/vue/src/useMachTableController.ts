import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import { resolveSource } from "./source";
import { createMachTableCommands, createMachTablePreset, type GridOptions, type MachTableCommands } from "@agile-team/mach-table";
import type { MachTableVueProps } from "./MachTable";
import { useLocalSelection, useMachTable, type UseMachTableReturn } from "./useMachTable";
import { useMachTableEditing, type UseMachTableEditingOptions, type UseMachTableEditingReturn } from "./useMachTableEditing";
import { useMachTableQuery, type MachTablePageResult, type MachTableQueryBindings, type UseMachTableQueryOptions, type UseMachTableQueryReturn } from "./useMachTableQuery";

export type MachTableBindingSource<T> = T | Readonly<{ value: T }> | (() => T);
export type MachTableEditMode = "none" | "cell" | "row";

export interface UseMachTableControllerOptions<
  TData, TQuery = Record<string, unknown>, TResult extends MachTablePageResult<TData> = MachTablePageResult<TData>
> {
  /** Stable table props. Dynamic state below is bridged into `bindings` automatically. */
  config?: MachTableVueProps<TData>;
  /** Omit for local rowData; provide for a complete remote table workflow. */
  query?: UseMachTableQueryOptions<TData, TQuery, TResult>;
  editing?: UseMachTableEditingOptions<TData>;
  initialSearch?: string;
  /** Additional loading state; false cannot hide an active remote query. */
  loading?: MachTableBindingSource<boolean>;
  theme?: MachTableBindingSource<NonNullable<GridOptions<TData>["theme"]>>;
  editMode?: MachTableBindingSource<MachTableEditMode>;
  onCellValueChanged?: GridOptions<TData>["onCellValueChanged"];
  onRowEditingStopped?: GridOptions<TData>["onRowEditingStopped"];
  onGridError?: GridOptions<TData>["onGridError"];
}

export interface UseMachTableControllerReturn<TData> {
  table: UseMachTableReturn<TData>;
  query: UseMachTableQueryReturn<TData> | null;
  editing: UseMachTableEditingReturn<TData>;
  bindings: ComputedRef<MachTableVueProps<TData>>;
  search: Ref<string>;
  selectedRows: Ref<TData[]>;
  selectedCount: ComputedRef<number>;
  busy: ComputedRef<boolean>;
  error: ComputedRef<unknown | null>;
  commands: MachTableCommands;
  reload(): Promise<void>;
}

function useControllerQuery<TData, TQuery, TResult extends MachTablePageResult<TData>>(
  { query, config }: UseMachTableControllerOptions<TData, TQuery, TResult>,
  quickFilterText: Ref<string | null>
): UseMachTableQueryReturn<TData> | null {
  if (!query) return null;
  const pagination = typeof config?.pagination === "object" ? config.pagination : undefined;
  return useMachTableQuery<TData, TQuery, TResult>({
    ...query,
    quickFilterText,
    pageSize: query.pageSize ?? pagination?.pageSize,
    pageSizeOptions: query.pageSizeOptions ?? pagination?.pageSizeOptions,
    showTotal: query.showTotal ?? pagination?.showTotal,
    showPageSizeSelector: query.showPageSizeSelector ?? pagination?.showPageSizeSelector,
    showPageJump: query.showPageJump ?? pagination?.showPageJump
  });
}

/** One cohesive controller for API readiness, query, selection, editing and toolbar commands. */
export function useMachTableController<
  TData, TQuery = Record<string, unknown>, TResult extends MachTablePageResult<TData> = MachTablePageResult<TData>
>(
  options: UseMachTableControllerOptions<TData, TQuery, TResult> & { query: UseMachTableQueryOptions<TData, TQuery, TResult> }
): Omit<UseMachTableControllerReturn<TData>, "query" | "bindings"> & {
  query: UseMachTableQueryReturn<TData, MachTableQueryBindings<TData>>;
  bindings: ComputedRef<Omit<MachTableVueProps<TData>, "pagination"> & MachTableQueryBindings<TData>>;
};
export function useMachTableController<
  TData, TQuery = Record<string, unknown>, TResult extends MachTablePageResult<TData> = MachTablePageResult<TData>
>(options?: UseMachTableControllerOptions<TData, TQuery, TResult>): UseMachTableControllerReturn<TData>;
export function useMachTableController<
  TData, TQuery = Record<string, unknown>, TResult extends MachTablePageResult<TData> = MachTablePageResult<TData>
>(
  options: UseMachTableControllerOptions<TData, TQuery, TResult> = {}
): UseMachTableControllerReturn<TData> {
  const table = useMachTable<TData>();
  const initialSearch = options.initialSearch ?? options.config?.quickFilterText ?? "";
  const quickFilterText = options.query?.quickFilterText ?? ref(initialSearch.trim() ? initialSearch : null);
  const search = computed({
    get: () => quickFilterText.value ?? "",
    set: (value: string) => { quickFilterText.value = value.trim() ? value : null; }
  });
  const editing = useMachTableEditing(table, options.editing);

  const reload = async (): Promise<void> => {
    if (query) await query.reload();
    else {
      const api = table.api.value;
      if (api?.rows.isRemote()) await api.rows.reload();
      else api?.view.refreshCells();
    }
  };
  const commands = createMachTableCommands<TData>({ getApi: () => table.api.value, reload });
  if (options.query) commands.search = (text) => { search.value = text ?? ""; };
  const bindings = computed<MachTableVueProps<TData>>(() => {
    const value: MachTableVueProps<TData> = query
      ? createMachTablePreset(options.config ?? {}, query.bindings.value)
      : { ...options.config, quickFilterText: quickFilterText.value };
    const loading = resolveSource(options.loading);
    const theme = resolveSource(options.theme);
    const editMode = resolveSource(options.editMode);
    if (loading !== undefined) value.loading = loading || query?.loading.value === true;
    if (theme !== undefined) value.theme = theme;
    if (editMode !== undefined) {
      value.editType = editMode === "row" ? "fullRow" : "cell";
      value.editableIndicator = editMode === "cell" ? "hover" : "none";
    }
    if (options.onCellValueChanged) value.onCellValueChanged = options.onCellValueChanged;
    if (options.onRowEditingStopped) value.onRowEditingStopped = options.onRowEditingStopped;
    if (options.onGridError) value.onGridError = options.onGridError;
    return value;
  });
  const selectedCount = computed(() => {
    if (!query) return selectedRows.value.length;
    const state = query.selectionState.value;
    return state.mode === "allMatching"
      ? Math.max(0, query.total.value - state.excludedKeys.length)
      : state.selectedKeys.length;
  });
  const busy = computed(() => resolveSource(options.loading) === true || query?.loading.value === true || editing.saving.value);
  const error = computed(() => query?.error.value ?? editing.saveError.value ?? null);

  if (!options.query) watch(quickFilterText, (value) => commands.search(value));

  // 先归属所有监听资源，再启动可能同步销毁作用域的首次远程请求。
  const query = useControllerQuery(options, quickFilterText);
  // Remote queries always return their own snapshot, even after synchronous scope disposal.
  const selectedRows = query?.selectedRows ?? useLocalSelection(table.api);
  return { table, query, editing, bindings, search, selectedRows, selectedCount, busy, error, commands, reload };
}
