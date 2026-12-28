import { normalizePositive } from "../lib/optionValues";
import type { GridCore } from "../core/gridCore";
import { Column, isValueColumn } from "./column";
import { collectLeafColumns, ColumnGroup } from "./columnGroup";
import { ColumnViewportIndex } from "./columnViewportIndex";
import type {
  ColDef,
  ColDefOrGroup,
  ColumnState,
  SortModel,
  SortModelItem,
  SortDirection,
  PinnedDirection
} from "../types/colDef";
import { isColDefGroup } from "../types/colDef";
import { hasColumnType, mergeColDef } from "../core/resolveOptions";
import { computeColumnWidths, fitColumnWidths, clampWidth, DEFAULT_COLUMN_WIDTH, type WidthInput } from "../lib/layout";
import { indexColumn } from "../lib/presetColumns";

export type PaneType = "left" | "center" | "right";

export const DETAIL_TOGGLE_COL_ID = "__rg_detail_toggle__";
type ColumnModelContext = Pick<GridCore<any>, "gridOptions" | "skeleton">;
type ColumnTree = (ColumnGroup<any> | Column<any>)[];

function isPositiveFiniteNumber(value: unknown): value is number {
  return normalizePositive(value) !== undefined;
}

function definitionPin(pinned: ColDef["pinned"]): PinnedDirection | null {
  return pinned === true ? "left" : pinned || null;
}

function allocateColumnId(usedIds: Set<string>, id: string): string {
  let next = id;
  for (let suffix = 2; usedIds.has(next); suffix++) next = `${id}_${suffix}`;
  usedIds.add(next);
  return next;
}

function carryColumnViewState(column: Column, previous: Column): void {
  const before = previous.colDef;
  const after = column.colDef;
  column.manualWidth = previous.manualWidth;
  // An automatic measurement must not mask a newly declared width.
  if (before.width === after.width &&
    (before.autoWidth === after.autoWidth || before.width != null || before.autoWidth === false)) {
    column.contentWidth = previous.contentWidth;
  }
  if (previous.manualWidth != null || previous.flex !== (normalizePositive(before.flex) ?? null)) column.flex = previous.flex;
  if (previous.hide !== (before.hide ?? false)) column.hide = previous.hide;
  if (previous.pinned !== definitionPin(before.pinned)) column.pinned = previous.pinned;
}

/** @internal Column objects remain public; the collection/model service does not. */
export class ColumnModel {
  private leafColumns: Column[] = [];
  private columnById = new Map<string, Column>();
  private rootChildren: ColumnTree = [];
  private columnsByPane: Record<PaneType, Column[]> = { left: [], center: [], right: [] };
  private visibleOrder: readonly Column[] = [];
  readonly paneWidths = {
    left: new ColumnViewportIndex(), center: new ColumnViewportIndex(), right: new ColumnViewportIndex()
  };
  private activeSorts: SortModelItem[] = [];
  private sourceDefinitions: ColDefOrGroup<any>[] = [];
  private preferredOrders = new Map<string, string[]>();
  private headerDepth = 1;
  private flatIndexById = new Map<string, number>();
  viewportWidth = 0;
  /** Manual resizing preserves neighbouring widths until an automatic layout input changes. */
  preserveWidths = false;

  constructor(private core: ColumnModelContext) {}

  setColumnDefs(colDefs: ColDefOrGroup<any>[] | null | undefined): boolean {
    this.sourceDefinitions = colDefs ? [...colDefs] : [];
    const prev = new Map(this.leafColumns.map((c) => [c.id, c]));
    const defaults = this.core.gridOptions.defaultColDef;
    const detailToggle = this.core.gridOptions.masterDetail && this.core.gridOptions.detailToggleColumn;
    const usedIds = new Set(detailToggle ? [DETAIL_TOGGLE_COL_ID] : []);
    let numberRows = this.core.gridOptions.rowNumber;

    const build = (list: ColDefOrGroup<any>[], parent: ColumnGroup<any> | null, level: number): (ColumnGroup<any> | Column<any>)[] =>
      list.map((def, i) => {
        if (isColDefGroup(def)) {
          const groupId = def.groupId ?? def.headerName ?? `group_${i}_${level}`;
          const group = new ColumnGroup(groupId, def);
          group.parent = parent;
          group.children = build(def.children, group, level + 1);
          return group;
        }
        const colDef = def as ColDef<any>;
        const uniqueId = allocateColumnId(usedIds, colDef.colId ?? colDef.field ?? `col_${i}`);
        const column = new Column(uniqueId, mergeColDef(colDef, defaults, this.core.gridOptions.columnTypes));
        numberRows &&= !hasColumnType(column.colDef, "index");
        column.parentGroup = parent;
        column.level = level;
        const p = prev.get(uniqueId);
        if (p && !p.isAutoRowNumber) carryColumnViewState(column, p);
        return column;
      });

    this.rootChildren = build(this.sourceDefinitions, null, 0);
    if (numberRows && usedIds.size > Number(detailToggle)) {
      this.addDefaultRowNumber(allocateColumnId(usedIds, "idx"), prev);
    }

    if (detailToggle) {
      const toggleCol = new Column(DETAIL_TOGGLE_COL_ID, {
        colId: DETAIL_TOGGLE_COL_ID,
        headerName: "",
        width: 38,
        pinned: "left",
        sortable: false,
        resizable: false,
        movable: false,
        filter: false
      });
      toggleCol.isDetailToggle = true;
      this.rootChildren.unshift(toggleCol);
    }

    if (this.preferredOrders.size) this.reconcileColumnOrder();
    this.leafColumns = collectLeafColumns(this.rootChildren);
    this.columnById = new Map(this.leafColumns.map(column => [column.id, column]));
    this.headerDepth = this.leafColumns.reduce((max, c) => Math.max(max, c.level + 1), 1);

    const previousSortCount = this.activeSorts.length;
    this.activeSorts = this.activeSorts.filter((s) => this.columnById.has(s.colId));
    const sortChanged = this.activeSorts.length !== previousSortCount;
    if (this.activeSorts.length === 0) {
      const initial: SortModelItem[] = [];
      for (const c of this.leafColumns) {
        // Initial values belong to new columns; an empty existing sort is a user preference.
        if (c.colDef.initialSort && !prev.has(c.id)) initial.push({ colId: c.id, direction: c.colDef.initialSort });
      }
      this.activeSorts = initial;
    }

    this.regroup();
    return sortChanged;
  }

  private addDefaultRowNumber(colId: string, previous: ReadonlyMap<string, Column>): void {
    const column = new Column(colId, indexColumn({ colId, headerName: "序号" }));
    column.isAutoRowNumber = true;
    const prior = previous.get(colId);
    if (prior?.isAutoRowNumber) column.hide = prior.hide;

    // Keep the default number after leading selection and drag handles.
    const insertion = this.rootChildren.findIndex(child =>
      !(child instanceof Column && (child.hasCheckbox || child.colDef.rowDrag))
    );
    this.rootChildren.splice(insertion === -1 ? this.rootChildren.length : insertion, 0, column);
  }

  private regroup(): void {
    this.preserveWidths = false;
    const panes: Record<PaneType, Column[]> = { left: [], center: [], right: [] };
    for (const column of this.leafColumns) {
      if (column.hide) continue;
      const pin = column.pinned;
      if (pin === null) panes.center.push(column);
      else if (pin === "left" || pin === "right") panes[pin].push(column);
    }
    this.columnsByPane = panes;
    this.visibleOrder = [...panes.left, ...panes.center, ...panes.right];
    this.flatIndexById.clear();
    this.visibleOrder.forEach((c, i) => this.flatIndexById.set(c.id, i));
    this.updatePaneWidths();
  }

  getFlatIndex(colId: string): number {
    return this.flatIndexById.get(colId) ?? -1;
  }

  getColumns(): Column[] {
    return this.leafColumns;
  }

  getColumnDefs(): ColDefOrGroup<any>[] {
    return this.sourceDefinitions;
  }

  getHeaderDepth(): number {
    return this.headerDepth;
  }

  getColumn(colId: string): Column | undefined {
    return this.columnById.get(colId);
  }

  getPaneColumns(pane: PaneType): Column[] {
    return this.columnsByPane[pane];
  }

  getCenterWindow(): { first: number; lastExcl: number } {
    const lastExcl = this.columnsByPane.center.length;
    if (lastExcl <= 20) return { first: 0, lastExcl };
    const viewport = this.core.skeleton.bodyViewports.center;
    return this.paneWidths.center.visibleRange(viewport.scrollLeft, viewport.clientWidth);
  }

  getPaneOffset(pane: PaneType): number {
    if (pane === "left") return 0;
    return this.columnsByPane.left.length + (pane === "right" ? this.columnsByPane.center.length : 0);
  }

  scrollColumnIntoView(column: Column): void {
    if (column.pinned || column.hide) return;
    this.paneWidths.center.scrollColumnIntoView(
      this.core.skeleton.bodyViewports.center, this.getFlatIndex(column.id) - this.columnsByPane.left.length
    );
  }

  getOrderedVisible(): readonly Column[] {
    return this.visibleOrder;
  }

  getRowGroupColumns(): Column[] {
    return this.getOrderedVisible().filter((c) => c.colDef.rowGroup === true);
  }

  getAggColumns(): Column[] {
    return this.getOrderedVisible().filter((c) => c.colDef.aggFunc != null && c.colDef.rowGroup !== true);
  }

  getGroupLabelColumn(): Column | undefined {
    const ordered = this.getOrderedVisible();
    return this.columnsByPane.center.find(isValueColumn) ?? ordered.find(isValueColumn) ?? ordered[0];
  }

  paneOf(column: Column): PaneType {
    return column.pinned === "left" ? "left" : column.pinned === "right" ? "right" : "center";
  }

  computeLayout(viewportWidth: number): boolean {
    const containerWidth = this.core.skeleton.bodyEl.clientWidth;
    const preserve = this.preserveWidths && containerWidth === this.viewportWidth;
    this.viewportWidth = containerWidth;

    let available = viewportWidth;
    const scalable: Column[] = [];
    const inputs: WidthInput[] = [];
    for (const column of this.getOrderedVisible()) {
      const input = this.widthInputOf(column);
      if (preserve || column.pinned != null || column.colDef.suppressSizeToFit || column.manualWidth != null) {
        column.currentWidth = clampWidth(preserve ? column.manualWidth ?? column.currentWidth : input.width ?? DEFAULT_COLUMN_WIDTH, input);
        available -= column.currentWidth;
      } else {
        scalable.push(column);
        inputs.push(input);
      }
    }
    // 默认只扩张内容基准；明确的 flex 权重继续由使用方控制。
    if (this.core.gridOptions.columnLayout === "auto" && !inputs.some(input => input.flex)) {
      scalable.forEach((column, index) => {
        if (column.colDef.autoWidth !== false && (column.colDef.width == null || column.contentWidth != null)) {
          const input = inputs[index];
          input.flex = clampWidth(input.width ?? DEFAULT_COLUMN_WIDTH, input);
        }
      });
    }
    const widths = this.core.gridOptions.columnLayout === "fit"
      ? fitColumnWidths(inputs, Math.max(0, available))
      : computeColumnWidths(inputs, Math.max(0, available));
    scalable.forEach((column, index) => {
      column.currentWidth = widths[index];
    });
    return this.updatePaneWidths();
  }

  /** Commit one set of offsets for header, body, and pinned rows to share. */
  private updatePaneWidths(): boolean {
    let changed = false;
    for (const pane of ["left", "center", "right"] as const) {
      changed = this.paneWidths[pane].update(this.columnsByPane[pane]) || changed;
    }
    return changed;
  }

  /** Fit can use the layout's current widths while retaining the same bounds. */
  widthInputOf(c: Column, width = c.manualWidth ?? c.contentWidth ?? c.colDef.width): WidthInput {
    return {
      width,
      minWidth: c.minWidth ?? c.colDef.minWidth,
      maxWidth: c.colDef.maxWidth,
      flex: c.manualWidth == null ? c.flex ?? undefined : undefined
    };
  }

  setColumnWidth(column: Column, width: number | undefined): boolean {
    if (!isPositiveFiniteNumber(width)) return false;
    this.preserveWidths = true;
    column.manualWidth = clampWidth(width, this.widthInputOf(column));
    column.flex = null;
    return true;
  }

  setContentWidth(column: Column, width: number): boolean {
    if (!isPositiveFiniteNumber(width)) return false;
    this.preserveWidths = false;
    column.resetWidth();
    column.contentWidth = clampWidth(width, this.widthInputOf(column));
    return true;
  }

  setColumnVisibility(colId: string, visible: boolean): boolean {
    const column = this.getColumn(colId);
    if (!column || column.hide === !visible) return false;
    column.hide = !visible;
    this.regroup();
    return true;
  }

  // Project pane positions to visible siblings once per drag, key command or workbench refresh.
  indexMoves() {
    type Position = { index: number; last: boolean };
    const moves = new Map<Column, Position>();
    for (const pane of Object.values(this.columnsByPane)) {
      const last = new Map<Column["parentGroup"], Position>();
      for (const column of pane) {
        const previous = last.get(column.parentGroup);
        if (previous) previous.last = false;
        const current = { index: previous ? previous.index + 1 : 0, last: true };
        moves.set(column, current);
        last.set(column.parentGroup, current);
      }
    }
    return moves;
  }

  moveColumn(colId: string, toIndex: number): boolean {
    const column = this.getColumn(colId);
    if (!column || column.hide || !Number.isInteger(toIndex)) return false;
    const container = column.parentGroup?.children ?? this.rootChildren;
    const siblings: Column[] = [];
    const leafSlots: number[] = [];
    container.forEach((child, index) => {
      if (child instanceof Column && !child.hide && child.pinned === column.pinned) {
        siblings.push(child);
        leafSlots.push(index);
      }
    });
    const from = siblings.indexOf(column);
    const target = Math.max(0, Math.min(toIndex, siblings.length - 1));
    if (from === target) return false;
    siblings.splice(from, 1);
    siblings.splice(target, 0, column);
    leafSlots.forEach((slot, i) => { container[slot] = siblings[i]; });
    // Persist a group's logical order across pin changes, even when only one pane moved.
    const order = column.parentGroup ? container : siblings;
    this.preferredOrders.set(this.orderScope(column), order.flatMap(child =>
      child instanceof Column && child.movable && !child.hide ? [child.id] : []));
    this.leafColumns = collectLeafColumns(this.rootChildren);
    this.regroup();
    return true;
  }

  setColumnPinned(colId: string, pinned: PinnedDirection | null): boolean {
    const column = this.getColumn(colId);
    if (!column || !column.movable || column.pinned === pinned) return false;
    column.pinned = pinned;
    this.regroup();
    return true;
  }

  getColumnState(includeRowNumber = true): ColumnState[] {
    const columns = includeRowNumber ? this.leafColumns : this.leafColumns.filter(column => !column.isAutoRowNumber);
    return columns.map((c) => {
      return {
        colId: c.id,
        hide: c.hide,
        width: c.manualWidth ?? c.currentWidth,
        flex: c.flex,
        widthMode: c.manualWidth == null ? "auto" : "manual",
        contentWidth: c.contentWidth ?? undefined,
        pinned: c.pinned
      };
    });
  }

  applyColumnState(states: ColumnState[]): void {
    const stateById = new Map(states.map((s) => [s.colId, s]));
    for (const c of this.leafColumns) {
      const s = stateById.get(c.id);
      if (s) this.applyColumnViewState(c, s);
    }
    this.applyStateOrder(states);
    this.regroup();
  }

  private applyColumnViewState(column: Column, state: ColumnState): void {
    if (typeof state.hide === "boolean") column.hide = state.hide;
    if (state.widthMode === "auto") {
      column.resetWidth();
      if (isPositiveFiniteNumber(state.flex)) column.flex = state.flex;
    } else if (isPositiveFiniteNumber(state.flex)) {
      column.flex = state.flex;
      column.manualWidth = null;
    } else {
      this.setColumnWidth(column, state.width);
    }
    if (isPositiveFiniteNumber(state.contentWidth)) {
      column.contentWidth = clampWidth(state.contentWidth, this.widthInputOf(column));
    }
    if (column.movable && (state.pinned === "left" || state.pinned === "right" || state.pinned === null)) {
      column.pinned = state.pinned;
    }
  }

  private applyStateOrder(states: ColumnState[]): void {
    const orderById = new Map(states.map((state, index) => [state.colId, index]));
    this.reorderSiblings(column => !column.hide && column.movable && orderById.has(column.id), (columns, scope) => {
      const original = [...columns];
      columns.sort((a, b) => orderById.get(a.id)! - orderById.get(b.id)!);
      if (columns.some((column, index) => column !== original[index])) {
        this.preferredOrders.set(scope, columns.map(column => column.id));
      }
    });
    this.leafColumns = collectLeafColumns(this.rootChildren);
  }

  private orderScope(column: Column): string {
    if (!column.parentGroup) return this.paneOf(column);
    const path: string[] = [];
    for (let group: ColumnGroup | null = column.parentGroup; group; group = group.parent) path.push(group.groupId);
    return JSON.stringify(path);
  }

  private reconcileColumnOrder(): void {
    const retained = new Map<string, string[]>();
    this.reorderSiblings(column => column.movable, (columns, scope) => {
      const previous = this.preferredOrders.get(scope);
      if (!previous) return;
      const byId = new Map(columns.map(column => [column.id, column]));
      const surviving = previous.filter(id => byId.has(id));
      if (surviving.length < 2) return;
      // Unchanged siblings keep their slots and do not acquire an order preference.
      const known = new Set(surviving);
      let offset = 0;
      columns.forEach((column, index) => {
        if (known.has(column.id)) columns[index] = byId.get(surviving[offset++])!;
      });
      retained.set(scope, surviving);
    });
    this.preferredOrders = retained;
  }

  private reorderSiblings(
    include: (column: Column) => boolean,
    reorder: (columns: Column[], scope: string) => void,
    children = this.rootChildren
  ): void {
    const slotsByScope = new Map<PaneType, number[]>();
    children.forEach((child, index) => {
      if (child instanceof ColumnGroup) this.reorderSiblings(include, reorder, child.children);
      else if (include(child)) {
        const scope = child.parentGroup ? "center" : this.paneOf(child);
        const slots = slotsByScope.get(scope) ?? [];
        slots.push(index);
        slotsByScope.set(scope, slots);
      }
    });
    for (const slots of slotsByScope.values()) {
      if (slots.length < 2) continue;
      const columns = slots.map(index => children[index] as Column);
      reorder(columns, this.orderScope(columns[0]));
      slots.forEach((index, offset) => { children[index] = columns[offset]; });
    }
  }

  resetColumnState(): void {
    for (const c of this.leafColumns) {
      c.resetWidth();
      c.hide = c.colDef.hide ?? false;
      c.pinned = definitionPin(c.colDef.pinned);
    }
    if (this.preferredOrders.size) {
      this.preferredOrders.clear();
      this.setColumnDefs(this.sourceDefinitions);
      return;
    }
    this.regroup();
  }

  getSortModel(): SortModel {
    return this.activeSorts.map((s) => ({ ...s }));
  }

  applySortModel(sortModel: SortModel | null): void {
    if (!sortModel || sortModel.length === 0) {
      this.activeSorts = [];
      return;
    }
    this.activeSorts = sortModel
      .filter((s) => this.columnById.has(s.colId) && (s.direction === "asc" || s.direction === "desc"))
      .map((s) => ({ colId: s.colId, direction: s.direction }));
  }

  cycleSort(column: Column, additive: boolean): void {
    const model = [...this.activeSorts];
    const idx = model.findIndex((s) => s.colId === column.id);
    const current = idx >= 0 ? model[idx].direction : null;
    const next: SortDirection | null = current === null ? "asc" : current === "asc" ? "desc" : null;
    const multi = additive && this.core.gridOptions.multiSort;

    if (multi) {
      if (next === null) {
        if (idx >= 0) model.splice(idx, 1);
      } else if (idx >= 0) {
        model[idx] = { colId: column.id, direction: next };
      } else {
        model.push({ colId: column.id, direction: next });
      }
    } else {
      model.length = 0;
      if (next) model.push({ colId: column.id, direction: next });
    }
    this.activeSorts = model;
  }
}
