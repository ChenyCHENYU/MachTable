import { iconSvg, EDIT_ICON_PATH } from "../lib/actionIcons";
import type { GridCore } from "../core/gridCore";
import type { PaneType } from "../services/columnModel";
import type { Column } from "../services/column";
import { hasContextualAutoHeight } from "../services/column";
import type { InputChange } from "../services/inputService";
import { hasColumnType } from "../core/resolveOptions";
import { hasOwnOption } from "../lib/optionValues";
import { isDataRow, type RowNode } from "../types/row";
import type { RefreshCellsParams } from "../types/api";
import { RangeSelectionModel, type NormalizedRange } from "../services/rangeSelectionModel";
import { RowDragController } from "../services/rowDragController";
import { applyRowAppearance, resolveRowAppearance } from "./rowAppearance";
import { VariableSizeIndex } from "../services/variableSizeIndex";
import { VirtualScrollCoordinates } from "./virtualScrollCoordinates";
import { bindListeners, el, clamp } from "../lib/dom";
import { PANES, showGridOverlay } from "./skeleton";
import { renderDataCell, cleanupCellContent, applyCellClasses, cellAlignmentClass, formatCellValue, formatCellValueWith, defaultFormat, createCellValueParams } from "./cellContent";
import {
  getCellRuntimeState,
  setRendererDestroyer,
  takeRendererDestroyer
} from "./runtimeState";

type BodyContext = Pick<
  GridCore<any>,
  | "buildDefaultLoadingState"
  | "buildDefaultEmptyState"
  | "buildDefaultErrorState"
  | "columnModel"
  | "columnSizing"
  | "contextMenuService"
  | "editingService"
  | "emit"
  | "api"
  | "readCellValue"
  | "getLocaleText"
  | "gridId"
  | "headerRenderer"
  | "isDisposed"
  | "gridOptions"
  | "performanceMonitor"
  | "pinnedRowsRenderer"
  | "reportError"
  | "resolveCellRenderer"
  | "rowModel"
  | "selectionService"
  | "applyInputChanges"
  | "skeleton"
  | "summaryRenderer"
  | "toggleDetail"
  | "tooltipService"
>;

interface RowSlot {
  index: number;
  nodeId: string;
  kind: "master" | "detail";
  rows: Partial<Record<PaneType, HTMLElement>>;
  cells: Partial<Record<PaneType, HTMLElement[]>>;
  detailRow?: HTMLElement;
}

// A set lists entering columns. Booleans denote a full change or an unchanged window.
type CenterWindowChange = boolean | ReadonlySet<string>;

interface RowLayoutState {
  autoHeightColumns: Column[];
  positionedCount: number;
  rowCount: number;
  rowHeight: number;
  signature: string;
  variable: boolean;
}

interface FillPattern {
  difference: number;
  integer: boolean;
  numeric: boolean;
  values: any[];
}

interface MasterRowState {
  expanded: boolean;
  expandable: boolean;
  level: number | null;
}

function isFillableColumn(column: Column | undefined): column is Column {
  return !!column && !column.hasCheckbox && !column.isDetailToggle && !column.colDef.rowDrag;
}

function createFillPattern(values: any[]): FillPattern {
  const numeric = values.length > 1 && values.every(
    (value) => typeof value === "number" && !Number.isNaN(value)
  );
  const difference = numeric
    ? (values[values.length - 1] - values[0]) / (values.length - 1)
    : 0;
  const integer = !numeric || values.every((value) => Number.isInteger(value));
  return { difference, integer, numeric, values };
}

function fillPatternValue(pattern: FillPattern, offset: number): any {
  const count = pattern.values.length;
  if (count === 1) return pattern.values[0];
  if (!pattern.numeric) return pattern.values[offset % count];
  const raw = pattern.values[count - 1] + pattern.difference * (offset - count + 1);
  return pattern.integer ? Math.round(raw) : Math.round(raw * 1e6) / 1e6;
}

type CellRenderKind = "standard" | "group" | "detail" | "checkbox" | "drag" | "index" | "tree";

function disclosureCaret(expanded: boolean, stateClass = ""): HTMLElement {
  const caret = el("span", `mach-detail-toggle${expanded ? " mach-detail-toggle--open" : ""}${stateClass}`);
  caret.textContent = "▶";
  return caret;
}

export interface FocusedCell {
  rowIndex: number;
  colId: string;
}

/** @internal Per-grid DOM owner; render callbacks receive public parameters only. */
export class BodyRenderer {
  private rowPoolItems: RowSlot[] = [];
  private firstRenderedRow = 0;
  private renderedRowEndExclusive = -1;
  private rafId = 0;
  private lastScrollLeft = 0;
  private lastScrollTop = 0;
  private lastLogicalScrollTop = 0;
  private scrollCoordinates = new VirtualScrollCoordinates();
  private rowOffset = 0;
  private wheelInstalled = false;
  private hoverIndex = -1;
  private rowSizes = new VariableSizeIndex<RowNode<any>>();
  private rangeSelection = new RangeSelectionModel();
  private rangeDragging = false;
  private centerSource?: Column[];
  private centerColumns: Column[] = [];
  private centerSpanStarts: number[] = [];
  private centerFirst = 0;
  private centerLastExcl = 0;
  private centerHasSpans = false;
  focusedCell: FocusedCell | null = null;
  private rowDragController: RowDragController;

  constructor(private core: BodyContext) {
    this.rowDragController = new RowDragController(
      core,
      (index) => this.rowTop(index) - this.rowOffset,
      (offset) => this.rowAtOffset(offset + this.rowOffset, this.core.rowModel.getDisplayedRowCount()),
      (delta) => this.scrollByLogical(delta)
    );
  }

  init(): void {
    const viewport = this.core.skeleton.bodyViewports.center;
    this.lastScrollLeft = viewport.scrollLeft;
    this.lastScrollTop = viewport.scrollTop;
    viewport.addEventListener("scroll", this.onScroll, { passive: true });
    this.bindBodyEvents(true);
    window.addEventListener("mouseup", this.onWindowMouseUp);
  }

  private bindBodyEvents(active: boolean): void {
    bindListeners(this.core.skeleton.bodyEl, active, {
      click: this.onBodyClick,
      dblclick: this.onBodyDblClick,
      contextmenu: this.onContextMenu,
      mousedown: this.onMouseDown,
      mouseover: this.onMouseOver,
      mouseleave: this.onMouseLeave,
      pointerdown: this.onDragHandlePointerDown,
      keydown: this.onDragHandleKeyDown
    });
  }

  suspend(): void {
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.cancelFillDrag();
    this.rowDragController.destroy();
    this.rangeDragging = false;
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId);
    const viewport = this.core.skeleton.bodyViewports.center;
    viewport.removeEventListener("scroll", this.onScroll);
    viewport.removeEventListener("wheel", this.onWheel);
    this.bindBodyEvents(false);
    window.removeEventListener("mouseup", this.onWindowMouseUp);
    this.cancelFillDrag();
    this.rowDragController.destroy();
    this.clearPool(false);
    this.fillHandleEl?.remove();
    this.pendingFlash = [];
    this.dirtyHeightNodes.clear();
    this.rowSizes.reset([], () => this.core.gridOptions.rowHeight);
    this.measureCell?.remove();
    this.measureCell = null;
  }

  paneForColumn(column: Column): PaneType {
    return this.core.columnModel.paneOf(column);
  }

  private onScroll = (): void => {
    if (this.rafId) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      this.syncScroll();
    });
  };

  syncScroll(force = false): void {
    if (this.core.isDisposed()) return;
    const sk = this.core.skeleton;
    const viewport = sk.bodyViewports.center;
    const scrollLeft = viewport.scrollLeft;
    const scrollTop = viewport.scrollTop;
    const logicalTop = this.scrollCoordinates.read(scrollTop);
    const horizontalChanged = force || scrollLeft !== this.lastScrollLeft;
    const verticalChanged = force || scrollTop !== this.lastScrollTop || logicalTop !== this.lastLogicalScrollTop;
    if (!horizontalChanged && !verticalChanged) return;

    this.lastScrollLeft = scrollLeft;
    this.lastScrollTop = scrollTop;
    this.lastLogicalScrollTop = logicalTop;
    if (horizontalChanged) {
      sk.headerRowContainers.center.style.transform = `translate3d(${-scrollLeft}px, 0, 0)`;
      this.core.pinnedRowsRenderer.onScrollLeft(scrollLeft);
    }
    if (verticalChanged) {
      this.syncPinnedScroll(scrollTop);
    }
    this.core.tooltipService.hide();
    this.updateRange(false, horizontalChanged);
    if (horizontalChanged) this.syncColumnWindow();
    if (verticalChanged && !this.core.isDisposed()) this.core.rowModel.checkInfiniteScroll(this.renderedRowEndExclusive - 1);
  }

  private rowHeightCache = new WeakMap<RowNode<any>, number>();
  private dirtyHeightNodes = new Set<RowNode<any>>();
  private rowLayoutSignature = "";
  private expandsWithRows = false;
  private pendingFlash: Array<[number, string]> = [];
  private measureCell: HTMLElement | null = null;
  private measureStyle = "";
  private measureFont = "";
  private textPadding = 0;
  private singleLineHeight = 0;

  applyContainerSizes(): boolean {
    const sk = this.core.skeleton;
    const contentWidth = this.core.columnModel.paneWidths.center.totalWidth();
    const displayed = this.core.rowModel.getDisplayedRows();
    const layout = this.resolveRowLayout(displayed.length);
    this.syncRowSizeIndex(displayed, layout);
    const totalHeight = this.totalRowLayoutHeight(layout);
    this.applyDomLayoutHeight(totalHeight);
    this.applyRowContainerDimensions(contentWidth, totalHeight);
    sk.root.setAttribute("aria-rowcount", String(layout.rowCount + sk.getHeaderRowCount()));
    return layout.variable;
  }

  private resolveRowLayout(displayedCount: number): RowLayoutState {
    const rowCount = this.core.rowModel.getDisplayTotalCount();
    const rowHeight = this.core.gridOptions.rowHeight;
    const autoHeightColumns = this.core.gridOptions.masterDetail ? [] : this.collectAutoHeightColumns();
    if (autoHeightColumns.length) this.syncTextMeasurement();
    // Sparse random-access blocks cannot materialize a variable-height prefix for every remote row.
    const variable = this.core.gridOptions.datasourceMode !== "block" && (
      this.core.gridOptions.masterDetail ||
      this.core.gridOptions.getRowHeight != null ||
      autoHeightColumns.length > 0
    );
    const signature = variable
      ? this.variableRowLayoutSignature(rowHeight, autoHeightColumns)
      : `fixed|${rowHeight}`;
    return {
      autoHeightColumns,
      positionedCount: Math.min(rowCount, displayedCount),
      rowCount,
      rowHeight,
      signature,
      variable
    };
  }

  private variableRowLayoutSignature(rowHeight: number, columns: Column[]): string {
    const columnWidths = columns.map((column) => `${column.id}:${column.currentWidth}`).join(",");
    return `${this.core.rowModel.getDisplayRevision()}|${rowHeight}|${this.core.gridOptions.detailRowHeight}|${columnWidths}`;
  }

  private syncRowSizeIndex(displayed: RowNode<any>[], layout: RowLayoutState): void {
    if (!layout.variable) {
      if (this.rowSizes.length > 0) this.rowSizes.reset([], () => layout.rowHeight);
      this.completeRowSizeSync(layout);
      return;
    }
    if (layout.signature !== this.rowLayoutSignature || this.rowSizes.length !== layout.positionedCount) {
      // User value callbacks can read row position or other rows through the public API.
      if (layout.autoHeightColumns.some(hasContextualAutoHeight)) this.invalidateAllRowHeights();
      const positioned = displayed.slice(0, layout.positionedCount);
      this.rowSizes.reset(positioned, (node) => this.resolveRowHeight(node, layout.autoHeightColumns));
      this.completeRowSizeSync(layout);
      return;
    }
    if (this.dirtyHeightNodes.size === 0) return;
    for (const node of this.dirtyHeightNodes) {
      const index = this.rowSizes.indexOf(node);
      if (index >= 0) this.rowSizes.update(index, this.resolveRowHeight(node, layout.autoHeightColumns));
    }
    this.completeRowSizeSync(layout);
  }

  private completeRowSizeSync(layout: RowLayoutState): void {
    this.rowLayoutSignature = layout.signature;
    this.dirtyHeightNodes.clear();
  }

  private totalRowLayoutHeight(layout: RowLayoutState): number {
    const positionedHeight = layout.variable
      ? this.rowSizes.totalSize()
      : layout.positionedCount * layout.rowHeight;
    return positionedHeight + Math.max(0, layout.rowCount - layout.positionedCount) * layout.rowHeight;
  }

  private applyRowContainerDimensions(contentWidth: number, totalHeight: number): void {
    const sk = this.core.skeleton;
    const viewport = sk.bodyViewports.center;
    const logicalTop = this.scrollCoordinates.read(viewport.scrollTop);
    const wasCompressed = this.scrollCoordinates.compressed;
    this.scrollCoordinates.configure(totalHeight, viewport.clientHeight, !this.expandsWithRows);
    // The center viewport already excludes the fixed panes; fill its remaining row background once.
    const centerWidth = Math.max(contentWidth, viewport.clientWidth);
    for (const pane of PANES) {
      const container = sk.rowContainers[pane];
      container.style.height = `${this.scrollCoordinates.height}px`;
      // Buffered rows keep their real height and may extend beyond the scaled
      // spacer near an endpoint. Their overflow must not enlarge scrollHeight.
      container.style.overflow = this.scrollCoordinates.compressed ? "hidden" : "";
      if (pane === "center") container.style.width = `${centerWidth}px`;
    }
    if (wasCompressed || this.scrollCoordinates.compressed) this.setLogicalScrollTop(logicalTop);
    this.syncPinnedScroll(viewport.scrollTop);
    if (this.wheelInstalled !== this.scrollCoordinates.compressed) {
      this.wheelInstalled = this.scrollCoordinates.compressed;
      if (this.wheelInstalled) viewport.addEventListener("wheel", this.onWheel, { passive: false });
      else viewport.removeEventListener("wheel", this.onWheel);
    }
  }

  private setLogicalScrollTop(target: number): void {
    const viewport = this.core.skeleton.bodyViewports.center;
    viewport.scrollTop = this.scrollCoordinates.toPhysical(target);
    this.scrollCoordinates.anchor(target, viewport.scrollTop);
  }

  private syncPinnedScroll(scrollTop: number): void {
    // Native layout preserves the center scroller's precision; opposing large
    // GPU transforms can round pinned rows and drop feedback differently.
    const compressed = this.scrollCoordinates.compressed;
    for (const pane of ["left", "right"] as const) {
      const style = this.core.skeleton.rowContainers[pane].style;
      style.top = compressed ? `${-scrollTop}px` : "";
      style.transform = compressed ? "" : `translate3d(0, ${-scrollTop}px, 0)`;
    }
  }

  private scrollByLogical(delta: number): boolean {
    const viewport = this.core.skeleton.bodyViewports.center;
    const before = this.scrollCoordinates.read(viewport.scrollTop);
    this.setLogicalScrollTop(before + delta);
    const changed = this.scrollCoordinates.read(viewport.scrollTop) !== before;
    if (changed) this.syncScroll();
    return changed;
  }

  private onWheel = (event: WheelEvent): void => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || !event.deltaY || !event.cancelable) return;
    const viewport = this.core.skeleton.bodyViewports.center;
    const unit = event.deltaMode === 1 ? this.core.gridOptions.rowHeight : event.deltaMode === 2 ? viewport.clientHeight : 1;
    const before = this.scrollCoordinates.read(viewport.scrollTop);
    this.setLogicalScrollTop(before + event.deltaY * unit);
    if (this.scrollCoordinates.read(viewport.scrollTop) === before) return;
    event.preventDefault();
    viewport.scrollLeft += event.deltaX * unit;
    this.onScroll();
  };

  invalidateRowHeight(node: RowNode<any>): void {
    this.rowHeightCache.delete(node);
    this.dirtyHeightNodes.add(node);
  }

  private applyDomLayoutHeight(totalHeight: number): void {
    const { bodyEl, bodyViewports, rowContainers } = this.core.skeleton;
    const { domLayout, maxBodyHeight } = this.core.gridOptions;
    const auto = domLayout === "autoHeight";
    const maximum = maxBodyHeight ?? Infinity;
    const viewport = bodyViewports.center;
    let height = Math.min(totalHeight, maximum);
    let scrollbar = 0;
    if (auto) {
      // Measure this layout's horizontal overflow, rather than the previous column window.
      rowContainers.center.style.width = `${this.core.columnModel.paneWidths.center.totalWidth()}px`;
      viewport.style.overflowY = totalHeight <= maximum ? "hidden" : "auto";
    }
    bodyEl.style.height = auto ? `${height}px` : "";
    if (auto && totalHeight <= maximum) {
      scrollbar = Math.max(0, viewport.offsetHeight - viewport.clientHeight);
      height = Math.min(totalHeight + scrollbar, maximum);
      bodyEl.style.height = `${height}px`;
    }
    this.expandsWithRows = auto && height === totalHeight + scrollbar;
    viewport.style.overflowY = auto && !this.expandsWithRows ? "auto" : "";
    if (this.expandsWithRows && viewport.scrollTop) viewport.scrollTop = 0;
  }

  invalidateAllRowHeights(): void {
    this.rowHeightCache = new WeakMap();
    this.dirtyHeightNodes.clear();
    this.rowLayoutSignature = "";
  }

  private resolveRowHeight(node: RowNode<any>, autoHeightCols: Column[]): number {
    if (node.isDetail) return this.core.gridOptions.detailRowHeight;
    const cached = this.rowHeightCache.get(node);
    if (cached !== undefined) return cached;
    let height = this.core.gridOptions.rowHeight;
    const getRowHeight = this.core.gridOptions.getRowHeight;
    if (getRowHeight) {
      try {
        const requested = getRowHeight({ data: node.data, node, api: this.core.api });
        height = Number.isFinite(requested) ? Math.max(1, requested || height) : height;
      } catch (error) {
        this.core.reportError(error, "getRowHeight", { rowId: node.id });
      }
    }
    if (autoHeightCols.length > 0) height = Math.max(height, this.measureAutoHeight(node, autoHeightCols));
    this.rowHeightCache.set(node, height);
    return height;
  }

  private rowTop(index: number): number {
    const positioned = this.rowSizes.length;
    if (positioned === 0) return Math.max(0, index) * this.core.gridOptions.rowHeight;
    if (index <= positioned) return this.rowSizes.offsetAt(index);
    return this.rowSizes.totalSize() + (index - positioned) * this.core.gridOptions.rowHeight;
  }

  private rowAtOffset(offset: number, rowCount: number): number {
    if (rowCount <= 0) return 0;
    const positioned = this.rowSizes.length;
    const positionedHeight = this.rowSizes.totalSize();
    if (positioned > 0 && offset < positionedHeight) return this.rowSizes.findIndex(offset);
    const index = positioned + Math.floor(Math.max(0, offset - positionedHeight) / this.core.gridOptions.rowHeight);
    return clamp(index, 0, rowCount - 1);
  }

  private collectAutoHeightColumns(): Column[] {
    return this.core.columnModel.getOrderedVisible().filter((c) => c.colDef.autoHeight === true);
  }

  private get hasAnyAutoHeight(): boolean {
    return this.core.columnModel.getOrderedVisible().some((c) => c.colDef.autoHeight === true);
  }

  private syncTextMeasurement(): void {
    if (!this.measureCell) {
      this.measureCell = el("div", "mach-cell mach-cell--wrap", { "aria-hidden": "true" });
      this.measureCell.style.cssText = "height:auto;visibility:hidden;pointer-events:none";
      this.core.skeleton.root.appendChild(this.measureCell);
    }
    const style = window.getComputedStyle(this.measureCell);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const signature = [font, style.lineHeight, style.letterSpacing, style.wordSpacing, style.padding, style.boxSizing, this.core.columnSizing.fontRevision].join("|");
    if (signature !== this.measureStyle) {
      this.measureStyle = signature;
      this.invalidateAllRowHeights();
      this.measureFont = parseFloat(style.letterSpacing) || parseFloat(style.wordSpacing) ? "" : font;
      this.textPadding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      this.measureCell.style.width = "10000px";
      this.measureCell.textContent = "M";
      this.singleLineHeight = Math.ceil(this.measureCell.getBoundingClientRect().height);
    }
  }

  private measureAutoHeight(node: RowNode<any>, cols: Column[]): number {
    const cell = this.measureCell!;
    let height = 0;
    for (const column of cols) {
      const text = formatCellValue(this.core, node, column);
      if (!text) continue;
      let measured = this.singleLineHeight;
      if (!this.measureFont || this.core.columnSizing.textWidth(text, this.measureFont) > column.currentWidth - this.textPadding) {
        const width = `${column.currentWidth}px`;
        if (cell.style.width !== width) cell.style.width = width;
        if (cell.textContent !== text) cell.textContent = text;
        measured = Math.ceil(cell.getBoundingClientRect().height);
        // Repeated values reuse the same layout; large strings are released immediately.
        if (text.length > 4096) cell.textContent = "";
      }
      height = Math.max(height, measured);
    }
    return height;
  }

  queueFlash(rowIndexes: number[], colIds: string[]): void {
    if (!this.core.gridOptions.flashCells) return;
    for (const rowIndex of rowIndexes) {
      for (const colId of colIds) this.pendingFlash.push([rowIndex, colId]);
    }
  }

  flushFlash(): void {
    if (this.pendingFlash.length === 0) return;
    const entries = this.pendingFlash;
    this.pendingFlash = [];
    for (const [rowIndex, colId] of entries) {
      const cell = this.getCellElement(rowIndex, colId);
      if (!cell) continue;
      cell.classList.remove("mach-cell--flash");
      void cell.offsetWidth;
      cell.classList.add("mach-cell--flash");
      const runtime = getCellRuntimeState(cell);
      const timer = runtime.flashTimer;
      if (timer) clearTimeout(timer);
      runtime.flashTimer = window.setTimeout(() => {
        cell.classList.remove("mach-cell--flash");
        runtime.flashTimer = undefined;
      }, 800);
    }
  }

  private retainedLayoutFocus?: { cell: Element; rowId?: string };

  relayout(retainNativeFocus = false, geometryOnly = false): void {
    const variable = this.applyContainerSizes();
    const reuse = geometryOnly && !variable;
    if (!reuse) this.layoutPool();
    const previousFocus = this.retainedLayoutFocus;
    const focusedCell = retainNativeFocus && document.activeElement?.closest<HTMLElement>(".mach-cell");
    this.retainedLayoutFocus = focusedCell ? { cell: focusedCell, rowId: focusedCell.parentElement?.dataset.id } : undefined;
    try {
      this.updateRange(!reuse, reuse);
    } finally {
      this.retainedLayoutFocus = previousFocus;
    }
    this.syncColumnWindow();
    if (this.core.isDisposed()) return;
    this.refreshOverlays();
  }

  syncColumnWindow(updateHeader = true): void {
    if (this.core.isDisposed()) return;
    if (updateHeader) this.core.headerRenderer.updateColumnWindow(this.centerFirst, this.centerLastExcl);
    this.core.pinnedRowsRenderer.updateColumnWindow(this.centerFirst, this.centerLastExcl);
    this.core.summaryRenderer.updateColumnWindow(this.centerFirst, this.centerLastExcl, this.lastScrollLeft);
  }

  private layoutPool(): void {
    const viewport = this.core.skeleton.bodyViewports.center;
    const rowHeight = this.core.gridOptions.rowHeight;
    let minRowHeight = Math.min(rowHeight, this.rowSizes.minimumSize() || rowHeight);
    if (this.core.gridOptions.masterDetail) {
      minRowHeight = Math.min(minRowHeight, this.core.gridOptions.detailRowHeight);
    }
    const visible = Math.ceil(viewport.clientHeight / Math.max(1, minRowHeight));
    const rawNeeded = this.expandsWithRows
      ? this.core.rowModel.getDisplayedRowCount()
      : visible + this.core.gridOptions.rowBuffer * 2 + 1;
    // An even pool preserves striped-row parity when slots are recycled.
    const needed = rawNeeded % 2 === 0 ? rawNeeded : rawNeeded + 1;
    this.updateCenterWindow();
    if (needed > this.rowPoolItems.length) this.growPool(needed);
    this.applyCellLayout();
  }

  private growPool(needed: number): void {
    while (this.rowPoolItems.length < needed) {
      const slot: RowSlot = { index: -1, nodeId: "", kind: "master", rows: {}, cells: {} };
      const sk = this.core.skeleton;
      for (const pane of PANES) {
        const cols = this.core.columnModel.getPaneColumns(pane);
        if (cols.length === 0) continue;
        const row = el("div", "mach-row");
        row.style.height = `${this.core.gridOptions.rowHeight}px`;
        row.setAttribute("role", "row");
        row.style.display = "none";
        sk.rowContainers[pane].appendChild(row);
        slot.rows[pane] = row;
        slot.cells[pane] = this.activePaneColumns(pane).map(column => row.appendChild(this.createCell(column)));
      }
      if (this.core.gridOptions.masterDetail) {
        const detailRow = el("div", "mach-row mach-detail-row");
        detailRow.style.height = `${this.core.gridOptions.detailRowHeight}px`;
        detailRow.setAttribute("role", "row");
        detailRow.style.display = "none";
        sk.rowContainers.center.appendChild(detailRow);
        slot.detailRow = detailRow;
      }
      this.rowPoolItems.push(slot);
    }
  }

  private activePaneColumns(pane: PaneType): Column[] {
    return pane === "center" ? this.centerColumns : this.core.columnModel.getPaneColumns(pane);
  }

  private createCell(column: Column): HTMLElement {
    const cell = el("div", "mach-cell");
    cell.dataset.colId = column.id;
    cell.setAttribute("role", "gridcell");
    if (column.hasCheckbox) {
      const input = el("input", "mach-row-checkbox");
      input.type = this.core.gridOptions.rowSelection === "single" ? "radio" : "checkbox";
      if (input.type === "radio") input.name = `mach-radio-${this.core.gridId}`;
      input.setAttribute("aria-label", "select row");
      cell.appendChild(input);
      cell.classList.add("mach-cell--selection");
    }
    return cell;
  }

  private reconcileCenterCells(columns: Column[], entering?: Set<string>): boolean {
    // Every pooled row shares the same center window. Compute reuse and removal once.
    const current = this.centerColumns;
    const previous = new Map(current.map((column, index) => [column.id, index]));
    const positions = columns.map(column => {
      const index = previous.get(column.id);
      if (index === undefined) entering?.add(column.id);
      previous.delete(column.id);
      return index;
    });
    for (const slot of this.rowPoolItems) {
      const row = slot.rows.center;
      const cells = slot.cells.center;
      if (!row || !cells) continue;
      for (const index of previous.values()) {
        const cell = cells[index];
        if (!this.removeCenterCell(slot.index, cell, current)) return false;
      }
      // Moving a retained DOM node can blur a mounted editor inside it.
      let before = row.firstElementChild;
      slot.cells.center = columns.map((column, index) => {
        const oldIndex = positions[index];
        const cell = oldIndex === undefined ? this.createCell(column) : cells[oldIndex];
        if (cell !== before) row.insertBefore(cell, before);
        before = cell.nextElementSibling;
        return cell;
      });
    }
    return true;
  }

  private removeCenterCell(rowIndex: number, cell: HTMLElement, window: Column[]): boolean {
    // Editor and renderer cleanup can replace the pool or destroy the grid.
    if (rowIndex >= 0) this.core.editingService.releaseCell(rowIndex, cell.dataset.colId ?? "", cell);
    if (!this.ownsCenterWindow(window)) return false;
    cleanupCellContent(this.core, cell);
    if (!this.ownsCenterWindow(window)) return false;
    cell.remove();
    return this.ownsCenterWindow(window);
  }

  private ownsCenterWindow(window: Column[]): boolean {
    return this.centerColumns === window && !this.core.isDisposed();
  }

  rebuildPool(): void {
    this.treeColumnCache = undefined;
    this.syncRangeProjection();
    this.invalidateRangeCache();
    this.clearPool(true);
    this.firstRenderedRow = 0;
    this.renderedRowEndExclusive = -1;
  }

  private clearPool(removeRows: boolean): void {
    this.discardPoolTail(0, removeRows);
    this.centerSource = undefined;
    this.centerColumns = [];
  }

  private discardPoolTail(size: number, removeRows: boolean): void {
    for (let index = size; index < this.rowPoolItems.length; index++) {
      const slot = this.rowPoolItems[index];
      if (slot.detailRow) this.cleanupDetail(slot.detailRow);
      for (const pane of PANES) {
        for (const cell of slot.cells[pane] ?? []) {
          if (!removeRows && slot.index >= 0) this.core.editingService.releaseCell(slot.index, cell.dataset.colId ?? "", cell);
          cleanupCellContent(this.core, cell);
        }
        if (removeRows) slot.rows[pane]?.remove();
      }
      if (removeRows) slot.detailRow?.remove();
    }
    this.rowPoolItems.length = size;
  }

  applyCellLayout(entering?: ReadonlySet<string>): void {
    if (entering) {
      if (entering.size) this.layoutPoolPane("center", undefined, entering);
      return;
    }
    const height = this.hasVariableRowHeights() ? undefined : `${this.core.gridOptions.rowHeight}px`;
    for (const pane of PANES) this.layoutPoolPane(pane, height);
    this.applyDetailRowHeight();
  }

  private hasVariableRowHeights(): boolean {
    return this.core.gridOptions.masterDetail || this.core.gridOptions.getRowHeight != null || this.hasAnyAutoHeight;
  }

  private paneColumnGeometry(pane: PaneType, entering?: ReadonlySet<string>) {
    const model = this.core.columnModel;
    const offsets = model.paneWidths[pane];
    const start = model.getPaneOffset(pane);
    const geometry: { position: number; left: string; width: string; ariaColIndex: string }[] = [];
    this.activePaneColumns(pane).forEach((column, position) => {
      if (entering && !entering.has(column.id)) return;
      const index = model.getFlatIndex(column.id);
      geometry.push({
        position, left: `${offsets.offsetAt(index - start)}px`, width: `${column.currentWidth}px`, ariaColIndex: String(index + 1)
      });
    });
    return geometry;
  }

  private layoutPoolPane(pane: PaneType, height?: string, entering?: ReadonlySet<string>): void {
    const geometry = this.paneColumnGeometry(pane, entering);
    for (const slot of this.rowPoolItems) {
      const cells = slot.cells[pane];
      const row = slot.rows[pane];
      if (!cells || !row) continue;
      if (height !== undefined) row.style.height = height;
      for (const { position, left, width, ariaColIndex } of geometry) {
        const cell = cells[position];
        if (!cell) break;
        // 合并宽度由 renderPaneCells 更新；临时收窄会触发 WebKit 原生焦点滚动。
        if (!cell.hasAttribute("aria-colspan")) cell.style.width = width;
        cell.style.left = left;
        cell.setAttribute("aria-colindex", ariaColIndex);
      }
    }
  }

  private applyDetailRowHeight(): void {
    if (!this.core.gridOptions.masterDetail) return;
    const height = `${this.core.gridOptions.detailRowHeight}px`;
    for (const slot of this.rowPoolItems) slot.detailRow?.style.setProperty("--mach-detail-h", height);
  }

  private updateCenterWindow(trackEntering = false): CenterWindowChange {
    const model = this.core.columnModel;
    const cols = model.getPaneColumns("center");
    const { first, lastExcl } = model.getCenterWindow();
    const sameColumns = cols === this.centerSource;
    if (sameColumns && first === this.centerFirst && lastExcl === this.centerLastExcl) return false;
    const spans = sameColumns ? this.centerSpanStarts : this.indexSpanStarts(cols);
    const hasSpans = (spans[0] ?? Infinity) < lastExcl;
    // Spans can change visibility and geometry of retained cells.
    const entering = trackEntering && sameColumns && !this.centerHasSpans && !hasSpans ? new Set<string>() : undefined;
    const next = this.columnsInWindow(cols, spans, first, lastExcl);
    if (this.rowPoolItems.length > 0 && !this.reconcileCenterCells(next, entering)) return false;
    this.centerSource = cols;
    this.centerColumns = next;
    this.centerSpanStarts = spans;
    this.centerFirst = first;
    this.centerLastExcl = lastExcl;
    this.centerHasSpans = hasSpans;
    return entering ?? true;
  }

  private indexSpanStarts(columns: readonly Column[]): number[] {
    const starts: number[] = [];
    columns.forEach((column, index) => {
      if (column.colDef.colSpan != null) starts.push(index);
    });
    return starts;
  }

  private columnsInWindow(columns: Column[], spans: readonly number[], first: number, lastExcl: number): Column[] {
    const visible = columns.slice(first, lastExcl);
    if ((spans[0] ?? Infinity) >= first) return visible;
    // A span may enter the window from a hidden column to its left.
    const prefix: Column[] = [];
    for (const index of spans) {
      if (index >= first) break;
      prefix.push(columns[index]);
    }
    return prefix.concat(visible);
  }

  /** The pooled row window, including its bounded virtualization buffer. */
  getRenderedRowRange(): { first: number; lastExcl: number } {
    return { first: this.firstRenderedRow, lastExcl: this.renderedRowEndExclusive };
  }

  updateRange(force = false, checkColumnWindow = true): void {
    const startedAt = this.core.performanceMonitor.start();
    const updated = this.updateRangeInner(force, checkColumnWindow);
    if (this.core.isDisposed()) return;
    this.core.editingService.positionCellControls();
    if (!updated) return;
    const rows = Math.max(0, this.renderedRowEndExclusive - this.firstRenderedRow);
    if (this.rowPoolItems.length > Math.max(32, rows * 2)) {
      const size = rows + rows % 2 + 8;
      const active = new Map(this.rowPoolItems.filter(slot => slot.index >= 0).map(slot => [slot.index % size, slot]));
      const spare = this.rowPoolItems.filter(slot => slot.index < 0);
      // Remap existing active slots before changing the modulo, retaining editors and focus.
      this.rowPoolItems = Array.from({ length: size }, (_, index) => active.get(index) ?? spare.pop()!).concat(spare);
      this.discardPoolTail(size, true);
    }
    this.updateFillHandle();
    const columns = this.core.columnModel.getPaneColumns("left").length +
      this.activePaneColumns("center").length +
      this.core.columnModel.getPaneColumns("right").length;
    this.core.performanceMonitor.recordRender(startedAt, rows, columns);
  }

  private updateRangeInner(force: boolean, checkColumnWindow: boolean): boolean {
    const viewport = this.core.skeleton.bodyViewports.center;
    const offset = this.scrollCoordinates.read(viewport.scrollTop) - viewport.scrollTop;
    const offsetChanged = offset !== this.rowOffset;
    this.rowOffset = offset;
    const rowCount = this.core.rowModel.getDisplayedRowCount();
    const buffer = this.core.gridOptions.rowBuffer;
    const colWindowChanged = checkColumnWindow && this.updateCenterWindow(true);
    if (this.core.isDisposed()) return false;
    if (colWindowChanged) this.applyCellLayout(colWindowChanged === true ? undefined : colWindowChanged);

    if (rowCount === 0) {
      for (const slot of this.rowPoolItems) this.hideSlot(slot);
      this.firstRenderedRow = 0;
      this.renderedRowEndExclusive = 0;
      return true;
    }

    const { first, lastExcl } = this.calculateVisibleRange(viewport, rowCount, buffer);

    if (!force && !colWindowChanged && first === this.firstRenderedRow && lastExcl === this.renderedRowEndExclusive) {
      if (offsetChanged) this.positionVisibleRows();
      return offsetChanged;
    }
    this.hideOutsideRange(first, lastExcl);
    this.firstRenderedRow = first;
    this.renderedRowEndExclusive = lastExcl;
    this.renderVirtualRange(first, lastExcl, force, colWindowChanged);
    if (colWindowChanged) this.applyFocusClass();
    if (offsetChanged) this.positionVisibleRows();
    return true;
  }

  private calculateVisibleRange(
    viewport: HTMLElement,
    rowCount: number,
    buffer: number
  ): { first: number; lastExcl: number } {
    if (this.expandsWithRows) return { first: 0, lastExcl: rowCount };
    const logicalTop = this.scrollCoordinates.read(viewport.scrollTop);
    const firstVisible = this.rowAtOffset(logicalTop, rowCount);
    const viewBottom = logicalTop + viewport.clientHeight;
    const lastVisible = Math.min(rowCount, this.rowAtOffset(viewBottom, rowCount) + 1);
    return {
      first: clamp(firstVisible - buffer, 0, rowCount - 1),
      lastExcl: clamp(lastVisible + buffer, 1, rowCount)
    };
  }

  private hideOutsideRange(first: number, lastExcl: number): void {
    if (this.expandsWithRows && this.firstRenderedRow === 0 && lastExcl >= this.renderedRowEndExclusive) return;
    for (const slot of this.rowPoolItems) {
      if (slot.index !== -1 && (slot.index < first || slot.index >= lastExcl)) this.hideSlot(slot);
    }
  }

  private renderVirtualRange(first: number, lastExcl: number, force: boolean, columnsChanged: CenterWindowChange): void {
    const needed = lastExcl - first;
    // Data changes can grow the visible range without a container resize.
    if (needed > this.rowPoolItems.length) {
      this.growPool(needed + needed % 2);
      this.applyCellLayout();
    }
    for (let i = first; i < lastExcl; i++) {
      const node = this.core.rowModel.getDisplayedRow(i);
      const slot = this.rowPoolItems[i % this.rowPoolItems.length];
      if (!slot || !node) continue;
      if (!force && slot.index === i && slot.nodeId === node.id) {
        if (columnsChanged && slot.kind === "master") {
          if (columnsChanged === true) this.renderPaneCells(slot, node, "center");
          else if (columnsChanged.size) this.refreshPaneCells(slot, node, "center", columnsChanged, false);
        }
        continue;
      }
      this.assignSlot(slot, i, node);
    }
  }

  private hideSlot(slot: RowSlot): void {
    this.releaseSlotEditors(slot);
    if (this.expandsWithRows && slot.index >= 0) {
      for (const pane of PANES) {
        for (const cell of slot.cells[pane] ?? []) cleanupCellContent(this.core, cell);
      }
    }
    if (this.focusedCell?.rowIndex === slot.index) {
      this.core.skeleton.root.removeAttribute("aria-activedescendant");
    }
    slot.index = -1;
    slot.nodeId = "";
    slot.kind = "master";
    for (const pane of PANES) {
      const row = slot.rows[pane];
      if (row) {
        row.style.display = "none";
        delete row.dataset.id;
        delete row.dataset.index;
        applyRowAppearance(row, undefined);
        row.classList.remove("mach-row--drag-source");
      }
    }
    if (slot.detailRow) {
      this.cleanupDetail(slot.detailRow);
      slot.detailRow.style.display = "none";
    }
  }

  private assignSlot(slot: RowSlot, index: number, node: RowNode<any>): void {
    if (slot.index >= 0 && slot.index !== index) this.releaseSlotEditors(slot);
    slot.index = index;
    slot.nodeId = node.id;
    const top = this.rowTop(index);
    const y = top - this.rowOffset;
    const h = this.rowTop(index + 1) - top;

    if (node.isDetail) {
      this.assignDetailSlot(slot, node, index, y, h);
      return;
    }
    this.assignMasterSlot(slot, node, index, y, h);
  }

  private positionVisibleRows(): void {
    for (const slot of this.rowPoolItems) {
      if (slot.index < this.firstRenderedRow || slot.index >= this.renderedRowEndExclusive) continue;
      const transform = `translateY(${this.rowTop(slot.index) - this.rowOffset}px)`;
      for (const row of Object.values(slot.rows)) row.style.transform = transform;
      if (slot.detailRow) slot.detailRow.style.transform = transform;
    }
  }

  private assignDetailSlot(slot: RowSlot, node: RowNode<any>, index: number, y: number, h: number): void {
    slot.kind = "detail";
    for (const pane of PANES) {
      const row = slot.rows[pane];
      if (row) row.style.display = "none";
    }
    const detailRow = slot.detailRow;
    if (!detailRow) return;
    this.positionRow(detailRow, index, y, h);
    this.renderDetailContent(detailRow, node);
  }

  private assignMasterSlot(slot: RowSlot, node: RowNode<any>, index: number, y: number, h: number): void {
    slot.kind = "master";
    if (slot.detailRow) slot.detailRow.style.display = "none";
    const state = this.resolveMasterRowState(node);
    const appearance = resolveRowAppearance(this.core, node);
    for (const pane of PANES) {
      const row = slot.rows[pane];
      if (!row) continue;
      this.applyMasterRowState(row, node, index, y, h, state);
      applyRowAppearance(row, appearance);
      if (!this.renderPaneCells(slot, node, pane)) return;
    }
    if (this.focusedCell && this.focusedCell.rowIndex === index) {
      this.applyFocusClass();
    }
  }

  private resolveMasterRowState(node: RowNode<any>): MasterRowState {
    const isTreeRow = this.core.rowModel.isTree;
    const isGroupRow = node.isGroup === true;
    const hasTreeChildren = isTreeRow && this.core.rowModel.hasChildren(node.id);
    const expandable = isGroupRow || hasTreeChildren ||
      (this.core.gridOptions.masterDetail && this.core.rowModel.isRowExpandable(node));
    const expanded = isGroupRow
      ? this.core.rowModel.isGroupExpanded(node.id)
      : this.core.rowModel.isRowExpanded(node.id);
    let level: number | null = null;
    if (isGroupRow) level = (node.groupLevel ?? 0) + 1;
    else if (isTreeRow) level = this.core.rowModel.getTreeDepth(node) + 1;
    return { expanded, expandable, level };
  }

  private applyMasterRowState(
    row: HTMLElement,
    node: RowNode<any>,
    index: number,
    y: number,
    h: number,
    state: MasterRowState
  ): void {
    this.positionRow(row, index, y, h, node.id);
    this.applyRowSelectionState(row, node);
    const hovered = this.hoverIndex === index && !this.core.gridOptions.suppressRowHoverHighlight;
    row.classList.toggle("mach-row--hover", hovered);
    row.classList.toggle("mach-row--odd", index % 2 === 1);
    row.classList.toggle("mach-row--drag-source", this.rowDragController.isSource(node));
    this.applyExpandableRowState(row, state);
  }

  private positionRow(row: HTMLElement, index: number, y: number, height: number, id?: string): void {
    row.style.display = "";
    row.style.transform = `translateY(${y}px)`;
    // Earlier anchors must paint above later rows, including staggered spans.
    row.style.zIndex = String(-index);
    row.style.height = `${height}px`;
    row.dataset.index = String(index);
    if (id !== undefined) row.dataset.id = id;
    row.setAttribute("aria-rowindex", String(index + this.core.skeleton.getHeaderRowCount() + 1));
  }

  private applyRowSelectionState(row: HTMLElement, node: RowNode<any>): void {
    row.classList.toggle("mach-row--selected", node.selected);
    row.setAttribute("aria-selected", node.selected ? "true" : "false");
  }

  private applyExpandableRowState(row: HTMLElement, state: MasterRowState): void {
    if (state.expandable) row.setAttribute("aria-expanded", state.expanded ? "true" : "false");
    else row.removeAttribute("aria-expanded");
    if (state.level != null) row.setAttribute("aria-level", String(state.level));
    else row.removeAttribute("aria-level");
  }

  private renderPaneCells(slot: RowSlot, node: RowNode<any>, pane: PaneType, force?: boolean, columns?: ReadonlySet<string> | null): boolean {
    const cols = this.activePaneColumns(pane);
    const cells = slot.cells[pane];
    if (!cells) return true;
    const index = slot.index;
    const model = this.core.columnModel;
    const hasColSpan = pane === "center" && this.centerHasSpans;
    const leftCount = hasColSpan ? model.getPaneColumns("left").length : 0;
    let coveredUntil = 0;
    slot.rows[pane]?.classList.toggle("mach-row--editing", this.core.editingService.isRowEditing(index));

    for (let i = 0; i < cols.length; i++) {
      const col = cols[i];
      const cell = cells[i];
      if (!cell) continue;

      if (hasColSpan) {
        const start = model.getFlatIndex(col.id) - leftCount;
        const span = start < coveredUntil ? 0 : this.resolveColSpan(node, col, index, this.centerSource!.length - start);
        if (span > 0) coveredUntil = start + span;
        if (span === 0 || coveredUntil <= this.centerFirst) {
          if (!this.releaseHiddenSpanEditor(slot, node, col, cell, cols)) return false;
          continue;
        }
        this.applySpanWidth(cell, start, span);
      }

      if (cell.style.display === "none") cell.style.display = "";
      cell.removeAttribute("aria-hidden");
      if (!this.renderCell(cell, node, col, index, force, columns)) return false;
    }
    return true;
  }

  /** A cell stop synchronously refreshes its row; do not paint over that pass or a callback's new owner. */
  private releaseHiddenSpanEditor(slot: RowSlot, node: RowNode<any>, column: Column, cell: HTMLElement, columns: Column[]): boolean {
    const index = slot.index;
    const repainted = this.core.editingService.releaseCell(index, column.id, cell);
    if (repainted || this.core.isDisposed() || this.centerColumns !== columns ||
      slot.index !== index || this.core.rowModel.getDisplayedRow(index) !== node) return false;
    cleanupCellContent(this.core, cell);
    if (cell.firstChild) cell.replaceChildren();
    cell.setAttribute("aria-hidden", "true");
    cell.style.display = "none";
    return true;
  }

  private resolveColSpan(node: RowNode<any>, column: Column, rowIndex: number, remaining: number): number {
    const fn = column.colDef.colSpan;
    if (!fn) return 1;
    try {
      const span = fn(createCellValueParams(this.core, node, column, this.core.readCellValue(node, column), rowIndex));
      return clamp(Math.round(span) || 1, 1, remaining);
    } catch (error) {
      this.core.reportError(error, "colSpan", { colId: column.id, rowId: node.id });
      return 1;
    }
  }

  private applySpanWidth(cell: HTMLElement, start: number, span: number): void {
    if (span === 1 && !cell.hasAttribute("aria-colspan")) return;
    const offsets = this.core.columnModel.paneWidths.center;
    const width = `${offsets.offsetAt(start + span) - offsets.offsetAt(start)}px`;
    if (cell.style.width !== width) cell.style.width = width;
    if (span > 1) cell.setAttribute("aria-colspan", String(span));
    else cell.removeAttribute("aria-colspan");
  }

  private renderDetailContent(row: HTMLElement, node: RowNode<any>): void {
    this.cleanupDetail(row);
    const master = node.masterId != null ? this.core.rowModel.getNodeById(node.masterId) : node;
    const container = el("div", "mach-detail");
    row.appendChild(container);
    const renderer = this.core.gridOptions.detailRowRenderer;
    if (renderer) {
      const params = { data: node.data, node: master ?? node, api: this.core.api };
      let out: string | HTMLElement | { el: HTMLElement; destroy?: () => void } | null | undefined;
      try {
        out = renderer(params);
      } catch (err) {
        this.core.reportError(err, "detailRowRenderer", { rowId: node.id });
        out = null;
      }
      if (typeof out === "string") {
        container.textContent = out;
      } else if (out instanceof HTMLElement) {
        container.appendChild(out);
      } else if (out && typeof out === "object" && out.el instanceof HTMLElement) {
        container.appendChild(out.el);
        setRendererDestroyer(row, out.destroy);
      }
    }
  }

  private cleanupDetail(row: HTMLElement): void {
    const destroy = takeRendererDestroyer(row);
    if (destroy) {
      try {
        destroy();
      } catch (err) {
        this.core.reportError(err, "detailRowRenderer.destroy");
      }
    }
    row.textContent = "";
  }

  private renderCell(cell: HTMLElement, node: RowNode<any>, column: Column, rowIndex: number, force?: boolean, columns?: ReadonlySet<string> | null): boolean {
    if (this.core.editingService.renderEditor(rowIndex, node, column, cell)) return true;
    if (node.loading) {
      cleanupCellContent(this.core, cell);
      cell.className = "mach-cell mach-cell--loading";
      cell.setAttribute("aria-readonly", "true");
      cell.setAttribute("aria-busy", "true");
      const bar = el("span", "mach-cell-loading-bar");
      bar.style.width = `${34 + (column.id.length * 13 + node.rowIndex * 7) % 44}%`;
      cell.replaceChildren(bar);
      this.resetSpanStyle(cell);
    } else {
      if (force && columns?.has(column.id) !== false && !this.releaseCellRenderer(cell, node, column)) return false;
      cell.removeAttribute("aria-busy");
      const editable = this.core.editingService.isEditable(node, column);
      cell.setAttribute("aria-readonly", editable ? "false" : "true");
      cell.removeAttribute("aria-expanded");
      cell.removeAttribute("aria-level");
      const kind = this.cellRenderKind(node, column);
      if (kind !== "standard") {
        cleanupCellContent(this.core, cell);
        this.renderStructuralCell(kind, cell, node, column);
      } else if (!force && this.retainedLayoutFocus?.cell === cell && this.retainedLayoutFocus.rowId === node.id) {
        // Keep the active renderer when a geometry-only pass still owns the same pooled cell.
        this.applyCellSpanStyle(cell, node, column);
      } else {
        renderDataCell(this.core, cell, node, column);
        this.applyCellSpanStyle(cell, node, column);
        this.appendEditableIndicator(cell, node, column, editable);
      }
    }
    this.applyRangeClass(cell, rowIndex, column);
    return true;
  }

  private releaseCellRenderer(cell: HTMLElement, node: RowNode<any>, column: Column): boolean {
    const data = node.data;
    cleanupCellContent(this.core, cell);
    // A destroy callback may synchronously replace the grid, rows or pooled cell.
    return !this.core.isDisposed() && node.data === data && this.core.rowModel.getDisplayedRow(node.rowIndex) === node &&
      this.core.columnModel.getColumn(column.id) === column && this.getCellElement(node.rowIndex, column.id) === cell;
  }

  private cellRenderKind(node: RowNode<any>, column: Column): CellRenderKind {
    if (node.isGroup) return "group";
    if (column.isDetailToggle) return "detail";
    if (column.hasCheckbox) return "checkbox";
    if (column.colDef.rowDrag) return "drag";
    if (hasColumnType(column.colDef, "index")) return "index";
    if (this.core.rowModel.isTree && this.getTreeColumn()?.id === column.id) return "tree";
    return "standard";
  }

  private renderStructuralCell(
    kind: Exclude<CellRenderKind, "standard">,
    cell: HTMLElement,
    node: RowNode<any>,
    column: Column
  ): void {
    if (kind === "group") {
      this.renderGroupCell(cell, node, column);
    } else if (kind === "detail") {
      const expanded = this.core.rowModel.isRowExpanded(node.id);
      cell.replaceChildren(disclosureCaret(expanded));
      cell.classList.add("mach-cell--detail-toggle");
      this.resetSpanStyle(cell);
    } else if (kind === "checkbox") {
      this.renderSelectionCell(cell, node);
      this.resetSpanStyle(cell);
    } else if (kind === "drag") {
      this.renderDragHandle(cell, node);
      if (cell.className !== "mach-cell mach-cell--drag") cell.className = "mach-cell mach-cell--drag";
      this.resetSpanStyle(cell);
    } else if (kind === "index") {
      cell.textContent = String(this.core.rowModel.getRowSeq(node) + this.core.gridOptions.indexOffset);
      const className = `mach-cell mach-cell--index ${cellAlignmentClass(column)}`;
      if (cell.className !== className) cell.className = className;
      this.applyCellSpanStyle(cell, node, column);
    } else {
      this.renderTreeCell(cell, node, column);
    }
  }

  private appendEditableIndicator(cell: HTMLElement, node: RowNode<any>, column: Column, editable: boolean): void {
    if (
      this.core.gridOptions.editType !== "cell" ||
      this.core.gridOptions.editableIndicator === "none" ||
      !editable
    ) return;
    const button = el("button", `mach-cell-edit-trigger mach-cell-edit-trigger--${this.core.gridOptions.editableIndicator}`);
    button.type = "button";
    button.tabIndex = -1;
    button.title = "Edit cell";
    button.setAttribute("aria-label", "Edit cell");
    button.innerHTML = iconSvg(EDIT_ICON_PATH);
    button.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.setFocusedCell(node.rowIndex, column.id);
      this.core.editingService.start(node.rowIndex, column);
    });
    cell.appendChild(button);
  }

  private releaseSlotEditors(slot: RowSlot): void {
    if (slot.index < 0) return;
    for (const pane of PANES) {
      for (const cell of slot.cells[pane] ?? []) {
        this.core.editingService.releaseCell(slot.index, cell.dataset.colId ?? "", cell);
      }
    }
  }

  private treeColumnCache: Column | null | undefined;

  private getTreeColumn(): Column | null {
    if (this.treeColumnCache !== undefined) return this.treeColumnCache;
    this.treeColumnCache =
      this.core.columnModel.getOrderedVisible().find(
        (c) => !c.hasCheckbox && !c.isDetailToggle && !c.colDef.rowDrag && !hasColumnType(c.colDef, "index")
      ) ?? null;
    return this.treeColumnCache;
  }

  private renderTreeCell(cell: HTMLElement, node: RowNode<any>, column: Column): void {
    const expandable = this.core.rowModel.isRowExpandable(node);
    const depth = this.core.rowModel.getTreeDepth(node);
    const formatted = formatCellValueWith(this.core, node, column, this.core.readCellValue(node, column));
    const indent = el("span", "mach-tree-indent");
    indent.style.width = `${depth * 16}px`;
    const wrap = el("span", "mach-tree-cell");
    if (depth > 0) wrap.appendChild(indent);
    if (expandable) {
      const expanded = this.core.rowModel.isRowExpanded(node.id);
      cell.setAttribute("aria-expanded", expanded ? "true" : "false");
      cell.setAttribute("aria-level", String(depth + 1));
      const stateClass = node.treeLoading
        ? " mach-detail-toggle--loading"
        : node.treeLoadError
          ? " mach-detail-toggle--error"
          : "";
      const toggle = el("button", "mach-tree-toggle");
      toggle.type = "button";
      toggle.tabIndex = -1;
      toggle.setAttribute("aria-label", node.treeLoadError ? "Retry loading children" : expanded ? "Collapse row" : "Expand row");
      toggle.setAttribute("aria-expanded", String(expanded));
      if (node.treeLoadError) toggle.title = "Retry loading children";
      const icon = disclosureCaret(expanded, stateClass);
      icon.setAttribute("aria-hidden", "true");
      toggle.appendChild(icon);
      toggle.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
      });
      wrap.appendChild(toggle);
    } else {
      const spacer = el("span", "mach-tree-toggle-spacer");
      wrap.appendChild(spacer);
    }
    const text = el("span", "mach-tree-text");
    text.textContent = formatted;
    wrap.appendChild(text);
    cell.replaceChildren(wrap);
    if (formatted && !this.core.gridOptions.tooltipComponent) cell.title = formatted;
    else cell.removeAttribute("title");
    applyCellClasses(this.core, cell, node, column);
  }

  private resetSpanStyle(cell: HTMLElement): void {
    if (cell.style.height !== "") cell.style.height = "";
    if (cell.style.display === "none") cell.style.display = "";
    cell.removeAttribute("aria-rowspan");
  }

  private applyCellSpanStyle(cell: HTMLElement, node: RowNode<any>, column: Column): void {
    const spans = this.core.rowModel.getSpanInfo(column.id);
    if (!spans || node.isDetail) {
      this.resetSpanStyle(cell);
      return;
    }
    const idx = this.core.rowModel.getRowSeq(node) - 1;
    if (idx < 0 || idx >= spans.length) {
      this.resetSpanStyle(cell);
      return;
    }
    const value = spans[idx];
    if (value === -1) {
      cell.style.display = "none";
      cell.setAttribute("aria-hidden", "true");
      return;
    }
    if (cell.style.display === "none") cell.style.display = "";
    cell.removeAttribute("aria-hidden");
    if (value > 1) {
      const end = Math.min(idx + value, this.core.rowModel.getDisplayedRowCount());
      const height = this.rowTop(end) - this.rowTop(idx);
      cell.style.height = `${height > 0 ? height : value * this.core.gridOptions.rowHeight}px`;
      cell.setAttribute("aria-rowspan", String(value));
    } else {
      this.resetSpanStyle(cell);
    }
  }

  private renderGroupCell(cell: HTMLElement, node: RowNode<any>, column: Column): void {
    if (column.hasCheckbox) {
      this.renderSelectionCell(cell, node);
      return;
    }
    if (column.isDetailToggle) {
      this.clearGroupCell(cell);
      return;
    }
    const labelCol = this.core.columnModel.getGroupLabelColumn();
    if (labelCol && column.id === labelCol.id) {
      this.renderGroupLabel(cell, node);
      return;
    }
    if (this.renderGroupAggregate(cell, node, column)) return;
    this.clearGroupCell(cell);
  }

  private renderSelectionCell(cell: HTMLElement, node: RowNode<any>): void {
    const input = cell.querySelector<HTMLInputElement>(".mach-row-checkbox");
    if (input) {
      const selection = this.core.selectionService;
      const group = node.isGroup ? selection.getGroupSelectionState(node) : null;
      input.checked = group?.all ?? node.selected;
      input.indeterminate = group ? group.some && !group.all : selection.isIndeterminate(node.id);
      // A pooled checkbox can move between disabled leaves and group rows.
      input.disabled = !selection.isSelectable(node);
    }
    if (cell.className !== "mach-cell mach-cell--selection") cell.className = "mach-cell mach-cell--selection";
  }

  private renderGroupLabel(cell: HTMLElement, node: RowNode<any>): void {
    const expanded = this.core.rowModel.isGroupExpanded(node.id);
    const level = node.groupLevel ?? 0;
    cell.setAttribute("aria-expanded", expanded ? "true" : "false");
    cell.setAttribute("aria-level", String(level + 1));
    const wrap = el("span", "mach-group-label");
    wrap.style.paddingLeft = `${level * 16}px`;
    const toggle = disclosureCaret(expanded);
    const text = el("span", "mach-group-text");
    const groupColumn = this.core.columnModel.getRowGroupColumns()[level];
    const prefix = groupColumn?.colDef.headerName ? `${groupColumn.colDef.headerName}: ` : "";
    text.textContent = `${prefix}${node.groupKey ?? ""}`;
    const count = el("span", "mach-group-count");
    count.textContent = `(${node.leafNodes?.length ?? 0})`;
    wrap.append(toggle, text, count);
    cell.replaceChildren(wrap);
    if (cell.className !== "mach-cell mach-cell--group") cell.className = "mach-cell mach-cell--group";
  }

  private renderGroupAggregate(cell: HTMLElement, node: RowNode<any>, column: Column): boolean {
    if (!column.colDef.aggFunc || !node.aggValues) return false;
    if (!hasOwnOption(node.aggValues, column.id)) return false;
    const value = node.aggValues[column.id];
    cell.textContent = column.colDef.valueFormatter != null
      ? formatCellValueWith(this.core, node, column, value)
      : defaultFormat(value);
    const className = `mach-cell ${cellAlignmentClass(column)}`;
    if (cell.className !== className) cell.className = className;
    return true;
  }

  private clearGroupCell(cell: HTMLElement): void {
    cell.textContent = "";
    if (cell.className !== "mach-cell") cell.className = "mach-cell";
  }

  refreshRows(indexes: number[]): void {
    if (this.core.isDisposed()) return;
    const seen = new Set<number>();
    for (const index of indexes) {
      if (index < 0 || seen.has(index)) continue;
      seen.add(index);
      const slot = this.rowPoolItems[index % this.rowPoolItems.length];
      if (!slot || slot.index !== index) continue;
      const node = this.core.rowModel.getDisplayedRow(index);
      if (!node) continue;
      if (slot.kind === "detail") {
        if (slot.detailRow) this.renderDetailContent(slot.detailRow, node);
        continue;
      }
      for (const pane of PANES) {
        const row = slot.rows[pane];
        if (row) this.applyRowSelectionState(row, node);
        const cells = slot.cells[pane];
        if (!cells) continue;
        if (!this.renderPaneCells(slot, node, pane)) break;
      }
    }
    this.applyFocusClass();
    this.flushFlash();
  }

  refreshCells(params: RefreshCellsParams = {}): void {
    if (this.core.isDisposed()) return;
    const rowIds = params.rowIds == null ? null : new Set(params.rowIds);
    const rowIndexes = params.rowIndexes == null ? null : new Set(params.rowIndexes);
    const columns = params.columns == null ? null : new Set(params.columns);
    for (const slot of this.rowPoolItems) {
      const node = this.core.rowModel.getDisplayedRow(slot.index);
      if (!node || !this.matchesRefreshRow(slot, node, rowIds, rowIndexes)) continue;
      this.refreshSlotCells(slot, node, columns, params.force === true);
    }
    this.applyFocusClass();
    this.flushFlash();
  }

  private matchesRefreshRow(
    slot: RowSlot,
    node: RowNode<any>,
    rowIds: ReadonlySet<string> | null,
    rowIndexes: ReadonlySet<number> | null
  ): boolean {
    if (slot.index < 0) return false;
    if (rowIds == null && rowIndexes == null) return true;
    return rowIds?.has(node.id) === true || rowIndexes?.has(slot.index) === true;
  }

  private refreshSlotCells(
    slot: RowSlot,
    node: RowNode<any>,
    columns: ReadonlySet<string> | null,
    force: boolean
  ): void {
    if (slot.kind === "detail") {
      if (columns == null && slot.detailRow) this.renderDetailContent(slot.detailRow, node);
      return;
    }
    const refreshPane = columns == null || this.centerHasSpans;
    const appearance = resolveRowAppearance(this.core, node);
    for (const pane of PANES) {
      const row = slot.rows[pane];
      if (row) applyRowAppearance(row, appearance);
      if (refreshPane) {
        if (!this.renderPaneCells(slot, node, pane, force, columns)) return;
      }
      else if (!this.refreshPaneCells(slot, node, pane, columns, force)) return;
    }
  }

  private refreshPaneCells(
    slot: RowSlot,
    node: RowNode<any>,
    pane: PaneType,
    columns: ReadonlySet<string>,
    force: boolean
  ): boolean {
    const paneColumns = this.activePaneColumns(pane);
    const cells = slot.cells[pane];
    if (!cells) return true;
    for (let index = 0; index < paneColumns.length; index++) {
      const column = paneColumns[index];
      if (!columns.has(column.id)) continue;
      const cell = cells[index];
      if (!cell) continue;
      if (!this.renderCell(cell, node, column, slot.index, force)) return false;
    }
    return true;
  }

  prepareDataChange(): void {
    this.syncRangeProjection();
    if (this.focusedCell && this.focusedCell.rowIndex >= this.core.rowModel.getDisplayedRowCount()) {
      this.setFocusedCell(null, null);
    }
    this.invalidateRangeCache();
  }

  refreshOverlays(): void {
    const options = this.core.gridOptions;
    const overlay = options.loading ? "loading" : options.error != null ? "error"
      : this.core.rowModel.getDisplayedRowCount() === 0 && !options.suppressNoRowsOverlay ? "noRows" : null;
    showGridOverlay(this.core, overlay);
  }

  getCellElement(rowIndex: number, colId: string): HTMLElement | null {
    const column = this.core.columnModel.getColumn(colId);
    if (!column) return null;
    const pane = this.paneForColumn(column);
    const colIdx = this.activePaneColumns(pane).indexOf(column);
    if (colIdx < 0) return null;
    const slot = this.rowPoolItems[rowIndex % this.rowPoolItems.length];
    if (!slot || slot.index !== rowIndex || slot.kind !== "master") return null;
    return slot.cells[pane]?.[colIdx] ?? null;
  }

  private invalidateRangeCache(): void {
    this.rangeSelection.invalidate();
  }

  private syncRangeProjection(): void {
    if (!this.rangeSelection.syncProjection(this.core.rowModel.getDisplayRevision(), this.core.columnModel.getOrderedVisible())) return;
    // Positional focus cannot become the clipboard fallback for a discarded rectangle.
    this.rangeDragging = false;
    this.cancelFillDrag();
    this.setFocusedCell(null, null);
    this.clearRangeSelection();
  }

  normalizedRange(): NormalizedRange | null {
    this.syncRangeProjection();
    const rowCount = this.core.rowModel.getDisplayedRowCount();
    const colCount = this.core.columnModel.getOrderedVisible().length;
    return this.rangeSelection.normalize(rowCount, colCount);
  }

  getNormalizedRangeOrFocus(): NormalizedRange | null {
    const range = this.normalizedRange();
    if (range) return range;
    const focus = this.focusedCell;
    if (focus) {
      const ci = this.core.columnModel.getFlatIndex(focus.colId);
      if (ci >= 0) return { r1: focus.rowIndex, c1: ci, r2: focus.rowIndex, c2: ci };
    }
    return null;
  }

  getRangeSelection(): { row1: number; row2: number; colId1: string; colId2: string } | null {
    const range = this.normalizedRange();
    if (!range) return null;
    const flat = this.core.columnModel.getOrderedVisible();
    return {
      row1: range.r1,
      row2: range.r2,
      colId1: flat[range.c1]?.id ?? "",
      colId2: flat[range.c2]?.id ?? ""
    };
  }

  getPasteStart(): { row: number; colIdx: number } | null {
    this.syncRangeProjection();
    const anchor = this.rangeSelection.getAnchor();
    if (anchor) {
      return { row: anchor.row, colIdx: anchor.colIdx };
    }
    const focus = this.getNormalizedRangeOrFocus();
    return focus ? { row: focus.r1, colIdx: focus.c1 } : null;
  }

  clearRangeSelection(): void {
    const old = this.rangeSelection.hasAnchor();
    this.rangeSelection.clear();
    if (old) {
      this.refreshRangeClasses();
      this.updateFillHandle();
      this.core.emit("rangeSelectionChanged", { range: null });
    }
  }

  private refreshRangeClasses(): void {
    // Range gestures change adornments only. Replacing content on mousedown
    // destroys native double-click targets and unnecessarily remounts renderers.
    for (const slot of this.rowPoolItems) {
      if (slot.index < 0 || slot.kind !== "master") continue;
      for (const pane of PANES) {
        const columns = this.activePaneColumns(pane);
        slot.cells[pane]?.forEach((cell, index) => {
          const column = columns[index];
          if (column) this.applyRangeClass(cell, slot.index, column);
        });
      }
    }
  }

  startRange(row: number, colIdx: number, extend: boolean): void {
    this.syncRangeProjection();
    this.rangeSelection.start({ row, colIdx }, extend);
    this.refreshRangeClasses();
    this.updateFillHandle();
    this.core.emit("rangeSelectionChanged", { range: this.getRangeSelection() });
  }

  moveRangeEnd(row: number, colIdx: number): void {
    this.syncRangeProjection();
    if (!this.rangeSelection.hasAnchor()) {
      const focus = this.focusedCell;
      if (!focus) return;
      const col = this.core.columnModel.getFlatIndex(focus.colId);
      if (!this.rangeSelection.ensureAnchor({ row: focus.rowIndex, colIdx: col })) return;
    }
    const rowCount = this.core.rowModel.getDisplayedRowCount();
    const colCount = this.core.columnModel.getOrderedVisible().length;
    this.rangeSelection.setEnd({
      row: Math.max(0, Math.min(row, rowCount - 1)),
      colIdx: Math.max(0, Math.min(colIdx, colCount - 1))
    });
    this.refreshRangeClasses();
    this.updateFillHandle();
    const flat = this.core.columnModel.getOrderedVisible();
    const end = this.rangeSelection.getEnd();
    if (end && end.colIdx < flat.length) {
      this.setFocusedCell(end.row, flat[end.colIdx].id);
    }
    this.core.emit("rangeSelectionChanged", { range: this.getRangeSelection() });
  }

  private applyRangeClass(cell: HTMLElement, rowIndex: number, column: Column): void {
    const range = this.normalizedRange();
    if (!range) {
      if (cell.classList.contains("mach-cell--range")) {
        cell.classList.remove("mach-cell--range", "mach-cell--range-top", "mach-cell--range-bottom", "mach-cell--range-left", "mach-cell--range-right");
      }
      return;
    }
    const ci = this.core.columnModel.getFlatIndex(column.id);
    if (ci < 0) return;
    const inRange = rowIndex >= range.r1 && rowIndex <= range.r2 && ci >= range.c1 && ci <= range.c2;
    cell.classList.toggle("mach-cell--range", inRange);
    if (inRange) {
      cell.classList.toggle("mach-cell--range-top", rowIndex === range.r1);
      cell.classList.toggle("mach-cell--range-bottom", rowIndex === range.r2);
      cell.classList.toggle("mach-cell--range-left", ci === range.c1);
      cell.classList.toggle("mach-cell--range-right", ci === range.c2);
    } else {
      cell.classList.remove("mach-cell--range-top", "mach-cell--range-bottom", "mach-cell--range-left", "mach-cell--range-right");
    }
  }

  private fillHandleEl: HTMLElement | null = null;
  private fillDrag: {
    r1: number;
    r2: number;
    c1: number;
    c2: number;
    startX: number;
    startY: number;
    axis: "h" | "v" | null;
    active: boolean;
  } | null = null;
  private fillFromPointer = false;

  private ensureFillHandle(): HTMLElement {
    if (this.fillHandleEl) return this.fillHandleEl;
    const handle = el("div", "mach-fill-handle");
    handle.style.display = "none";
    handle.addEventListener("pointerdown", (e) => {
      this.fillFromPointer = true;
      this.onFillHandleDown(e);
    });
    handle.addEventListener("mousedown", (e) => {
      if (this.fillFromPointer) return;
      this.onFillHandleDown(e);
    });
    this.core.skeleton.rowContainers.center.appendChild(handle);
    this.fillHandleEl = handle;
    return handle;
  }

  private updateFillHandle(): void {
    const handle = this.ensureFillHandle();
    const range = this.normalizedRange();
    if (
      !this.core.gridOptions.enableRangeSelection ||
      !this.core.gridOptions.fillHandle ||
      !range
    ) {
      handle.style.display = "none";
      return;
    }
    const cm = this.core.columnModel;
    const leftCount = cm.getPaneColumns("left").length;
    const centerCols = cm.getPaneColumns("center");
    if (range.c2 < leftCount || range.c2 >= leftCount + centerCols.length) {
      handle.style.display = "none";
      return;
    }
    const local = range.c2 - leftCount;
    const x = cm.paneWidths.center.offsetAt(local + 1);
    const bottom = this.rowTop(Math.min(range.r2 + 1, this.core.rowModel.getDisplayedRowCount())) - this.rowOffset;
    const viewport = this.core.skeleton.bodyViewports.center;
    if (this.scrollCoordinates.compressed && (bottom < viewport.scrollTop || bottom > viewport.scrollTop + viewport.clientHeight)) {
      handle.style.display = "none";
      return;
    }
    handle.style.display = "";
    handle.style.left = `${this.scrollCoordinates.compressed
      ? Math.min(x - 4, parseFloat(this.core.skeleton.rowContainers.center.style.width) - 8)
      : x - 4}px`;
    handle.style.top = `${Math.min(bottom - 4, this.scrollCoordinates.height - 8)}px`;
  }

  private onFillHandleDown(e: MouseEvent): void {
    if (this.core.isDisposed() || e.button !== 0) return;
    const range = this.normalizedRange();
    if (!range) return;
    e.preventDefault();
    e.stopPropagation();
    this.fillDrag = {
      r1: range.r1,
      r2: range.r2,
      c1: range.c1,
      c2: range.c2,
      startX: e.clientX,
      startY: e.clientY,
      axis: null,
      active: false
    };
    this.bindFillEvents(true);
  }

  private fillTargetRow(e: MouseEvent): number {
    const container = this.core.skeleton.rowContainers.center;
    const rect = container.getBoundingClientRect();
    const y = e.clientY - rect.top + this.rowOffset;
    const rowCount = this.core.rowModel.getDisplayedRowCount();
    const row = this.rowAtOffset(y, rowCount);
    return Math.max(this.fillDrag!.r2, Math.min(row, rowCount - 1));
  }

  private fillTargetCol(e: MouseEvent): number {
    const container = this.core.skeleton.rowContainers.center;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const cm = this.core.columnModel;
    const leftCount = cm.getPaneColumns("left").length;
    const centerCols = cm.getPaneColumns("center");
    const offsets = cm.paneWidths.center;
    const local = offsets.indexAt(x);
    if (local < 0) return leftCount;
    const midpoint = offsets.offsetAt(local) + centerCols[local].currentWidth / 2;
    if (x < midpoint) return leftCount + local;
    if (local + 1 < centerCols.length) return leftCount + local + 1;
    return leftCount + centerCols.length - 1;
  }

  private bindFillEvents(active: boolean): void {
    const method = active ? "addEventListener" : "removeEventListener";
    for (const event of ["pointermove", "mousemove"]) window[method](event, this.onFillMove);
    for (const event of ["pointerup", "mouseup", "pointercancel"]) window[method](event, this.onFillUp);
  }

  private cancelFillDrag(): void {
    this.fillDrag = null;
    this.fillFromPointer = false;
    this.bindFillEvents(false);
    this.core.skeleton.root.classList.remove("mach-root--filling");
  }

  private onFillMove = (e: Event): void => {
    this.syncRangeProjection();
    const drag = this.fillDrag;
    if (!drag) return;
    const me = e as MouseEvent;
    if (typeof me.clientX !== "number") return;

    if (!drag.active) {
      const dx = Math.abs(me.clientX - drag.startX);
      const dy = Math.abs(me.clientY - drag.startY);
      if (dx < 4 && dy < 4) return;
      drag.active = true;
      drag.axis = dx >= dy ? "h" : "v";
      this.core.skeleton.root.classList.add("mach-root--filling");
    }

    const horizontal = drag.axis !== "v";
    this.setFillRangeEnd(horizontal, horizontal ? Math.max(drag.c2 + 1, this.fillTargetCol(me)) : this.fillTargetRow(me), true);
  };

  private setFillRangeEnd(horizontal: boolean, target: number, preview: boolean): void {
    const end = this.rangeSelection.getEnd();
    if (!end || target === (horizontal ? end.colIdx : end.row)) return;
    this.rangeSelection.setEnd(horizontal ? { row: end.row, colIdx: target } : { row: target, colIdx: end.colIdx });
    this.refreshRangeClasses();
    if (preview) {
      if (horizontal) this.updateFillHandle();
      this.core.emit("rangeSelectionChanged", { range: this.getRangeSelection() });
    }
  }

  private fillRange({ r1, r2, c1, c2 }: NormalizedRange, targetEnd: number, horizontal: boolean): void {
    const flat = this.core.columnModel.getOrderedVisible();
    const changes: InputChange[] = [];
    const sourceStart = horizontal ? c1 : r1;
    const sourceEnd = horizontal ? c2 : r2;
    const lineEnd = horizontal ? r2 : c2;
    for (let index = horizontal ? r1 : c1; index <= lineEnd; index++) {
      const row = horizontal ? this.core.rowModel.getDisplayedRow(index) : undefined;
      const column = horizontal ? undefined : flat[index];
      if (horizontal ? !isDataRow(row) : !isFillableColumn(column)) continue;
      this.fillLine(flat, sourceStart, sourceEnd, targetEnd, changes, row, column);
    }
    this.core.applyInputChanges(changes);
    this.core.emit("rangeSelectionChanged", { range: this.getRangeSelection() });
  }

  private fillLine(
    columns: readonly Column[],
    sourceStart: number,
    sourceEnd: number,
    targetEnd: number,
    changes: InputChange[],
    fixedRow?: RowNode<any>,
    fixedColumn?: Column
  ): void {
    // Horizontal fills keep the row fixed. Vertical fills keep the column fixed.
    const sources: any[] = [];
    for (let index = sourceStart; index <= sourceEnd; index++) {
      const node = fixedRow ?? this.core.rowModel.getDisplayedRow(index);
      const column = fixedColumn ?? columns[index];
      sources.push(node && column ? this.core.readCellValue(node, column) : undefined);
    }
    if (fixedColumn && sources.length === 1 && sources[0] === undefined) return;
    const pattern = createFillPattern(sources);
    for (let index = sourceEnd + 1; index <= targetEnd; index++) {
      const node = fixedRow ?? this.core.rowModel.getDisplayedRow(index);
      const column = fixedColumn ?? columns[index];
      if (!node || !isFillableColumn(column) || !this.core.editingService.isEditable(node, column)) continue;
      const value = fillPatternValue(pattern, index - sourceStart);
      const oldValue = this.core.readCellValue(node, column);
      changes.push({ node, column, oldValue, newValue: value });
    }
  }

  private onFillUp = (e: Event): void => {
    this.syncRangeProjection();
    const drag = this.fillDrag;
    if (!drag) return;
    const me = e as MouseEvent;

    if (!drag.active) {
      this.cancelFillDrag();
      return;
    }

    const horizontal = drag.axis === "h";
    const edge = horizontal ? drag.c2 : drag.r2;
    let target = edge;
    if (horizontal) target = Math.max(edge + 1, typeof me.clientX === "number" ? this.fillTargetCol(me) : edge + 1);
    else if (typeof me.clientY === "number") target = this.fillTargetRow(me);
    this.cancelFillDrag();
    if (target > edge) {
      this.fillRange(drag, target, horizontal);
      this.updateFillHandle();
    } else {
      this.setFillRangeEnd(horizontal, edge, false);
    }
  };

  setFocusedCell(rowIndex: number | null, colId: string | null): void {
    this.clearFocusClass();
    if (rowIndex == null || colId == null) {
      this.focusedCell = null;
      return;
    }
    this.focusedCell = { rowIndex, colId };
    this.applyFocusClass();
    this.ensureFocusedCellVisible();
  }

  private applyFocusClass(): void {
    if (!this.focusedCell) return;
    const cell = this.getCellElement(this.focusedCell.rowIndex, this.focusedCell.colId);
    if (cell && cell.style.display !== "none") {
      const colIndex = Math.max(0, this.core.columnModel.getFlatIndex(this.focusedCell.colId));
      cell.id = `mach-grid-${this.core.gridId}-r${this.focusedCell.rowIndex}-c${colIndex}`;
      cell.classList.add("mach-cell--focus");
      this.core.skeleton.root.setAttribute("aria-activedescendant", cell.id);
    } else {
      this.core.skeleton.root.removeAttribute("aria-activedescendant");
    }
  }

  private clearFocusClass(): void {
    if (this.focusedCell) {
      const cell = this.getCellElement(this.focusedCell.rowIndex, this.focusedCell.colId);
      if (cell) {
        cell.classList.remove("mach-cell--focus");
        cell.removeAttribute("id");
      }
    }
    this.core.skeleton.root.removeAttribute("aria-activedescendant");
  }

  private ensureFocusedCellVisible(): void {
    if (!this.focusedCell) return;
    this.scrollToIndex(this.focusedCell.rowIndex, "nearest");

    const model = this.core.columnModel;
    const column = model.getColumn(this.focusedCell.colId);
    if (column) model.scrollColumnIntoView(column);
  }

  scrollToIndex(rowIndex: number, position: "top" | "bottom" | "middle" | "nearest" = "top"): void {
    const viewport = this.core.skeleton.bodyViewports.center;
    const rowCount = this.core.rowModel.getDisplayedRowCount();
    if (rowCount === 0) return;
    const index = clamp(rowIndex, 0, rowCount - 1);
    const viewportHeight = viewport.clientHeight;
    const scrollTop = this.scrollCoordinates.read(viewport.scrollTop);
    const rowTop = this.rowTop(index);
    const rowBottom = this.rowTop(index + 1);

    let target = scrollTop;
    if (position === "top") {
      target = rowTop;
    } else if (position === "bottom") {
      target = rowBottom - viewportHeight;
    } else if (position === "middle") {
      target = rowTop - (viewportHeight - (rowBottom - rowTop)) / 2;
    } else {
      if (rowTop < scrollTop) target = rowTop;
      else if (rowBottom > scrollTop + viewportHeight) target = rowBottom - viewportHeight;
    }

    const maxScroll = Math.max(0, this.rowTop(rowCount) - viewportHeight);
    this.setLogicalScrollTop(clamp(target, 0, maxScroll));
    // Imperative navigation must release offscreen editors in this turn.
    // A queued native caret reveal can otherwise undo the scroll before RAF.
    this.syncScroll();
  }

  private setHoverIndex(index: number): void {
    if (this.hoverIndex === index) return;
    const prev = this.hoverIndex;
    this.hoverIndex = index;
    this.toggleHover(prev, false);
    this.toggleHover(index, true);
  }

  private toggleHover(index: number, hover: boolean): void {
    if (index < 0) return;
    const slot = this.rowPoolItems[index % this.rowPoolItems.length];
    if (!slot || slot.index !== index || slot.kind !== "master") return;
    for (const pane of PANES) {
      slot.rows[pane]?.classList.toggle("mach-row--hover", hover);
    }
  }

  focusGridRoot(): void {
    this.core.skeleton.root.focus({ preventScroll: true });
  }

  private resolveEventTarget(e: Event): { node: RowNode<any>; index: number; cellEl: HTMLElement | null } | null {
    const target = e.target as HTMLElement;
    const rowEl = target.closest<HTMLElement>(".mach-row");
    if (!rowEl) return null;
    const index = Number(rowEl.dataset.index);
    if (Number.isNaN(index)) return null;
    const node = this.core.rowModel.getDisplayedRow(index);
    if (!node) return null;
    const cellEl = target.closest<HTMLElement>(".mach-cell");
    return { node, index, cellEl };
  }

  private onBodyClick = (e: MouseEvent): void => {
    if (this.core.isDisposed()) return;
    const target = e.target as HTMLElement;
    const resolved = this.resolveEventTarget(e);
    if (!resolved) return;
    if (target.closest(".mach-cell-editor-shell, .mach-row-editor-shell, .mach-row-drag-handle")) return;
    if (e.detail > 1 && this.core.editingService.isCellEditing()) return;
    if (this.core.editingService.isCellEditing()) {
      const colId = resolved.cellEl?.dataset.colId ?? "";
      if (this.core.editingService.isEditing(resolved.index, colId)) return;
      const column = colId ? this.core.columnModel.getColumn(colId) : undefined;
      void this.core.editingService.stopForNavigation(resolved.node, column).then((stopped) => {
        if (!stopped || this.core.isDisposed()) return;
        this.handleBodyClick(e, target, { ...resolved, index: resolved.node.rowIndex });
        const currentColumn = colId ? this.core.columnModel.getColumn(colId) : undefined;
        if (currentColumn && !this.core.editingService.isCellEditing()) {
          this.core.editingService.start(resolved.node.rowIndex, currentColumn);
        }
      });
      return;
    }
    this.handleBodyClick(e, target, resolved);
  };

  private handleBodyClick(
    e: MouseEvent,
    target: HTMLElement,
    resolved: { node: RowNode<any>; index: number; cellEl: HTMLElement | null }
  ): void {
    const { node, index, cellEl } = resolved;
    if (this.handleGroupRowClick(target, node, cellEl)) return;
    if (this.handleTreeToggleClick(target, node, cellEl)) return;
    const colId = cellEl?.dataset.colId ?? "";
    const column = colId ? this.core.columnModel.getColumn(colId) : undefined;
    if (this.handleDetailToggleClick(node, column)) return;
    if (node.isDetail) return;
    if (this.handleSelectionCheckboxClick(target, node, index, e)) return;
    if (!cellEl || !column) return;
    this.focusGridRoot();
    if (!this.core.gridOptions.suppressCellFocus) this.setFocusedCell(index, colId);
    if (this.core.gridOptions.selectOnRowClick) this.core.selectionService.onRowClick(node, e, false);
    this.emitCellClick(e, node, index, column);
    this.maybeStartSingleClickEdit(node, index, column);
  }

  private handleGroupRowClick(target: HTMLElement, node: RowNode<any>, cell: HTMLElement | null): boolean {
    if (!node.isGroup) return false;
    this.focusGridRoot();
    if (target.closest(".mach-row-checkbox")) {
      const selected = this.core.selectionService.getGroupSelectionState(node).all;
      this.core.selectionService.setGroupSelected(node, !selected);
      return true;
    }
    const labelColumn = this.core.columnModel.getGroupLabelColumn();
    if (!labelColumn || !cell || cell.dataset.colId === labelColumn.id) {
      this.core.rowModel.toggleGroup(node.id);
    }
    return true;
  }

  private handleDetailToggleClick(node: RowNode<any>, column: Column | undefined): boolean {
    if (!column?.isDetailToggle || node.isDetail) return false;
    this.focusGridRoot();
    this.core.toggleDetail(node.id);
    return true;
  }

  private handleSelectionCheckboxClick(
    target: HTMLElement,
    node: RowNode<any>,
    index: number,
    event: MouseEvent
  ): boolean {
    const selectionCell = target.closest<HTMLElement>(".mach-cell--selection");
    if (!selectionCell) return false;
    this.focusGridRoot();
    if (!this.core.gridOptions.suppressCellFocus) {
      this.setFocusedCell(index, selectionCell.dataset.colId ?? "");
    }
    this.clearRangeSelection();
    this.core.selectionService.onRowClick(node, event, true);
    return true;
  }

  private cellInteractionData(event: MouseEvent, node: RowNode<any>, rowIndex: number, column: Column) {
    return {
      event,
      rowNode: node,
      rowIndex,
      column,
      colDef: column.colDef,
      value: this.core.readCellValue(node, column)
    };
  }

  private emitCellClick(event: MouseEvent, node: RowNode<any>, index: number, column: Column, double = false): void {
    const detail = this.cellInteractionData(event, node, index, column);
    if (double) {
      const cellEvent = this.core.emit("cellDoubleClicked", detail);
      column.colDef.onCellDoubleClick?.(cellEvent);
    } else {
      const cellEvent = this.core.emit("cellClicked", detail);
      column.colDef.onCellClick?.(cellEvent);
    }
    this.core.emit(double ? "rowDoubleClicked" : "rowClicked", { event, rowNode: node, rowIndex: index });
  }

  private maybeStartSingleClickEdit(node: RowNode<any>, index: number, column: Column): void {
    const singleClick = this.core.gridOptions.singleClickEdit || column.colDef.singleClickEdit === true;
    if (singleClick && this.core.editingService.isEditable(node, column)) {
      this.core.editingService.start(index, column);
    }
  }

  private handleTreeToggleClick(target: HTMLElement, node: RowNode<any>, cell: HTMLElement | null): boolean {
    if (!this.core.rowModel.isTree || !target.closest(".mach-tree-toggle")) return false;
    const treeColumn = this.getTreeColumn();
    if (!treeColumn || cell?.dataset.colId !== treeColumn.id || !this.core.rowModel.isRowExpandable(node)) return false;
    this.focusGridRoot();
    if (node.treeLoadError) void this.core.rowModel.loadTreeChildren(node.id, true).catch(() => undefined);
    else this.core.rowModel.toggleDetail(node.id);
    return true;
  }

  private onBodyDblClick = (e: MouseEvent): void => {
    if (this.core.isDisposed()) return;
    if ((e.target as HTMLElement).closest(".mach-cell-editor-shell, .mach-row-editor-shell")) return;
    const resolved = this.resolveCellEvent(e);
    if (!resolved) return;
    const { node, index, column } = resolved;
    this.emitCellClick(e, node, index, column, true);

    if (this.core.editingService.isEditable(node, column)) {
      this.core.editingService.start(index, column);
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.core.isDisposed()) return;
    const resolved = this.resolveCellEvent(e);
    if (!resolved) return;
    const { node, index, column } = resolved;
    this.core.emit("cellContextMenu", this.cellInteractionData(e, node, index, column));
    if (this.core.gridOptions.contextMenu) {
      const colId = column.id;
      e.preventDefault();
      if (this.core.gridOptions.enableRangeSelection && !this.normalizedRange()) {
        const colIdx = this.core.columnModel.getFlatIndex(colId);
        if (colIdx >= 0) this.startRange(index, colIdx, false);
      }
      this.core.contextMenuService.open(e.clientX, e.clientY, { rowIndex: index, colId });
    }
  };

  private resolveCellEvent(event: MouseEvent): { node: RowNode<any>; index: number; column: Column } | undefined {
    const resolved = this.resolveEventTarget(event);
    if (!resolved || resolved.node.isDetail || resolved.node.isGroup || !resolved.cellEl) return;
    const column = this.core.columnModel.getColumn(resolved.cellEl.dataset.colId ?? "");
    if (column) return { node: resolved.node, index: resolved.index, column };
  }

  private onMouseDown = (e: MouseEvent): void => {
    if (this.shouldIgnoreRangeMouseDown(e)) return;
    if (this.core.gridOptions.enableRangeSelection && e.button === 0) {
      const resolved = this.resolveEventTarget(e);
      if (
        resolved &&
        !resolved.node.isDetail &&
        !resolved.node.isGroup &&
        resolved.cellEl &&
        !resolved.cellEl.classList.contains("mach-cell--selection")
      ) {
        const colIdx = this.core.columnModel.getFlatIndex(resolved.cellEl.dataset.colId ?? "");
        if (colIdx >= 0) {
          this.startRange(resolved.index, colIdx, e.shiftKey);
          this.rangeDragging = true;
          if (!e.shiftKey && !this.core.gridOptions.suppressCellFocus) {
            this.setFocusedCell(resolved.index, resolved.cellEl.dataset.colId ?? "");
          }
        }
      }
    }
  };

  private shouldIgnoreRangeMouseDown(e: MouseEvent): boolean {
    return Boolean(
      (e.target as HTMLElement).closest(".mach-cell-editor-shell, .mach-row-editor-shell, .mach-tree-toggle, .mach-row-drag-handle") ||
      this.core.editingService.isCellEditing()
    );
  }

  private onWindowMouseUp = (): void => {
    this.rangeDragging = false;
  };

  private onMouseOver = (e: MouseEvent): void => {
    if (this.core.isDisposed()) return;
    const resolved = this.resolveEventTarget(e);
    if (this.rangeDragging) {
      if (resolved && !resolved.node.isDetail && !resolved.node.isGroup && resolved.cellEl) {
        const colIdx = this.core.columnModel.getFlatIndex(resolved.cellEl.dataset.colId ?? "");
        const end = this.rangeSelection.getEnd();
        if (colIdx >= 0 && end && (end.row !== resolved.index || end.colIdx !== colIdx)) {
          this.startRange(resolved.index, colIdx, true);
        }
      }
    }
    if (this.core.gridOptions.suppressRowHoverHighlight) return;
    if (!resolved || resolved.node.isDetail) return;
    this.setHoverIndex(resolved.index);
  };

  private onMouseLeave = (): void => {
    this.setHoverIndex(-1);
  };

  private onDragHandlePointerDown = (e: PointerEvent): void => {
    if (this.core.isDisposed() || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (!target.closest(".mach-row-drag-handle")) return;
    const resolved = this.resolveEventTarget(e);
    if (!resolved || resolved.node.isDetail || resolved.node.isGroup) return;

    this.rowDragController.start(e, resolved.node);
    e.preventDefault();
  };

  private renderDragHandle(cell: HTMLElement, node: RowNode<any>): void {
    const previous = cell.querySelector<HTMLButtonElement>("button.mach-row-drag-handle");
    // Layout keeps focus on the same business row; slot reuse must release it.
    const handle = previous?.value === node.id ? previous : el("button", "mach-row-drag-handle");
    handle.type = "button";
    handle.value = node.id;
    const decision = this.rowDragController.dragDecision(node);
    handle.disabled = decision !== true;
    const label = this.core.getLocaleText("rowDragHandle");
    handle.setAttribute("aria-label", label);
    handle.title = typeof decision === "string" ? decision
      : handle.disabled ? this.core.getLocaleText("rowDragUnavailable") : label;
    handle.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    if (handle !== previous) cell.replaceChildren(handle);
  }

  private onDragHandleKeyDown = (event: KeyboardEvent): void => {
    if (!(event.target as HTMLElement).closest(".mach-row-drag-handle")) return;
    const resolved = this.resolveEventTarget(event);
    if (resolved) this.rowDragController.moveWithKeyboard(event, resolved.node);
  };
}
