import type { GridCore } from "../core/gridCore";
import { isDataRow } from "../types/row";
import type { Column } from "./column";
import type { TooltipParams } from "../types/params";
import { mountPortal, unmountThemedPortal, bindListeners, el, nextUid, positionAnchoredPortal } from "../lib/dom";
import { hasOwnOption } from "../lib/optionValues";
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
  private currentHeader: HTMLElement | null = null;
  private stopHeaders?: () => void;
  private stopHeaderInteraction?: () => void;

  constructor(private core: TooltipContext) {}

  init(): void {
    bindListeners(this.core.skeleton.bodyEl, true, { mouseover: this.onMouseOver, mouseleave: this.onBodyLeave });
    this.refreshHeaders();
  }

  destroy(): void {
    this.hide();
    this.stopHeaders?.();
    this.stopHeaders = undefined;
    bindListeners(this.core.skeleton.bodyEl, false, { mouseover: this.onMouseOver, mouseleave: this.onBodyLeave });
  }

  hide(): void {
    this.clearTimers();
    this.stopHeaderInteraction?.();
    this.stopHeaderInteraction = undefined;
    this.removePanel();
    this.currentCell = null;
    this.currentHeader = null;
  }

  dismissHeader(): void {
    if (this.currentHeader) this.hide();
  }

  refreshHeaders(): void {
    if (!this.core.gridOptions.headerTooltips) {
      this.dismissHeader();
      this.stopHeaders?.();
      this.stopHeaders = undefined;
      return;
    }
    this.stopHeaders ??= this.bindHeaders();
    if (this.currentHeader && this.panel) this.showHeader(this.currentHeader);
  }

  private bindHeaders(): () => void {
    const header = this.core.skeleton.headerEl;
    const handlers = {
      mouseover: (event: MouseEvent) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const cell = target.closest(".mach-header-label")?.closest<HTMLElement>(".mach-header-cell--leaf");
        if (cell && cell !== this.currentHeader) this.startHeader(cell, false);
      },
      mouseout: (event: MouseEvent) => this.leaveHeader(event),
      focusin: (event: FocusEvent) => {
        const target = event.target;
        if (target instanceof HTMLElement && target.matches(".mach-header-cell--leaf:focus-visible")) {
          this.startHeader(target, true);
        }
      },
      focusout: (event: FocusEvent) => {
        if (event.target === this.currentHeader) this.hide();
      },
      pointerdown: () => this.dismissHeader()
    };
    bindListeners(header, true, handlers);
    return () => bindListeners(header, false, handlers);
  }

  private getHeaderText(header: HTMLElement): string | undefined {
    if (this.core.isDisposed() || !header.isConnected) return;
    const map = this.core.gridOptions.headerTooltips;
    const column = this.core.columnModel.getColumn(header.dataset.colId ?? "");
    if (!column || column.colDef.headerTooltip !== undefined || !map) return;
    const { field } = column.colDef;
    const value = field != null && hasOwnOption(map, field) ? map[field]
      : hasOwnOption(map, column.id) ? map[column.id] : undefined;
    return typeof value === "string" && value.trim() ? value : undefined;
  }

  private startHeader(header: HTMLElement, focused: boolean): void {
    if (!this.getHeaderText(header)) return this.dismissHeader();
    this.hide();
    this.currentHeader = header;
    const close = () => this.dismissHeader();
    const events = {
      keydown: (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
        if (this.panel) {
          event.preventDefault();
          event.stopPropagation();
        }
        close();
      },
      scroll: close, resize: close
    };
    bindListeners(window, true, events, true);
    this.stopHeaderInteraction = () => {
      this.unlinkHeader(header);
      bindListeners(window, false, events, true);
    };
    if (focused) this.showHeader(header);
    else this.showTimer = window.setTimeout(() => this.showHeader(header), this.core.gridOptions.tooltipShowDelay);
  }

  private leaveHeader(event: MouseEvent): void {
    const header = this.currentHeader;
    if (!header || header.matches(":focus-visible")) return;
    const next = event.relatedTarget;
    if (next instanceof Node && (next === header || header.querySelector(".mach-header-label")?.contains(next) || this.panel?.contains(next))) return;
    this.hide();
  }

  private showHeader(header: HTMLElement): void {
    if (header !== this.currentHeader) return;
    const content = this.getHeaderText(header);
    if (content === undefined) return this.hide();
    const panel = this.panel ?? this.createHeaderPanel(header);
    panel.textContent = content;
    if (!panel.isConnected) this.mountPanel(panel, header);
    else positionAnchoredPortal(panel, header, 0);
  }

  private createHeaderPanel(header: HTMLElement): HTMLElement {
    const panel = el("div", "mach-tooltip mach-tooltip--header");
    panel.id = nextUid("mach-header-tip");
    const description = header.getAttribute("aria-describedby");
    header.setAttribute("aria-describedby", description ? `${description} ${panel.id}` : panel.id);
    panel.addEventListener("mouseleave", event => this.leaveHeader(event));
    return panel;
  }

  private unlinkHeader(header: HTMLElement): void {
    const id = this.panel?.id;
    if (!id) return;
    const describedBy = header.getAttribute("aria-describedby")?.split(/\s+/).filter(existing => existing !== id).join(" ");
    if (describedBy) header.setAttribute("aria-describedby", describedBy);
    else header.removeAttribute("aria-describedby");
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

    this.hide();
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

    this.mountPanel(panel, cell, 6);
  }

  private mountPanel(panel: HTMLElement, anchor: HTMLElement, gap = 0): void {
    panel.setAttribute("role", "tooltip");
    mountPortal(panel, anchor, this.core.skeleton.root);
    this.panel = panel;
    positionAnchoredPortal(panel, anchor, gap);
  }
}
