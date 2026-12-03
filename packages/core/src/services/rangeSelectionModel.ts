import { clamp } from "../lib/dom";

export interface GridPoint {
  row: number;
  colIdx: number;
}

export interface NormalizedRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** Pure state model for range selection; DOM painting stays in BodyRenderer. */
/** @internal The selection facade exposes plain cell ranges rather than this model. */
export class RangeSelectionModel {
  private rangeAnchorCell: GridPoint | null = null;
  private rangeEndCell: GridPoint | null = null;
  private rangeValueCache: NormalizedRange | null | false = false;
  private cacheRowCount = -1;
  private cacheColCount = -1;
  private projectionColumns: readonly { id: string }[] | null = null;
  private projectionRowRevision = -1;

  /** Compare identities only when a projection changes, never on ordinary scrolling. */
  syncProjection(rowRevision: number, columns: readonly { id: string }[]): boolean {
    const previousColumns = this.projectionColumns;
    const previousRevision = this.projectionRowRevision;
    this.projectionColumns = columns;
    this.projectionRowRevision = rowRevision;
    if (!this.hasAnchor() || previousColumns == null) return false;
    return rowRevision !== previousRevision || previousColumns !== columns && (
      previousColumns.length !== columns.length || previousColumns.some((column, index) => column.id !== columns[index].id)
    );
  }

  getAnchor(): GridPoint | null {
    return this.rangeAnchorCell;
  }

  getEnd(): GridPoint | null {
    return this.rangeEndCell;
  }

  hasAnchor(): boolean {
    return this.rangeAnchorCell != null;
  }

  start(point: GridPoint, extend: boolean): void {
    if (!extend || !this.rangeAnchorCell) this.rangeAnchorCell = { ...point };
    this.rangeEndCell = { ...point };
    this.invalidate();
  }

  ensureAnchor(point: GridPoint): boolean {
    if (this.rangeAnchorCell) return true;
    if (point.colIdx < 0) return false;
    this.rangeAnchorCell = { ...point };
    this.invalidate();
    return true;
  }

  setEnd(point: GridPoint): void {
    this.rangeEndCell = { ...point };
    this.invalidate();
  }

  clear(): void {
    this.rangeAnchorCell = null;
    this.rangeEndCell = null;
    this.invalidate();
  }

  invalidate(): void {
    this.rangeValueCache = false;
    this.cacheRowCount = -1;
    this.cacheColCount = -1;
  }

  normalize(rowCount: number, colCount: number): NormalizedRange | null {
    if (
      this.rangeValueCache !== false &&
      this.cacheRowCount === rowCount &&
      this.cacheColCount === colCount
    ) return this.rangeValueCache;
    this.cacheRowCount = rowCount;
    this.cacheColCount = colCount;
    if (!this.rangeAnchorCell || !this.rangeEndCell || rowCount <= 0 || colCount <= 0) {
      this.rangeValueCache = null;
      return null;
    }
    const anchor = this.rangeAnchorCell;
    const end = this.rangeEndCell;
    const firstRow = clamp(anchor.row, 0, rowCount - 1), lastRow = clamp(end.row, 0, rowCount - 1);
    const firstCol = clamp(anchor.colIdx, 0, colCount - 1), lastCol = clamp(end.colIdx, 0, colCount - 1);
    return this.rangeValueCache = {
      r1: Math.min(firstRow, lastRow), r2: Math.max(firstRow, lastRow),
      c1: Math.min(firstCol, lastCol), c2: Math.max(firstCol, lastCol)
    };
  }
}
