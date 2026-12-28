import { useEffect, useMemo, useRef, useState } from "react";
import { createMachTableCommands, type GridOptions, type MachTableCommands, type SelectionChangedEvent } from "@agile-team/mach-table";
import { useMachTable, type UseMachTableReturn } from "./useMachTable";
import { useMachTableEditing, type UseMachTableEditingOptions, type UseMachTableEditingReturn } from "./useMachTableEditing";
import type { UseMachTableQueryReturn } from "./useMachTableQuery";

export interface UseMachTableControllerOptions<TData, TQuery = Record<string, unknown>> {
  /** Pass the result of useMachTableQuery for remote workflows. */
  query?: UseMachTableQueryReturn<TData, GridOptions<TData>, TQuery>;
  editing?: UseMachTableEditingOptions<TData>;
  initialSearch?: string;
}

export interface UseMachTableControllerReturn<TData, TQuery = Record<string, unknown>> {
  table: UseMachTableReturn<TData>;
  query: UseMachTableQueryReturn<TData, GridOptions<TData>, TQuery> | null;
  editing: UseMachTableEditingReturn<TData>;
  bindings: GridOptions<TData>;
  search: string;
  setSearch(value: string): void;
  selectedRows: TData[];
  selectedCount: number;
  busy: boolean;
  error: unknown | null;
  commands: MachTableCommands;
  reload(): Promise<void>;
}

/** Cohesive React controller for API readiness, selection, editing and toolbar commands. */
export function useMachTableController<TData, TQuery = Record<string, unknown>>(
  options: UseMachTableControllerOptions<TData, TQuery> = {}
): UseMachTableControllerReturn<TData, TQuery> {
  const table = useMachTable<TData>();
  const editing = useMachTableEditing(table, options.editing);
  const [localSelection, setLocalSelection] = useState<TData[]>([]);
  const latestSelection = useRef<TData[]>([]);
  const selectedIds = useRef(new Set<string>());
  const pendingDataRender = useRef<TData[] | null>(null);
  const query = options.query ?? null;
  const { search, setSearch, remoteSearch } = useControllerSearch(table, query, options.initialSearch);

  useEffect(() => {
    // Child table effects may refresh inline rowData again during this follow-up.
    // Consume only the render requested by that snapshot, after those effects.
    if (pendingDataRender.current === localSelection) pendingDataRender.current = null;
  }, [localSelection]);

  useEffect(() => {
    const api = table.api;
    if (query) return;
    if (!api || api.isDestroyed()) {
      latestSelection.current = [];
      selectedIds.current.clear();
      pendingDataRender.current = null;
      setLocalSelection((rows) => rows.length ? [] : rows);
      return;
    }
    const sync = (event?: SelectionChangedEvent<TData>) => {
      const rows = event?.selectedRows ?? api.selection.getRows();
      const ids = event ? event.selectedNodes.map(node => node.id) : api.selection.getIds();
      const membershipChanged = ids.length !== selectedIds.current.size || ids.some(id => !selectedIds.current.has(id));
      latestSelection.current = rows;
      if (membershipChanged) selectedIds.current = new Set(ids);
      if (event?.source === "data" && !membershipChanged) {
        if (pendingDataRender.current) return;
        pendingDataRender.current = rows;
      } else pendingDataRender.current = null;
      setLocalSelection(rows);
    };
    sync();
    return api.on("selectionChanged", sync);
  }, [query, table.api]);
  const reload = useMemo(() => async (): Promise<void> => {
    if (query) await query.reload();
    else if (table.apiRef.current?.rows.isRemote()) await table.apiRef.current.rows.reload();
    else table.apiRef.current?.view.refreshCells();
  }, [query, table.apiRef]);
  const commands = useMemo(() => {
    const commands = createMachTableCommands<TData>({ getApi: () => table.apiRef.current, reload });
    if (remoteSearch) commands.search = remoteSearch;
    return commands;
  }, [reload, table.apiRef, remoteSearch]);
  const selectedRows = query?.selectedRows ?? latestSelection.current;
  const selectedCount = query
    ? query.selectionState.mode === "allMatching"
      ? Math.max(0, query.total - query.selectionState.excludedKeys.length)
      : query.selectionState.selectedKeys.length
    : selectedRows.length;

  return {
    table,
    query,
    editing,
    bindings: query?.bindings ?? {},
    search,
    setSearch,
    get selectedRows() { return query?.selectedRows ?? latestSelection.current; },
    selectedCount,
    busy: query?.loading === true || editing.saving,
    error: query?.error ?? editing.saveError ?? null,
    commands,
    reload
  };
}

function useControllerSearch<TData>(
  { api, apiRef }: UseMachTableReturn<TData>, query: Pick<UseMachTableQueryReturn<TData>, "quickFilterText" | "setQuickFilterText"> | null, initialSearch: string | undefined
) {
  const [localSearch, setLocalSearch] = useState(initialSearch ?? "");
  const initialRemoteSearch = useRef(initialSearch);
  const setRemoteSearch = query?.setQuickFilterText;
  const remoteSearch = useMemo(() => {
    if (!setRemoteSearch) return undefined;
    return (text: string | null | undefined) => {
      const grid = apiRef.current;
      if (grid && !grid.isDestroyed()) grid.filtering.setQuickText(text);
      else setRemoteSearch(text?.trim() ? text : null);
    };
  }, [apiRef, setRemoteSearch]);

  useEffect(() => {
    if (!remoteSearch) api?.filtering.setQuickText(localSearch || null);
  }, [remoteSearch, localSearch, api]);
  useEffect(() => {
    // An explicit controller seed is applied once. Every subsequent search
    // reads from the query, including reset and direct API calls.
    const initial = initialRemoteSearch.current;
    if (!remoteSearch || initial === undefined) return;
    initialRemoteSearch.current = undefined;
    remoteSearch(initial);
  }, [remoteSearch]);

  return { search: query ? query.quickFilterText ?? "" : localSearch, setSearch: remoteSearch ?? setLocalSearch, remoteSearch };
}
