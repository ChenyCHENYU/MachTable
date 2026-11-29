import { normalizePositive } from "../lib/optionValues";
import type { ColDef, FilterType, PinnedDirection } from "../types/colDef";
import type { ColumnGroup } from "./columnGroup";

/** Keep the visible label, editor label, measuring and exports on the same fallback. */
export function columnLabel(column: Column): string {
  const { headerName, field } = column.colDef;
  return headerName ?? field ?? column.id;
}

export class Column<TData = any> {
  readonly id: string;
  readonly colDef: ColDef<TData>;
  hide: boolean;
  pinned: PinnedDirection | null;
  manualWidth: number | null = null;
  contentWidth: number | null = null;
  /** 布局统一保护完整表头；原始列定义保持只读。 */
  minWidth?: number;
  flex: number | null = null;
  currentWidth = 0;
  parentGroup: ColumnGroup<TData> | null = null;
  level = 0;
  isDetailToggle = false;
  /** Generated UI column excluded from the business export schema. */
  declare isAutoRowNumber?: true;

  constructor(id: string, colDef: ColDef<TData>) {
    this.id = id;
    this.colDef = colDef;
    this.hide = colDef.hide ?? false;
    const p = colDef.pinned;
    this.pinned = p === true ? "left" : p === false || p == null ? null : p;
    this.resetWidth();
  }

  get sortable(): boolean {
    return this.colDef.sortable !== false;
  }

  get resizable(): boolean {
    return this.colDef.resizable !== false;
  }

  get movable(): boolean {
    return this.colDef.movable !== false;
  }

  get filterable(): boolean {
    return this.colDef.filter != null && this.colDef.filter !== false;
  }

  get filterType(): FilterType {
    const f = this.colDef.filter;
    return f === true ? "text" : (f as FilterType) ?? "text";
  }

  get hasCheckbox(): boolean {
    return this.colDef.checkboxSelection === true;
  }

  resetWidth(): void {
    this.manualWidth = null;
    this.contentWidth = null;
    this.flex = normalizePositive(this.colDef.flex) ?? null;
  }
}

/** Columns owned by the caller keep their existing IO and presentation behavior. */
export function isValueColumn(column: Column): boolean {
  return !column.hasCheckbox && !column.isDetailToggle && !column.isAutoRowNumber;
}

/** Plain fields have row-local heights; value callbacks may depend on the wider grid context. */
export function hasContextualAutoHeight(column: Column): boolean {
  return column.colDef.autoHeight === true && !!(column.colDef.valueGetter || column.colDef.valueFormatter);
}
