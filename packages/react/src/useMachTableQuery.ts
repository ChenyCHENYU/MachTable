import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  normalizeAdvancedFilterModel,
  type AdvancedFilterModel,
  type FilterModel,
  type FilterChangedEvent,
  type GridApi,
  type GridOptions,
  type OverlayContent,
  type OverlayTemplate,
  type PaginationChangedEvent,
  type SortModel
} from "@agile-team/mach-table";
import {
  fetchRemotePage, finiteAtLeast, isRemoteQueryAbort, notifyRemoteQuery, createRemoteSelection,
  remotePageSizes, rowIdFromKey, snapshotQueryValue, type MachTableQueryBindings, type StagedRemotePage
} from "@agile-team/mach-table/adapter";

export type { MachTableQueryBindings } from "@agile-team/mach-table/adapter";

export type MachTableQuerySource<TQuery> = TQuery | (() => TQuery);

export interface MachTablePageRequest<TQuery> {
  page: number;
  pageSize: number;
  query: TQuery;
  sortModel: SortModel;
  filterModel: FilterModel;
  advancedFilterModel: AdvancedFilterModel | null;
  quickFilterText: string | null;
  signal: AbortSignal;
}

export interface MachTablePageResult<TData> {
  rows: readonly TData[];
  total: number;
}

export type MachTableRemoteSelectionState =
  | { mode: "explicit"; selectedKeys: string[] }
  | { mode: "allMatching"; excludedKeys: string[] };

export interface UseMachTableQueryOptions<
  TData,
  TQuery = Record<string, unknown>,
  TResult extends MachTablePageResult<TData> = MachTablePageResult<TData>
> {
  /** Keep the base signature last so inline promises still infer their contextual row type. */
  request: ((params: MachTablePageRequest<TQuery>) => Promise<TResult>) &
    ((params: MachTablePageRequest<TQuery>) => Promise<MachTablePageResult<TData>>);
  query: MachTableQuerySource<TQuery>;
  /** Memoize object queries in React; queryKey can explicitly control reload dependencies. */
  queryKey?: unknown;
  rowKey: string | ((row: TData) => string | number);
  initialPage?: number;
  pageSize?: number;
  pageSizeOptions?: readonly number[];
  showTotal?: boolean;
  showPageSizeSelector?: boolean;
  showPageJump?: boolean;
  immediate?: boolean;
  mode?: "auto" | "manual";
  debounceMs?: number;
  keepPreviousData?: boolean;
  /** `page` keeps explicit selections present in the accepted page; `preserve`/`query` retain cross-page selections. */
  selectionScope?: "page" | "preserve" | "query";
  clearSelectionOnQueryChange?: boolean;
  initialQuickFilterText?: string | null;
  errorOverlay?(context: { error: unknown; retry(): Promise<void> }): OverlayContent;
  emptyOverlay?: OverlayTemplate;
  /** Observes the accepted response, including metadata returned by request. Validate required metadata in request. */
  onSuccess?(result: NoInfer<TResult>): void;
  onError?(error: unknown): void;
}

export interface UseMachTableQueryReturn<TData, TBindings extends GridOptions<TData> = GridOptions<TData>, TQuery = Record<string, unknown>> {
  rows: TData[];
  loading: boolean;
  error: unknown | null;
  page: number;
  pageSize: number;
  total: number;
  sortModel: SortModel;
  filterModel: FilterModel;
  advancedFilterModel: AdvancedFilterModel | null;
  quickFilterText: string | null;
  setQuickFilterText: (value: string | null) => void;
  selectedKeys: string[];
  /** Explicit selections retain loaded snapshots; allMatching contains only selected rows from the last accepted page. */
  selectedRows: TData[];
  selectionState: MachTableRemoteSelectionState;
  bindings: TBindings;
  /** Replace the business query and resolve true when this submission's final page is accepted. */
  submitQuery(query: TQuery): Promise<boolean>;
  reload(options?: { resetPage?: boolean }): Promise<void>;
  retry(): Promise<void>;
  reset(): Promise<void>;
  abort(): void;
  clearSelection(): void;
  selectAllMatching(): void;
  applySelectionState(state: MachTableRemoteSelectionState): void;
}

function readQuery<T>(source: MachTableQuerySource<T>): T {
  return typeof source === "function" ? (source as () => T)() : source;
}

function getQueryDependency({ query, queryKey }: { query: unknown; queryKey?: unknown }): unknown {
  return queryKey === undefined ? query : queryKey;
}

/** React remote-list controller with cancellation, stale guards and cross-page selection. */
export function useMachTableQuery<
  TData,
  TQuery = Record<string, unknown>,
  TResult extends MachTablePageResult<TData> = MachTablePageResult<TData>
>(
  options: UseMachTableQueryOptions<TData, TQuery, TResult>
): UseMachTableQueryReturn<TData, MachTableQueryBindings<TData>, TQuery> {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const submittedQuery = useRef<{ value: TQuery; dependency: unknown } | null>(null);
  const [{ rows, page, total }, setView] = useState(() => ({
    rows: [] as TData[], page: finiteAtLeast(options.initialPage, 1, 1, true), total: 0
  }));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const [pageSize, setPageSize] = useState(finiteAtLeast(options.pageSize, 20, 1, true));
  const [sortModel, setSortModel] = useState<SortModel>([]);
  const [filterModel, setFilterModel] = useState<FilterModel>({});
  const [advancedFilterModel, setAdvancedFilterModel] = useState<AdvancedFilterModel | null>(null);
  const [quickFilterText, setQuickFilterState] = useState<string | null>(options.initialQuickFilterText ?? null);
  const [, refreshSelection] = useReducer((value: number) => value + 1, 0);
  const stateRef = useRef({ page, pageSize, sortModel, filterModel, advancedFilterModel, quickFilterText, rows });
  stateRef.current = { page, pageSize, sortModel, filterModel, advancedFilterModel, quickFilterText, rows };
  const apiRef = useRef<GridApi<TData> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generationRef = useRef(0);
  const disposed = useRef(false);
  const mounting = useRef(true);
  const suppressGrid = useRef(false);
  const rowId = useCallback((row: TData): string => {
    const rowKey = optionsRef.current.rowKey;
    // Query paths may come from runtime schemas; Core additionally types static field paths.
    const id = rowIdFromKey(rowKey as NonNullable<GridOptions<TData>["rowKey"]>, row);
    if (!id) {
      throw new Error(`[MachTable] Empty rowKey "${String(rowKey)}".`);
    }
    return id;
  }, []);
  const [selection] = useState(() => createRemoteSelection(rowId, () => stateRef.current.rows, () => apiRef.current,
    () => optionsRef.current.selectionScope === "page", refreshSelection));
  const { clearSelection, selectAllMatching, applySelectionState, syncVisibleSelection, onSelectionChanged } = selection;

  const abort = useCallback((): void => {
    const generation = ++generationRef.current;
    const previous = abortRef.current;
    abortRef.current = null;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    previous?.abort();
    if (!disposed.current && generation === generationRef.current) setLoading(false);
  }, []);

  const isStale = useCallback((controller: AbortController, generation: number): boolean =>
    controller.signal.aborted || generation !== generationRef.current, []);

  const applyPageResult = useCallback(({ result, page, rows, pageRows, total }: StagedRemotePage<TData, TResult>): void => {
    selection.acceptPage(pageRows);
    stateRef.current.page = page;
    stateRef.current.rows = rows;
    setView({ page, rows, total });
    notifyRemoteQuery(optionsRef.current, "onSuccess", result);
  }, [selection]);

  // Child table effects commit rowData before this parent effect. A request
  // microtask can otherwise try to select rows that Core has not received yet.
  useEffect(syncVisibleSelection, [rows, syncVisibleSelection]);

  const load = useCallback(async (): Promise<boolean> => {
    if (disposed.current) return false;
    const generation = generationRef.current + 1;
    abort();
    if (disposed.current || generation !== generationRef.current) return false;
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    if (optionsRef.current.keepPreviousData === false) {
      stateRef.current.rows = [];
      setView((view) => ({ ...view, rows: [] }));
    }
    const current = stateRef.current;
    let accepted = false;
    try {
      const activeOptions = optionsRef.current;
      const submitted = submittedQuery.current;
      const params: MachTablePageRequest<TQuery> = {
        page: current.page,
        pageSize: current.pageSize,
        query: snapshotQueryValue(submitted && Object.is(submitted.dependency, getQueryDependency(activeOptions))
          ? submitted.value : readQuery(activeOptions.query)),
        sortModel: current.sortModel.map((item) => ({ ...item })),
        filterModel: snapshotQueryValue(current.filterModel),
        advancedFilterModel: normalizeAdvancedFilterModel(current.advancedFilterModel),
        quickFilterText: current.quickFilterText,
        signal: controller.signal
      };
      await fetchRemotePage<TData, MachTablePageRequest<TQuery>, TResult>((request) => activeOptions.request(request), params, rowId, (staged) => {
        if (isStale(controller, generation)) return;
        applyPageResult(staged);
        accepted = true;
      });
      return accepted && !isStale(controller, generation);
    } catch (requestError) {
      if (!isStale(controller, generation) && !isRemoteQueryAbort(requestError)) {
        const normalized = requestError ?? new Error("Remote request failed");
        setError(normalized);
        notifyRemoteQuery(optionsRef.current, "onError", normalized);
      }
      return false;
    } finally {
      if (generation === generationRef.current) {
        setLoading(false);
        abortRef.current = null;
      }
    }
  }, [abort, applyPageResult, isStale, rowId]);

  const setPage = useCallback((page: number): void => {
    stateRef.current.page = page;
    setView((view) => view.page === page ? view : { ...view, page });
  }, []);

  const queryDependency = getQueryDependency(options);
  const previousQueryDependency = useRef(queryDependency);
  const consumeQueryChange = useCallback(() => {
    const dependency = getQueryDependency(optionsRef.current);
    if (Object.is(previousQueryDependency.current, dependency)) return false;
    previousQueryDependency.current = dependency;
    if (submittedQuery.current && Object.is(submittedQuery.current.dependency, dependency)) return false;
    submittedQuery.current = null;
    if (optionsRef.current.clearSelectionOnQueryChange !== false) clearSelection();
    return true;
  }, [clearSelection]);

  // A layout effect can explicitly reload before the passive source effect runs.
  const retry = useCallback(async (): Promise<void> => {
    if (disposed.current) return;
    if (consumeQueryChange()) setPage(1);
    await load();
  }, [consumeQueryChange, load, setPage]);

  const scheduleLoad = useCallback((): void => {
    if (disposed.current || mounting.current) return;
    setPage(1);
    const automatic = optionsRef.current.mode !== "manual";
    const delay = optionsRef.current.debounceMs ?? 0;
    if (automatic && delay <= 0) return void load();
    const scheduledGeneration = generationRef.current + 1;
    abort();
    // A transport may synchronously start another query while it is being canceled.
    if (automatic && generationRef.current === scheduledGeneration) timerRef.current = setTimeout(load, delay);
  }, [abort, load, setPage]);

  const onPaginationChanged = useCallback((event: PaginationChangedEvent<TData>): void => {
    if (disposed.current || suppressGrid.current || event.source === "options") return;
    const current = stateRef.current;
    if (event.page === current.page && event.pageSize === current.pageSize) return;
    current.pageSize = event.pageSize;
    setPage(event.page);
    setPageSize(event.pageSize);
    if (optionsRef.current.mode !== "manual") void load();
    else abort();
  }, [abort, load, setPage]);
  const onSortChanged = useCallback((event: { sortModel: SortModel }): void => {
    if (suppressGrid.current) return;
    const next = event.sortModel.map((item) => ({ ...item }));
    stateRef.current.sortModel = next;
    setSortModel(next);
    scheduleLoad();
  }, [scheduleLoad]);
  const onFilterChanged = useCallback((event: FilterChangedEvent<TData>): void => {
    if (suppressGrid.current) return;
    // Commands can change filters before the gridReady animation frame.
    apiRef.current ??= event.api;
    const advanced = normalizeAdvancedFilterModel(event.advancedFilterModel);
    const quickText = event.api.filtering.getQuickText();
    const current = stateRef.current;
    // Ignore the grid's echo of already submitted criteria, so it cannot
    // cancel a fresh manual reload or issue a duplicate automatic request.
    if (quickText === current.quickFilterText &&
      JSON.stringify([event.filterModel, advanced]) === JSON.stringify([current.filterModel, current.advancedFilterModel])) return;
    const next = { ...event.filterModel };
    stateRef.current.filterModel = next;
    stateRef.current.advancedFilterModel = advanced;
    stateRef.current.quickFilterText = quickText;
    setFilterModel(next);
    setAdvancedFilterModel(advanced);
    setQuickFilterState(stateRef.current.quickFilterText);
    if (optionsRef.current.clearSelectionOnQueryChange !== false) clearSelection();
    scheduleLoad();
  }, [clearSelection, scheduleLoad]);
  const reload = useCallback((reloadOptions: { resetPage?: boolean } = {}): Promise<void> => {
    if (disposed.current) return Promise.resolve();
    if (reloadOptions.resetPage) setPage(1);
    return retry();
  }, [retry, setPage]);
  const submitQuery = useCallback(async (query: TQuery): Promise<boolean> => {
    if (disposed.current) return false;
    const submitted = { value: snapshotQueryValue(query), dependency: getQueryDependency(optionsRef.current) };
    submittedQuery.current = submitted;
    setPage(1);
    if (optionsRef.current.clearSelectionOnQueryChange !== false) clearSelection();
    return submittedQuery.current === submitted && load();
  }, [clearSelection, load, setPage]);
  const reset = useCallback(async (): Promise<void> => {
    if (disposed.current) return;
    stateRef.current.sortModel = [];
    stateRef.current.filterModel = {};
    stateRef.current.advancedFilterModel = null;
    stateRef.current.quickFilterText = null;
    setPage(1); setSortModel([]); setFilterModel({}); setAdvancedFilterModel(null); setQuickFilterState(null); clearSelection();
    suppressGrid.current = true;
    try {
      apiRef.current?.sorting.setModel(null);
      apiRef.current?.filtering.clear();
    }
    finally { suppressGrid.current = false; }
    await load();
  }, [clearSelection, load, setPage]);
  const setQuickFilterText = useCallback((value: string | null): void => {
    if (stateRef.current.quickFilterText === value) return;
    stateRef.current.quickFilterText = value;
    setQuickFilterState(value);
    suppressGrid.current = true;
    try { apiRef.current?.filtering.setQuickText(value); }
    finally { suppressGrid.current = false; }
    if (optionsRef.current.clearSelectionOnQueryChange !== false) clearSelection();
    scheduleLoad();
  }, [clearSelection, scheduleLoad]);
  useEffect(() => {
    if (consumeQueryChange()) scheduleLoad();
  }, [queryDependency, consumeQueryChange, scheduleLoad]);
  useEffect(() => {
    disposed.current = false;
    const generation = generationRef.current;
    // Read the initial criteria after the controller's mount effect has seeded them.
    queueMicrotask(() => {
      if (disposed.current) return;
      mounting.current = false;
      if (generation === generationRef.current && options.mode !== "manual" && options.immediate !== false) void load();
    });
    return () => { disposed.current = true; apiRef.current = null; abort(); };
  }, []);

  const pageSizes = useMemo(() => remotePageSizes(options.pageSizeOptions, pageSize), [options.pageSizeOptions, pageSize]);
  const bindings = useMemo<MachTableQueryBindings<TData>>(() => ({
    rowData: rows,
    loading,
    error,
    rowKey: rowId,
    manualSorting: true,
    manualFiltering: true,
    advancedFilterModel,
    quickFilterText,
    overlayErrorTemplate: error
      ? () => optionsRef.current.errorOverlay?.({ error, retry }) ?? "Request failed. Retry."
      : undefined,
    overlayNoRowsTemplate: options.emptyOverlay,
    pagination: {
      mode: "server", page, pageSize, pageSizeOptions: pageSizes, total,
      showTotal: options.showTotal ?? true, showPageSizeSelector: options.showPageSizeSelector ?? true,
      showPageJump: options.showPageJump
    },
    onGridReady: ({ api }) => {
      const replacing = apiRef.current && apiRef.current !== api;
      apiRef.current = api;
      // The first grid owns initial/persisted criteria. On replacement the
      // surviving query owns them, including pending manual and cleared values.
      if (replacing) {
        const previous = suppressGrid.current;
        suppressGrid.current = true;
        try {
          const criteria = stateRef.current;
          api.batch(current => {
            current.sorting.setModel(criteria.sortModel);
            current.filtering.setModel(criteria.filterModel);
            current.filtering.setAdvancedModel(criteria.advancedFilterModel);
            current.filtering.setQuickText(criteria.quickFilterText);
          });
        } finally {
          suppressGrid.current = previous;
        }
      }
      queueMicrotask(syncVisibleSelection);
    },
    onPaginationChanged,
    onSortChanged,
    onFilterChanged,
    onSelectionChanged
  }), [advancedFilterModel, error, loading, onFilterChanged, onPaginationChanged, onSelectionChanged, onSortChanged, options.emptyOverlay, options.showPageJump, options.showTotal, options.showPageSizeSelector, page, pageSize, pageSizes, quickFilterText, retry, rowId, rows, syncVisibleSelection, total]);

  return {
    rows, loading, error, page, pageSize, total, sortModel, filterModel, advancedFilterModel,
    quickFilterText, setQuickFilterText,
    ...selection.snapshot(), bindings,
    submitQuery, reload, retry, reset, abort, clearSelection, selectAllMatching, applySelectionState
  };
}
