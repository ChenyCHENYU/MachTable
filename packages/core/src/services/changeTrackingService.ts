import type { GridCore } from "../core/gridCore";
import { cloneSnapshotData, normalizeBatchSaveResult } from "../lib/batchSave";
import type { GridBatchSaveResult, GridChange, SaveChangesHandler } from "../types/api";
import type { CellValueChangedEvent } from "../types/events";
import { refreshEditedRows } from "../lib/editRefresh";

type ChangeTrackingContext = Pick<
  GridCore<any>,
  | "bodyRenderer"
  | "columnModel"
  | "emit"
  | "eventBus"
  | "notifyCellValueChanged"
  | "readCellValue"
  | "rowModel"
  | "statusBarService"
  | "summaryRenderer"
  | "undoService"
  | "writeValue"
>;

interface CellChange {
  rowId: string;
  colId: string;
  originalValue: unknown;
  value: unknown;
}

/** @internal The editing facade exposes records and closures rather than this tracker. */
export class ChangeTrackingService<TData = any> {
  private trackedCellChanges = new Map<string, CellChange>();
  private pendingSaves = new Set<Map<string, TData>>();
  private rollingBack = false;
  private dirtyBatchDepth = 0;
  private pendingDirtyChange = false;
  private disposeChangeSubscription: (() => void) | null = null;

  constructor(private core: ChangeTrackingContext) {}

  /** Synchronous commit scopes nest; async validation completes before entering. */
  beginBatch(): void { this.dirtyBatchDepth++; }

  endBatch(): void {
    if (--this.dirtyBatchDepth === 0 && this.pendingDirtyChange) this.emitChanged();
  }

  init(): void {
    this.disposeChangeSubscription = this.core.eventBus.on("cellValueChanged", (event) => {
      if (!this.rollingBack) this.record(event as CellValueChangedEvent<TData>);
    });
  }

  private record(event: CellValueChangedEvent<TData>): void {
    const { rowNode, column, oldValue, newValue } = event;
    const key = `${rowNode.id}\u0000${column.id}`;
    const existing = this.trackedCellChanges.get(key);
    const originalValue = existing ? existing.originalValue : oldValue;
    if (Object.is(newValue, originalValue)) this.trackedCellChanges.delete(key);
    else {
      this.trackedCellChanges.set(key, {
        rowId: rowNode.id,
        colId: column.id,
        originalValue,
        value: newValue
      });
    }
    this.emitChanged();
  }

  getDirtyRowIds(): string[] {
    const ids = new Set<string>();
    for (const { rowId } of this.trackedCellChanges.values()) ids.add(rowId);
    return [...ids];
  }

  getChanges(rowIds?: readonly string[]): GridChange<TData>[] {
    const requested = rowIds && new Set(rowIds.map(String));
    const byRow = new Map<string, GridChange<TData>>();
    for (const change of this.trackedCellChanges.values()) {
      if (requested && !requested.has(change.rowId)) continue;
      let row = byRow.get(change.rowId);
      if (!row) {
        const node = this.core.rowModel.getNodeById(change.rowId);
        if (!node?.data) continue;
        row = { rowId: change.rowId, data: node.data, cells: [] };
        byRow.set(change.rowId, row);
      }
      row.cells.push({
        colId: change.colId,
        originalValue: change.originalValue,
        value: change.value
      });
    }
    return [...byRow.values()];
  }

  async save(handler: SaveChangesHandler<TData>, rowIds?: readonly string[]): Promise<GridBatchSaveResult<TData>> {
    const submitted = this.getChanges(rowIds);
    if (!submitted.length) return { submitted, saved: [], failures: [], conflicts: [] };
    // getChanges materializes fresh cells. Only row data still references the live model.
    const targets = new Map(submitted.map(row => [row.rowId, row.data]));
    this.pendingSaves.add(targets);
    try {
      for (const row of submitted) row.data = cloneSnapshotData(row.data);
      const result = normalizeBatchSaveResult(submitted, await handler(submitted));
      if (targets.size) this.acknowledge(result.saved, targets);
      return result;
    } finally {
      this.pendingSaves.delete(targets);
    }
  }

  // Insertion order is request order. Only a successful acknowledgement supersedes
  // earlier saves, and only for the rows it actually accepted.
  private invalidateSaves(rowIds?: readonly string[], before?: Map<string, TData>): void {
    for (const pending of this.pendingSaves) {
      if (pending === before) break;
      if (!rowIds) pending.clear();
      else for (const id of rowIds) pending.delete(id);
    }
  }

  markSaved(rowIds?: readonly string[]): void {
    this.invalidateSaves(rowIds);
    if (!rowIds) this.trackedCellChanges.clear();
    else {
      const ids = new Set(rowIds);
      for (const [key, change] of this.trackedCellChanges) {
        if (ids.has(change.rowId)) this.trackedCellChanges.delete(key);
      }
    }
    this.emitChanged();
  }

  private acknowledge(saved: readonly GridChange<TData>[], targets: Map<string, TData>): void {
    let accepted = false;
    for (const row of saved) {
      const node = this.core.rowModel.getNodeById(row.rowId);
      if (!node || targets.get(row.rowId) !== node.data) continue;
      accepted = true;
      if (this.pendingSaves.size > 1) this.invalidateSaves([row.rowId], targets);
      for (const cell of row.cells) {
        const key = `${row.rowId}\u0000${cell.colId}`;
        const current = this.trackedCellChanges.get(key);
        if (current) {
          if (Object.is(current.value, cell.value)) this.trackedCellChanges.delete(key);
          else current.originalValue = cell.value;
          continue;
        }
        const column = this.core.columnModel.getColumn(cell.colId);
        if (!column) continue;
        const value = this.core.readCellValue(node, column);
        if (!Object.is(value, cell.value)) {
          this.trackedCellChanges.set(key, {
            rowId: row.rowId,
            colId: cell.colId,
            originalValue: cell.value,
            value
          });
        }
      }
    }
    if (accepted) this.emitChanged();
  }

  rollback(rowIds?: readonly string[]): boolean {
    const ids = rowIds ? new Set(rowIds) : null;
    const targets = [...this.trackedCellChanges].filter(([, change]) => !ids || ids.has(change.rowId));
    if (!targets.length) return false;
    const refresh = new Set<number>();
    const completed: string[] = [];
    this.rollingBack = true;
    try {
      for (const [key, change] of targets) {
        const node = this.core.rowModel.getNodeById(change.rowId);
        const column = this.core.columnModel.getColumn(change.colId);
        if (!node || !column || node.data == null) continue;
        const current = this.core.readCellValue(node, column);
        if (!Object.is(current, change.originalValue)) {
          if (!this.core.writeValue(node, column, change.originalValue, current)) continue;
          if (node.rowIndex >= 0) refresh.add(node.rowIndex);
          this.core.notifyCellValueChanged(node, column, current, change.originalValue, "rollback");
        }
        this.trackedCellChanges.delete(key);
        completed.push(change.rowId);
      }
    } finally {
      this.rollingBack = false;
    }
    this.core.undoService.invalidateRows(completed);
    refreshEditedRows(this.core, [...refresh]);
    this.emitChanged();
    return completed.length > 0;
  }

  clearRows(rowIds: readonly string[]): void {
    if (rowIds.length) this.markSaved(rowIds);
  }

  clear(): void {
    if (this.trackedCellChanges.size) this.markSaved();
    else this.invalidateSaves();
  }

  destroy(): void {
    this.invalidateSaves();
    this.pendingSaves.clear();
    this.disposeChangeSubscription?.();
    this.disposeChangeSubscription = null;
    this.trackedCellChanges.clear();
    this.pendingDirtyChange = false;
  }

  private emitChanged(): void {
    this.pendingDirtyChange = this.dirtyBatchDepth > 0;
    if (!this.pendingDirtyChange) this.core.emit("dirtyStateChanged", { dirtyRowIds: this.getDirtyRowIds() });
  }
}
