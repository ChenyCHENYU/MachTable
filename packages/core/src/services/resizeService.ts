import type { GridCore } from "../core/gridCore";
import { bindListeners, el } from "../lib/dom";
import { clampWidth } from "../lib/layout";
import type { Column } from "./column";

type ResizeContext = Pick<
  GridCore<any>,
  | "columnModel"
  | "commitColumnWidths"
  | "emitColumnResize"
  | "gridOptions"
  | "relayoutColumns"
  | "skeleton"
>;

interface ActiveResize {
  column: Column;
  didResize: boolean;
  handle: HTMLElement;
  pointerId: number;
  startFlex: number | null;
  startManualWidth: number | null;
  startWidth: number;
  startX: number;
  startPreserveWidths: boolean;
}

/** @internal Resize interaction ownership stays with Core. */
export class ResizeService {
  private activeColumnResize: ActiveResize | null = null;
  private rafId = 0;
  private pendingWidth = 0;
  private guide: HTMLElement | null = null;
  private widthLabel: HTMLElement | null = null;

  constructor(private core: ResizeContext) {}

  startResize(event: PointerEvent, column: Column): void {
    if (!this.core.gridOptions.enableColumnResize || !column.resizable || event.isPrimary === false) return;
    this.cancelResize();

    const handle = event.currentTarget as HTMLElement;
    const startWidth = column.currentWidth;
    this.pendingWidth = startWidth;
    this.activeColumnResize = {
      column,
      didResize: false,
      handle,
      pointerId: event.pointerId,
      startFlex: column.flex,
      startManualWidth: column.manualWidth,
      startWidth,
      startX: event.clientX,
      startPreserveWidths: this.core.columnModel.preserveWidths
    };

    this.bindResizeEvents(handle, true);
    try {
      handle.setPointerCapture?.(event.pointerId);
    } catch {
      // Window listeners keep resizing functional when pointer capture is unavailable.
    }
    this.core.skeleton.root.classList.add("mach-root--resizing");
    handle.classList.add("mach-header-resize--active");
    this.showFeedback(this.activeColumnResize);
  }

  cancelResize(restore = true): void {
    const active = this.activeColumnResize;
    if (!active) return;
    this.activeColumnResize = null;
    this.clearFrame();
    this.bindResizeEvents(active.handle, false);
    if (restore) {
      this.restoreWidth(active);
      this.core.relayoutColumns();
    }
    this.core.skeleton.root.classList.remove("mach-root--resizing");
    this.removeFeedback(active);
  }

  private onMove = (event: PointerEvent): void => {
    const active = this.matchActivePointer(event);
    if (!active) return;
    this.pendingWidth = this.widthFromPointer(active, event.clientX);
    active.didResize ||= Math.abs(this.pendingWidth - active.startWidth) >= 0.5;
    if (this.rafId) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      this.applyPendingWidth();
    });
  };

  private onUp = (event: PointerEvent): void => {
    const active = this.matchActivePointer(event);
    if (!active) return;
    this.pendingWidth = this.widthFromPointer(active, event.clientX);
    active.didResize ||= Math.abs(this.pendingWidth - active.startWidth) >= 0.5;
    this.finishResize(active);
  };

  private onCancel = (event: PointerEvent): void => {
    if (!this.matchActivePointer(event)) return;
    this.cancelResize();
  };

  private onLostPointerCapture = (): void => {
    this.cancelResize();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    this.cancelResize();
  };

  private restoreWidth(active: ActiveResize): void {
    active.column.manualWidth = active.startManualWidth;
    active.column.flex = active.startFlex;
    active.column.currentWidth = active.startWidth;
    this.core.columnModel.preserveWidths = active.startPreserveWidths;
  }

  private finishResize(active: ActiveResize): void {
    this.activeColumnResize = null;
    this.clearFrame();
    if (active.didResize) {
      if (Math.abs(this.pendingWidth - active.startWidth) < 0.5) {
        this.restoreWidth(active);
      } else {
        this.core.columnModel.setColumnWidth(active.column, this.pendingWidth);
      }
      this.core.relayoutColumns();
    }
    this.bindResizeEvents(active.handle, false);
    try {
      active.handle.releasePointerCapture?.(active.pointerId);
    } catch {
      // The capture can already be released by the browser.
    }
    this.core.skeleton.root.classList.remove("mach-root--resizing");
    this.removeFeedback(active);
    if (active.didResize) this.core.commitColumnWidths([active.column]);
  }

  private applyPendingWidth(): void {
    const active = this.activeColumnResize;
    // Pointer movement alone must not turn an unchanged automatic column into a manual one.
    if (!active?.didResize || !this.core.columnModel.setColumnWidth(active.column, this.pendingWidth)) return;
    // Update the footer geometry during the gesture. Recalculate values once at commit.
    this.core.relayoutColumns(true);
    this.updateFeedback(active);
    this.core.emitColumnResize(active.column, false);
  }

  private showFeedback(active: ActiveResize): void {
    this.guide = el("div", "mach-column-resize-guide");
    this.guide.setAttribute("aria-hidden", "true");
    this.widthLabel = el("span", "mach-column-resize-label");
    this.guide.appendChild(this.widthLabel);
    this.core.skeleton.root.appendChild(this.guide);
    this.updateFeedback(active);
  }

  private updateFeedback(active: ActiveResize): void {
    if (!this.guide || !this.widthLabel) return;
    const root = this.core.skeleton.root;
    const rootRect = root.getBoundingClientRect();
    const headerRect = active.handle.parentElement!.getBoundingClientRect();
    const boundary = Math.max(0, Math.min(root.clientWidth, headerRect.right - rootRect.left - root.clientLeft));
    const labelCenter = Math.max(32, Math.min(root.clientWidth - 32, boundary));
    this.guide.style.left = `${boundary}px`;
    this.guide.style.top = `${Math.max(0, headerRect.top - rootRect.top - root.clientTop)}px`;
    this.widthLabel.style.left = `${labelCenter - boundary}px`;
    this.widthLabel.textContent = `${Math.round(active.column.currentWidth)} px`;
  }

  private removeFeedback(active: ActiveResize): void {
    active.handle.classList.remove("mach-header-resize--active");
    this.guide?.remove();
    this.guide = null;
    this.widthLabel = null;
  }

  private widthFromPointer(active: ActiveResize, clientX: number): number {
    const pointerX = Number.isFinite(clientX) ? clientX : active.startX;
    return clampWidth(Math.max(1, active.startWidth + pointerX - active.startX), {
      minWidth: active.column.minWidth ?? active.column.colDef.minWidth,
      maxWidth: active.column.colDef.maxWidth
    });
  }

  private matchActivePointer(event: PointerEvent): ActiveResize | null {
    const active = this.activeColumnResize;
    return active && event.pointerId === active.pointerId ? active : null;
  }

  private clearFrame(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private bindResizeEvents(handle: HTMLElement, active: boolean): void {
    bindListeners(window, active, { pointermove: this.onMove });
    // Capture phase finalizes before the browser's normal lostpointercapture event.
    bindListeners(window, active, { pointerup: this.onUp, pointercancel: this.onCancel, keydown: this.onKeyDown }, true);
    bindListeners(handle, active, { lostpointercapture: this.onLostPointerCapture });
  }

  destroy(): void {
    this.cancelResize(false);
    this.clearFrame();
    this.core.skeleton.root?.classList.remove("mach-root--resizing");
  }
}
