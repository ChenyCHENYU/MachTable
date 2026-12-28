import type { GridCore } from "../core/gridCore";
import { isDataRow } from "../types/row";
import type { TooltipParams } from "../types/params";
import { mountPortal, unmountThemedPortal, bindListeners, el, nextUid, positionAnchoredPortal } from "../lib/dom";
import { hasOwnOption } from "../lib/optionValues";
import { formatCellValueWith } from "../render/cellContent";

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
    this.bindBody(true);
    this.refreshHeaders();
  }

  destroy(): void {
    this.hide();
    this.stopHeaders?.();
    this.stopHeaders = undefined;
    this.bindBody(false);
  }

  private bindBody(active: boolean): void {
    bindListeners(this.core.skeleton.bodyEl, active, { mouseover: this.onMouseOver, mouseleave: this.hide });
  }

  hide = (): void => {
    if (this.showTimer) {
      clearTimeout(this.showTimer);
      this.showTimer = 0;
    }
    this.stopHeaderInteraction?.();
    this.stopHeaderInteraction = undefined;
    unmountThemedPortal(this.panel);
    this.panel = null;
    this.currentCell = null;
    this.currentHeader = null;
  };

  dismissCell(): void {
    if (this.currentCell) this.hide();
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
      mouseout: this.leaveHeader,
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
      scroll: (event: Event) => {
        // BodyRenderer dismisses on actual movement. A queued scroll from
        // keyboard navigation has already been applied before focusin.
        if (focused && event.target === this.core.skeleton.bodyViewports.center) return;
        close();
      },
      resize: close
    };
    bindListeners(window, true, events, true);
    this.stopHeaderInteraction = () => {
      this.unlinkHeader(header);
      bindListeners(window, false, events, true);
    };
    if (focused) this.showHeader(header);
    else this.showTimer = window.setTimeout(() => this.showHeader(header), this.core.gridOptions.tooltipShowDelay);
  }

  private leaveHeader = (event: MouseEvent): void => {
    const header = this.currentHeader;
    if (!header || header.matches(":focus-visible")) return;
    const next = event.relatedTarget;
    if (next instanceof Node && (next === header || header.querySelector(".mach-header-label")?.contains(next) || this.panel?.contains(next))) return;
    this.hide();
  };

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
    panel.addEventListener("mouseleave", this.leaveHeader);
    return panel;
  }

  private unlinkHeader(header: HTMLElement): void {
    const id = this.panel?.id;
    if (!id) return;
    const describedBy = header.getAttribute("aria-describedby")?.split(/\s+/).filter(existing => existing !== id).join(" ");
    if (describedBy) header.setAttribute("aria-describedby", describedBy);
    else header.removeAttribute("aria-describedby");
  }

  private cellParams(cell: HTMLElement): TooltipParams<any> | undefined {
    const index = Number(cell.closest<HTMLElement>(".mach-row")?.dataset.index);
    if (Number.isNaN(index)) return;
    const node = this.core.rowModel.getDisplayedRow(index);
    const column = this.core.columnModel.getColumn(cell.dataset.colId ?? "");
    if (!column || !isDataRow(node)) return;
    const value = this.core.readCellValue(node, column);
    const formatted = formatCellValueWith(this.core, node, column, value);
    if (!formatted && !column.colDef.tooltipValueGetter) return;
    return { data: node.data, node, api: this.core.api, colId: column.id, value, formatted, rowIndex: index };
  }

  private onMouseOver = (e: MouseEvent): void => {
    if (this.core.isDisposed()) return;
    if (!this.core.gridOptions.tooltipComponent) return;
    const target = e.target as HTMLElement;
    const cell = target.closest<HTMLElement>(".mach-cell");
    if (!cell || cell === this.currentCell) return;

    this.hide();
    this.currentCell = cell;
    this.showTimer = window.setTimeout(() => this.showCell(cell), this.core.gridOptions.tooltipShowDelay);
  };

  private showCell(cell: HTMLElement): void {
    if (this.currentCell !== cell || !cell.isConnected || cell.classList.contains("mach-cell--editing")) return;
    const params = this.cellParams(cell);
    const component = this.core.gridOptions.tooltipComponent;
    if (!params || !component || this.currentCell !== cell) return;
    let content: string | HTMLElement;
    try {
      content = component(params);
    } catch (err) {
      this.core.reportError(err, "tooltipComponent", { colId: params.colId, rowIndex: params.rowIndex });
      return;
    }
    if (this.currentCell !== cell || !cell.isConnected) return;
    const panel = el("div", "mach-tooltip");
    panel.append(content);
    this.mountPanel(panel, cell, 6);
  }

  private mountPanel(panel: HTMLElement, anchor: HTMLElement, gap = 0): void {
    panel.setAttribute("role", "tooltip");
    mountPortal(panel, anchor, this.core.skeleton.root);
    this.panel = panel;
    positionAnchoredPortal(panel, anchor, gap);
  }
}
