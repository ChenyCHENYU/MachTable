import type { GridCore } from "../core/gridCore";
import { columnLabel, type Column } from "./column";
import { mountPortal, unmountThemedPortal, bindListeners, clamp, el } from "../lib/dom";

const DRAG_THRESHOLD = 6;
type ColumnDragContext = Pick<
  GridCore<any>,
  "columnModel" | "headerRenderer" | "moveColumn" | "skeleton"
>;

interface ColumnDragState {
  column: Column;
  cellEl: HTMLElement;
  ghost: HTMLElement;
  indicator: HTMLElement;
  targetIndex: number;
  pane: "left" | "center" | "right";
  containerLeft: number;
  containerScale: number;
  startScrollLeft: number;
  fromIndex: number;
  columns: readonly Column[];
  ghostRect: DOMRect;
  ghostScaleX: number;
  ghostScaleY: number;
}

/** @internal Column drag state and listeners stay with the grid. */
export class ColumnDragService {
  private pendingColumnDrag: { column: Column; startX: number; startY: number } | null = null;
  private dragging: ColumnDragState | null = null;
  private suppressClick = false;
  private moveRaf = 0;
  private pendingPoint: { clientX: number; clientY: number } | null = null;

  constructor(private core: ColumnDragContext) {}

  onPointerDown(e: PointerEvent, column: Column): void {
    if (e.button !== 0) return;
    if (!column.movable) return;
    this.pendingColumnDrag = { column, startX: e.clientX, startY: e.clientY };
    this.bindDragEvents(true);
  }

  private bindDragEvents(active: boolean): void {
    bindListeners(window, active, { pointermove: this.onMove, pointerup: this.onUp, pointercancel: this.onUp });
  }

  didDrag(): boolean {
    const value = this.suppressClick;
    this.suppressClick = false;
    return value;
  }

  private onMove = (e: PointerEvent): void => {
    if (this.dragging) {
      this.scheduleIndicator(e);
      return;
    }
    const pending = this.pendingColumnDrag;
    if (!pending) return;
    if (Math.abs(e.clientX - pending.startX) < DRAG_THRESHOLD && Math.abs(e.clientY - pending.startY) < DRAG_THRESHOLD) {
      return;
    }
    this.startDrag(e);
  };

  private startDrag(e: PointerEvent): void {
    const pending = this.pendingColumnDrag;
    if (!pending) return;
    const cellEl = this.core.headerRenderer.getCellElement(pending.column.id, this.core.columnModel.paneOf(pending.column));
    if (!cellEl || !cellEl.parentElement) {
      this.cleanup();
      return;
    }
    this.suppressClick = true;
    const indicator = el("div", "mach-drop-indicator");
    const ghost = el("div", "mach-column-drag-ghost");
    ghost.textContent = columnLabel(pending.column);
    ghost.ariaHidden = "true";
    mountPortal(ghost, cellEl, this.core.skeleton.root);
    cellEl.parentElement.appendChild(indicator);
    cellEl.classList.add("mach-header-cell--dragging");
    this.core.skeleton.root.classList.add("mach-root--dragging");
    const pane = this.core.columnModel.paneOf(pending.column);
    const container = this.core.skeleton.headerRowContainers[pane];
    const columns = this.core.columnModel.getPaneColumns(pane);
    const ghostRect = ghost.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    this.dragging = {
      column: pending.column,
      cellEl,
      ghost,
      indicator,
      targetIndex: -1,
      pane,
      containerLeft: containerRect.left,
      containerScale: containerRect.width ? container.offsetWidth / containerRect.width || 1 : 1,
      startScrollLeft: this.core.skeleton.bodyViewports.center.scrollLeft,
      fromIndex: columns.indexOf(pending.column),
      columns,
      ghostRect,
      ghostScaleX: ghostRect.width ? ghost.offsetWidth / ghostRect.width || 1 : 1,
      ghostScaleY: ghostRect.height ? ghost.offsetHeight / ghostRect.height || 1 : 1
    };
    this.applyIndicator(e.clientX, e.clientY);
  }

  private scheduleIndicator(e: PointerEvent): void {
    this.pendingPoint = { clientX: e.clientX, clientY: e.clientY };
    if (this.moveRaf) return;
    this.moveRaf = requestAnimationFrame(() => {
      this.moveRaf = 0;
      const point = this.pendingPoint;
      this.pendingPoint = null;
      if (point) this.applyIndicator(point.clientX, point.clientY);
    });
  }

  private applyIndicator(clientX: number, clientY: number): void {
    const dragging = this.dragging;
    if (!dragging) return;
    // The portalled ghost and the headers can have different containing blocks.
    const rect = dragging.ghostRect;
    const ghostX = (clamp(clientX + 12, 8, window.innerWidth - rect.width - 8) - rect.left) * dragging.ghostScaleX;
    const ghostY = (clamp(clientY + 12, 8, window.innerHeight - rect.height - 8) - rect.top) * dragging.ghostScaleY;
    dragging.ghost.style.transform = `translate3d(${ghostX}px, ${ghostY}px, 0)`;

    const scrollDelta = dragging.pane === "center"
      ? this.core.skeleton.bodyViewports.center.scrollLeft - dragging.startScrollLeft
      : 0;
    const x = (clientX - dragging.containerLeft) * dragging.containerScale + scrollDelta;
    const model = this.core.columnModel;
    if (model.getPaneColumns(dragging.pane) !== dragging.columns) {
      dragging.targetIndex = -1;
      dragging.indicator.remove();
      return;
    }
    const widths = model.paneWidths[dragging.pane];
    const index = widths.indexAt(x);
    const target = x < (widths.offsetAt(index) + widths.offsetAt(index + 1)) / 2 ? index : index + 1;
    dragging.targetIndex = target > dragging.fromIndex ? target - 1 : target;
    dragging.indicator.style.transform = `translate3d(${widths.offsetAt(target)}px, 0, 0)`;
  }

  private onUp = (event: PointerEvent): void => {
    this.pendingColumnDrag = null;
    if (event.type !== "pointercancel" && this.dragging) {
      this.applyIndicator(event.clientX, event.clientY);
    }
    this.cleanup();
    const dragging = this.clearDrag();
    if (!dragging) return;
    if (event.type !== "pointercancel" && dragging.targetIndex >= 0) {
      this.core.moveColumn(dragging.column.id, dragging.targetIndex);
    }
  };

  private clearDrag(): ColumnDragState | null {
    const dragging = this.dragging;
    if (!dragging) return null;
    this.dragging = null;
    dragging.cellEl.classList.remove("mach-header-cell--dragging");
    unmountThemedPortal(dragging.ghost);
    dragging.indicator.remove();
    this.core.skeleton.root.classList.remove("mach-root--dragging");
    return dragging;
  }

  private cleanup(): void {
    this.bindDragEvents(false);
    if (this.moveRaf) cancelAnimationFrame(this.moveRaf);
    this.moveRaf = 0;
    this.pendingPoint = null;
  };

  destroy(): void {
    this.cleanup();
    this.clearDrag();
    this.pendingColumnDrag = null;
  }
}
