import type { GridCore } from "../core/gridCore";
import { hasContextualAutoHeight } from "./column";
import { abortable, createAbortError } from "../lib/abortable";
import { isDataRow, type RowNode } from "../types/row";
import type { FilterModel } from "../types/colDef";
import type { AdvancedFilterModel } from "../types/advancedFilter";
import type { RowTransaction } from "../types/api";
import { createRowFilter } from "./filterService";
import { sortNodes } from "./sortService";
import { aggregateItems, createAggResolver } from "../lib/aggregate";
import { buildRowGroups, migrateGroupExpansion } from "../lib/rowGrouping";
import { captureProjectionValues, projectionFields, projectionFieldsChanged } from "../lib/projectionDependencies";
import { defaultComparator } from "../lib/compare";
import { clamp } from "../lib/dom";
import { normalizeAdvancedFilterModel, normalizeFilterModel } from "../lib/advancedFilter";
import {
  RemoteBlockCache,
  type RemoteBlockResult
} from "./remoteBlockCache";
import type { RemoteBlockCacheSnapshot } from "../types/api";
import { pageAtSize } from "../core/resolveOptions";
import { normalizeFinite } from "../lib/optionValues";

type ColumnLike = import("./column").Column;
type RowModelContext = Pick<
  GridCore<any>,
  | "bodyRenderer"
  | "cancelPendingInput"
  | "changeTracker"
  | "columnModel"
  | "editingService"
  | "emit"
  | "api"
  | "readCellValue"
  | "getLocaleText"
  | "headerRenderer"
  | "isDisposed"
  | "nextId"
  | "gridOptions"
  | "performanceMonitor"
  | "relayout"
  | "reportError"
  | "requestUpdate"
  | "selectionService"
  | "skeleton"
  | "undoService"
>;

function readChildren(data: unknown, key: string): unknown[] | undefined {
  if (data == null || typeof data !== "object") return undefined;
  const value = (data as Record<string, unknown>)[key];
  return Array.isArray(value) ? value : undefined;
}

function dataRow<T>(id: string, data: T, rowIndex = -1, selected = false): RowNode<T> {
  return { id, data, rowIndex, selected };
}

function appendChildId(children: Map<string, string[]>, parentId: string, id: string): void {
  const siblings = children.get(parentId);
  if (siblings) siblings.push(id);
  else children.set(parentId, [id]);
}

/** @internal Bound recursive projections; ancestor tracking permits shared, acyclic objects. */
export function validateTreeData(rows: readonly unknown[], key: string, depth = 0, ancestors = new Set<unknown>()): void {
  for (const data of rows) {
    if (data == null) continue;
    if (depth >= 256) throw new RangeError("[MachTable] Tree data exceeds 256 levels.");
    if (ancestors.has(data)) throw new TypeError("[MachTable] Tree data contains a cyclic object graph.");
    const children = readChildren(data, key);
    if (!children?.length) continue;
    ancestors.add(data);
    validateTreeData(children, key, depth + 1, ancestors);
    ancestors.delete(data);
  }
}

export interface RowTransactionImpact {
  /** True when ordering, membership, grouping or spans may have changed. */
  pipelineChanged: boolean;
  /** Stable IDs whose data references were replaced. */
  updatedRowIds: readonly string[];
}

interface RowReplacement<T> { node: RowNode<T>; before: T | null; after: T }

/** @internal Consumers receive plain RowNode records, not this model service. */
export class RowModel<TData = any> {
  private loadedRowNodes: RowNode<TData>[] = [];
  private roots: RowNode<TData>[] = [];
  private childIds = new Map<string, string[]>();
  private displayedRowNodes: RowNode<TData>[] = [];
  private nodesById = new Map<string, RowNode<TData>>();
  private activeColumnFilters: FilterModel = {};
  private activeAdvancedFilters: AdvancedFilterModel | null = null;
  private activeQuickFilterText: string | null = null;
  private expandedIds = new Set<string>();
  private groupExpandedIds = new Set<string>();
  private knownGroupIds: string[] = [];
  private spanInfo = new Map<string, Int32Array>();
  private mastersBuf: RowNode<TData>[] = [];
  private infiniteLastRow: number | null = null;
  private infiniteRequested = false;
  private infiniteLoading = false;
  private infiniteSeq = 0;
  private infiniteAbort: AbortController | null = null;
  private treeDepth = new WeakMap<RowNode<TData>, number>();
  private rowSequence = new WeakMap<RowNode<TData>, number>();
  private treeLoadControllers = new Map<string, AbortController>();
  private treeLoadPromises = new Map<string, Promise<readonly TData[]>>();
  private displayRevision = 0;
  private dataRevision = 0;
  /** Scalar dependencies of the last completed projection, never snapshots of application records/getters. */
  private projectionBaseline: { fields: readonly string[]; values: WeakMap<RowNode<TData>, readonly unknown[]> } | null = null;
  private blockNodes = new Map<number, RowNode<TData>>();
  private blockPlaceholders = new Map<number, RowNode<TData>>();
  private installedBlocks = new Set<number>();
  private viewportRequests = new Map<number, AbortController>();
  /** Sparse user changes survive block eviction without pinning whole blocks. */
  private retainedBlockNodes = new Map<string, RowNode<TData>>();
  private blockCache = new RemoteBlockCache<TData>(12, (blockIndex) => this.evictBlock(blockIndex));
  private dataProcessorSeq = 0;
  private dataProcessorAbort: AbortController | null = null;
  private skipDataProcessorOnce = false;
  private lastRequestedBlock = 0;

  constructor(private core: RowModelContext) {
    this.activeAdvancedFilters = normalizeAdvancedFilterModel(core.gridOptions.advancedFilterModel);
  }

  resolveRowId(data: TData, index: number, fallback: string): string {
    const resolveRowId = this.core.gridOptions.resolveRowId;
    if (!resolveRowId) return fallback;
    try {
      const id = resolveRowId({ data, index, api: this.core.api });
      if (typeof id === "string" && id.length > 0) return id;
      this.core.reportError(new Error("rowKey must resolve to a non-empty identifier"), "rowKey", { index });
    } catch (error) {
      this.core.reportError(error, "rowKey", { index });
    }
    return fallback;
  }

  get isTree(): boolean {
    return this.core.gridOptions.treeData;
  }

  get isInfinite(): boolean {
    return this.core.gridOptions.datasource != null;
  }

  get isBlockDatasource(): boolean {
    return this.isInfinite && this.core.gridOptions.datasourceMode === "block";
  }

  getDisplayTotalCount(): number {
    if (this.isInfinite) {
      if (this.isBlockDatasource) return this.resolveBlockRowCount();
      const detailRows = Math.max(0, this.displayedRowNodes.length - this.loadedRowNodes.length);
      return (this.infiniteLastRow ?? this.loadedRowNodes.length) + detailRows;
    }
    return this.displayedRowNodes.length;
  }

  getDisplayRevision(): number { return this.displayRevision; }

  /** Full data replacements invalidate asynchronous writes, not ordinary cache churn. */
  getDataRevision(): number { return this.dataRevision; }

  isLoadingInfinite(): boolean {
    return this.infiniteLoading;
  }

  startInfinite(signal?: AbortSignal): Promise<void> {
    if (!this.isInfinite) return Promise.resolve();
    if (signal?.aborted) return Promise.resolve();
    this.resetInfiniteRows(true);
    if (this.isBlockDatasource) {
      this.blockCache.configure(
        this.core.gridOptions.maxBlocksInCache,
        this.core.gridOptions.datasourceMaxConcurrentRequests
      );
      return this.loadRandomBlock(0, signal);
    }
    return this.loadBlock(0, signal);
  }

  private setInfiniteLoading(v: boolean): void {
    this.infiniteLoading = v;
    this.core.skeleton.setInfiniteLoading(v, this.core.getLocaleText("loading"));
  }

  private loadBlock(start: number, externalSignal?: AbortSignal): Promise<void> {
    if (!this.isInfinite || this.infiniteRequested) return Promise.resolve();
    if (this.infiniteLastRow != null && start >= this.infiniteLastRow) return Promise.resolve();
    const stop = this.blockEnd(start);
    const seq = ++this.infiniteSeq;
    const controller = new AbortController();
    const abortFromExternal = () => controller.abort(externalSignal?.reason);
    externalSignal?.addEventListener("abort", abortFromExternal, { once: true });
    this.infiniteAbort = controller;
    this.infiniteRequested = true;
    this.setInfiniteLoading(true);

    return new Promise<void>((resolve) => {
      const done = (reason?: unknown) => {
        externalSignal?.removeEventListener("abort", abortFromExternal);
        if (seq === this.infiniteSeq) {
          this.infiniteRequested = false;
          this.infiniteAbort = null;
          this.setInfiniteLoading(false);
          if (reason != null && (reason as { name?: string })?.name !== "AbortError") {
            this.core.reportError(reason, "datasource.getRows", { startRow: start, endRow: stop });
          }
        }
        resolve();
      };

      this.runDatasourceRequest(start, stop, controller.signal, (received, lastRow) => {
        if (seq !== this.infiniteSeq || this.core.isDisposed() || controller.signal.aborted) {
          done();
          return;
        }
        if (typeof lastRow === "number" && lastRow >= 0) {
          this.infiniteLastRow = lastRow;
        } else if (received.length < stop - start) {
          this.infiniteLastRow = start + received.length;
        }
        const wasEmpty = this.loadedRowNodes.length === 0;
        this.appendInfiniteRows(received);
        done();
        this.refreshRows();
        if (wasEmpty) this.core.relayout();
        this.core.headerRenderer.refreshSelectAllCheckbox();
      }, reason => done(controller.signal.aborted || this.core.isDisposed()
        ? undefined : reason ?? new Error("Datasource request failed")));
    });
  }

  private cancelInfiniteRequest(): void {
    this.infiniteSeq++;
    this.infiniteAbort?.abort();
    this.infiniteAbort = null;
    this.infiniteRequested = false;
    this.setInfiniteLoading(false);
    this.viewportRequests.clear();
    this.blockCache.purge();
    this.blockNodes.clear();
    this.blockPlaceholders.clear();
    this.installedBlocks.clear();
    for (const [id, node] of this.retainedBlockNodes) {
      if (this.nodesById.get(id) === node) this.nodesById.delete(id);
    }
    this.retainedBlockNodes.clear();
  }

  private appendInfiniteRows(rows: TData[]): void {
    for (const data of rows) {
      if (data == null) continue;
      const index = this.loadedRowNodes.length;
      const id = this.resolveRowId(data, index, `inf-${this.core.nextId()}`);
      if (this.nodesById.has(id)) {
        this.core.reportError(new Error(`Duplicate row id: ${id}`), "datasource.getRows", { rowId: id });
        continue;
      }
      const node = dataRow(id, data, -1, this.core.selectionService.isSelected(id));
      this.loadedRowNodes.push(node);
      this.nodesById.set(id, node);
      this.roots.push(node);
    }
  }

  private loadRandomBlock(blockIndex: number, externalSignal?: AbortSignal, priority = 0): Promise<void> {
    if (!this.isBlockDatasource || blockIndex < 0) return Promise.resolve();
    if (externalSignal?.aborted) return Promise.reject(this.abortError(externalSignal.reason));
    const blockSize = this.core.gridOptions.blockSize;
    const seq = this.infiniteSeq;
    const start = blockIndex * blockSize;
    if (start >= this.resolveBlockRowCount()) return Promise.resolve();
    const stop = this.blockEnd(start);
    const request = this.blockCache.load(
      blockIndex,
      (signal) => this.requestDatasourceRange(start, stop, signal),
      externalSignal,
      priority
    );
    this.setInfiniteLoading(this.loadedRowNodes.length === 0 && this.blockCache.hasPending);
    return request.then((result) => {
      if (seq !== this.infiniteSeq || externalSignal?.aborted || this.core.isDisposed() ||
        !this.isBlockDatasource || !this.blockCache.has(blockIndex)) return;
      if (this.installedBlocks.has(blockIndex)) return;
      this.installBlock(blockIndex, result);
      this.refreshRows();
      this.core.headerRenderer.refreshSelectAllCheckbox();
      // A small block may not fill the first viewport; seed its remaining
      // visible blocks without requiring an initial user scroll.
      if (seq === this.infiniteSeq && !this.core.isDisposed()) {
        this.prefetchVisibleBlocks(this.core.bodyRenderer.getRenderedRowRange().lastExcl - 1);
      }
    }).catch((error) => {
      if ((error as { name?: string })?.name !== "AbortError") {
        this.core.reportError(error, "datasource.getRows", { startRow: start, endRow: stop });
      }
      throw error;
    }).finally(() => {
      if (seq === this.infiniteSeq) {
        this.setInfiniteLoading(this.loadedRowNodes.length === 0 && this.blockCache.hasPending);
      }
    });
  }

  private requestDatasourceRange(
    startRow: number,
    endRow: number,
    signal: AbortSignal
  ): Promise<RemoteBlockResult<TData>> {
    return new Promise((resolve, reject) => {
      this.runDatasourceRequest(startRow, endRow, signal, (rows, lastRow) => resolve({
        rows,
        ...(typeof lastRow === "number" && lastRow >= 0 ? { lastRow } : {})
      }), reason => reject(reason instanceof Error ? reason : new Error(
        typeof reason === "string" ? reason : "Datasource request failed"
      )));
    });
  }

  /** Callback delivery keeps sequential synchronous installation in the current stack. */
  private runDatasourceRequest(
    startRow: number,
    endRow: number,
    signal: AbortSignal,
    onSuccess: (rows: TData[], lastRow?: number) => void,
    onFailure: (reason?: unknown) => void
  ): void {
    const datasource = this.core.gridOptions.datasource!;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;
    const finish = () => {
      if (settled) return false;
      settled = true;
      if (retryTimer != null) clearTimeout(retryTimer);
      signal.removeEventListener("abort", abort);
      return true;
    };
    const abort = () => {
      if (finish()) onFailure(this.abortError(signal.reason));
    };
    signal.addEventListener("abort", abort, { once: true });

    const runAttempt = () => {
      if (settled) return;
      if (signal.aborted || this.core.isDisposed()) {
        abort();
        return;
      }
      attempt++;
      let attemptSettled = false;
      const failAttempt = (reason?: unknown) => {
        if (attemptSettled || settled) return;
        attemptSettled = true;
        if (signal.aborted || this.core.isDisposed()) {
          abort();
          return;
        }
        if (attempt <= this.core.gridOptions.datasourceRetryCount) {
          retryTimer = setTimeout(runAttempt, this.retryDelay(attempt));
        } else if (finish()) {
          onFailure(reason);
        }
      };
      try {
        const response = datasource.getRows({
          startRow,
          endRow,
          sortModel: this.core.columnModel.getSortModel(),
          filterModel: this.getFilterModel(),
          advancedFilterModel: this.getAdvancedFilterModel(),
          quickFilterText: this.activeQuickFilterText,
          signal,
          onSuccess: (rows, lastRow) => {
            if (!attemptSettled && finish()) onSuccess(rows ?? [], lastRow);
          },
          fail: failAttempt
        });
        if (response && typeof response.catch === "function") void response.catch(failAttempt);
      } catch (error) {
        failAttempt(error);
      }
    };
    runAttempt();
  }

  private installBlock(blockIndex: number, result: RemoteBlockResult<TData>): void {
    const blockSize = this.core.gridOptions.blockSize;
    const start = blockIndex * blockSize;
    if (typeof result.lastRow === "number" && result.lastRow >= 0) {
      this.infiniteLastRow = result.lastRow;
    } else if (result.rows.length < blockSize) {
      this.infiniteLastRow = start + result.rows.length;
    }
    result.rows.forEach((data, offset) => {
      if (data == null) return;
      const absoluteIndex = start + offset;
      if (this.infiniteLastRow != null && absoluteIndex >= this.infiniteLastRow) return;
      const id = this.resolveRowId(data, absoluteIndex, `block-${absoluteIndex}`);
      const retained = this.retainedBlockNodes.get(id);
      const duplicate = this.nodesById.get(id);
      if (duplicate && duplicate !== retained && duplicate.rowIndex !== absoluteIndex) {
        this.core.reportError(new Error(`Duplicate row id: ${id}`), "datasource.getRows", { rowId: id });
        return;
      }
      const node = retained ?? dataRow(id, data);
      node.rowIndex = absoluteIndex;
      node.selected = this.core.selectionService.isSelected(id);
      this.retainedBlockNodes.delete(id);
      this.blockNodes.set(absoluteIndex, node);
      this.blockPlaceholders.delete(absoluteIndex);
      this.nodesById.set(id, node);
      this.rowSequence.set(node, absoluteIndex + 1);
    });
    this.rebuildLoadedBlockRows();
    this.installedBlocks.add(blockIndex);
  }

  private evictBlock(blockIndex: number): void {
    this.installedBlocks.delete(blockIndex);
    const blockSize = this.core.gridOptions.blockSize;
    const start = blockIndex * blockSize;
    let dirty: Set<string> | undefined;
    for (let index = start; index < start + blockSize; index++) {
      const node = this.blockNodes.get(index);
      if (!node) continue;
      dirty ??= new Set(this.core.changeTracker.getDirtyRowIds());
      this.blockNodes.delete(index);
      if (dirty.has(node.id)) this.retainedBlockNodes.set(node.id, node);
      else if (this.nodesById.get(node.id) === node) this.nodesById.delete(node.id);
    }
    if (dirty) this.rebuildLoadedBlockRows();
  }

  private rebuildLoadedBlockRows(): void {
    this.loadedRowNodes = [...this.blockNodes.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, node]) => node);
    this.roots = this.loadedRowNodes;
  }

  private resolveBlockRowCount(): number {
    if (this.infiniteLastRow != null) return this.infiniteLastRow;
    if (this.core.gridOptions.datasourceRowCount != null) return this.core.gridOptions.datasourceRowCount;
    if (this.blockNodes.size === 0) return this.core.gridOptions.blockSize;
    let greatest = 0;
    for (const index of this.blockNodes.keys()) greatest = Math.max(greatest, index + 1);
    return greatest + this.core.gridOptions.blockSize;
  }

  private blockPlaceholder(index: number): RowNode<TData> {
    let placeholder = this.blockPlaceholders.get(index);
    if (!placeholder) {
      placeholder = {
        id: `__mach_loading_${index}`,
        data: null,
        rowIndex: index,
        selected: false,
        loading: true
      };
      this.blockPlaceholders.set(index, placeholder);
      if (this.blockPlaceholders.size > 2_000) {
        const oldest = this.blockPlaceholders.keys().next().value;
        if (oldest != null) this.blockPlaceholders.delete(oldest);
      }
    }
    return placeholder;
  }

  private abortError(reason?: unknown): Error {
    return createAbortError(reason, "Operation aborted");
  }

  private retryDelay(attempt: number): number {
    const base = Math.min(
      this.core.gridOptions.datasourceRetryDelay * 2 ** Math.max(0, attempt - 1),
      30_000
    );
    const jitter = this.core.gridOptions.datasourceRetryJitter;
    return Math.max(0, Math.round(base * (1 + (Math.random() * 2 - 1) * jitter)));
  }

  checkInfiniteScroll(lastVisibleIndex: number): void {
    if (this.isBlockDatasource) {
      this.prefetchVisibleBlocks(lastVisibleIndex);
      return;
    }
    if (!this.isInfinite || this.infiniteRequested) return;
    const loaded = this.loadedRowNodes.length;
    if (this.infiniteLastRow != null && loaded >= this.infiniteLastRow) return;
    const buffer = this.core.gridOptions.infiniteBufferRows;
    if (lastVisibleIndex + buffer < loaded) return;
    void this.loadBlock(loaded);
  }

  private blockEnd(start: number): number {
    return Math.min(this.infiniteLastRow ?? Infinity, start + this.core.gridOptions.blockSize);
  }

  private prefetchVisibleBlocks(lastVisibleIndex: number): void {
    if (lastVisibleIndex < 0) return;
    const retained = this.maintainBlockCache();
    const blockSize = this.core.gridOptions.blockSize;
    const target = Math.floor(lastVisibleIndex / blockSize);
    const first = Math.floor(this.core.bodyRenderer.getRenderedRowRange().first / blockSize);
    const radius = this.core.gridOptions.blockPrefetch;
    const direction = target < this.lastRequestedBlock ? -1 : 1;
    this.lastRequestedBlock = target;
    for (const [block, controller] of this.viewportRequests) {
      if (retained.has(block) || (block >= target - radius && block <= target + radius)) continue;
      this.viewportRequests.delete(block);
      controller.abort();
    }
    for (let block = first; block <= target; block++) this.requestViewportBlock(block, radius + 2);
    for (let distance = 1; distance <= radius; distance++) {
      this.requestViewportBlock(target + direction * distance, radius - distance + 1);
      this.requestViewportBlock(target - direction * distance, radius - distance + 1);
    }
  }

  /** Automatic windows share one consumer per block and never cancel explicit callers. */
  private requestViewportBlock(block: number, priority: number): void {
    if (block < 0 || block * this.core.gridOptions.blockSize >= this.resolveBlockRowCount() || this.installedBlocks.has(block)) return;
    if (this.viewportRequests.has(block)) {
      this.blockCache.promote(block, priority);
      return;
    }
    const controller = new AbortController();
    this.viewportRequests.set(block, controller);
    void this.loadRandomBlock(block, controller.signal, priority).catch(() => undefined).finally(() => {
      if (this.viewportRequests.get(block) === controller) this.viewportRequests.delete(block);
    });
  }

  onServerParamsChanged(): Promise<void> {
    return this.startInfinite().catch(() => undefined);
  }

  onDatasourceChanged(): Promise<void> {
    this.cancelInfiniteRequest();
    if (this.isInfinite) return this.startInfinite().catch(() => undefined);
    this.infiniteLastRow = null;
    this.setRowData(this.core.gridOptions.rowData);
    this.core.requestUpdate({ data: true });
    return Promise.resolve();
  }

  destroy(): void {
    this.projectionBaseline = null;
    this.cancelInfiniteRequest();
    this.cancelTreeLoads();
    this.cancelDataProcessor();
    this.loadedRowNodes = this.roots = this.displayedRowNodes = this.pipelineRows = [];
    this.nodesById.clear();
    this.childIds.clear();
    this.spanInfo.clear();
    this.mastersBuf = [];
    this.expandedIds.clear();
    this.groupExpandedIds.clear();
    this.knownGroupIds = [];
  }

  ensureRowsLoaded(startRow: number, endRow: number, signal?: AbortSignal): Promise<void> {
    if (!this.isBlockDatasource) return Promise.resolve();
    this.maintainBlockCache();
    const blockSize = this.core.gridOptions.blockSize;
    const start = Math.max(0, Math.trunc(startRow));
    const end = Math.min(this.resolveBlockRowCount(), Math.max(start, Math.trunc(endRow)));
    const firstBlock = Math.floor(start / blockSize);
    const lastBlock = Math.max(firstBlock, Math.floor(Math.max(start, end - 1) / blockSize));
    const requests: Promise<void>[] = [];
    for (let block = firstBlock; block <= lastBlock; block++) {
      requests.push(this.loadRandomBlock(block, signal, 100));
    }
    return Promise.all(requests).then(() => undefined);
  }

  purgeDatasourceCache(): void {
    if (!this.isBlockDatasource) return;
    this.resetInfiniteRows(false);
  }

  /** A datasource reset replaces the editing scope even if new rows reuse IDs. */
  private resetInfiniteRows(resetQuery: boolean): void {
    this.beginDataReplacement();
    this.core.changeTracker.clear();
    this.cancelInfiniteRequest();
    if (resetQuery) {
      this.infiniteLastRow = null;
      this.expandedIds.clear();
    }
    this.loadedRowNodes = [];
    this.roots = [];
    this.nodesById.clear();
    this.core.undoService.clear();
    this.refreshRows();
  }

  private beginDataReplacement(): void {
    this.dataRevision++;
    this.core.cancelPendingInput();
    void this.core.api.editing.stop({ cancel: true });
  }

  getDatasourceCacheSnapshot(): RemoteBlockCacheSnapshot {
    return this.blockCache.snapshot();
  }

  /** Keep operation state bounded by the render window, not by query history. */
  private maintainBlockCache(): Set<number> {
    if (this.retainedBlockNodes.size) {
      const dirty = new Set(this.core.changeTracker.getDirtyRowIds());
      for (const [id, node] of this.retainedBlockNodes) {
        if (dirty.has(id)) continue;
        this.retainedBlockNodes.delete(id);
        if (this.nodesById.get(id) === node) this.nodesById.delete(id);
      }
    }
    const blockSize = this.core.gridOptions.blockSize;
    const retained = new Set<number>();
    const { first, lastExcl } = this.core.bodyRenderer.getRenderedRowRange();
    for (let row = first; row < lastExcl; row += blockSize) retained.add(Math.floor(row / blockSize));
    if (lastExcl > first) retained.add(Math.floor((lastExcl - 1) / blockSize));
    const focus = this.core.bodyRenderer.focusedCell;
    if (focus) retained.add(Math.floor(focus.rowIndex / blockSize));
    const editingRow = this.core.editingService.getEditingRowIndex();
    if (editingRow != null) retained.add(Math.floor(editingRow / blockSize));
    this.blockCache.retain(retained);
    return retained;
  }

  setRowData(rows: TData[] | null | undefined): void {
    const resolveRowId = this.core.gridOptions.resolveRowId;
    const childrenKey = this.core.gridOptions.childrenKey;
    if (this.isTree) validateTreeData(rows ?? [], childrenKey);
    const next: RowNode<TData>[] = [];
    const roots: RowNode<TData>[] = [];
    const byId = new Map<string, RowNode<TData>>();
    const childIds = new Map<string, string[]>();
    let autoSeq = 0;

    const buildNode = (data: TData, depth: number, parentId: string | null): void => {
      const index = autoSeq++;
      const id = this.resolveRowId(data, index, `auto-${index}`);
      if (byId.has(id)) {
        this.core.reportError(new Error(`Duplicate row id: ${id}`), "rowData", { rowId: id, index });
        return;
      }
      const children = this.isTree ? readChildren(data, childrenKey) : undefined;
      const node = dataRow(id, data);
      node.treeChildrenLoaded = children !== undefined;
      this.treeDepth.set(node, depth);
      next.push(node);
      byId.set(id, node);
      if (parentId != null) appendChildId(childIds, parentId, id);
      else roots.push(node);
      if (children) {
        for (const child of children) {
          if (child != null) buildNode(child as TData, depth + 1, id);
        }
      }
    };

    (rows ?? []).forEach((data) => {
      if (data != null) buildNode(data, 0, null);
    });

    // Preparation can fail without cancelling the active editor, history or old requests.
    this.core.gridOptions.rowData = rows ?? [];
    this.beginDataReplacement();
    this.cancelTreeLoads();
    this.core.changeTracker.clear();
    this.loadedRowNodes = next;
    this.roots = roots;
    this.childIds = childIds;
    this.nodesById = byId;
    this.core.undoService.clear();
    for (const id of [...this.expandedIds]) {
      if (!byId.has(id)) this.expandedIds.delete(id);
    }
    if (this.core.gridOptions.defaultExpandAll) {
      for (const node of next) {
        if (this.hasChildren(node.id)) this.expandedIds.add(node.id);
      }
    }

    this.refreshDataProjection(resolveRowId != null);
    this.core.selectionService.publishDataSelection();
  }

  getChildrenIds(id: string): string[] {
    return this.childIds.get(id) ?? [];
  }

  hasChildren(id: string): boolean {
    return this.childIds.has(id);
  }

  isTreeRowLoading(id: string): boolean {
    return this.nodesById.get(id)?.treeLoading === true;
  }

  private cancelTreeLoads(): void {
    for (const controller of this.treeLoadControllers.values()) controller.abort();
    this.treeLoadControllers.clear();
    this.treeLoadPromises.clear();
  }

  private cancelTreeLoad(id: string): void {
    const controller = this.treeLoadControllers.get(id);
    if (!controller) return;
    this.treeLoadControllers.delete(id);
    this.treeLoadPromises.delete(id);
    controller.abort();
  }

  loadTreeChildren(id: string, force = false): Promise<readonly TData[]> {
    const node = this.nodesById.get(id);
    const loader = this.core.gridOptions.loadTreeChildren;
    if (!this.isTree || this.isInfinite || !node?.data || !loader) return Promise.resolve([]);
    if (!force && node.treeChildrenLoaded) {
      return Promise.resolve(this.getChildrenIds(id).flatMap((childId) => {
        const data = this.nodesById.get(childId)?.data;
        return data == null ? [] : [data];
      }));
    }
    const pending = this.treeLoadPromises.get(id);
    if (pending && !force) return pending;
    this.cancelTreeLoad(id);
    const controller = new AbortController();
    this.treeLoadControllers.set(id, controller);
    node.treeLoading = true;
    node.treeLoadError = undefined;
    this.core.requestUpdate({ data: true });

    const current = () => !controller.signal.aborted && !this.core.isDisposed() &&
      this.treeLoadControllers.get(id) === controller && this.nodesById.get(id) === node;
    const request = abortable(Promise.resolve().then(() => current() ? loader({
      data: node.data!,
      node,
      api: this.core.api,
      signal: controller.signal
    }) : []), controller.signal).then((children) => {
      if (!current()) return [];
      if (!Array.isArray(children)) {
        throw new TypeError("[MachTable] loadTreeChildren must resolve to an array.");
      }
      this.replaceTreeChildren(node, children as readonly TData[]);
      if (!current()) return [];
      this.core.selectionService.publishDataSelection();
      if (current()) this.core.emit("treeChildrenLoaded", { rowId: id, rowNode: node, children });
      return children;
    }).catch((error: unknown) => {
      if (!current() || (error as { name?: string })?.name === "AbortError") return [];
      node.treeLoadError = error;
      node.treeChildrenLoaded = false;
      this.core.reportError(error, "treeData.loadChildren", { rowId: id });
      this.core.emit("treeChildrenLoadFailed", { rowId: id, rowNode: node, error });
      throw error;
    }).finally(() => {
      if (this.treeLoadControllers.get(id) === controller) {
        this.treeLoadControllers.delete(id);
        this.treeLoadPromises.delete(id);
        if (node.treeLoading) {
          node.treeLoading = false;
          this.core.requestUpdate({ data: true });
        }
      }
    });
    // A refresh callback can replace the owner before its waiter is registered.
    if (current()) this.treeLoadPromises.set(id, request);
    return request;
  }

  private replaceTreeChildren(parent: RowNode<TData>, children: readonly TData[]): void {
    const removed = new Set<string>();
    const stack = [...this.getChildrenIds(parent.id)];
    while (stack.length > 0) {
      const childId = stack.pop()!;
      if (removed.has(childId)) continue;
      removed.add(childId);
      stack.push(...this.getChildrenIds(childId));
    }
    this.validateTreeChildren(children, removed, this.getTreeDepth(parent) + 1);
    // An unresolved parent has its own checked state, independent of any children.
    const inheritSelection = !parent.treeChildrenLoaded && removed.size === 0;
    for (const childId of removed) {
      this.cancelTreeLoad(childId);
      this.childIds.delete(childId);
      this.nodesById.delete(childId);
      this.expandedIds.delete(childId);
    }
    this.childIds.delete(parent.id);
    const depth = this.getTreeDepth(parent) + 1;
    for (const child of children) {
      if (child != null) this.buildChildNodes(parent, child, depth);
    }
    parent.treeChildrenLoaded = true;
    parent.treeLoading = false;
    parent.treeLoadError = undefined;
    this.reindexAll();
    this.refreshRows(() => {
      this.core.selectionService.onRowsRebuilt(true, parent, inheritSelection);
    });
  }

  private validateTreeChildren(children: readonly TData[], replacedIds: ReadonlySet<string>, depth: number): void {
    validateTreeData(children, this.core.gridOptions.childrenKey, depth);
    const resolveRowId = this.core.gridOptions.resolveRowId;
    const reserved = resolveRowId
      ? new Set([...this.nodesById.keys()].filter((id) => !replacedIds.has(id)))
      : null;
    const stack = [...children];
    let index = 0;
    while (stack.length > 0) {
      const data = stack.pop()!;
      if (data == null) continue;
      if (resolveRowId && reserved) {
        const id = resolveRowId({ data, index: index++, api: this.core.api });
        if (typeof id !== "string" || id.length === 0) {
          throw new TypeError("[MachTable] rowKey must resolve to a non-empty identifier for lazy tree children.");
        }
        if (reserved.has(id)) throw new Error(`Duplicate row id: ${id}`);
        reserved.add(id);
      }
      const nested = readChildren(data, this.core.gridOptions.childrenKey);
      if (nested) stack.push(...nested as TData[]);
    }
  }

  applyTransaction(transaction: RowTransaction<TData>, refresh = true): RowTransactionImpact {
    if (this.isTree && transaction.add?.length) validateTreeData(transaction.add, this.core.gridOptions.childrenKey);
    const resolveRowId = this.core.gridOptions.resolveRowId;
    const replacements: RowReplacement<TData>[] = [];
    const externallyReplacedIds: string[] = [];

    if (transaction.remove?.length) {
      const removeIds = new Set<string>();
      const removeRefs = new Set<TData>();
      const collect = (data: TData) => {
        if (resolveRowId) {
          const id = this.resolveRowId(data, -1, `__missing_remove_${this.core.nextId()}`);
          const stack = [id];
          while (stack.length > 0) {
            const cur = stack.pop()!;
            if (removeIds.has(cur)) continue;
            removeIds.add(cur);
            for (const childId of this.childIds.get(cur) ?? []) stack.push(childId);
          }
        } else {
          const stack: TData[] = [data];
          while (stack.length > 0) {
            const cur = stack.pop()!;
            removeRefs.add(cur);
            const kids = this.isTree ? readChildren(cur, this.core.gridOptions.childrenKey) : undefined;
            if (kids) {
              for (const kid of kids) stack.push(kid as TData);
            }
          }
        }
      };
      transaction.remove.forEach(collect);
      this.loadedRowNodes = this.loadedRowNodes.filter((node) => {
        const drop = removeIds.has(node.id) || (node.data != null && removeRefs.has(node.data));
        if (drop) {
          externallyReplacedIds.push(node.id);
          if (this.treeLoadControllers.size) this.cancelTreeLoad(node.id);
          this.nodesById.delete(node.id);
          this.childIds.delete(node.id);
          this.core.selectionService.onRowRemoved(node.id);
        }
        return !drop;
      });
      const remaining = new Set(this.loadedRowNodes);
      this.roots = this.roots.filter((node) => remaining.has(node));
      this.pruneRemovedTreeChildren();
    }

    if (transaction.update?.length) {
      for (const data of transaction.update) {
        let node: RowNode<TData> | undefined;
        if (resolveRowId) {
          node = this.nodesById.get(this.resolveRowId(data, -1, `__missing_update_${this.core.nextId()}`));
        } else {
          node = this.loadedRowNodes.find((n) => n.data === data);
        }
        if (node) {
          replacements.push({ node, before: node.data, after: data });
          this.core.selectionService.onRowDataChanged(node.id, node.data, data);
          node.data = data;
          externallyReplacedIds.push(node.id);
          this.core.bodyRenderer.invalidateRowHeight(node);
        }
      }
    }

    if (transaction.add?.length) {
      const startIndex = transaction.addIndex != null ? Math.max(0, Math.min(transaction.addIndex, this.roots.length)) : this.roots.length;
      const added: RowNode<TData>[] = [];
      transaction.add.forEach((data, i) => {
        const id = this.resolveRowId(data, startIndex + i, `add-${this.core.nextId()}`);
        if (this.nodesById.has(id)) {
          this.core.reportError(new Error(`Duplicate row id: ${id}`), "transaction.add", { rowId: id });
          return;
        }
        const node = dataRow(id, data);
        this.nodesById.set(id, node);
        this.treeDepth.set(node, 0);
        const children = this.isTree ? readChildren(data, this.core.gridOptions.childrenKey) : undefined;
        if (children) {
          for (const child of children) {
            if (child != null) this.buildChildNodes(node, child as TData, 1);
          }
        }
        added.push(node);
      });
      this.roots = this.roots.slice(0, startIndex).concat(added, this.roots.slice(startIndex));
      this.reindexAll();
    }

    const impact = { pipelineChanged: this.transactionNeedsPipeline(transaction, replacements), updatedRowIds: replacements.map(({ node }) => node.id) };
    this.core.undoService.invalidateRows(externallyReplacedIds);
    this.refreshTransaction(impact, refresh);
    this.core.changeTracker.clearRows(externallyReplacedIds);
    this.core.selectionService.publishDataSelection(refresh);
    return impact;
  }

  private refreshTransaction(impact: RowTransactionImpact, refresh: boolean): void {
    if (impact.pipelineChanged) this.projectionBaseline = null;
    if (!refresh) return;
    if (impact.pipelineChanged) this.refreshDataProjection();
    else if (impact.updatedRowIds.length) this.emitIncrementalModelUpdate();
  }

  private refreshDataProjection(preserveIds?: boolean): void {
    // Tree selection policies may depend on the displayed index; settle them before notifying observers.
    if (this.isTree && !this.isInfinite) {
      this.refreshPipeline(() => this.core.selectionService.onRowsRebuilt(preserveIds ?? true));
      return;
    }
    // Flat transactions already track selection as individual rows change.
    if (preserveIds !== undefined) this.core.selectionService.onRowsRebuilt(preserveIds);
    this.refreshPipeline();
  }

  private pruneRemovedTreeChildren(): void {
    if (!this.isTree) return;
    // Detach old relationships before an add can reuse a removed child's ID.
    for (const [parent, children] of this.childIds) {
      const retained = children.filter(id => this.nodesById.has(id));
      if (retained.length) this.childIds.set(parent, retained);
      else this.childIds.delete(parent);
    }
  }

  applyTransactions(transactions: readonly RowTransaction<TData>[]): RowTransactionImpact {
    if (transactions.length === 0) return { pipelineChanged: false, updatedRowIds: [] };
    const revision = this.dataRevision;
    let pipelineChanged = false;
    const updatedRowIds = new Set<string>();
    for (const transaction of transactions) {
      const impact = this.applyTransaction(transaction, false);
      // A synchronous event listener may replace the data while this batch is flushing.
      if (this.dataRevision !== revision) return { pipelineChanged: false, updatedRowIds: [] };
      pipelineChanged ||= impact.pipelineChanged;
      for (const id of impact.updatedRowIds) updatedRowIds.add(id);
    }
    const impact = { pipelineChanged, updatedRowIds: [...updatedRowIds] };
    this.refreshTransaction(impact, true);
    this.core.selectionService.publishDataSelection();
    return impact;
  }

  private transactionNeedsPipeline(transaction: RowTransaction<TData>, replacements: readonly RowReplacement<TData>[]): boolean {
    if (transaction.add?.length || transaction.remove?.length) return true;
    if (!replacements.length) return false;
    const fields = this.getProjectionFields();
    if (fields === null) return true;
    if (!fields.length) return false;
    const baseline = this.projectionBaseline;
    if (!baseline || fields.length !== baseline.fields.length || fields.some((field, index) => field !== baseline.fields[index])) return true;
    return replacements.some(({ node, before, after }) => projectionFieldsChanged(before, after, fields, baseline.values.get(node)));
  }

  private getProjectionFields(): string[] | null {
    if (this.isTree || this.core.gridOptions.masterDetail || this.shouldUseDataProcessor()) return null;
    const columns = this.core.columnModel.getOrderedVisible();
    if (columns.some((column) =>
      hasContextualAutoHeight(column) || column.colDef.autoRowSpan === true || column.colDef.rowSpan != null
    )) return null;
    const filtering = !this.core.gridOptions.manualFiltering;
    return projectionFields({ columns, customAggregates: this.core.gridOptions.aggFuncs,
      sortModel: this.core.gridOptions.manualSorting ? [] : this.core.columnModel.getSortModel(),
      filterModel: filtering ? this.activeColumnFilters : {}, advancedFilter: filtering ? this.activeAdvancedFilters : null,
      quickFilter: filtering ? this.activeQuickFilterText : null });
  }

  private captureProjectionBaseline(): void {
    const fields = this.getProjectionFields();
    const values = fields?.length ? captureProjectionValues(this.loadedRowNodes, fields) : null;
    this.projectionBaseline = fields && values ? { fields, values } : null;
  }

  private emitIncrementalModelUpdate(): void {
    this.core.emit("modelUpdated", { rowCount: this.pipelineRows.length });
  }

  private buildChildNodes(parent: RowNode<TData>, data: TData, depth: number): void {
    const id = this.resolveRowId(data, -1, `add-${this.core.nextId()}`);
    if (this.nodesById.has(id)) {
      this.core.reportError(new Error(`Duplicate row id: ${id}`), "transaction.add", { rowId: id });
      return;
    }
    const children = readChildren(data, this.core.gridOptions.childrenKey);
    const child = dataRow(id, data);
    child.treeChildrenLoaded = children !== undefined;
    this.nodesById.set(id, child);
    this.treeDepth.set(child, depth);
    appendChildId(this.childIds, parent.id, child.id);
    if (!children) return;
    for (const nested of children) {
      if (nested != null) this.buildChildNodes(child, nested as TData, depth + 1);
    }
  }

  private reindexAll(): void {
    this.loadedRowNodes = [];
    const walk = (node: RowNode<TData>) => {
      this.loadedRowNodes.push(node);
      if (!this.nodesById.has(node.id)) this.nodesById.set(node.id, node);
      for (const childId of this.childIds.get(node.id) ?? []) {
        const child = this.nodesById.get(childId);
        if (child) walk(child);
      }
    };
    for (const root of this.roots) walk(root);
  }

  setFilterModel(filterModel: FilterModel | null): boolean {
    const before = JSON.stringify(this.activeColumnFilters);
    const columns = new Set(this.core.columnModel.getColumns().map((column) => column.id));
    this.activeColumnFilters = normalizeFilterModel(filterModel, columns);
    const changed = JSON.stringify(this.activeColumnFilters) !== before;
    if (changed) this.projectionBaseline = null;
    return changed;
  }

  getFilterModel(): FilterModel {
    return { ...this.activeColumnFilters };
  }

  reconcileColumnFilters(advanced = this.activeAdvancedFilters): boolean {
    const ordinaryChanged = Object.keys(this.activeColumnFilters).length > 0 && this.setFilterModel(this.activeColumnFilters);
    const advancedChanged = (advanced != null || this.activeAdvancedFilters != null) && this.setAdvancedFilterModel(advanced);
    return ordinaryChanged || advancedChanged;
  }

  setAdvancedFilterModel(model: AdvancedFilterModel | null | undefined): boolean {
    const columns = new Set(this.core.columnModel.getColumns().map((column) => column.id));
    const next = normalizeAdvancedFilterModel(model, columns);
    const before = JSON.stringify(this.activeAdvancedFilters);
    this.activeAdvancedFilters = next;
    this.core.gridOptions.advancedFilterModel = next;
    const changed = JSON.stringify(next) !== before;
    if (changed) this.projectionBaseline = null;
    return changed;
  }

  getAdvancedFilterModel(): AdvancedFilterModel | null {
    return normalizeAdvancedFilterModel(this.activeAdvancedFilters);
  }

  setQuickFilter(text: string | null | undefined): boolean {
    const next = text != null && text.trim() !== "" ? text : null;
    if (next === this.activeQuickFilterText) return false;
    this.activeQuickFilterText = next;
    this.projectionBaseline = null;
    return true;
  }

  getQuickFilter(): string | null {
    return this.activeQuickFilterText;
  }

  isFilterPresent(): boolean {
    return Object.keys(this.activeColumnFilters).length > 0 || this.activeAdvancedFilters != null || this.activeQuickFilterText != null;
  }

  refreshRows(beforePublish?: () => void): void {
    this.refreshPipeline(beforePublish);
    this.core.requestUpdate({ data: true });
  }

  refreshQueryRows(): void {
    if (this.isInfinite) void this.onServerParamsChanged();
    else this.refreshRows();
  }

  refreshPipeline(beforePublish?: () => void): void {
    this.projectionBaseline = null;
    const startedAt = this.core.performanceMonitor.start();
    const columns = this.core.columnModel.getOrderedVisible();
    const getCellValue = (node: RowNode<any>, column: ColumnLike) => this.core.readCellValue(node, column);

    if (this.isInfinite) {
      this.refreshInfinitePipeline(startedAt);
      return;
    }

    if (this.startDataProcessorIfNeeded(startedAt)) return;

    let rows: RowNode<TData>[];
    let ambiguousExpansions: string[] = [];

    if (this.isTree) {
      rows = this.buildTreeDisplay(columns, getCellValue);
    } else {
      rows = this.loadedRowNodes;
      const filteringLocally = this.isFilterPresent() && !this.core.gridOptions.manualFiltering;
      if (filteringLocally) {
        rows = rows.filter(createRowFilter(
          columns, this.activeColumnFilters, this.activeAdvancedFilters, this.activeQuickFilterText, getCellValue
        ));
      }
      const sortModel = this.core.columnModel.getSortModel();
      if (sortModel.length > 0 && !this.core.gridOptions.manualSorting) {
        try {
          rows = sortNodes(rows, sortModel, columns, getCellValue);
        } catch (error) {
          this.core.reportError(error, "comparator", { sortModel });
        }
      }

      const groupCols = this.core.columnModel.getRowGroupColumns();
      if (groupCols.length > 0) {
        const grouped = this.buildGrouped(rows, groupCols);
        rows = grouped.rows;
        ambiguousExpansions = grouped.ambiguousExpansions;
      } else if (this.core.gridOptions.masterDetail) {
        const withDetails: RowNode<TData>[] = [];
        for (const node of rows) {
          withDetails.push(node);
          if (this.expandedIds.has(node.id) && this.isRowExpandable(node)) {
            withDetails.push({
              id: `__detail__${node.id}`,
              data: node.data,
              rowIndex: -1,
              selected: false,
              isDetail: true,
              masterId: node.id
            });
          }
        }
        rows = withDetails;
      }
    }

    this.installProjection(rows, startedAt, true, beforePublish);
    this.reportAmbiguousExpansions(ambiguousExpansions);
  }

  private installProjection(rows: RowNode<TData>[], startedAt: number, captureDependencies = false, beforePublish?: () => void): void {
    for (const node of this.loadedRowNodes) node.rowIndex = -1;
    let sequence = 0;
    rows.forEach((node, index) => {
      node.rowIndex = index;
      if (isDataRow(node)) this.rowSequence.set(node, ++sequence);
    });
    this.pipelineRows = rows;
    this.applyPagination();
    beforePublish?.();
    if (captureDependencies) this.captureProjectionBaseline();
    this.computeSpans((node, column) => this.core.readCellValue(node, column));
    this.core.emit("modelUpdated", { rowCount: rows.length });
    this.core.performanceMonitor.recordModel(startedAt);
  }

  private refreshInfinitePipeline(startedAt: number): void {
    const block = this.isBlockDatasource;
    this.loadedRowNodes.forEach((node, index) => {
      if (!block) node.rowIndex = index;
      this.rowSequence.set(node, node.rowIndex + 1);
    });
    this.displayedRowNodes = this.loadedRowNodes;
    this.pipelineRows = this.loadedRowNodes;
    this.spanInfo.clear();
    if (this.core.gridOptions.getRowHeight) this.core.bodyRenderer.invalidateAllRowHeights();
    this.displayRevision++;
    this.core.emit("modelUpdated", { rowCount: this.loadedRowNodes.length });
    this.core.performanceMonitor.recordModel(startedAt);
  }

  private startDataProcessorIfNeeded(startedAt: number): boolean {
    const skipProcessor = this.skipDataProcessorOnce;
    this.skipDataProcessorOnce = false;
    if (!skipProcessor && this.shouldUseDataProcessor()) {
      this.refreshWithDataProcessor(startedAt);
      return true;
    }
    this.cancelDataProcessor();
    return false;
  }

  private shouldUseDataProcessor(): boolean {
    if (!this.core.gridOptions.dataProcessor || this.loadedRowNodes.length < this.core.gridOptions.dataProcessorMinRows) return false;
    if (this.isTree || this.core.gridOptions.masterDetail || this.core.columnModel.getRowGroupColumns().length > 0) {
      return false;
    }
    const hasFilter = !this.core.gridOptions.manualFiltering && this.isFilterPresent();
    const hasSort = !this.core.gridOptions.manualSorting && this.core.columnModel.getSortModel().length > 0;
    return hasFilter || hasSort;
  }

  private refreshWithDataProcessor(startedAt: number): void {
    this.cancelDataProcessor();
    const processor = this.core.gridOptions.dataProcessor;
    if (!processor) return;
    const seq = ++this.dataProcessorSeq;
    const controller = new AbortController();
    this.dataProcessorAbort = controller;
    const current = () => seq === this.dataProcessorSeq && !controller.signal.aborted && !this.core.isDisposed();
    const columns = this.core.columnModel.getOrderedVisible();
    const rows = this.loadedRowNodes.flatMap((node) => node.data == null ? [] : [{ id: node.id, data: node.data }]);
    const filterLocally = !this.core.gridOptions.manualFiltering;
    const sortLocally = !this.core.gridOptions.manualSorting;
    void Promise.resolve().then(() => processor.process({
      rows,
      columns: columns.map((column) => ({
        colId: column.id,
        ...(column.colDef.field ? { field: column.colDef.field } : {})
      })),
      sortModel: sortLocally ? this.core.columnModel.getSortModel() : [],
      filterModel: filterLocally ? this.getFilterModel() : {},
      advancedFilterModel: filterLocally ? this.getAdvancedFilterModel() : null,
      quickFilterText: filterLocally ? this.activeQuickFilterText : null,
      signal: controller.signal
    })).then((result) => {
      if (!current()) return;
      const seen = new Set<string>();
      const next: RowNode<TData>[] = [];
      for (const id of result.rowIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        const node = this.nodesById.get(id);
        if (isDataRow(node)) next.push(node);
      }
      this.installProjection(next, startedAt);
      this.core.requestUpdate({ data: true });
    }).catch((error) => {
      if (!current()) return;
      this.core.reportError(error, "dataProcessor.process");
      this.skipDataProcessorOnce = true;
      this.refreshRows();
    }).finally(() => {
      if (seq === this.dataProcessorSeq) this.dataProcessorAbort = null;
    });
  }

  private cancelDataProcessor(): void {
    this.dataProcessorSeq++;
    this.dataProcessorAbort?.abort();
    this.dataProcessorAbort = null;
  }

  private pipelineRows: RowNode<TData>[] = [];

  get paginationActive(): boolean {
    return this.core.gridOptions.paginationEnabled && !this.isInfinite;
  }

  private applyPagination(): void {
    // A callback can read the displayed index or current page through its API.
    if (this.core.gridOptions.getRowHeight) this.core.bodyRenderer.invalidateAllRowHeights();
    if (!this.paginationActive) {
      this.displayedRowNodes = this.pipelineRows;
      this.displayRevision++;
      return;
    }
    const size = this.core.gridOptions.paginationPageSize;
    const pageCount = this.getPageCount();
    const page = clamp(this.core.gridOptions.paginationPage, 1, pageCount);
    this.core.gridOptions.paginationPage = page;
    const start = (page - 1) * size;
    this.displayedRowNodes = this.core.gridOptions.paginationMode === "server"
      ? this.pipelineRows
      : this.pipelineRows.slice(start, start + size);
    this.displayedRowNodes.forEach((node, index) => {
      node.rowIndex = index;
    });
    this.displayRevision++;
  }

  getCurrentPage(): number {
    return this.paginationActive ? this.core.gridOptions.paginationPage : 1;
  }

  getTotalRowCount(): number {
    if (this.isInfinite) return this.getDisplayTotalCount();
    if (this.paginationActive && this.core.gridOptions.paginationMode === "server") {
      return this.core.gridOptions.paginationTotal;
    }
    return this.pipelineRows.length;
  }

  getPageCount(): number {
    if (!this.paginationActive) return 1;
    return Math.max(1, Math.ceil(this.getTotalRowCount() / this.core.gridOptions.paginationPageSize));
  }

  getPipelineRows(): RowNode<TData>[] {
    return this.pipelineRows;
  }

  setPage(page: number, silent = false): void {
    if (!this.paginationActive) return;
    const pageCount = this.getPageCount();
    if (!Number.isFinite(page)) return;
    const next = clamp(Math.round(page), 1, pageCount);
    if (next === this.core.gridOptions.paginationPage) return;
    this.core.gridOptions.paginationPage = next;
    this.applyPagination();
    this.core.requestUpdate({ data: true });
    this.core.bodyRenderer.scrollToIndex(0, "top");
    if (!silent) this.emitPaginationChanged();
  }

  setPageSize(size: number): void {
    if (!this.paginationActive) return;
    const next = normalizeFinite(size, 1, true);
    const options = this.core.gridOptions;
    if (next === undefined || next === options.paginationPageSize) return;
    options.paginationPage = options.paginationVariant === "numbered" ? 1
      : pageAtSize(options.paginationPage, options.paginationPageSize, next);
    options.paginationPageSize = next;
    this.refreshPagination();
    this.emitPaginationChanged();
  }

  restorePagination(page: number, pageSize: number): void {
    // State restore supplies values already normalized at the API boundary.
    this.core.gridOptions.paginationPageSize = pageSize;
    this.core.gridOptions.paginationPage = page;
  }

  setPaginationEnabled(enabled: boolean): void {
    if (this.core.gridOptions.paginationEnabled === enabled) return;
    this.core.gridOptions.paginationEnabled = enabled;
    if (this.isInfinite) return;
    if (enabled) this.core.gridOptions.paginationPage = 1;
    this.refreshPagination();
    this.emitPaginationChanged();
  }

  refreshPagination(): void {
    if (this.isInfinite) return;
    if (!this.paginationActive) this.pipelineRows.forEach((node, index) => { node.rowIndex = index; });
    this.applyPagination();
    this.core.requestUpdate({ data: true });
  }

  emitPaginationChanged(source?: "options"): void {
    this.core.emit("paginationChanged", {
      page: this.getCurrentPage(),
      pageSize: this.core.gridOptions.paginationPageSize,
      pageCount: this.getPageCount(),
      total: this.getTotalRowCount(),
      ...(source ? { source } : {})
    });
  }

  private buildTreeDisplay(
    columns: readonly ColumnLike[],
    getCellValue: (node: RowNode<any>, column: ColumnLike) => any
  ): RowNode<TData>[] {
    const sortModel = this.core.gridOptions.manualSorting ? [] : this.core.columnModel.getSortModel();
    const passCache = new Map<string, boolean>();
    const filterPresent = this.isFilterPresent() && !this.core.gridOptions.manualFiltering;
    const filter = createRowFilter(
      columns, this.activeColumnFilters, this.activeAdvancedFilters, this.activeQuickFilterText, getCellValue
    );

    const nodePasses = (node: RowNode<TData>): boolean => {
      const cached = passCache.get(node.id);
      if (cached !== undefined) return cached;
      let pass = true;
      if (filterPresent) {
        pass = filter(node);
        for (const childId of this.childIds.get(node.id) ?? []) {
          const child = this.nodesById.get(childId);
          if (child && nodePasses(child)) pass = true;
        }
      }
      passCache.set(node.id, pass);
      return pass;
    };

    const out: RowNode<TData>[] = [];
    const walk = (nodes: RowNode<TData>[]) => {
      let ordered = nodes;
      if (sortModel.length > 0) {
        ordered = sortNodes(nodes, sortModel, columns, getCellValue);
      }
      for (const node of ordered) {
        if (!nodePasses(node)) continue;
        out.push(node);
        if (this.expandedIds.has(node.id)) {
          const childNodes = (this.childIds.get(node.id) ?? [])
            .map((id) => this.nodesById.get(id))
            .filter((n): n is RowNode<TData> => n != null);
          walk(childNodes);
        }
      }
    };
    walk(this.roots);
    return out;
  }

  private collectSpanMasters(): RowNode<TData>[] {
    const masters = this.mastersBuf;
    let count = 0;
    for (const node of this.displayedRowNodes) {
      if (isDataRow(node)) masters[count++] = node;
    }
    masters.length = count;
    return masters;
  }

  private explicitRowSpan(node: RowNode<TData>, column: ColumnLike, value: any, remaining: number): number {
    const rowSpan = column.colDef.rowSpan;
    if (!rowSpan) return 1;
    try {
      const requested = rowSpan({
        api: this.core.api, colDef: column.colDef, column, node,
        data: node.data, value, rowIndex: node.rowIndex
      });
      return clamp(Math.round(requested) || 1, 1, remaining);
    } catch (error) {
      this.core.reportError(error, "rowSpan", { colId: column.id, rowId: node.id });
      return 1;
    }
  }

  private automaticRowSpan(
    masters: RowNode<TData>[],
    index: number,
    column: ColumnLike,
    value: any,
    getCellValue: (node: RowNode<any>, column: ColumnLike) => any
  ): number {
    if (!column.colDef.autoRowSpan || value == null || value === "") return 1;
    let span = 1;
    while (
      index + span < masters.length &&
      defaultComparator(value, getCellValue(masters[index + span], column)) === 0
    ) span++;
    return span;
  }

  private computeColumnSpans(
    masters: RowNode<TData>[],
    column: ColumnLike,
    getCellValue: (node: RowNode<any>, column: ColumnLike) => any
  ): Int32Array {
    const spans = new Int32Array(masters.length);
    let index = 0;
    while (index < masters.length) {
      const node = masters[index];
      const value = getCellValue(node, column);
      const span = column.colDef.rowSpan
        ? this.explicitRowSpan(node, column, value, masters.length - index)
        : this.automaticRowSpan(masters, index, column, value, getCellValue);
      spans[index] = span;
      if (span > 1) spans.fill(-1, index + 1, index + span);
      index += span;
    }
    return spans;
  }

  private computeSpans(getCellValue: (node: RowNode<any>, column: ColumnLike) => any): void {
    this.spanInfo.clear();
    if (this.isTree || this.core.gridOptions.masterDetail) return;
    if (this.core.columnModel.getRowGroupColumns().length > 0) return;
    const columns = this.core.columnModel.getOrderedVisible().filter(
      (column) => column.colDef.rowSpan != null || column.colDef.autoRowSpan === true
    );
    if (columns.length === 0) return;
    const masters = this.collectSpanMasters();
    if (masters.length === 0) return;
    for (const column of columns) {
      this.spanInfo.set(column.id, this.computeColumnSpans(masters, column, getCellValue));
    }
  }

  getSpanInfo(colId: string): Int32Array | undefined {
    return this.spanInfo.get(colId);
  }

  getRowSeq(node: RowNode<TData>): number {
    return this.rowSequence.get(node) ?? 0;
  }

  getTreeDepth(node: RowNode<TData>): number {
    return this.treeDepth.get(node) ?? 0;
  }

  private buildGrouped(rows: RowNode<TData>[], groupCols: ColumnLike[]): { rows: RowNode<TData>[]; ambiguousExpansions: string[] } {
    const aggResolve = createAggResolver(this.core.gridOptions.aggFuncs);
    const aggCols = this.core.columnModel.getAggColumns();
    this.knownGroupIds = [];

    const computeAgg = (leaves: RowNode<TData>[]): Record<string, any> => {
      const values: Record<string, any> = {};
      for (const col of aggCols) {
        const fn = aggResolve(col.colDef.aggFunc!);
        if (!fn) continue;
        try {
          values[col.id] = aggregateItems(leaves, fn, (leaf) => this.core.readCellValue(leaf, col));
        } catch (error) {
          this.core.reportError(error, "aggFunc", { colId: col.id, aggFunc: col.colDef.aggFunc });
          values[col.id] = null;
        }
      }
      return values;
    };

    const migration = migrateGroupExpansion(
      this.groupExpandedIds, this.loadedRowNodes, groupCols, (node, column) => this.core.readCellValue(node, column)
    );
    this.groupExpandedIds = migration.expanded;
    const grouped = buildRowGroups(rows, groupCols, (node, column) => this.core.readCellValue(node, column), computeAgg, this.groupExpandedIds);
    this.knownGroupIds = grouped.ids;
    return { rows: grouped.rows, ambiguousExpansions: migration.ambiguous };
  }

  private reportAmbiguousExpansions(ids: readonly string[]): void {
    // Publish the completed projection/state first: an error listener may synchronously replace data or restore state.
    for (const groupId of ids) {
      if (this.core.isDisposed()) return;
      this.core.reportError(new Error(`Ambiguous legacy group expansion: ${groupId}`), "gridState.groupExpansion", { groupId });
    }
  }

  isRowExpandable(node: RowNode<TData>): boolean {
    const tree = this.isTree;
    if (tree) {
      if (this.hasChildren(node.id) || node.treeLoading) return true;
      if (node.treeChildrenLoaded || !node.data || !this.core.gridOptions.loadTreeChildren) return false;
    } else if (!this.core.gridOptions.masterDetail) {
      return false;
    }
    const key = tree ? "isTreeRowExpandable" : "isRowExpandable";
    const check = this.core.gridOptions[key];
    if (!check) return !tree;
    try {
      return check({ data: node.data, node, api: this.core.api });
    } catch (error) {
      this.core.reportError(error, key, { rowId: node.id });
      return false;
    }
  }

  isRowExpanded(id: string): boolean {
    return this.expandedIds.has(id);
  }

  getExpandedRowIds(): string[] {
    return [...this.expandedIds];
  }

  getExpandedGroupIds(): string[] {
    return [...this.groupExpandedIds];
  }

  restoreExpansion(rowIds: readonly string[], groupIds: readonly string[]): void {
    this.expandedIds = new Set(rowIds.filter((id) => this.nodesById.has(id)));
    this.groupExpandedIds = new Set(groupIds);
  }

  expandRow(id: string): boolean {
    return this.setDetailExpanded(id, true);
  }

  collapseRow(id: string): boolean {
    return this.setDetailExpanded(id, false);
  }

  toggleDetail(id: string): boolean {
    return this.setDetailExpanded(id, !this.expandedIds.has(id));
  }

  private setDetailExpanded(id: string, expanded: boolean): boolean {
    const node = this.nodesById.get(id);
    if (!node || (expanded && !this.isRowExpandable(node))) return false;
    if (expanded === this.expandedIds.has(id)) return expanded;
    if (expanded) this.expandedIds.add(id);
    else this.expandedIds.delete(id);
    this.refreshRows();
    this.core.emit("detailToggled", { rowId: id, rowNode: node, expanded });
    if (expanded && this.isTree && !this.hasChildren(id) && !node.treeLoading) {
      void this.loadTreeChildren(id).catch(() => undefined);
    }
    return expanded;
  }

  setAllDetailsExpanded(expanded: boolean): void {
    let changed = false;
    if (expanded) {
      for (const node of this.loadedRowNodes) {
        if (!this.expandedIds.has(node.id) && this.isRowExpandable(node)) {
          this.expandedIds.add(node.id);
          changed = true;
        }
      }
    } else if (this.expandedIds.size > 0) {
      this.expandedIds.clear();
      changed = true;
    }
    if (changed) this.refreshRows();
  }

  toggleGroup(groupId: string): boolean {
    const expanded = !this.groupExpandedIds.has(groupId);
    if (this.knownGroupIds.includes(groupId)) {
      if (expanded) this.groupExpandedIds.add(groupId);
      else this.groupExpandedIds.delete(groupId);
      this.refreshRows();
    }
    return expanded;
  }

  isGroupExpanded(groupId: string): boolean {
    return this.groupExpandedIds.has(groupId);
  }

  setAllGroupsExpanded(expanded: boolean): void {
    const size = this.groupExpandedIds.size;
    if (expanded) {
      for (const id of this.knownGroupIds) this.groupExpandedIds.add(id);
    } else {
      this.groupExpandedIds.clear();
    }
    if (this.groupExpandedIds.size !== size) this.refreshRows();
  }

  canReorderRows(): boolean {
    return !this.isTree && !this.isInfinite && !this.core.gridOptions.dataProcessor &&
      this.core.gridOptions.paginationMode !== "server" &&
      this.core.columnModel.getSortModel().length === 0 &&
      this.core.columnModel.getRowGroupColumns().length === 0;
  }

  reorderRowsByDisplayed(fromIndex: number, toIndex: number): boolean {
    if (!this.canReorderRows() || !Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return false;
    const fromNode = this.getDisplayedRow(fromIndex);
    const toNode = this.getDisplayedRow(toIndex);
    if (!fromNode || !toNode || fromNode.isDetail || toNode.isDetail || fromNode.isGroup || toNode.isGroup) return false;

    const fromAllIdx = this.loadedRowNodes.indexOf(fromNode);
    const toAllIdx = this.loadedRowNodes.indexOf(toNode);
    if (fromAllIdx < 0 || toAllIdx < 0 || fromAllIdx === toAllIdx) return false;

    this.loadedRowNodes.splice(fromAllIdx, 1);
    this.loadedRowNodes.splice(toAllIdx, 0, fromNode);
    this.refreshRows();
    return true;
  }

  getAllNodes(): RowNode<TData>[] {
    return this.loadedRowNodes;
  }

  getRootNodes(): RowNode<TData>[] {
    return this.roots;
  }

  getDisplayedRows(): RowNode<TData>[] {
    return this.displayedRowNodes;
  }

  getDisplayedRowCount(): number {
    return this.isBlockDatasource ? this.resolveBlockRowCount() : this.displayedRowNodes.length;
  }

  /** Measuring a loaded viewport should not create placeholders for pending blocks. */
  getLoadedBlockRow(index: number): RowNode<TData> | undefined {
    return this.blockNodes.get(index);
  }

  getDisplayedRow(index: number): RowNode<TData> | undefined {
    if (this.isBlockDatasource) {
      if (index < 0 || index >= this.resolveBlockRowCount()) return undefined;
      return this.blockNodes.get(index) ?? this.blockPlaceholder(index);
    }
    return this.displayedRowNodes[index];
  }

  getNodeById(id: string): RowNode<TData> | undefined {
    return this.nodesById.get(id);
  }

  forEachNode(callback: (node: RowNode<TData>, index: number) => void): void {
    this.loadedRowNodes.forEach(callback);
  }

  forEachNodeAfterFilterAndSort(callback: (node: RowNode<TData>, index: number) => void): void {
    let index = 0;
    for (const node of this.pipelineRows) {
      if (!isDataRow(node)) continue;
      callback(node, index++);
    }
  }
}
