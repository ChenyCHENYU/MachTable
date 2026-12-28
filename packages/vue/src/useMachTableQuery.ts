import {
  computed,
  effectScope,
  nextTick,
  onScopeDispose,
  reactive,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref
} from "vue";
import {
  normalizeAdvancedFilterModel,
  type AdvancedFilterModel,
  type FilterChangedEvent,
  type FilterModel,
  type GridApi,
  type GridOptions,
  type OverlayContent,
  type OverlayTemplate,
  type PaginationChangedEvent,
  type SortChangedEvent,
  type SortModel
} from "@agile-team/mach-table";
import { fetchRemotePage, finiteAtLeast, isRemoteQueryAbort, notifyRemoteQuery, remotePageSizes, rowIdFromKey, snapshotQueryValue, type MachTableQueryBindings } from "@agile-team/mach-table/adapter";
import { resolveSource } from "./source";
import { remoteQueryField, useMachTableQuerySelection, type MachTableRemoteSelectionState, type RemoteQuerySnapshot } from "./useMachTableQuerySelection";

export type { MachTableRemoteSelectionState } from "./useMachTableQuerySelection";
export type { MachTableQueryBindings } from "@agile-team/mach-table/adapter";

export type MachTableQuerySource<TQuery> =
  | TQuery
  | Readonly<Ref<TQuery>>
  | (() => TQuery);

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

export interface UseMachTableQueryOptions<
  TData,
  TQuery = Record<string, unknown>,
  TResult extends MachTablePageResult<TData> = MachTablePageResult<TData>
> {
  /** Keep the base signature last so inline promises still infer their contextual row type. */
  request: ((params: MachTablePageRequest<TQuery>) => Promise<TResult>) &
    ((params: MachTablePageRequest<TQuery>) => Promise<MachTablePageResult<TData>>);
  query: MachTableQuerySource<TQuery>;
  /** Stable row key used for updates and cross-page selection. */
  rowKey: string | ((row: TData) => string | number);
  initialPage?: number;
  pageSize?: number;
  pageSizeOptions?: readonly number[];
  showTotal?: boolean;
  showPageSizeSelector?: boolean;
  showPageJump?: boolean;
  immediate?: boolean;
  /** auto reloads when query/grid criteria change; manual waits for reload/reset. */
  mode?: "auto" | "manual";
  debounceMs?: number;
  keepPreviousData?: boolean;
  /** `page` keeps explicit selections present in the accepted page; `preserve`/`query` retain cross-page selections. */
  selectionScope?: "page" | "preserve" | "query";
  /** Defaults true: a different business/filter query cannot inherit stale selections. */
  clearSelectionOnQueryChange?: boolean;
  /** Writable quick-filter state shared with inputs and GridApi. */
  quickFilterText?: Ref<string | null>;
  /** Renders inside the first-class error overlay for the latest failed request. */
  errorOverlay?(context: { error: unknown; retry(): Promise<void> }): OverlayContent;
  emptyOverlay?: OverlayTemplate;
  /** Observes the accepted response, including metadata returned by request. Validate required metadata in request. */
  onSuccess?(result: NoInfer<TResult>): void;
  onError?(error: unknown): void;
}

export interface UseMachTableQueryReturn<TData, TBindings extends GridOptions<TData> = GridOptions<TData>, TQuery = Record<string, unknown>> {
  rows: Ref<TData[]>;
  loading: Ref<boolean>;
  error: Ref<unknown | null>;
  page: Ref<number>;
  pageSize: Ref<number>;
  total: Ref<number>;
  sortModel: Ref<SortModel>;
  filterModel: Ref<FilterModel>;
  advancedFilterModel: Ref<AdvancedFilterModel | null>;
  selectedKeys: Ref<string[]>;
  /** Explicit selections retain loaded snapshots; allMatching contains only selected rows from the last accepted page. */
  selectedRows: Ref<TData[]>;
  selectionState: ComputedRef<MachTableRemoteSelectionState>;
  bindings: ComputedRef<TBindings>;
  /** Replace the business query and resolve true when this submission's final page is accepted. */
  submitQuery(query: TQuery): Promise<boolean>;
  reload(options?: { resetPage?: boolean }): Promise<void>;
  retry(): Promise<void>;
  reset(): Promise<void>;
  abort(): void;
  clearSelection(): void;
  /** Selects the complete server query without downloading every row ID. */
  selectAllMatching(): void;
  applySelectionState(state: MachTableRemoteSelectionState): void;
}

/**
 * B-side remote-list controller: paging, sorting, filtering, cancellation,
 * stale-response protection and cross-page selection in one typed binding.
 */
export function useMachTableQuery<
  TData,
  TQuery = Record<string, unknown>,
  TResult extends MachTablePageResult<TData> = MachTablePageResult<TData>
>(
  options: UseMachTableQueryOptions<TData, TQuery, TResult>
): UseMachTableQueryReturn<TData, MachTableQueryBindings<TData>, TQuery> {
  const view = shallowRef<RemoteQuerySnapshot<TData>>({
    page: finiteAtLeast(options.initialPage, 1, 1, true), rows: [], total: 0,
    selectedKeys: reactive([]), selectedRows: [], selectionState: { mode: "explicit", selectedKeys: [] }
  });
  const page = remoteQueryField(view, "page");
  const rows = remoteQueryField(view, "rows");
  const total = remoteQueryField(view, "total");
  const loading = ref(false);
  const error = shallowRef<unknown | null>(null);
  const pageSize = ref(finiteAtLeast(options.pageSize, 20, 1, true));
  const sortModel = shallowRef<SortModel>([]);
  const filterModel = shallowRef<FilterModel>({});
  const advancedFilterModel = shallowRef<AdvancedFilterModel | null>(null);
  const quickFilterText = options.quickFilterText ?? ref<string | null>(null);
  const automatic = options.mode !== "manual";
  const pageSizes = remotePageSizes(options.pageSizeOptions, pageSize.value);

  let api: GridApi<TData> | null = null;
  let submittedQuery: { value: TQuery } | undefined;
  let controller: AbortController | null = null;
  let generation = 0;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let suppressGridEvents = false;
  let handledQuickFilterText = quickFilterText.value;
  let disposed = false;

  const rowId = (row: TData): string => {
    // Query paths may come from runtime schemas; Core additionally types static field paths.
    const id = rowIdFromKey(options.rowKey as NonNullable<GridOptions<TData>["rowKey"]>, row);
    if (!id) {
      throw new Error(`[MachTable] Empty rowKey \"${String(options.rowKey)}\".`);
    }
    return id;
  };

  const selection = useMachTableQuerySelection(view, rowId, options.selectionScope === "page", () => api);

  const abort = (): void => {
    const previous = controller;
    const canceledGeneration = ++generation;
    controller = null;
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
    previous?.abort();
    if (generation === canceledGeneration) loading.value = false;
  };

  const load = async (): Promise<boolean> => {
    if (disposed) return false;
    const requestGeneration = generation + 1;
    abort();
    if (disposed || requestGeneration !== generation) return false;
    const activeController = new AbortController();
    controller = activeController;
    loading.value = true;
    error.value = null;
    if (options.keepPreviousData === false) rows.value = [];

    let accepted = false;
    try {
      const params: MachTablePageRequest<TQuery> = {
        page: page.value,
        pageSize: pageSize.value,
        query: snapshotQueryValue(submittedQuery ? submittedQuery.value : resolveSource<TQuery>(options.query)),
        sortModel: sortModel.value.map((item) => ({ ...item })),
        filterModel: snapshotQueryValue(filterModel.value),
        advancedFilterModel: normalizeAdvancedFilterModel(advancedFilterModel.value),
        quickFilterText: quickFilterText.value,
        signal: activeController.signal
      };
      await fetchRemotePage<TData, MachTablePageRequest<TQuery>, TResult>((request) => options.request(request), params, rowId, (staged) => {
        if (requestGeneration !== generation) return;
        selection.acceptPage(staged);
        if (requestGeneration !== generation) return;
        accepted = true;
        notifyRemoteQuery(options, "onSuccess", staged.result);
        return nextTick(() => {
          if (requestGeneration === generation) selection.syncVisibleSelection();
        });
      });
      return accepted && requestGeneration === generation;
    } catch (requestError) {
      if (requestGeneration === generation && !isRemoteQueryAbort(requestError)) {
        error.value = requestError ?? new Error();
        notifyRemoteQuery(options, "onError", error.value);
      }
      return false;
    } finally {
      if (requestGeneration === generation) {
        controller = null;
        loading.value = false;
      }
    }
  };

  // An explicit reload can consume an invalidation before Vue's batched load.
  let sourceScope: ReturnType<typeof effectScope>;
  const retry = async (): Promise<void> => {
    if (disposed) return;
    if (!sourceScope.active || handledQuickFilterText !== quickFilterText.value) {
      consumeCriteria();
      page.value = 1;
    }
    await load();
  };

  const scheduleLoad = (): void => {
    page.value = 1;
    const delay = options.debounceMs || 0;
    if (automatic && delay <= 0) return void load();
    const scheduledGeneration = generation + 1;
    abort();
    // A transport may synchronously start another query while it is being canceled.
    if (automatic && !disposed && generation === scheduledGeneration) debounceTimer = setTimeout(load, delay);
  };

  const onGridReady = (event: { api: GridApi<TData> }): void => {
    if (disposed) return;
    const replacing = api !== null && api !== event.api;
    api = event.api;
    if (replacing) {
      // The surviving query owns replacement criteria, including empty/manual
      // values. First mount keeps its initial-state/persistence precedence.
      const previousSuppression = suppressGridEvents;
      suppressGridEvents = true;
      try {
        api.batch((current) => {
          current.sorting.setModel(sortModel.value);
          current.filtering.setModel(filterModel.value);
          current.filtering.setAdvancedModel(advancedFilterModel.value);
          current.filtering.setQuickText(quickFilterText.value);
        });
      } finally {
        suppressGridEvents = previousSuppression;
      }
    }
    void nextTick(selection.syncVisibleSelection);
  };
  const onPaginationChanged = (event: PaginationChangedEvent<TData>): void => {
    if (suppressGridEvents || event.source === "options") return;
    if (event.page === page.value && event.pageSize === pageSize.value) return;
    page.value = event.page;
    pageSize.value = event.pageSize;
    if (automatic) void load();
    else abort();
  };
  const onSortChanged = (event: SortChangedEvent<TData>): void => {
    if (suppressGridEvents) return;
    sortModel.value = event.sortModel.map((item) => ({ ...item }));
    scheduleLoad();
  };
  const onFilterChanged = (event: FilterChangedEvent<TData>): void => {
    if (suppressGridEvents) return;
    const advanced = normalizeAdvancedFilterModel(event.advancedFilterModel);
    const quickText = event.api.filtering.getQuickText();
    // Prop synchronization can echo criteria already submitted by reload().
    // Only a real change may cancel that request, including in manual mode.
    if (quickText === handledQuickFilterText &&
      JSON.stringify([event.filterModel, advanced]) === JSON.stringify([filterModel.value, advancedFilterModel.value])) return;
    filterModel.value = { ...event.filterModel };
    advancedFilterModel.value = advanced;
    handledQuickFilterText = quickText;
    if (quickFilterText.value !== handledQuickFilterText) quickFilterText.value = handledQuickFilterText;
    onCriteriaChanged();
  };
  const bindings = computed<MachTableQueryBindings<TData>>(() => ({
    rowData: rows.value,
    loading: loading.value,
    rowKey: rowId,
    manualSorting: true,
    manualFiltering: true,
    advancedFilterModel: advancedFilterModel.value,
    quickFilterText: quickFilterText.value,
    error: error.value,
    overlayErrorTemplate: error.value
      ? () => options.errorOverlay?.({ error: error.value, retry }) ?? "Request failed. Retry."
      : undefined,
    overlayNoRowsTemplate: options.emptyOverlay,
    pagination: {
      mode: "server",
      page: page.value,
      pageSize: pageSize.value,
      pageSizeOptions: pageSizes,
      total: total.value,
      showTotal: options.showTotal ?? true,
      showPageSizeSelector: options.showPageSizeSelector ?? true,
      showPageJump: options.showPageJump
    },
    onGridReady,
    onPaginationChanged,
    onSortChanged,
    onFilterChanged,
    onSelectionChanged: selection.onSelectionChanged
  }));

  const reload = (reloadOptions: { resetPage?: boolean } = {}): Promise<void> => {
    if (reloadOptions.resetPage) page.value = 1;
    return retry();
  };
  const submitQuery = async (query: TQuery): Promise<boolean> => {
    if (disposed) return false;
    const submitted = { value: snapshotQueryValue(query) };
    submittedQuery = submitted;
    page.value = 1;
    if (submittedQuery !== submitted) return false;
    consumeCriteria();
    return submittedQuery === submitted && load();
  };
  const reset = async (): Promise<void> => {
    if (disposed) return;
    if (!sourceScope.active) observeSource();
    suppressGridEvents = true;
    try {
      page.value = 1;
      sortModel.value = [];
      filterModel.value = {};
      advancedFilterModel.value = null;
      handledQuickFilterText = null;
      quickFilterText.value = null;
      selection.state.clearSelection();
      api?.sorting.setModel(null);
      api?.filtering.clear();
      // Vue's criteria watchers flush asynchronously. Keep them suppressed so
      // reset owns the single deterministic request below.
      await nextTick();
    } finally {
      suppressGridEvents = false;
    }
    await load();
  };
  function consumeCriteria(): void {
    if (!sourceScope.active) observeSource();
    handledQuickFilterText = quickFilterText.value;
    if (options.clearSelectionOnQueryChange !== false) selection.state.clearSelection();
  }
  const onCriteriaChanged = (): void => {
    consumeCriteria();
    scheduleLoad();
  };

  watch(quickFilterText, (value) => {
    // A mounted grid can report the changed prop before gridReady. Give its
    // event the first chance to load, while keeping headless query use working.
    if (suppressGridEvents || value === handledQuickFilterText) return;
    onCriteriaChanged();
  }, { flush: automatic ? "post" : "sync" });
  onScopeDispose(() => {
    disposed = true;
    sourceScope?.stop();
    abort();
    api = null;
  });

  function observeSource(): void {
    // Stop on the first write so large forms are traversed once per batch.
    // A submit/reload rearms observation immediately, so later writes still win.
    const owner = sourceScope = effectScope(true);
    owner.run(() => watch(() => resolveSource<TQuery>(options.query), () => {
      owner.stop();
      submittedQuery = undefined;
      void nextTick(() => {
        if (!disposed && sourceScope === owner) onCriteriaChanged();
      });
    }, { deep: true, flush: "sync" }));
  }
  observeSource();
  if (automatic && options.immediate !== false) void load();

  return {
    ...selection.state,
    rows,
    loading,
    error,
    page,
    pageSize,
    total,
    sortModel,
    filterModel,
    advancedFilterModel,
    bindings,
    submitQuery,
    reload,
    retry,
    reset,
    abort
  };
}
