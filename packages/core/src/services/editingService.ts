import { iconSvg, CHECK_ICON_PATH, CLOSE_ICON_PATH } from "../lib/actionIcons";
import type { GridCore } from "../core/gridCore";
import type { Column } from "./column";
import { isDataRow, type RowNode } from "../types/row";
import type { ICellEditor } from "../types/params";
import { createEditor } from "./editors";
import { cleanupCellContent, createCellValueParams } from "../render/cellContent";
import type { InputChange } from "./inputService";
import { isPromise } from "../lib/abortable";
import { parseColumnValue } from "../lib/columnValues";
import { clamp, el } from "../lib/dom";
import { refreshEditedRows } from "../lib/editRefresh";

type EditingContext = Pick<
  GridCore<any>,
  | "bodyRenderer"
  | "cancelPendingInput"
  | "inputService"
  | "isDisposed"
  | "columnModel"
  | "emit"
  | "api"
  | "readCellValue"
  | "keyboardService"
  | "notifyCellValueChanged"
  | "gridOptions"
  | "reportError"
  | "resolveCellEditor"
  | "rowModel"
  | "skeleton"
  | "statusBarService"
  | "summaryRenderer"
  | "undoService"
>;

interface MountedEditor {
  editor: ICellEditor;
  cell: HTMLElement;
  keydown: (event: KeyboardEvent) => void;
  input?: (event: Event) => void;
}

interface CellEditingState extends MountedEditor {
  pinned: Column["pinned"];
  node: RowNode<any>;
  column: Column;
  oldValue: any;
  confirmButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
}

interface RowDraft {
  column: Column;
  oldValue: any;
  value: any;
  mounted: MountedEditor | null;
  readFailed?: boolean;
  error?: string;
}

interface RowEditingState {
  node: RowNode<any>;
  rowIndex: number;
  drafts: Map<string, RowDraft>;
  validating: boolean;
}

function createEditButton(kind: "confirm" | "cancel", label: string): HTMLButtonElement {
  const button = el("button", `mach-edit-control mach-edit-control--${kind}`);
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = iconSvg(kind === "confirm" ? CHECK_ICON_PATH : CLOSE_ICON_PATH);
  return button;
}

/** @internal The public editing domain delegates here without exposing this service. */
export class EditingService {
  private cellEditing: CellEditingState | null = null;
  private rowEditing: RowEditingState | null = null;
  private preparingStop?: CellEditingState | RowEditingState;
  private stopPromise: Promise<boolean> | null = null;
  private stopToken = 0;
  private startToken = 0;

  constructor(private core: EditingContext) {}

  isEditing(rowIndex?: number, colId?: string): boolean {
    if (this.cellEditing) {
      if (rowIndex == null && colId == null) return true;
      return this.cellEditing.node.rowIndex === rowIndex && this.cellEditing.column.id === colId;
    }
    if (!this.rowEditing) return false;
    if (rowIndex == null && colId == null) return true;
    if (this.currentRowIndex(this.rowEditing) !== rowIndex) return false;
    return colId == null || this.rowEditing.drafts.has(colId);
  }

  isCellEditing(): boolean {
    return this.cellEditing != null;
  }

  /** Keeps an active editor's remote block resident even when focus is elsewhere. */
  getEditingRowIndex(): number | null {
    return this.cellEditing?.node.rowIndex ?? (this.rowEditing ? this.currentRowIndex(this.rowEditing) : null);
  }

  isRowEditing(rowIndex?: number): boolean {
    if (!this.rowEditing) return false;
    return rowIndex == null || this.currentRowIndex(this.rowEditing) === rowIndex;
  }

  isEditable(node: RowNode<any>, column: Column): boolean {
    if (!isDataRow(node) || node.data == null) return false;
    const editable = column.colDef.editable;
    if (!editable) return false;
    if (typeof editable === "function") {
      try {
        return editable(createCellValueParams(this.core, node, column, this.core.readCellValue(node, column)));
      } catch (error) {
        this.core.reportError(error, "editable", { colId: column.id, rowId: node.id });
        return false;
      }
    }
    return true;
  }

  start(rowIndex: number, column: Column, keyPress?: string | null, reveal = false): boolean {
    this.startToken++;
    if (this.core.isDisposed()) return false;
    const node = this.core.rowModel.getDisplayedRow(rowIndex);
    if (!node || node.data == null) return false;
    if (this.core.gridOptions.editType === "fullRow") return this.startRow(rowIndex, column.id);
    if (this.rowEditing) return false;
    if (this.cellEditing) {
      if (!this.stopPromise && this.cellEditing.node === node && this.cellEditing.column === column) return true;
      void this.stopForNavigation(node, column).then((stopped) => {
        if (stopped) this.start(node.rowIndex, column, keyPress, reveal);
      });
      return true;
    }
    if (!this.isEditable(node, column)) return false;
    if (reveal) {
      this.core.bodyRenderer.scrollToIndex(rowIndex, "nearest");
      this.core.bodyRenderer.setFocusedCell(rowIndex, column.id);
    }
    const cell = this.core.bodyRenderer.getCellElement(rowIndex, column.id);
    if (!cell) return false;

    this.core.cancelPendingInput();
    const oldValue = this.core.readCellValue(node, column);
    const editor = this.createCellEditor(node, column, rowIndex, oldValue, keyPress);
    if (!editor) return false;

    const controls = el("div", "mach-cell-editor-controls", { role: "group" });
    const confirmButton = createEditButton("confirm", "Confirm edit");
    const cancelButton = createEditButton("cancel", "Cancel edit");
    controls.append(confirmButton, cancelButton);
    this.mountEditor(editor, cell, true);
    this.core.skeleton.root.appendChild(controls);

    const keydown = this.onCellEditorKeyDown;
    editor.el.addEventListener("keydown", keydown);
    controls.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    controls.addEventListener("click", (event) => {
      event.stopPropagation();
      const button = (event.target as Element).closest("button");
      if (button) void this.stopAsync(button === cancelButton);
    });
    controls.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.onCellEditorKeyDown(event);
    });

    this.cellEditing = {
      pinned: column.pinned,
      node,
      column,
      editor,
      oldValue,
      cell,
      keydown,
      confirmButton,
      cancelButton
    };
    this.positionCellControls();
    this.focusEditor(editor, column, node);
    this.core.emit("cellEditingStarted", { rowIndex, colId: column.id, rowNode: node });
    return true;
  }

  /** Clicks, API calls and Tab share one identity-checked navigation intent. */
  stopForNavigation(node: RowNode<any>, column?: Column): Promise<boolean> {
    const token = ++this.startToken;
    return this.stopAsync(false).then((stopped) => stopped && token === this.startToken &&
      !this.isEditing() && this.core.rowModel.getDisplayedRow(node.rowIndex) === node &&
      (column == null || this.core.columnModel.getColumn(column.id) === column));
  }

  startRow(rowIndex: number, preferredColId?: string): boolean {
    if (this.cellEditing || this.rowEditing) return false;
    const node = this.core.rowModel.getDisplayedRow(rowIndex);
    if (!isDataRow(node) || node.data == null) return false;

    this.core.cancelPendingInput();
    const drafts = new Map<string, RowDraft>();
    for (const column of this.core.columnModel.getOrderedVisible()) {
      if (!this.isEditable(node, column)) continue;
      const oldValue = this.core.readCellValue(node, column);
      drafts.set(column.id, { column, oldValue, value: oldValue, mounted: null });
    }
    if (drafts.size === 0) return false;

    const row: RowEditingState = { node, rowIndex, drafts, validating: false };
    this.rowEditing = row;
    this.core.bodyRenderer.refreshRows([rowIndex]);
    if (drafts.size === 0) {
      this.rowEditing = null;
      this.core.bodyRenderer.refreshRows([rowIndex]);
      return false;
    }
    const first = drafts.values().next().value;
    const target = (preferredColId ? drafts.get(preferredColId) : undefined) ?? first;
    this.positionCellControls();
    if (target?.mounted) this.focusEditor(target.mounted.editor, target.column, node);
    this.core.emit("rowEditingStarted", { rowIndex, rowNode: node, data: node.data });
    return true;
  }

  /** Keep the draft in the new column window, without taking focus away from header tools. */
  prepareColumnChange(): HTMLElement | undefined {
    const active = this.cellEditing;
    if (!active) return;
    this.core.columnModel.scrollColumnIntoView(active.column);
    const focused = (active.cell.getRootNode() as Document | ShadowRoot).activeElement;
    if (active.cell.contains(focused)) return focused as HTMLElement;
  }

  /** Called by BodyRenderer so row editors survive horizontal/vertical virtualization. */
  renderEditor(rowIndex: number, node: RowNode<any>, column: Column, cell: HTMLElement): boolean {
    const active = this.cellEditing;
    if (active) {
      if (active.node !== node || active.column !== column) return false;
      if (active.cell !== cell) {
        // A different pane invalidates an in-flight validation, but unrelated changes keep the editor.
        if (this.stopPromise && active.pinned !== column.pinned) return false;
        this.mountEditor(active.editor, cell, true);
        active.cell = cell;
        active.pinned = column.pinned;
      }
      return true;
    }
    const row = this.rowEditing;
    if (!row || row.node !== node) return false;
    const draft = row.drafts.get(column.id);
    if (!draft) return false;
    if (draft.mounted?.cell !== cell) {
      this.unmountRowDraft(draft);
      if (!this.mountRowDraft(rowIndex, row, draft, cell)) {
        row.drafts.delete(column.id);
        return false;
      }
    }
    return true;
  }

  /** Captures a virtual draft; true means stopping a cell editor already repainted the row. */
  releaseCell(rowIndex: number, colId: string, cell: HTMLElement): boolean {
    const row = this.rowEditing;
    if (row && this.currentRowIndex(row) === rowIndex) {
      const draft = row.drafts.get(colId);
      if (draft?.mounted?.cell === cell) this.unmountRowDraft(draft);
      return false;
    }
    if (this.cellEditing?.cell === cell) {
      const editing = this.cellEditing;
      void this.stopAsync(false);
      // A pooled cell cannot safely retain an editor while async validation is pending.
      // Synchronous commits have already completed; pending editors are cancelled cleanly.
      if (this.cellEditing === editing) void this.stopAsync(true);
      return true;
    }
    return false;
  }

  stop(cancel = false): void {
    void this.stopAsync(cancel);
  }

  /** Completes the edit for an external action and invalidates any earlier queued editor move. */
  async commit(): Promise<boolean> {
    if (this.core.isDisposed()) return false;
    const token = ++this.startToken;
    if (this.isEditing() && !(await this.stopAsync())) return false;
    return token === this.startToken && !this.core.isDisposed() && !this.isEditing();
  }

  stopAsync(cancel = false): Promise<boolean> {
    if (cancel) this.startToken++;
    if (this.rowEditing) return this.stopRowAsync(cancel);
    const editing = this.cellEditing;
    if (!editing) return Promise.resolve(false);
    if (cancel) {
      this.stopToken++;
      this.stopPromise = null;
      return Promise.resolve(this.finishCellStop(editing, true, editing.oldValue));
    }
    return this.prepareStop(editing, () => this.commitCellEditor(editing));
  }

  private commitCellEditor(editing: CellEditingState): Promise<boolean> {
    let newValue: any;
    let source = "cellEditor.getValue";
    try {
      newValue = editing.editor.getValue();
      if (!Object.is(newValue, editing.oldValue)) {
        source = "valueParser";
        newValue = parseColumnValue(this.core, editing.node, editing.column, newValue, "editor", editing.oldValue);
      }
      source = "cellEditor.isCancelAfterEnd";
      if (editing.editor.isCancelAfterEnd?.(newValue)) {
        return Promise.resolve(this.finishCellStop(editing, true, editing.oldValue));
      }
    } catch (error) {
      this.core.reportError(error, source, { colId: editing.column.id, rowId: editing.node.id });
      if (this.cellEditing === editing) this.showError(editing.editor, error instanceof Error ? error.message : String(error));
      return Promise.resolve(false);
    }

    if (this.cellEditing !== editing) return Promise.resolve(false);
    const changes = [{ node: editing.node, column: editing.column, oldValue: editing.oldValue, newValue }];
    const guard = this.core.inputService.guardChanges(changes);
    if (this.cellEditing !== editing) return Promise.resolve(false);
    const token = ++this.stopToken;
    const current = () => token === this.stopToken && this.cellEditing === editing && guard();
    const finish = (errors: Array<{ colId: string; message: string }>): boolean => {
      if (!current()) {
        if (token === this.stopToken && this.cellEditing === editing) this.finishCellStop(editing, true, editing.oldValue);
        return false;
      }
      if (errors.length) {
        this.setCellBusy(editing, false);
        this.showError(editing.editor, errors[0].message);
        return false;
      }
      return this.finishCellStop(editing, false, newValue);
    };
    return this.validateStop(changes, current, finish, () => this.setCellBusy(editing, true));
  }

  stopRowAsync(cancel = false): Promise<boolean> {
    const row = this.rowEditing;
    if (!row) return Promise.resolve(false);
    if (cancel) {
      this.stopToken++;
      this.stopPromise = null;
      return Promise.resolve(this.finishRowStop(row, true));
    }
    return this.prepareStop(row, () => this.commitRowEditors(row));
  }

  private commitRowEditors(row: RowEditingState): Promise<boolean> {
    for (const draft of row.drafts.values()) {
      if (!this.captureRowDraft(draft) || this.rowEditing !== row) return Promise.resolve(false);
    }
    const changes: InputChange[] = [];
    for (const draft of row.drafts.values()) {
      if (Object.is(draft.oldValue, draft.value)) continue;
      try {
        const newValue = parseColumnValue(this.core, row.node, draft.column, draft.value, "editor", draft.oldValue);
        if (newValue !== undefined && !Object.is(draft.oldValue, newValue)) changes.push({ node: row.node, column: draft.column, oldValue: draft.oldValue, newValue });
      }
      catch (error) {
        this.core.reportError(error, "valueParser", { colId: draft.column.id, rowId: row.node.id });
        if (this.rowEditing === row) this.showRowErrors(row, [{ draft, message: error instanceof Error ? error.message : String(error) }]);
        return Promise.resolve(false);
      }
    }
    if (changes.length === 0) return Promise.resolve(this.finishRowStop(row, false, changes));
    if (this.rowEditing !== row) return Promise.resolve(false);
    const changed = changes.map(change => row.drafts.get(change.column.id)!);
    const rawValues = changed.map(draft => draft.value);
    const guard = this.core.inputService.guardChanges(changes);
    if (this.rowEditing !== row) return Promise.resolve(false);
    const token = ++this.stopToken;
    const current = () => token === this.stopToken && this.rowEditing === row && guard();
    for (const draft of changed) draft.error = undefined;
    const finish = (errors: Array<{ colId: string; message: string }>): boolean => {
      if (!current()) {
        if (token === this.stopToken && this.rowEditing === row) this.finishRowStop(row, true);
        return false;
      }
      if (errors.length) {
        this.showRowErrors(row, errors.map(({ colId, message }) => ({ draft: row.drafts.get(colId) ?? changed[0], message })));
        return false;
      }
      if (changed.some((draft, index) => !Object.is(draft.value, rawValues[index]))) {
        row.validating = false;
        this.setRowBusy(row, false);
        return false;
      }
      return this.finishRowStop(row, false, changes);
    };
    return this.validateStop(changes, current, finish, () => {
      row.validating = true;
      this.setRowBusy(row, true);
    });
  }

  /** A callback cannot submit its own session again while the first call is still preparing it. */
  private prepareStop(session: CellEditingState | RowEditingState, commit: () => Promise<boolean>): Promise<boolean> {
    if (this.stopPromise) return this.stopPromise;
    if (this.preparingStop === session) return Promise.resolve(false);
    const previous = this.preparingStop;
    this.preparingStop = session;
    try { return commit(); }
    finally { this.preparingStop = previous; }
  }

  private validateStop(
    changes: readonly InputChange[],
    current: () => boolean,
    finish: (errors: Array<{ colId: string; message: string }>) => boolean,
    beginBusy: () => void
  ): Promise<boolean> {
    const token = this.stopToken;
    const validation = this.core.inputService.validateChanges(changes, current);
    if (!isPromise(validation)) return Promise.resolve(finish(validation));
    // Validation hooks can synchronously cancel this session and submit a different editor.
    if (token !== this.stopToken) {
      void Promise.resolve(validation).catch(() => undefined);
      return Promise.resolve(false);
    }
    const task = validation.then(finish).finally(() => {
      if (this.stopPromise === task) this.stopPromise = null;
    });
    this.stopPromise = task;
    beginBusy();
    return task;
  }

  private finishCellStop(editing: CellEditingState, cancel: boolean, newValue: any): boolean {
    if (this.cellEditing !== editing) return false;
    const change = { node: editing.node, column: editing.column, oldValue: editing.oldValue, newValue };
    const changed = !cancel && newValue !== undefined && !Object.is(editing.oldValue, newValue);
    if (changed) {
      const failure = this.core.inputService.commitChanges([change], () => !this.core.isDisposed());
      // A public valueSetter can synchronously cancel this edit and open another.
      if (this.cellEditing !== editing) return false;
      if (failure) {
        this.setCellBusy(editing, false);
        this.showError(editing.editor, failure.message);
        return false;
      }
    }
    // User callbacks below may open a new editor and submit its own stop task.
    this.cellEditing = null;
    this.stopPromise = null;
    editing.confirmButton.parentElement?.remove();
    if (changed) this.core.notifyCellValueChanged(editing.node, editing.column, editing.oldValue, newValue);
    this.destroyMountedEditor(editing);

    if (this.core.isDisposed()) return true;

    this.core.emit("cellEditingStopped", {
      rowIndex: editing.node.rowIndex,
      colId: editing.column.id,
      rowNode: editing.node,
      oldValue: editing.oldValue,
      newValue: changed ? newValue : editing.oldValue
    });
    const rowIndex = editing.node.rowIndex;
    refreshEditedRows(this.core, rowIndex >= 0 ? [rowIndex] : []);
    return true;
  }

  private finishRowStop(row: RowEditingState, cancelled: boolean, values: readonly InputChange[] = []): boolean {
    if (this.rowEditing !== row) return false;
    const changes = cancelled ? [] : this.commitRowDrafts(row, values);
    if (changes == null || this.rowEditing !== row) return false;
    // Detach this session before cleanup can cancel or replace it synchronously.
    this.rowEditing = null;
    this.stopPromise = null;
    for (const draft of row.drafts.values()) {
      // Canonical changes were validated separately; raw drafts may have been remounted meanwhile.
      this.unmountRowDraft(draft, false);
    }

    if (this.core.isDisposed()) return true;

    const rowIndex = this.currentRowIndex(row);
    this.core.emit("rowEditingStopped", {
      rowIndex,
      rowNode: row.node,
      data: row.node.data!,
      cancelled,
      changes
    });
    refreshEditedRows(this.core, rowIndex >= 0 ? [rowIndex] : []);
    return true;
  }

  private commitRowDrafts(
    row: RowEditingState, changes: readonly InputChange[]
  ): Array<{ colId: string; oldValue: unknown; newValue: unknown }> | null {
    if (changes.length === 0) return [];
    const failure = this.core.inputService.commitChanges(changes, () => !this.core.isDisposed());
    if (failure) {
      this.showRowErrors(row, [{ draft: row.drafts.get(failure.colId) ?? row.drafts.get(changes[0].column.id)!, message: failure.message }]);
      return null;
    }
    const scope = this.core.inputService.captureScope(changes);
    this.core.undoService.beginBatch();
    try {
      for (const change of changes) {
        if (!scope()) break;
        this.core.notifyCellValueChanged(row.node, change.column, change.oldValue, change.newValue);
      }
    } finally { this.core.undoService.endBatch(); }
    return changes.map(({ column, oldValue, newValue }) => ({ colId: column.id, oldValue, newValue }));
  }

  private mountRowDraft(rowIndex: number, row: RowEditingState, draft: RowDraft, cell: HTMLElement): boolean {
    const editor = this.createCellEditor(row.node, draft.column, rowIndex, draft.value, null);
    if (!editor) return false;
    this.mountEditor(editor, cell);

    const keydown = (event: KeyboardEvent) => this.onRowEditorKeyDown(event, row, draft);
    const input = () => {
      try {
        draft.value = editor.getValue();
        draft.error = undefined;
      } catch {
        // getValue is retried at commit and reported with column context there.
      }
    };
    editor.el.addEventListener("keydown", keydown);
    editor.el.addEventListener("input", input);
    draft.mounted = { editor, cell, keydown, input };
    if (draft.error) this.showError(editor, draft.error);
    if (row.validating) this.setEditorBusy(editor.el, true);
    return true;
  }

  private mountEditor(editor: ICellEditor, cell: HTMLElement, cellEdit = false): void {
    cleanupCellContent(this.core, cell);
    const shell = el("div", cellEdit ? "mach-cell-editor-shell" : "mach-row-editor-shell");
    shell.appendChild(editor.el);
    cell.replaceChildren(shell);
    cell.classList.add("mach-cell--editing");
    if (!cellEdit) cell.classList.add("mach-cell--row-editing");
    cell.removeAttribute("title");
  }

  /** Keep a wide editor readable without changing its logical cell width or popup containing block. */
  private fitEditorShell(cell: HTMLElement, viewport: HTMLElement, anchor: DOMRect, clip: DOMRect): void {
    const shell = cell.firstElementChild as HTMLElement;
    if (anchor.width > viewport.clientWidth || anchor.left < clip.left) {
      const style = getComputedStyle(cell);
      shell.style.maxWidth = `${Math.max(0, viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))}px`;
      shell.style.marginLeft = `${Math.max(0, clip.left - anchor.left)}px`;
      shell.style.marginRight = "auto";
    } else if (shell.style.maxWidth) {
      shell.style.maxWidth = shell.style.marginRight = shell.style.marginLeft = "";
    }
  }

  private positionRowEditors(row: RowEditingState): void {
    // Virtualization bounds this set; do not walk drafts for every editable column while scrolling.
    for (const shell of this.core.skeleton.root.querySelectorAll<HTMLElement>(".mach-row--editing .mach-row-editor-shell")) {
      const cell = shell.parentElement!;
      const draft = row.drafts.get(cell.dataset.colId!);
      if (draft?.mounted?.cell !== cell) continue;
      const viewport = this.core.skeleton.bodyViewports[draft.column.pinned ?? "center"];
      if (parseFloat(cell.style.width) <= viewport.clientWidth && parseFloat(cell.style.left) >= viewport.scrollLeft && !shell.style.maxWidth) continue;
      this.fitEditorShell(cell, viewport, cell.getBoundingClientRect(), viewport.getBoundingClientRect());
    }
  }

  /** Existing layout/scroll passes fit only mounted editors; idle grids read no DOM here. */
  positionCellControls(): void {
    if (this.rowEditing) this.positionRowEditors(this.rowEditing);
    if (!this.cellEditing) return;
    const { cell, column, confirmButton } = this.cellEditing;
    const root = this.core.skeleton.root;
    // Structural column changes can replace the original pooled cell during validation.
    if (!root.contains(cell)) { void this.stopAsync(true); return; }
    const controls = confirmButton.parentElement!;
    const viewport = this.core.skeleton.bodyViewports[column.pinned ?? "center"];
    const anchor = cell.getBoundingClientRect();
    const clip = viewport.getBoundingClientRect();
    this.fitEditorShell(cell, viewport, anchor, clip);
    const bounds = root.getBoundingClientRect();
    const size = controls.getBoundingClientRect();
    const right = clip.left + viewport.clientWidth;
    const bottom = clip.top + viewport.clientHeight;
    const top = anchor.top - size.height - 2 >= clip.top ? anchor.top - size.height - 2 : anchor.bottom + 2;
    // A natural one-row grid can grow a small action footer; its row spacer/cap stays unchanged.
    const flow = this.core.gridOptions.domLayout === "autoHeight" && top + size.height > bottom;
    controls.style.position = flow ? "static" : "";
    // The footer keeps the toolbar's intrinsic width; switching positioning needs no second layout read.
    const width = size.width;
    controls.style.visibility = (flow || width <= viewport.clientWidth && top + size.height <= bottom) &&
      anchor.right > clip.left && anchor.left < right && anchor.bottom > clip.top && anchor.top < bottom ? "" : "hidden";
    controls.style.left = `${clamp(anchor.right - width, clip.left, Math.max(clip.left, right - width)) - bounds.left - root.clientLeft}px`;
    controls.style.top = `${top - bounds.top - root.clientTop}px`;
  }

  private unmountRowDraft(draft: RowDraft, capture = true): void {
    const mounted = draft.mounted;
    // Value/error callbacks can stop the row while this virtual cell is released.
    draft.mounted = null;
    if (!mounted) return;
    if (capture) this.captureRowDraft(draft, mounted);
    this.destroyMountedEditor(mounted);
  }

  private captureRowDraft(draft: RowDraft, mounted = draft.mounted): boolean {
    // A virtualized editor that failed to read cannot silently submit its stale draft.
    if (!mounted) return !draft.readFailed;
    try {
      const next = mounted.editor.getValue();
      if (next !== undefined) draft.value = next;
      draft.readFailed = false;
      return true;
    } catch (error) {
      const row = this.rowEditing;
      draft.readFailed = true;
      this.core.reportError(error, "cellEditor.getValue", { colId: draft.column.id, rowId: row?.node.id });
      if (row && row === this.rowEditing) this.showRowErrors(row, [{ draft, message: error instanceof Error ? error.message : String(error) }]);
      return false;
    }
  }

  private createCellEditor(
    node: RowNode<any>,
    column: Column,
    rowIndex: number,
    value: any,
    keyPress?: string | null
  ): ICellEditor | null {
    const def = column.colDef;
    let editor: ICellEditor;
    try {
      const params = {
        api: this.core.api,
        colDef: def,
        column,
        node,
        data: node.data,
        value,
        rowIndex,
        keyPress
      };
      if (typeof def.cellEditor === "function") {
        editor = def.cellEditor(params);
      } else if (typeof def.cellEditor === "string" && !["text", "number", "date", "select"].includes(def.cellEditor)) {
        editor = this.core.resolveCellEditor(def.cellEditor)?.(params) ?? createEditor(column, value, keyPress);
      } else {
        editor = createEditor(column, value, keyPress);
      }
    } catch (error) {
      this.core.reportError(error, "cellEditor", { colId: column.id, rowId: node.id });
      return null;
    }
    if (!editor || !(editor.el instanceof HTMLElement)) {
      this.core.reportError(new Error("cellEditor.el must be an HTMLElement"), "cellEditor", {
        colId: column.id,
        rowId: node.id
      });
      return null;
    }
    try {
      if (editor.isCancelBeforeStart?.()) {
        editor.destroy?.();
        return null;
      }
    } catch (error) {
      this.core.reportError(error, "cellEditor.isCancelBeforeStart", { colId: column.id, rowId: node.id });
      try { editor.destroy?.(); } catch { void 0; }
      return null;
    }
    return editor;
  }

  private showRowErrors(row: RowEditingState, errors: Array<{ draft: RowDraft; message: string }>): void {
    row.validating = false;
    this.setRowBusy(row, false);
    for (const { draft, message } of errors) {
      draft.error = message;
      if (draft.mounted) this.showError(draft.mounted.editor, message);
    }
    errors[0].draft.mounted?.editor.focus?.();
  }

  private showError(editor: ICellEditor, message: string): void {
    const editorEl = editor.el;
    editorEl.classList.add("mach-editor-invalid");
    editorEl.setAttribute("title", message);
    editorEl.setAttribute("aria-invalid", "true");
    this.setEditorBusy(editorEl, false);
    const input = editorEl.querySelector(
      ".mach-select-trigger, input:not([type='hidden']), select:not([hidden]), textarea"
    ) ?? editorEl;
    (input as HTMLElement).focus?.();
    const clear = () => {
      editorEl.classList.remove("mach-editor-invalid");
      editorEl.removeAttribute("title");
      editorEl.removeAttribute("aria-invalid");
    };
    editorEl.addEventListener("input", clear, { once: true });
  }

  private setCellBusy(editing: CellEditingState, busy: boolean): void {
    this.setEditorBusy(editing.editor.el, busy);
    editing.confirmButton.disabled = busy;
    editing.cancelButton.disabled = false;
  }

  private setRowBusy(row: RowEditingState, busy: boolean): void {
    for (const draft of row.drafts.values()) {
      const editorEl = draft.mounted?.editor.el;
      if (editorEl) this.setEditorBusy(editorEl, busy);
    }
  }

  private setEditorBusy(editorEl: HTMLElement, busy: boolean): void {
    editorEl.classList.toggle("mach-editor-validating", busy);
    if (busy) editorEl.setAttribute("aria-busy", "true");
    else editorEl.removeAttribute("aria-busy");
    editorEl.inert = busy;
  }

  private focusEditor(editor: ICellEditor, column: Column, node: RowNode<any>): void {
    try {
      editor.focus?.();
    } catch (error) {
      this.core.reportError(error, "cellEditor.focus", { colId: column.id, rowId: node.id });
    }
  }

  private destroyMountedEditor(mounted: MountedEditor): void {
    mounted.editor.el.removeEventListener("keydown", mounted.keydown);
    if (mounted.input) mounted.editor.el.removeEventListener("input", mounted.input);
    this.setEditorBusy(mounted.editor.el, false);
    // Another editor may already own a remaining draft's reused cell.
    if (mounted.cell.contains(mounted.editor.el)) {
      mounted.cell.classList.remove("mach-cell--editing", "mach-cell--row-editing", "mach-cell--error");
    }
    try {
      mounted.editor.destroy?.();
    } catch (error) {
      this.core.reportError(error, "cellEditor.destroy", { colId: mounted.cell.dataset.colId });
    }
  }

  private currentRowIndex(row: RowEditingState): number {
    return row.node.rowIndex >= 0 ? row.node.rowIndex : row.rowIndex;
  }

  private onCellEditorKeyDown = (event: KeyboardEvent): void => {
    if (!this.cellEditing || event.isComposing || event.keyCode === 229) return;
    if (event.key !== "Enter" && event.key !== "Escape" && event.key !== "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Tab") {
      const current = this.cellEditing;
      const next = this.core.keyboardService.nextEditable(current.node.rowIndex, current.column.id, event.shiftKey ? -1 : 1);
      if (next) this.start(next.rowIndex, next.column, null, true);
      else void this.stopAsync(false);
    } else void this.stopAsync(event.key === "Escape");
  };

  private onRowEditorKeyDown(event: KeyboardEvent, row: RowEditingState, draft: RowDraft): void {
    if (this.rowEditing !== row) return;
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      void this.stopRowAsync(event.key === "Escape");
      return;
    }
    if (event.key !== "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    this.captureRowDraft(draft);
    const drafts = [...row.drafts.values()];
    const currentIndex = drafts.indexOf(draft);
    const direction = event.shiftKey ? -1 : 1;
    for (let offset = 1; offset <= drafts.length; offset++) {
      const next = drafts[(currentIndex + direction * offset + drafts.length) % drafts.length];
      if (!next.mounted) continue;
      this.focusEditor(next.mounted.editor, next.column, row.node);
      break;
    }
  }

  destroy(): void {
    void this.stopAsync(true);
  }
}
