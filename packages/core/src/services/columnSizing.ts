import { normalizePositive } from "../lib/optionValues";
import type { GridCore } from "../core/gridCore";
import { columnLabel, type Column } from "./column";
import type { RefreshCellsParams } from "../types/api";
import { formatCellValueWith } from "../render/cellContent";
import { statusEntry } from "../lib/columnStatus";
import { el } from "../lib/dom";
import { isDataRow, type RowNode } from "../types/row";

const ROW_SAMPLE_LIMIT = 100;

/** @internal 每表实例缓存测量结果；只取已加载数据，绝不为测宽请求远程行或挂载 renderer。 */
export class ColumnSizing {
  private textMeasureContext?: CanvasRenderingContext2D | null;
  private measurementFont = "";
  private fontFaces: FontFace[] = [];
  private measuredPage = 0;
  private measuredDataRevision = -1;
  fontRevision = 0;
  needsContentMeasure = true;
  needsHeaderMeasure = true;

  constructor(private core: GridCore) {}

  updateContentWidths(scope?: RefreshCellsParams): boolean {
    if (this.syncFontMetrics()) {
      this.needsContentMeasure = this.needsHeaderMeasure = true;
      scope = undefined;
    }
    const contentInvalidated = this.needsContentMeasure;
    const keepPageWidths = contentInvalidated && this.isPageTransition();
    let rows: readonly RowNode[] | undefined;
    let sampleChanged: boolean | undefined;
    const columns = scope?.columns && new Set(scope.columns);
    let changed = false;
    for (const column of this.core.columnModel.getOrderedVisible()) {
      changed = this.updateHeaderWidth(column) || changed;
      if (!canMeasureContent(column, contentInvalidated, columns)) continue;
      // Fixed and unrelated columns never allocate or inspect a sample.
      rows ??= this.sampleRows();
      sampleChanged ??= contentInvalidated && sampleIntersects(rows, scope);
      if (!sampleChanged && column.contentWidth != null) continue;
      changed = this.updateColumnContentWidth(column, rows, keepPageWidths) || changed;
    }
    this.needsContentMeasure = this.needsHeaderMeasure = false;
    if (changed) this.core.columnModel.preserveWidths = false;
    return changed;
  }

  private updateColumnContentWidth(column: Column, rows: readonly RowNode[], keepPageWidths: boolean): boolean {
    const before = column.contentWidth;
    const width = this.measureColumnWidth(column, rows);
    // A longer value can widen a column on a page change. Returning to a
    // shorter page keeps it readable without oscillating between page sizes.
    column.contentWidth = keepPageWidths ? Math.max(width, before ?? 0) : width;
    return column.contentWidth !== before;
  }

  /** Header tools can change independently of body formatters. */
  private updateHeaderWidth(column: Column): boolean {
    if (!this.needsHeaderMeasure && column.minWidth != null) return false;
    const minWidth = this.headerWidth(column);
    const changed = minWidth !== column.minWidth;
    column.minWidth = minWidth;
    return changed;
  }

  /** Loaded glyphs can change while the CSS font-family string stays identical. */
  private syncFontMetrics(): boolean {
    const faces = Array.from(document.fonts ?? []).filter(face => face.status === "loaded");
    const facesChanged = faces.length !== this.fontFaces.length || faces.some((face, index) => face !== this.fontFaces[index]);
    if (facesChanged) {
      this.fontFaces = faces;
      this.fontRevision++;
    }
    const style = getComputedStyle(this.core.skeleton.root);
    const font = `${style.getPropertyValue("--mach-header-font-weight") || 650} ${style.fontSize} ${style.fontFamily}`;
    const changed = font !== this.measurementFont || facesChanged;
    this.measurementFont = font;
    return changed;
  }

  sampleRows(): readonly RowNode[] {
    const model = this.core.rowModel;
    const loaded = model.getAllNodes();
    if (loaded.length <= ROW_SAMPLE_LIMIT) return loaded.slice();

    // Prefer accepted data the user is looking at; fill the remaining budget
    // from the whole loaded model. Scrolling alone never runs this sampler.
    const visible = model.paginationActive ? evenlySample(model.getDisplayedRows(), ROW_SAMPLE_LIMIT).filter(isDataRow)
      : model.isBlockDatasource ? this.blockWindowSample() : [];
    if (visible.length === ROW_SAMPLE_LIMIT) return visible;
    const fallback = evenlySample(loaded, ROW_SAMPLE_LIMIT - visible.length);
    return visible.length ? [...new Set(visible.concat(fallback))] : fallback;
  }

  private isPageTransition(): boolean {
    const model = this.core.rowModel;
    const page = model.paginationActive && this.core.gridOptions.paginationMode === "client" ? model.getCurrentPage() : 0;
    const revision = model.getDataRevision();
    const changed = page > 0 && this.measuredPage > 0 && page !== this.measuredPage &&
      revision === this.measuredDataRevision && !this.needsHeaderMeasure;
    this.measuredPage = page;
    this.measuredDataRevision = revision;
    return changed;
  }

  private blockWindowSample(): RowNode[] {
    const { first, lastExcl } = this.core.bodyRenderer.getRenderedRowRange();
    const rows: RowNode[] = [];
    for (let index = first; index < Math.min(lastExcl, first + ROW_SAMPLE_LIMIT); index++) {
      const node = this.core.rowModel.getLoadedBlockRow(index);
      if (node) rows.push(node);
    }
    return rows;
  }

  textWidth(value: string, font?: string): number {
    if (this.textMeasureContext === undefined) this.textMeasureContext = el("canvas").getContext("2d");
    if (!this.textMeasureContext) return font ? Infinity : value.replace(/[^\x00-\xff]/g, "mm").length * 7;
    this.textMeasureContext.font = font ?? this.measurementFont;
    return this.textMeasureContext.measureText(value).width;
  }

  private headerWidth(column: Column): number {
    const def = column.colDef;
    const label = columnLabel(column);
    return Math.ceil(Math.max(def.minWidth ?? 0,
      this.textWidth(label) + label.length * 0.15 + 28 +
      (column.sortable ? 20 : 0) + (column.filterable ? 28 : 0) +
      (this.core.gridOptions.columnMenu && !column.hasCheckbox && !def.suppressColumnMenu ? 22 : 0)));
  }

  measureColumnWidth(column: Column, rows = this.sampleRows()): number {
    const limit = normalizePositive(column.colDef.maxWidth) ?? 360;
    const padding = column.colDef.status ? 44 : 28;
    let width = 28;
    for (const node of rows) {
      const value = this.core.readCellValue(node, column);
      const label = statusEntry(value, column.colDef.status)?.label ??
        formatCellValueWith(this.core, node, column, value);
      width = Math.max(width, this.textWidth(label.slice(0, 128)) + padding);
      if (width >= limit) break;
    }
    return Math.ceil(Math.min(limit, width));
  }
}

function evenlySample<T>(rows: readonly T[], count: number): T[] {
  const size = Math.min(rows.length, count);
  return Array.from({ length: size }, (_, index) =>
    rows[Math.floor(index * (rows.length - 1) / Math.max(size - 1, 1))]);
}

function canMeasureContent(column: Column, invalidated: boolean, columns?: ReadonlySet<string>): boolean {
  const { width, autoWidth } = column.colDef;
  return column.manualWidth == null && width == null && autoWidth !== false && !column.hasCheckbox && !column.isDetailToggle &&
    (column.contentWidth == null || (invalidated && columns?.has(column.id) !== false));
}

function sampleIntersects(rows: readonly RowNode[], scope?: RefreshCellsParams): boolean {
  if (!scope?.rowIds && !scope?.rowIndexes) return true;
  const ids = new Set(scope.rowIds);
  const indexes = new Set(scope.rowIndexes);
  return rows.some(node => ids.has(node.id) || indexes.has(node.rowIndex));
}
