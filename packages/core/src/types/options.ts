import type {
  CellEditorFactory,
  CellRendererFn,
  ColDef,
  ColDefGroup,
  FilterModel,
  SortModel
} from "./colDef";
import type { AdvancedFilterModel } from "./advancedFilter";
import type { GridEventMap } from "./events";
import type { CellRendererParams, GetRowIdParams } from "./params";
import type { RowNode } from "./row";
import type { GridStateInput, GridStateSection } from "./state";
import type { FieldPath } from "./path";

export interface GridStateStore {
  load(key: string): GridStateInput | null | Promise<GridStateInput | null>;
  save(key: string, state: GridStateInput): void | Promise<void>;
  clear?(key: string): void | Promise<void>;
}

export interface GridPersistenceOptions {
  /** Stable storage key; namespace it by application, user and table. */
  key: string;
  /** Saved and restored state sections. Defaults to every section. */
  sections?: readonly GridStateSection[];
  store?: GridStateStore;
  debounceMs?: number;
}

/** Per-grid component overrides. These take precedence over the global registry. */
export interface GridComponents {
  cellRenderers?: Readonly<Record<string, CellRendererFn>>;
  cellEditors?: Readonly<Record<string, CellEditorFactory>>;
}

export interface GridFeatureContext<TData = any> {
  readonly api: import("./api").GridApi<TData>;
  readonly root: HTMLElement;
  getOptions(): Readonly<ResolvedGridOptions<TData>>;
  addEventListener<K extends keyof GridEventMap<TData>>(
    type: K,
    listener: (event: GridEventMap<TData>[K]) => void
  ): () => void;
  /** Registers cleanup even when setup later throws or the feature is hot-replaced. */
  onCleanup(cleanup: () => void): void;
  addManagedDomListener(
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): () => void;
  setManagedTimeout(handler: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  createAbortController(): AbortController;
  reportError(error: unknown, source: string, context?: Record<string, unknown>): void;
}

export interface GridFeatureRequirement {
  key: string;
  /** Semver range, for example `>=0.18 <1`, `^0.18.0` or an exact version. */
  version?: string;
}

/** Composable extension point; feature instances are scoped to one grid. */
export interface GridFeature<TData = any> {
  readonly key: string;
  /** Informational extension version exposed through diagnostics. */
  readonly version?: string;
  /** Feature keys that must be initialised before this feature. */
  readonly requires?: readonly (string | GridFeatureRequirement)[];
  /** Mutually exclusive feature keys. Conflicting features are not initialised. */
  readonly conflicts?: readonly string[];
  setup(context: GridFeatureContext<TData>): void | (() => void);
  destroy?(): void;
}

/**
 * Safe overlay content. Strings render as text unless
 * `allowUnsafeOverlayHtml` is explicitly enabled.
 */
export type OverlayContent = string | HTMLElement | import("./params").ICellRendererResult;
export type OverlayTemplate = OverlayContent | (() => OverlayContent);

export type StatusBarPanel = "rowCount" | "selectedRowCount" | "rangeAggregate";

export interface StatusBarConfig {
  panels?: StatusBarPanel[];
}

export interface InfiniteGetRowsParams<TData = any> {
  startRow: number;
  endRow: number;
  sortModel: SortModel;
  filterModel: FilterModel;
  advancedFilterModel: AdvancedFilterModel | null;
  quickFilterText: string | null;
  signal: AbortSignal;
  onSuccess(rows: TData[], lastRow?: number): void;
  fail(reason?: unknown): void;
}

export interface GridDatasource<TData = any> {
  getRows(params: InfiniteGetRowsParams<TData>): void | Promise<void>;
}

export type DatasourceMode = "sequential" | "block";

export interface GridDataProcessorColumn {
  colId: string;
  /** Serializable field path when the column has one. */
  field?: string;
}

export interface GridDataProcessorRow<TData = any> {
  id: string;
  data: TData;
}

export interface GridDataProcessorRequest<TData = any> {
  rows: readonly GridDataProcessorRow<TData>[];
  columns: readonly GridDataProcessorColumn[];
  sortModel: SortModel;
  filterModel: FilterModel;
  advancedFilterModel: AdvancedFilterModel | null;
  quickFilterText: string | null;
  signal: AbortSignal;
}

export interface GridDataProcessorResult {
  /** Filtered and sorted stable row IDs, in final display order. */
  rowIds: readonly string[];
}

/** Optional async/Worker boundary. Each instance is owned and destroyed by exactly one grid. */
export interface GridDataProcessor<TData = any> {
  process(request: GridDataProcessorRequest<TData>): Promise<GridDataProcessorResult>;
  destroy?(): void;
}

export type EventHandlers<TData = any> = {
  [K in keyof GridEventMap<TData> as `on${Capitalize<K & string>}`]?: (event: GridEventMap<TData>[K]) => void;
};

export type RowSelectionMode = "none" | "single" | "multiple";
export type GridSize = "compact" | "normal" | "large";
export type ColumnLayoutMode = "auto" | "normal" | "fit";
export type DomLayoutMode = "normal" | "autoHeight";
export type ThemeMode = "light" | "dark" | "auto";
export type GridEditType = "cell" | "fullRow";
export type EditableIndicator = "hover" | "always" | "none";

export interface RowStyleParams<TData = any> {
  data: TData;
  node: RowNode<TData>;
  api: import("./api").GridApi<TData>;
  rowPinned: "top" | "bottom" | null;
}

export type RowTone = "warning" | "danger" | "success" | "info";

/** First matching rule wins. Unmatched, group, detail and loading rows keep their default appearance. */
export interface RowStyleRule<TData = any> {
  when: (params: RowStyleParams<TData>) => boolean;
  /** Theme-aware subtle background; custom colors take precedence. */
  tone?: RowTone;
  backgroundColor?: string;
  color?: string;
}

export interface RowEditValidationParams<TData = any> {
  data: TData;
  node: RowNode<TData>;
  /** Draft values keyed by colId, including unchanged editable cells. */
  values: Readonly<Record<string, unknown>>;
  changes: readonly import("./events").RowEditChange[];
  api: import("./api").GridApi<TData>;
}

export type RowEditValidationResult =
  | true
  | null
  | undefined
  | string
  | Readonly<Record<string, string>>;

export interface DetailRowRendererParams<TData = any> {
  data: TData | null;
  node: RowNode<TData>;
  api: import("./api").GridApi<TData>;
}

export interface TreeDataLoadParams<TData = any> {
  data: TData;
  node: RowNode<TData>;
  api: import("./api").GridApi<TData>;
  signal: AbortSignal;
}

export interface PaginationConfig {
  /** `classic` keeps first/previous/next/last navigation; `numbered` shows a bounded seven-slot page window. */
  variant?: "classic" | "numbered";
  /** `server` displays the supplied page as-is and uses `total` for navigation. */
  mode?: "client" | "server";
  /** Controlled current page for server mode. */
  page?: number;
  /** Total rows across all server pages. */
  total?: number;
  pageSize?: number;
  pageSizeOptions?: number[];
  showTotal?: boolean;
  showPageSizeSelector?: boolean;
  /** Show the page jump control when there are at least two pages. Defaults to true for numbered, false for classic. */
  showPageJump?: boolean;
}

export interface WatermarkConfig {
  text: string;
  fontSize?: number;
  color?: string;
  opacity?: number;
  gap?: number;
  angle?: number;
}

export interface ActionPolicyContext<TData = any> {
  /** Stable business action identifier, for example `order.delete`. */
  actionId?: string;
  permissions: readonly string[];
  message?: string;
  params: CellRendererParams<TData>;
}

/**
 * Application-wide UI action policy. This centralises permission, confirmation
 * and error handling while the backend remains the final security boundary.
 */
export interface ActionPolicy<TData = any> {
  canAccess?(context: ActionPolicyContext<TData>): boolean;
  confirm?(context: ActionPolicyContext<TData>): boolean | Promise<boolean>;
  onError?(error: unknown, context: ActionPolicyContext<TData>): void;
}

export interface RowDragPolicy<TData = any> {
  /** Return a reason to disable the handle and explain the restriction. */
  canDrag?(params: { node: RowNode<TData>; api: import("./api").GridApi<TData> }): boolean | string;
  canDrop?(params: {
    node: RowNode<TData>;
    api: import("./api").GridApi<TData>;
    targetNode: RowNode<TData> | undefined;
    intent: import("./events").RowDragIntent;
  }): boolean | string;
  getRevision?(): string | number | undefined;
}

export interface GridOptions<TData = any> extends EventHandlers<TData> {
  columnDefs?: (ColDef<TData> | ColDefGroup<TData>)[] | null;
  rowData?: TData[] | null;
  defaultColDef?: Partial<ColDef<TData>>;
  /** Reusable semantic column definitions referenced through `colDef.type`. */
  columnTypes?: Readonly<Record<string, Partial<ColDef<TData>>>>;
  /** Stable business key. Use a field path or a function for derived identifiers. */
  rowKey?: FieldPath<TData> | ((row: TData) => string | number);
  rowHeight?: number;
  headerHeight?: number;
  rowBuffer?: number;
  /** 默认 `auto` 按内容基准比例扩张，空间不足保留横滚；`normal` 保留自然宽，`fit` 可按比例收缩。 */
  columnLayout?: ColumnLayoutMode;
  /** Enables pointer, double-click and Alt+Arrow column resizing. Disabled by default. */
  enableColumnResize?: boolean;
  /** Lets small grids grow with their rows. Avoid for large or infinite datasets. */
  domLayout?: DomLayoutMode;
  /** Maximum body height in CSS pixels for autoHeight. Larger results scroll virtually. */
  maxBodyHeight?: number;
  rowSelection?: RowSelectionMode;
  /** Set to false to keep row clicks separate from checkbox and keyboard selection. Defaults to true. */
  selectOnRowClick?: boolean;
  multiSort?: boolean;
  size?: GridSize;
  stripedRows?: boolean;
  rowStyleRules?: readonly RowStyleRule<TData>[];
  showCellBorders?: boolean;
  theme?: ThemeMode;
  quickFilterText?: string | null;
  /** Nested AND/OR filter expression, safe for local evaluation and backend serialization. */
  advancedFilterModel?: AdvancedFilterModel | null;
  masterDetail?: boolean;
  detailRowHeight?: number;
  detailRowRenderer?: (params: DetailRowRendererParams<TData>) => string | HTMLElement | import("./params").ICellRendererResult | null | undefined;
  isRowExpandable?: (params: DetailRowRendererParams<TData>) => boolean;
  detailToggleColumn?: boolean;
  columnMenu?: boolean;
  aggFuncs?: Record<string, (values: any[]) => any>;
  components?: GridComponents;
  /** Shared policy consumed by action column helpers. */
  actionPolicy?: ActionPolicy<TData>;
  features?: readonly GridFeature<TData>[];
  /** State restored atomically after columns and initial rows are available. */
  initialState?: GridStateInput;
  /** Opt-in versioned state persistence. Use sections: ["columns"] for width/order memory only. */
  persistence?: GridPersistenceOptions | false;
  locale?: import("../lib/locale").MachTableLocale;
  /** Cell editing is isolated; fullRow stages every editable cell and commits them together. */
  editType?: GridEditType;
  /** Visibility of the subtle pencil affordance on editable cells. */
  editableIndicator?: EditableIndicator;
  /** Cross-field full-row validation. Return a message or a colId -> message map. */
  rowEditValidator?: (
    params: RowEditValidationParams<TData>
  ) => RowEditValidationResult | Promise<RowEditValidationResult>;
  singleClickEdit?: boolean;
  manualSorting?: boolean;
  manualFiltering?: boolean;
  showSummary?: boolean;
  summaryMethod?: (params: { colId: string; column: import("../services/column").Column<any>; values: any[] }) => string;
  treeData?: boolean;
  childrenKey?: string;
  /** Marks rows that can load children even when `childrenKey` is currently empty. */
  isTreeRowExpandable?: (params: Omit<TreeDataLoadParams<TData>, "signal">) => boolean;
  /** Loads children once on first expansion; use the API retry/force methods to reload. */
  loadTreeChildren?: (params: TreeDataLoadParams<TData>) => Promise<readonly TData[]>;
  autoCheckedChildren?: boolean;
  defaultExpandAll?: boolean;
  /** Add a row-number column when no index column is declared. Enabled by default by the Vue and React components. */
  rowNumber?: boolean;
  indexOffset?: number;
  /** Apply flat local row moves automatically (default true). False emits intent for server-controlled ordering. */
  applyRowDrag?: boolean;
  rowDragPolicy?: RowDragPolicy<TData>;
  undoStackSize?: number;
  /** Milliseconds used to coalesce applyTransactionAsync calls. */
  asyncTransactionWaitMillis?: number;
  getRowHeight?: (params: import("./params").GetRowHeightParams<TData>) => number;
  pinnedTopRowData?: TData[] | null;
  pinnedBottomRowData?: TData[] | null;
  pagination?: boolean | PaginationConfig;
  watermark?: boolean | WatermarkConfig;
  suppressWarnings?: boolean;
  enableRangeSelection?: boolean;
  suppressClipboard?: boolean;
  contextMenu?: boolean;
  getContextMenuItems?: (params: import("./params").ContextMenuParams<TData>) => import("./params").ContextMenuItem[] | null;
  /** Plain-text header descriptions keyed by field (or column ID when no field entry exists). */
  headerTooltips?: Readonly<Record<string, string>>;
  tooltipComponent?: (params: import("./params").TooltipParams<TData>) => string | HTMLElement;
  tooltipShowDelay?: number;
  flashCells?: boolean;
  fillHandle?: boolean;
  statusBar?: boolean | StatusBarConfig;
  datasource?: GridDatasource<TData>;
  /** Sequential append is the compatibility default; block enables random-access cached loading. */
  datasourceMode?: DatasourceMode;
  blockSize?: number;
  infiniteBufferRows?: number;
  /** Maximum retained blocks in random-access mode. */
  maxBlocksInCache?: number;
  /** Upper bound for active random-access datasource requests. Defaults to 4. */
  datasourceMaxConcurrentRequests?: number;
  /** Number of adjacent blocks prefetched around a requested viewport. */
  blockPrefetch?: number;
  /** Optional initial total enables immediate scrollbar range before the first response. */
  datasourceRowCount?: number;
  /** Per-grid processor or factory. Reusable application defaults must use a factory returning a fresh instance. */
  dataProcessor?: GridDataProcessor<TData> | (() => GridDataProcessor<TData>);
  /** Minimum local row count before dataProcessor is used. Defaults to 5,000. */
  dataProcessorMinRows?: number;
  /** Number of automatic retries after an infinite datasource request fails. */
  datasourceRetryCount?: number;
  /** Base retry delay in milliseconds. Retries use capped exponential backoff. */
  datasourceRetryDelay?: number;
  /** Symmetric retry jitter ratio in the 0..1 range. Defaults to 0.15. */
  datasourceRetryJitter?: number;
  suppressCellFocus?: boolean;
  suppressRowHoverHighlight?: boolean;
  suppressNoRowsOverlay?: boolean;
  suppressHeaderFocus?: boolean;
  /** Accessible name applied to the element with role="grid"/"treegrid". */
  ariaLabel?: string;
  /** ID of an external element that labels the grid. Takes precedence over ariaLabel. */
  ariaLabelledBy?: string;
  /** ID of an external element that provides additional grid instructions. */
  ariaDescribedBy?: string;
  loading?: boolean;
  /** Non-null errors take precedence over the empty state and remain retryable by the host. */
  error?: unknown | null;
  overlayNoRowsTemplate?: OverlayTemplate;
  overlayLoadingTemplate?: OverlayTemplate;
  overlayErrorTemplate?: OverlayTemplate;
  /** Opt in only for trusted overlay strings. Prefer HTMLElement factories. */
  allowUnsafeOverlayHtml?: boolean;
  className?: string;
}

export interface ResolvedGridOptions<TData = any> extends EventHandlers<TData> {
  columnDefs: (ColDef<TData> | ColDefGroup<TData>)[];
  rowData: TData[];
  defaultColDef: Partial<ColDef<TData>>;
  columnTypes: Readonly<Record<string, Partial<ColDef<TData>>>>;
  /** Internal normalized identity resolver derived from rowKey. */
  resolveRowId?: (params: GetRowIdParams<TData>) => string;
  rowKey?: FieldPath<TData> | ((row: TData) => string | number);
  rowHeight: number;
  headerHeight: number;
  rowBuffer: number;
  columnLayout: ColumnLayoutMode;
  enableColumnResize: boolean;
  domLayout: DomLayoutMode;
  maxBodyHeight?: number;
  rowSelection: RowSelectionMode;
  selectOnRowClick: boolean;
  multiSort: boolean;
  size: GridSize;
  stripedRows: boolean;
  rowStyleRules: readonly RowStyleRule<TData>[];
  showCellBorders: boolean;
  theme: ThemeMode;
  quickFilterText: string | null;
  advancedFilterModel: AdvancedFilterModel | null;
  masterDetail: boolean;
  detailRowHeight: number;
  detailRowRenderer?: (params: DetailRowRendererParams<TData>) => string | HTMLElement | import("./params").ICellRendererResult | null | undefined;
  isRowExpandable?: (params: DetailRowRendererParams<TData>) => boolean;
  detailToggleColumn: boolean;
  columnMenu: boolean;
  aggFuncs?: Record<string, (values: any[]) => any>;
  components?: GridComponents;
  actionPolicy?: ActionPolicy<TData>;
  features: readonly GridFeature<TData>[];
  initialState?: GridStateInput;
  persistence: Required<Pick<GridPersistenceOptions, "key" | "debounceMs">> &
    Pick<GridPersistenceOptions, "sections" | "store"> | null;
  locale: import("../lib/locale").MachTableLocale;
  editType: GridEditType;
  editableIndicator: EditableIndicator;
  rowEditValidator?: (
    params: RowEditValidationParams<TData>
  ) => RowEditValidationResult | Promise<RowEditValidationResult>;
  singleClickEdit: boolean;
  manualSorting: boolean;
  manualFiltering: boolean;
  showSummary: boolean;
  summaryMethod?: (params: { colId: string; column: import("../services/column").Column<any>; values: any[] }) => string;
  treeData: boolean;
  childrenKey: string;
  isTreeRowExpandable?: (params: Omit<TreeDataLoadParams<TData>, "signal">) => boolean;
  loadTreeChildren?: (params: TreeDataLoadParams<TData>) => Promise<readonly TData[]>;
  autoCheckedChildren: boolean;
  defaultExpandAll: boolean;
  rowNumber: boolean;
  indexOffset: number;
  applyRowDrag: boolean;
  rowDragPolicy?: RowDragPolicy<TData>;
  undoStackSize: number;
  asyncTransactionWaitMillis: number;
  getRowHeight?: (params: import("./params").GetRowHeightParams<TData>) => number;
  pinnedTopRowData: TData[];
  pinnedBottomRowData: TData[];
  paginationEnabled: boolean;
  paginationVariant: "classic" | "numbered";
  paginationMode: "client" | "server";
  paginationPage: number;
  paginationTotal: number;
  paginationPageSize: number;
  paginationPageSizeOptions: number[];
  paginationShowTotal: boolean;
  paginationShowSizeSelector: boolean;
  paginationShowPageJump: boolean | undefined;
  watermarkEnabled: boolean;
  watermarkConfig: WatermarkConfig | null;
  suppressWarnings: boolean;
  enableRangeSelection: boolean;
  suppressClipboard: boolean;
  contextMenu: boolean;
  getContextMenuItems?: (params: import("./params").ContextMenuParams<TData>) => import("./params").ContextMenuItem[] | null;
  headerTooltips?: GridOptions<TData>["headerTooltips"];
  tooltipComponent?: (params: import("./params").TooltipParams<TData>) => string | HTMLElement;
  tooltipShowDelay: number;
  flashCells: boolean;
  fillHandle: boolean;
  statusBarEnabled: boolean;
  statusBarPanels: StatusBarPanel[];
  datasource?: GridDatasource<TData>;
  datasourceMode: DatasourceMode;
  blockSize: number;
  infiniteBufferRows: number;
  maxBlocksInCache: number;
  datasourceMaxConcurrentRequests: number;
  blockPrefetch: number;
  datasourceRowCount: number | null;
  dataProcessor?: GridDataProcessor<TData>;
  dataProcessorMinRows: number;
  datasourceRetryCount: number;
  datasourceRetryDelay: number;
  datasourceRetryJitter: number;
  suppressCellFocus: boolean;
  suppressRowHoverHighlight: boolean;
  suppressNoRowsOverlay: boolean;
  suppressHeaderFocus: boolean;
  ariaLabel: string;
  ariaLabelledBy: string;
  ariaDescribedBy: string;
  loading: boolean;
  error: unknown | null;
  overlayNoRowsTemplate: OverlayTemplate;
  overlayLoadingTemplate: OverlayTemplate;
  overlayErrorTemplate: OverlayTemplate;
  allowUnsafeOverlayHtml: boolean;
  className: string;
}
