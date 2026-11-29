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
  | "api"
  | "readCellValue"
  | "getLocaleText"
  | "gridOptions"
  | "pasteFromSystemClipboard"
  | "reportError"
  | "rowModel"
  | "skeleton"
>;

/** @internal Consumers configure menu items without receiving this service. */
export class ContextMenuService {
  private panel: HTMLElement | null = null;
  private previousFocus: HTMLElement | null = null;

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

  open(x: number, y: number, anchor?: { rowIndex: number; colId: string }): void {
    this.close();
    const resolved = this.resolveAnchor(anchor);
    if (!resolved) return;
    const panel = el("div", "mach-context-menu");
    panel.setAttribute("role", "menu");
    if (this.core.gridOptions.getContextMenuItems) {
      const items = this.readCustomItems(resolved.node, resolved.column);
      if (!items || !this.populateCustomPanel(panel, items, resolved.node, resolved.column)) return;
    } else {
      this.populateDefaultPanel(panel);
    }
    for (const button of panel.querySelectorAll("button")) button.setAttribute("role", "menuitem");
    const root = this.core.skeleton.root;
    const active = root.ownerDocument.activeElement;
    this.previousFocus = active instanceof HTMLElement && root.contains(active) ? active : root;
    mountPortal(panel, root, root);
    this.panel = panel;
    positionAnchoredPortal(panel, { left: x, top: y, bottom: y }, 0);
    panel.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    bindDismissListeners(true, this.docMouseDown, this.docKeyDown);
  }

  close(restoreFocus = false): void {
    if (!this.panel) return;
    unmountThemedPortal(this.panel);
    this.panel = null;
    bindDismissListeners(false, this.docMouseDown, this.docKeyDown);
    if (restoreFocus && this.previousFocus?.isConnected) this.previousFocus.focus({ preventScroll: true });
    this.previousFocus = null;
  }

  destroy(): void {
    this.close();
  }

  private docMouseDown = (e: MouseEvent): void => {
    if (this.panel && !this.panel.contains(e.target as Node)) this.close();
  };

  private docKeyDown = (e: KeyboardEvent): void => {
    if (this.panel) handlePortalMenuKey(e, this.panel, (restoreFocus) => this.close(restoreFocus));
  };
}
