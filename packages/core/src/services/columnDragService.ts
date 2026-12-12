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
  moves: ReturnType<ColumnDragContext["columnModel"]["indexMoves"]>;
  ghostRect: DOMRect;
  ghostScaleX: number;
  ghostScaleY: number;
}

/** @internal Column drag state and listeners stay with the grid. */
export class ColumnDragService {
  private pendingColumnDrag: { column: Column; origin: PointerEvent } | null = null;
  private dragging: ColumnDragState | null = null;
  private suppressClick = false;
  private moveRaf = 0;
  private pendingPoint: { clientX: number; clientY: number } | null = null;

  constructor(private core: ColumnDragContext) {}

  onPointerDown(e: PointerEvent, column: Column): void {
    if (e.button !== 0 || e.isPrimary === false || this.pendingColumnDrag) return;
    this.suppressClick = false;
    if (!column.movable) return;
    this.pendingColumnDrag = { column, origin: e };
    this.bindDragEvents(true);
  }

  private bindDragEvents(active: boolean): void {
    bindListeners(window, active, { pointermove: this.onMove, pointerup: this.onUp, pointercancel: this.onUp, blur: this.destroy });
  }

  didDrag(): boolean {
    const value = this.suppressClick;
    this.suppressClick = false;
    return value;
  }

  private onMove = (e: PointerEvent): void => {
    const pending = this.pendingColumnDrag;
    if (!pending || pending.origin.pointerId !== e.pointerId) return;
    if (this.dragging) {
      this.scheduleIndicator(e);
      return;
    }
    if (Math.abs(e.clientX - pending.origin.clientX) < DRAG_THRESHOLD && Math.abs(e.clientY - pending.origin.clientY) < DRAG_THRESHOLD) {
      return;
    }
    this.startDrag(e, pending.column);
  };

  private startDrag(e: PointerEvent, column: Column): void {
    const pane = this.core.columnModel.paneOf(column);
    const cellEl = this.core.headerRenderer.getCellElement(column.id, pane);
    const columns = this.core.columnModel.getPaneColumns(pane);
    const fromIndex = columns.indexOf(column);
    if (!cellEl?.parentElement || fromIndex < 0) {
      this.destroy();
      return;
    }
    const indicator = el("div", "mach-drop-indicator");
    const ghost = el("div", "mach-column-drag-ghost");
    ghost.textContent = columnLabel(column);
    ghost.ariaHidden = "true";
    mountPortal(ghost, cellEl, this.core.skeleton.root);
    cellEl.parentElement.appendChild(indicator);
    cellEl.classList.add("mach-header-cell--dragging");
    this.core.skeleton.root.classList.add("mach-root--dragging");
    const container = this.core.skeleton.headerRowContainers[pane];
    const ghostRect = ghost.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    this.dragging = {
      column,
      cellEl,
      ghost,
      indicator,
      targetIndex: -1,
      pane,
      containerLeft: containerRect.left,
      containerScale: containerRect.width ? container.offsetWidth / containerRect.width || 1 : 1,
      startScrollLeft: this.core.skeleton.bodyViewports.center.scrollLeft,
      fromIndex,
      moves: this.core.columnModel.indexMoves(),
      columns,
      ghostRect,
      ghostScaleX: ghostRect.width ? ghost.offsetWidth / ghostRect.width || 1 : 1,
      ghostScaleY: ghostRect.height ? ghost.offsetHeight / ghostRect.height || 1 : 1
    };
    this.applyIndicator(e.clientX, e.clientY);
  }

  private scheduleIndicator(e: PointerEvent): void {
    this.pendingPoint = e;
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
    const sibling = dragging.columns[target > dragging.fromIndex ? target - 1 : target];
    dragging.targetIndex = sibling.parentGroup === dragging.column.parentGroup ? dragging.moves.get(sibling)!.index : -1;
    dragging.indicator.hidden = dragging.targetIndex < 0;
    dragging.indicator.style.transform = `translate3d(${widths.offsetAt(target)}px, 0, 0)`;
  }

  private onUp = (event: PointerEvent): void => {
    if (this.pendingColumnDrag?.origin.pointerId !== event.pointerId) return;
    const dropped = event.type === "pointerup" && this.dragging;
    if (dropped) this.applyIndicator(event.clientX, event.clientY);
    this.destroy();
    this.suppressClick = Boolean(dropped);
    if (dropped && dropped.targetIndex >= 0) this.core.moveColumn(dropped.column.id, dropped.targetIndex);
  };

  destroy = (): void => {
    this.pendingColumnDrag = null;
    this.suppressClick = false;
    this.bindDragEvents(false);
    if (this.moveRaf) cancelAnimationFrame(this.moveRaf);
    this.moveRaf = 0;
    this.pendingPoint = null;
    const dragging = this.dragging;
    if (!dragging) return;
    this.dragging = null;
    dragging.cellEl.classList.remove("mach-header-cell--dragging");
    unmountThemedPortal(dragging.ghost);
    dragging.indicator.remove();
    this.core.skeleton.root.classList.remove("mach-root--dragging");
  };
}
