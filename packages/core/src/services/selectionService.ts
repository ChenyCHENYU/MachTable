import type { GridCore } from "../core/gridCore";
import { isDataRow, type RowNode } from "../types/row";
import type { Column } from "./column";

type SelectionContext = Pick<
  GridCore<any>,
  | "bodyRenderer"
  | "columnModel"
  | "emit"
  | "api"
  | "readCellValue"
  | "headerRenderer"
  | "gridOptions"
  | "reportError"
  | "rowModel"
>;

const enum SubtreeSelection { Empty = 0, Unselected = 1, Selected = 2, Mixed = 3 }

/** @internal Consumers receive selection records and facade methods only. */
export class SelectionService {
  private selectedIds = new Set<string>();
  private anchorId: string | null = null;
  private indeterminateIds = new Set<string>();
  private publishedData = new Map<string, unknown>();
  private dataSelectionDirty = false;
  private publishingSelection = false;
  private pendingDataPublication = false;

  constructor(private core: SelectionContext) {}

  isSelected(id: string): boolean {
    return this.selectedIds.has(id);
  }

  isIndeterminate(id: string): boolean {
    return this.indeterminateIds.has(id);
  }

  isSelectable(node: RowNode<any>, policy?: Column | null): boolean {
    if (node.loading) return false;
    if (!isDataRow(node)) return true;
    const column = policy === undefined ? this.findSelectableColumn() : policy;
    const check = column?.colDef.selectable;
    if (!column || !check) return true;
    try {
      return check({
        api: this.core.api,
        colDef: column.colDef,
        column,
        node,
        data: node.data,
        value: this.core.readCellValue(node, column),
        rowIndex: node.rowIndex
      });
    } catch (error) {
      this.core.reportError(error, "selectable", { rowId: node.id, colId: column.id });
      return false;
    }
  }

  private findSelectableColumn() {
    return this.core.columnModel
      .getColumns()
      .find((column) => column.hasCheckbox && column.colDef.selectable != null);
  }

  getSelectedNodes(): RowNode<any>[] {
    return this.core.rowModel.getAllNodes().filter((n) => this.selectedIds.has(n.id));
  }

  getSelectedRows(nodes = this.getSelectedNodes()): any[] {
    return nodes.filter((n) => n.data != null).map((n) => n.data);
  }

  getSelectedIds(): string[] {
    return [...this.selectedIds];
  }

  restoreSelection(ids: readonly string[]): void {
    this.anchorId = null;
    const requested = new Set(ids);
    const policy = this.findSelectableColumn() ?? null;
    const nodes = this.core.rowModel
      .getAllNodes()
      .filter((node) => requested.has(node.id) && isDataRow(node) && this.isSelectable(node, policy));
    this.applySelection(nodes, true, true);
  }

  onModeChanged(): void {
    this.restoreSelection(this.core.gridOptions.rowSelection === "none" ? [] : this.getSelectedIds());
  }

  onRowsRebuilt(preserveIds: boolean, lazyParent?: RowNode<any>, inheritSelection = false): void {
    const model = this.core.rowModel;
    this.dataSelectionDirty = true;
    if (!preserveIds) {
      this.selectedIds.clear();
      this.anchorId = null;
    } else {
      this.reconcileRows(this.selectedIds);
      if (this.anchorId != null && !model.getNodeById(this.anchorId)) this.anchorId = null;
    }
    if (this.selectedIds.size === 0) {
      this.indeterminateIds.clear();
      return;
    }
    const policy = model.isTree ? this.findSelectableColumn() ?? null : null;
    if (inheritSelection && lazyParent && this.selectedIds.has(lazyParent.id)) {
      this.applySelectionChanges([lazyParent], true, policy);
    }
    this.recomputeTriState(policy);
    for (const node of model.getAllNodes()) node.selected = this.selectedIds.has(node.id);
  }

  /** Remove intent with the row, before an add in the same transaction can reuse its ID. */
  onRowRemoved(id: string): void {
    if (this.selectedIds.delete(id)) this.dataSelectionDirty = true;
    if (this.anchorId === id) this.anchorId = null;
  }

  /** Recheck committed rows only. Off-page selections stay intact. */
  reconcileRows(ids: Iterable<string>): void {
    if (!this.selectedIds.size) return;
    const policy = this.findSelectableColumn() ?? null;
    for (const id of ids) {
      if (!this.selectedIds.has(id)) continue;
      this.dataSelectionDirty = true;
      const node = this.core.rowModel.getNodeById(id);
      if (!node || !this.isSelectable(node, policy)) {
        this.onRowRemoved(id);
        if (node) node.selected = false;
      }
    }
  }

  /** Data projection is observable, but is never a new user selection intent. */
  publishDataSelection(commit = true): void {
    if (!commit || !this.dataSelectionDirty || this.core.api.isDestroyed()) return;
    // A data replacement inside an observer publishes after the current event,
    // so later observers cannot receive an older snapshot after the newer one.
    if (this.publishingSelection) { this.pendingDataPublication = true; return; }
    this.dataSelectionDirty = false;
    if (this.publishedData.size === 0 && this.selectedIds.size === 0) return;
    const change = this.dataSelectionChange();
    this.publishSelection(change !== null, "data", change === "ids");
  }

  private dataSelectionChange(): "ids" | "data" | null {
    if (this.publishedData.size !== this.selectedIds.size) return "ids";
    let changed = false;
    for (const id of this.selectedIds) {
      if (!this.publishedData.has(id)) return "ids";
      changed ||= this.publishedData.get(id) !== this.core.rowModel.getNodeById(id)?.data;
    }
    return changed ? "data" : null;
  }

  getGroupSelectionState(groupNode: RowNode<any>): { all: boolean; some: boolean } {
    const { selectable, selected } = this.countSelection(groupNode.leafNodes ?? [], false);
    return { all: selected > 0 && selected === selectable, some: selected > 0 };
  }

  setGroupSelected(groupNode: RowNode<any>, selected: boolean): void {
    const leaves = (groupNode.leafNodes ?? []).filter((n) => this.isSelectable(n));
    if (leaves.length === 0) return;
    this.applySelection(leaves, selected);
  }

  setNodeSelected(node: RowNode<any>, selected: boolean, clearOthers = false): void {
    this.applySelection([node], selected, clearOthers);
  }

  selectNodeById(nodeId: string, selected = true, clearOthers = true): void {
    const node = this.core.rowModel.getNodeById(nodeId);
    if (node) this.setNodeSelected(node, selected, clearOthers);
  }

  private selectAnchorRange(node: RowNode<any>, event: MouseEvent, multiple: boolean): boolean {
    if (!multiple || !event.shiftKey || this.anchorId == null) return false;
    const anchor = this.core.rowModel.getNodeById(this.anchorId);
    if (!anchor || anchor.rowIndex < 0 || node.rowIndex < 0) return false;
    const start = Math.min(anchor.rowIndex, node.rowIndex);
    const end = Math.max(anchor.rowIndex, node.rowIndex);
    const rows = this.core.rowModel.getDisplayedRows();
    // Random-access blocks use absolute row indexes in a sparse, loaded-only projection.
    if (this.core.rowModel.isBlockDatasource) {
      this.applySelection(rows.filter(row => row.rowIndex >= start && row.rowIndex <= end));
      return true;
    }
    const nodes = [];
    for (let index = start; index <= end; index++) {
      const row = rows[index];
      if (isDataRow(row)) {
        nodes.push(row);
      }
    }
    this.applySelection(nodes);
    return true;
  }

  onRowClick(node: RowNode<any>, event: MouseEvent, fromCheckbox: boolean): void {
    const mode = this.core.gridOptions.rowSelection;
    if (mode === "none" || !this.isSelectable(node)) return;
    const multi = mode === "multiple";
    const toggle = multi && (fromCheckbox || event.ctrlKey || event.metaKey);
    if (!toggle && this.selectAnchorRange(node, event, multi)) return;
    this.setNodeSelected(node, !toggle || !node.selected, !toggle);
    this.anchorId = node.id;
  }

  selectAll(filteredOnly = true, selected = true): void {
    const mode = this.core.gridOptions.rowSelection;
    if (mode === "none") return;
    const candidates = filteredOnly ? this.core.rowModel.getDisplayedRows() : this.core.rowModel.getAllNodes();
    this.applySelection(candidates.filter(isDataRow), selected);
  }

  deselectAll(): void {
    this.applySelection([], false, true);
  }

  getSelectAllState(): { all: boolean; some: boolean } {
    const model = this.core.rowModel;
    const { selectable, selected } = this.countSelection(model.getDisplayedRows(), true);
    const all = selected > 0 && selected === selectable &&
      (!model.isInfinite || selectable >= model.getDisplayTotalCount());
    return { all, some: selected > 0 && !all };
  }

  private countSelection(rows: readonly RowNode<any>[], displayed: boolean) {
    let selectable = 0;
    let selected = 0;
    const policy = this.findSelectableColumn() ?? null;
    for (const row of rows) {
      if ((displayed && !isDataRow(row)) || !this.isSelectable(row, policy)) continue;
      selectable++;
      if (this.selectedIds.has(row.id)) selected++;
    }
    return { selectable, selected };
  }

  private applySelectionChanges(
    nodes: RowNode[],
    selected: boolean,
    policy: Column | null
  ): void {
    const model = this.core.rowModel;
    const single = this.core.gridOptions.rowSelection === "single";
    const cascadeTree = !single && model.isTree && this.core.gridOptions.autoCheckedChildren;
    const apply = (node: RowNode, validated = false): void => {
      if (!selected) this.selectedIds.delete(node.id);
      else if (validated || this.isSelectable(node, policy)) this.selectedIds.add(node.id);
      if (!cascadeTree) return;
      for (const id of model.getChildrenIds(node.id)) {
        const child = model.getNodeById(id);
        if (child) apply(child);
      }
    };
    for (const node of nodes) {
      apply(node, true);
      if (single && selected) break;
    }
  }

  private hasSelectionChanged(before: ReadonlySet<string>): boolean {
    if (before.size !== this.selectedIds.size) return true;
    for (const id of before) if (!this.selectedIds.has(id)) return true;
    return false;
  }

  private synchronizeNodeSelection(previousIndeterminate: ReadonlySet<string>): number[] {
    const refreshIndexes: number[] = [];
    for (const node of this.core.rowModel.getAllNodes()) {
      const selected = this.selectedIds.has(node.id);
      if ((node.selected !== selected || previousIndeterminate.has(node.id) || this.indeterminateIds.has(node.id)) && node.rowIndex >= 0) {
        refreshIndexes.push(node.rowIndex);
      }
      node.selected = selected;
    }
    return refreshIndexes;
  }

  private canReplaceSelection(nodes: RowNode[], selected: boolean, policy: Column | null): boolean {
    return selected || !nodes.length || nodes.some(node => this.isSelectable(node, policy));
  }

  applySelection(nodes: RowNode[], selected = true, clearOthers = false): void {
    const mode = this.core.gridOptions.rowSelection;
    const policy = this.findSelectableColumn() ?? null;
    const eligible = selected ? nodes.filter(node => mode !== "none" && this.isSelectable(node, policy)) : nodes;
    // A rejected target must not replace an existing selection. An explicit
    // empty request still clears, and an old disabled selection can be removed.
    if (nodes.length > 0 && eligible.length === 0) return;
    const before = new Set(this.selectedIds);
    const replace = selected && mode === "single" && eligible.length > 0;
    if (replace || (clearOthers && this.canReplaceSelection(nodes, selected, policy))) this.selectedIds.clear();
    this.applySelectionChanges(eligible, selected, policy);
    if (!this.selectedIds.size) this.anchorId = null;
    const prevIndeterminate = new Set(this.indeterminateIds);

    this.recomputeTriState(policy);
    const refreshIndexes = this.synchronizeNodeSelection(prevIndeterminate);
    if (this.hasSelectionChanged(before)) {
      this.core.bodyRenderer.refreshRows(refreshIndexes);
      this.publishSelection();
    }
  }

  publishSelection(changed = true, source?: "data", persist = true): void {
    this.core.headerRenderer.refreshSelectAllCheckbox();
    if (!changed) return;
    const selectedNodes = this.getSelectedNodes();
    // Claim the snapshot before callbacks: reentrant data updates own their newer publication.
    this.publishedData = new Map(selectedNodes.map(node => [node.id, node.data]));
    const publishing = this.publishingSelection;
    this.publishingSelection = true;
    try {
      this.core.emit("selectionChanged", { selectedNodes, selectedRows: this.getSelectedRows(selectedNodes), ...(source && { source }) }, persist);
    } finally {
      this.publishingSelection = publishing;
      if (!publishing && this.pendingDataPublication) {
        this.pendingDataPublication = false;
        this.publishDataSelection();
      }
    }
  }

  private recomputeTriState(policy: Column | null): void {
    this.indeterminateIds.clear();
    const model = this.core.rowModel;
    if (this.core.gridOptions.rowSelection !== "multiple" || !this.core.gridOptions.autoCheckedChildren ||
      !model.isTree || this.selectedIds.size === 0) return;

    const evaluate = (id: string): SubtreeSelection => {
      const node = policy && model.getNodeById(id);
      const selectable = !node || this.isSelectable(node, policy);
      // OR combines the selected and unselected descendants without allocating per row.
      let state = SubtreeSelection.Empty;
      for (const childId of model.getChildrenIds(id)) state |= evaluate(childId);
      // With no eligible descendants, the row has its own selection state.
      if (state === SubtreeSelection.Empty) {
        if (!selectable) { this.selectedIds.delete(id); return SubtreeSelection.Empty; }
        return this.selectedIds.has(id) ? SubtreeSelection.Selected : SubtreeSelection.Unselected;
      }
      if (selectable && state === SubtreeSelection.Selected) this.selectedIds.add(id);
      else {
        this.selectedIds.delete(id);
        if (selectable && state === SubtreeSelection.Mixed) this.indeterminateIds.add(id);
      }
      return state;
    };

    for (const root of model.getRootNodes()) evaluate(root.id);
  }
}
