import type { GridCore } from "../core/gridCore";
import { isDataRow } from "../types/row";
import type { Column } from "./column";
import type { TooltipParams } from "../types/params";
import { mountPortal, unmountThemedPortal, bindListeners, el, positionAnchoredPortal } from "../lib/dom";
import { formatCellValue } from "../render/cellContent";

type TooltipContext = Pick<
  GridCore<any>,
  | "columnModel"
  | "api"
  | "readCellValue"
  | "isDisposed"
  | "gridOptions"
  | "reportError"
  | "rowModel"
  | "skeleton"
>;

/** @internal Tooltip DOM and cleanup stay with the grid. */
export class TooltipService {
  private panel: HTMLElement | null = null;
  private showTimer = 0;
  private currentCell: HTMLElement | null = null;

  constructor(private core: TooltipContext) {}

  init(): void {
    bindListeners(this.core.skeleton.bodyEl, true, { mouseover: this.onMouseOver, mouseleave: this.onBodyLeave });
  }

  destroy(): void {
    this.hide();
    bindListeners(this.core.skeleton.bodyEl, false, { mouseover: this.onMouseOver, mouseleave: this.onBodyLeave });
  }

  hide(): void {
    this.clearTimers();
    this.removePanel();
    this.currentCell = null;
  }

  private clearTimers(): void {
    if (this.showTimer) {
      clearTimeout(this.showTimer);
      this.showTimer = 0;
    }
  }

  private removePanel(): void {
    unmountThemedPortal(this.panel);
    this.panel = null;
  }

  private resolveCell(cell: HTMLElement): { node: import("../types/row").RowNode<any>; column: Column; index: number } | null {
    const colId = cell.dataset.colId ?? "";
    const index = Number(cell.closest<HTMLElement>(".mach-row")?.dataset.index);
    if (Number.isNaN(index)) return null;
    const node = this.core.rowModel.getDisplayedRow(index);
    const column = colId ? this.core.columnModel.getColumn(colId) : undefined;
    if (!column || !isDataRow(node)) return null;
    return { node, column, index };
  }

  private createParams(
    node: import("../types/row").RowNode<any>,
    column: Column,
    index: number
  ): TooltipParams<any> {
    return {
      data: node.data, node, api: this.core.api, colId: column.id,
      value: this.core.readCellValue(node, column),
      formatted: formatCellValue(this.core, node, column), rowIndex: index
    };
  }

  private hasTooltipValue(params: TooltipParams<any>, column: Column): boolean {
    const getter = column.colDef.tooltipValueGetter;
    if (!getter) return Boolean(params.formatted);
    try {
      getter({ ...params, colDef: column.colDef, column });
    } catch (error) {
      this.core.reportError(error, "tooltipValueGetter", { colId: column.id, rowId: params.node.id });
    }
    return true;
  }

  private onMouseOver = (e: MouseEvent): void => {
    if (this.core.isDisposed()) return;
    if (!this.core.gridOptions.tooltipComponent) return;
    const target = e.target as HTMLElement;
    const cell = target.closest<HTMLElement>(".mach-cell");
    if (!cell || cell === this.currentCell) return;

    this.clearTimers();
    this.removePanel();
    this.currentCell = cell;
    const resolved = this.resolveCell(cell);
    if (!resolved) return;
    if (cell.classList.contains("mach-cell--editing")) return;
    const params = this.createParams(resolved.node, resolved.column, resolved.index);
    if (!this.hasTooltipValue(params, resolved.column)) return;

    this.showTimer = window.setTimeout(() => {
      if (this.core.isDisposed() || this.currentCell !== cell) return;
      this.showPanel(cell, params);
    }, Math.max(0, this.core.gridOptions.tooltipShowDelay));
  };

  private onBodyLeave = (): void => {
    this.hide();
  };

  private showPanel(cell: HTMLElement, params: TooltipParams<any>): void {
    this.removePanel();
    const component = this.core.gridOptions.tooltipComponent;
    if (!component) return;

    const panel = el("div", "mach-tooltip");
    panel.setAttribute("role", "tooltip");
    let content: string | HTMLElement;
    try {
      content = component(params);
    } catch (err) {
      this.core.reportError(err, "tooltipComponent", { colId: params.colId, rowIndex: params.rowIndex });
      return;
    }
    if (typeof content === "string") {
      panel.textContent = content;
    } else {
      panel.appendChild(content);
    }

    mountPortal(panel, cell, this.core.skeleton.root);
    this.panel = panel;
    positionAnchoredPortal(panel, cell, 6);
  }
}
