import type { GridOptions } from "../types/options";
import type { GridEventType } from "../types/events";

export type GridOptionValueKind =
  | "array"
  | "boolean"
  | "boolean-object"
  | "function"
  | "number"
  | "object"
  | "object-function"
  | "string"
  | "unknown";

export type GridOptionUpdateMode = "columnDefs" | "options" | "quickFilter" | "rowData";

export interface GridOptionMetadata {
  /** Runtime value category used by framework adapters. */
  kind: GridOptionValueKind;
  /** How a changed framework prop is forwarded to GridApi. */
  update: GridOptionUpdateMode;
}

type EventOptionKey = `on${Capitalize<GridEventType>}`;
export type GridOptionKey = Exclude<keyof GridOptions<any>, EventOptionKey>;

/**
 * Runtime single source of truth for every non-event GridOptions property.
 *
 * The mapped `satisfies` type intentionally makes adding a GridOptions field a
 * compile error until its adapter/update behavior is declared here.
 */
const OPTION_KEYS_BY_KIND = {
  "array": [
    "columnDefs", "rowData", "rowStyleRules", "features", "pinnedTopRowData",
    "pinnedBottomRowData"
  ],
  "object": [
    "defaultColDef", "columnTypes", "advancedFilterModel", "aggFuncs", "components",
    "actionPolicy", "initialState", "locale", "rowDragPolicy", "datasource", "headerTooltips"
  ],
  "unknown": [
    "rowKey", "error", "overlayNoRowsTemplate", "overlayLoadingTemplate",
    "overlayErrorTemplate"
  ],
  "number": [
    "rowHeight", "headerHeight", "rowBuffer", "maxBodyHeight", "detailRowHeight",
    "indexOffset", "undoStackSize", "asyncTransactionWaitMillis", "tooltipShowDelay",
    "blockSize", "infiniteBufferRows", "maxBlocksInCache", "datasourceMaxConcurrentRequests",
    "blockPrefetch", "datasourceRowCount", "dataProcessorMinRows", "datasourceRetryCount",
    "datasourceRetryDelay", "datasourceRetryJitter"
  ],
  "string": [
    "columnLayout", "domLayout", "rowSelection", "size", "theme", "quickFilterText",
    "editType", "editableIndicator", "childrenKey", "datasourceMode", "ariaLabel",
    "ariaLabelledBy", "ariaDescribedBy", "className"
  ],
  "boolean": [
    "enableColumnResize", "selectOnRowClick", "multiSort", "stripedRows", "showCellBorders",
    "masterDetail", "detailToggleColumn", "columnMenu", "singleClickEdit", "manualSorting",
    "manualFiltering", "showSummary", "treeData", "autoCheckedChildren", "defaultExpandAll",
    "rowNumber", "applyRowDrag", "suppressWarnings", "enableRangeSelection",
    "suppressClipboard", "contextMenu", "flashCells", "fillHandle", "suppressCellFocus",
    "suppressRowHoverHighlight", "suppressNoRowsOverlay", "suppressHeaderFocus", "loading",
    "allowUnsafeOverlayHtml"
  ],
  "function": [
    "detailRowRenderer", "isRowExpandable", "rowEditValidator", "summaryMethod",
    "isTreeRowExpandable", "loadTreeChildren", "getRowHeight", "getContextMenuItems",
    "tooltipComponent"
  ],
  "boolean-object": [
    "persistence", "pagination", "watermark", "statusBar"
  ],
  "object-function": [
    "dataProcessor"
  ]
} as const satisfies Record<GridOptionValueKind, readonly GridOptionKey[]>;

type OptionKinds = {
  readonly [Kind in GridOptionValueKind as (typeof OPTION_KEYS_BY_KIND)[Kind][number]]: Kind;
};

function indexOptionKinds(): OptionKinds {
  const result: Record<string, GridOptionValueKind> = {};
  for (const [kind, keys] of Object.entries(OPTION_KEYS_BY_KIND)) {
    for (const key of keys) result[key] = kind as GridOptionValueKind;
  }
  return result as OptionKinds;
}

export const GRID_OPTION_KINDS = /* @__PURE__ */ indexOptionKinds() satisfies Record<GridOptionKey, GridOptionValueKind>;

type UpdateMode<K extends GridOptionKey> = K extends "columnDefs" | "rowData" ? K
  : K extends "quickFilterText" ? "quickFilter" : "options";

// Three direct adapters are special; all other values use the options domain.
function createAdapterMetadata() {
  return Object.fromEntries(Object.entries(GRID_OPTION_KINDS).map(([key, kind]) => [key, {
    kind, update: key === "columnDefs" || key === "rowData" ? key : key === "quickFilterText" ? "quickFilter" : "options"
  }])) as { readonly [K in GridOptionKey]: { readonly kind: typeof GRID_OPTION_KINDS[K]; readonly update: UpdateMode<K> } };
}
// Core validates kinds directly; only framework adapters need update routing.
// This static derivation has no external effects and can leave the Core graph.
export const GRID_OPTION_META = /* @__PURE__ */ createAdapterMetadata();

export const GRID_OPTION_KEYS = Object.freeze(Object.keys(GRID_OPTION_KINDS) as GridOptionKey[]);
