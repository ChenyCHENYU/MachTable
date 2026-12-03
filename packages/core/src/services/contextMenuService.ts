import type { GridCore } from "../core/gridCore";
import type { Column } from "./column";
import type { ContextMenuItem } from "../types/params";
import type { RowNode } from "../types/row";
import { mountPortal, unmountThemedPortal, bindDismissListeners, el, handlePortalMenuKey, positionAnchoredPortal, textButton } from "../lib/dom";

type ContextMenuContext = Pick<
  GridCore<any>,
  | "bodyRenderer"
  | "clearRangeValues"
  | "columnModel"
  | "copyActiveRange"
  | "eventBus"
  | "api"
  | "readCellValue"
  | "getLocaleText"
  | "gridOptions"
  | "isDisposed"
  | "pasteFromSystemClipboard"
  | "reportError"
  | "rowModel"
  | "skeleton"
>;

/** @internal Consumers configure menu items without receiving this service. */
export class ContextMenuService {
  private detachMenu?: (restoreFocus?: boolean) => void;

  constructor(private core: ContextMenuContext) {}

  private resolveAnchor(anchor?: { rowIndex: number; colId: string }): { node: RowNode<any>; column: Column } | null {
    if (anchor) {
      const node = this.core.rowModel.getDisplayedRow(anchor.rowIndex);
      const column = this.core.columnModel.getColumn(anchor.colId);
      return node && column ? { node, column } : null;
    }
    const range = this.core.bodyRenderer.getNormalizedRangeOrFocus();
    if (!range) return null;
    const node = this.core.rowModel.getDisplayedRow(range.r1);
    const column = this.core.columnModel.getOrderedVisible()[range.c1];
    return node && column ? { node, column } : null;
  }

  private readCustomItems(node: RowNode<any>, column: Column): readonly ContextMenuItem[] | null {
    const getter = this.core.gridOptions.getContextMenuItems;
    if (!getter) return null;
    try {
      return getter({
        data: node.data, node, api: this.core.api, colId: column.id,
        value: this.core.readCellValue(node, column), rowIndex: node.rowIndex
      }) ?? null;
    } catch (error) {
      this.core.reportError(error, "getContextMenuItems", { colId: column.id, rowId: node.id });
      return null;
    }
  }

  private populateCustomPanel(
    panel: HTMLElement,
    items: readonly ContextMenuItem[],
    node: RowNode<any>,
    column: Column
  ): boolean {
    let hasEnabled = false;
    for (const item of items) {
      if (item.separator) {
        panel.appendChild(el("div", "mach-context-menu-separator"));
        continue;
      }
      const button = el("button", "mach-context-menu-item");
      button.type = "button";
      button.textContent = item.label ?? "";
      if (item.danger) button.classList.add("mach-context-menu-item--danger");
      button.disabled = item.disabled === true;
      if (!button.disabled) {
        hasEnabled = true;
        button.addEventListener("click", () => this.runCustomItem(item, node, column));
      }
      panel.appendChild(button);
    }
    return hasEnabled;
  }

  private runCustomItem(item: ContextMenuItem, node: RowNode<any>, column: Column): void {
    this.close();
    try {
      item.action?.();
    } catch (error) {
      this.core.reportError(error, "contextMenu.action", { colId: column.id, rowId: node.id });
    }
  }

  private populateDefaultPanel(panel: HTMLElement): void {
    const core = this.core;
    const appendAction = (label: "menuCopy" | "menuPaste" | "menuClearContents", action: () => void) => {
      panel.append(textButton("mach-context-menu-item", core.getLocaleText(label), () => {
        action();
        this.close();
      }));
    };
    if (!core.gridOptions.suppressClipboard) {
      appendAction("menuCopy", () => void core.copyActiveRange());
      appendAction("menuPaste", () => void core.pasteFromSystemClipboard());
    }
    appendAction("menuClearContents", () => {
      const active = core.bodyRenderer.getNormalizedRangeOrFocus();
      if (active) core.clearRangeValues(active);
    });
  }

  private captureTarget(node: RowNode<any>): () => boolean {
    const { bodyRenderer, columnModel, rowModel } = this.core;
    const { data, rowIndex } = node;
    const revision = rowModel.getDataRevision();
    const display = rowModel.getDisplayRevision();
    const columns = columnModel.getOrderedVisible();
    const range = bodyRenderer.getNormalizedRangeOrFocus();
    return () => {
      if (rowModel.getDataRevision() !== revision || rowModel.getDisplayRevision() !== display ||
        rowModel.getDisplayedRow(rowIndex) !== node || node.data !== data || columnModel.getOrderedVisible() !== columns) return false;
      const active = bodyRenderer.getNormalizedRangeOrFocus();
      return range && active
        ? range.r1 === active.r1 && range.r2 === active.r2 && range.c1 === active.c1 && range.c2 === active.c2
        : range === active;
    };
  }

  private mountMenu(panel: HTMLElement, current: () => boolean, x: number, y: number): void {
    const root = this.core.skeleton.root;
    const active = root.ownerDocument.activeElement;
    const previousFocus = active instanceof HTMLElement && root.contains(active) ? active : root;
    const detach = (restoreFocus = false) => {
      if (this.detachMenu !== detach) return;
      this.detachMenu = undefined;
      unmountThemedPortal(panel);
      bindDismissListeners(false, onPointer, onKey);
      off.forEach(remove => remove());
      if (restoreFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
    const onPointer = (event: MouseEvent) => {
      if (!panel.contains(event.target as Node)) detach();
    };
    const onKey = (event: KeyboardEvent) => handlePortalMenuKey(event, panel, detach);
    const check = () => {
      if (this.detachMenu === detach && !current()) detach(panel.contains(root.ownerDocument.activeElement));
    };
    mountPortal(panel, root, root);
    positionAnchoredPortal(panel, { left: x, top: y, bottom: y }, 0);
    this.detachMenu = detach;
    const events = ["modelUpdated", "paginationChanged", "displayedColumnsChanged", "rangeSelectionChanged"] as const;
    const off = events.map(event => this.core.eventBus.on(event, check));
    // An earlier model listener can activate an old button before this menu's listener runs.
    panel.addEventListener("click", event => {
      check();
      if (this.detachMenu !== detach) event.stopPropagation();
    }, true);

    bindDismissListeners(true, onPointer, onKey);
    panel.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }

  open(x: number, y: number, anchor?: { rowIndex: number; colId: string }): void {
    this.close();
    const resolved = this.resolveAnchor(anchor);
    if (!resolved) return;
    const current = this.captureTarget(resolved.node);
    const panel = el("div", "mach-context-menu");
    panel.setAttribute("role", "menu");
    if (this.core.gridOptions.getContextMenuItems) {
      const items = this.readCustomItems(resolved.node, resolved.column);
      if (!items || !this.populateCustomPanel(panel, items, resolved.node, resolved.column)) return;
    } else {
      this.populateDefaultPanel(panel);
    }
    if (this.core.isDisposed() || this.detachMenu || !current()) return;
    for (const button of panel.querySelectorAll("button")) button.setAttribute("role", "menuitem");
    this.mountMenu(panel, current, x, y);
  }

  close(restoreFocus = false): void {
    this.detachMenu?.(restoreFocus);
  }

  destroy(): void {
    this.close();
  }
}
