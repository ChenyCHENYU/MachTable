import type { GridCore } from "../core/gridCore";
import type { GridSize, OverlayContent, OverlayTemplate, ResolvedGridOptions, ThemeMode } from "../types/options";
import type { PaneType } from "../services/columnModel";
import { el, syncPortalThemes } from "../lib/dom";

const SIZE_CLASSES: GridSize[] = ["compact", "normal", "large"];
const SHORT_FRAME = "mach-short";
const MIN_FRAME_HEIGHT = 120;
export const PANES = ["left", "center", "right"] as const;
type SkeletonContext = Pick<GridCore<any>, "gridOptions" | "relayout" | "reportError" | "isDisposed">;
type OverlayContext = Pick<GridCore<any>,
  "gridOptions" | "skeleton" | "buildDefaultLoadingState" | "buildDefaultEmptyState" | "buildDefaultErrorState"
>;
type OverlayType = "loading" | "noRows" | "error";
type OverlayValue = Exclude<OverlayContent, { el: HTMLElement }>;

interface OverlayState {
  type: OverlayType;
  content: OverlayTemplate;
  allowUnsafeHtml: boolean;
  cleanup?: () => void;
}

export function showGridOverlay(core: OverlayContext, type: OverlayType | null): void {
  const options = core.gridOptions;
  let content: OverlayTemplate;
  if (type === "loading") content = options.overlayLoadingTemplate || core.buildDefaultLoadingState();
  else if (type === "noRows") content = options.overlayNoRowsTemplate || core.buildDefaultEmptyState();
  else if (type === "error") content = options.overlayErrorTemplate || core.buildDefaultErrorState();
  else {
    core.skeleton.hideOverlay();
    return;
  }
  core.skeleton.showOverlay(type, content, options.allowUnsafeOverlayHtml);
}

/** @internal Layout ownership stays in Core; consumers receive only the root DOM element. */
export class GridSkeleton {
  root!: HTMLElement;
  headerEl!: HTMLElement;
  bodyEl!: HTMLElement;
  pinnedTopEl!: HTMLElement;
  pinnedBottomEl!: HTMLElement;
  headerRows!: Record<PaneType, HTMLElement[]>;
  headerRowContainers!: Record<PaneType, HTMLElement>;
  bodyViewports!: Record<PaneType, HTMLElement>;
  rowContainers!: Record<PaneType, HTMLElement>;

  private headerPanes!: Record<PaneType, HTMLElement>;
  private bodyPanes!: Record<PaneType, HTMLElement>;
  private overlayWrapper!: HTMLElement;
  private overlayContent!: HTMLElement;
  private infiniteLoadingEl!: HTMLElement;
  private infiniteLoadingText!: HTMLElement;
  private currentOverlay?: OverlayState;
  private customClassTokens: string[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private resizeRaf = 0;
  private observedWidth = -1;
  private observedHeight = -1;
  private pendingHostHeight?: number;
  private headerDepth = 1;

  constructor(private core: SkeletonContext) {}

  init(container: HTMLElement, options: ResolvedGridOptions): void {
    const classes = ["mach-root", `mach-size--${options.size}`];
    if (options.stripedRows) classes.push("mach-striped");
    if (options.showCellBorders) classes.push("mach-cell-borders");
    if (options.domLayout === "autoHeight") classes.push("mach-dom-layout--auto-height");
    this.root = el("div", classes.join(" "));
    this.setCustomClass(options.className);
    this.root.style.setProperty("--mach-row-h", `${options.rowHeight}px`);
    this.root.style.setProperty("--mach-header-h", `${options.headerHeight}px`);
    this.root.setAttribute("role", "grid");
    this.root.tabIndex = 0;
    this.applyAriaLabels(options);

    this.headerEl = el("div", "mach-header");
    this.headerEl.setAttribute("role", "rowgroup");
    this.headerRows = { left: [], center: [], right: [] };
    this.headerPanes = {} as Record<PaneType, HTMLElement>;
    this.headerRowContainers = {} as Record<PaneType, HTMLElement>;

    for (const pane of PANES) {
      const paneEl = el("div", `mach-pane mach-pane--${pane} mach-header-pane`);
      const rowsContainer = el("div", "mach-header-rows");
      if (pane === "center") {
        const viewport = el("div", "mach-header-viewport");
        viewport.appendChild(rowsContainer);
        paneEl.appendChild(viewport);
      } else {
        paneEl.appendChild(rowsContainer);
      }
      this.headerEl.appendChild(paneEl);
      this.headerPanes[pane] = paneEl;
      this.headerRowContainers[pane] = rowsContainer;
    }

    this.setHeaderRowCount(1);

    this.bodyEl = el("div", "mach-body");
    this.pinnedTopEl = el("div", "mach-pinned-rows mach-pinned-rows--top");
    this.pinnedTopEl.style.display = "none";
    this.pinnedBottomEl = el("div", "mach-pinned-rows mach-pinned-rows--bottom");
    this.pinnedBottomEl.style.display = "none";
    this.bodyViewports = {} as Record<PaneType, HTMLElement>;
    this.rowContainers = {} as Record<PaneType, HTMLElement>;
    this.bodyPanes = {} as Record<PaneType, HTMLElement>;

    for (const pane of PANES) {
      const paneEl = el("div", `mach-pane mach-pane--${pane} mach-body-pane`);
      const viewport = el("div", `mach-body-viewport${pane === "center" ? " mach-body-viewport--scroll" : ""}`);
      const container = el("div", "mach-row-container");
      viewport.appendChild(container);
      paneEl.appendChild(viewport);
      this.bodyEl.appendChild(paneEl);
      this.bodyPanes[pane] = paneEl;
      this.bodyViewports[pane] = viewport;
      this.rowContainers[pane] = container;
    }

    this.overlayWrapper = el("div", "mach-overlay");
    this.overlayWrapper.style.display = "none";
    this.overlayWrapper.setAttribute("role", "status");
    this.overlayWrapper.setAttribute("aria-live", "polite");
    this.overlayContent = el("div", "mach-overlay-content");
    this.overlayWrapper.appendChild(this.overlayContent);

    this.infiniteLoadingEl = el("div", "mach-infinite-loading");
    this.infiniteLoadingEl.style.display = "none";
    this.infiniteLoadingEl.appendChild(el("div", "mach-spinner"));
    this.infiniteLoadingText = el("span");
    this.infiniteLoadingEl.appendChild(this.infiniteLoadingText);

    this.root.append(
      this.headerEl,
      this.pinnedTopEl,
      this.bodyEl,
      this.pinnedBottomEl,
      this.overlayWrapper,
      this.infiniteLoadingEl
    );
    container.appendChild(this.root);

    document.fonts?.addEventListener("loading", this.onFontsLoading);
    if (document.fonts?.status === "loading") this.onFontsLoading();

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const { target, contentRect } of entries) {
          if (target === container) {
            const height = contentRect.height;
            if (height < MIN_FRAME_HEIGHT || this.pendingHostHeight !== undefined || this.root.classList.contains(SHORT_FRAME)) {
              this.pendingHostHeight = height;
              this.scheduleLayout();
            }
            continue;
          }
          const width = Math.round(contentRect.width);
          const height = Math.round(contentRect.height);
          if (width === this.observedWidth && height === this.observedHeight) continue;
          this.observedWidth = width;
          this.observedHeight = height;
          this.scheduleLayout();
        }
      });
      this.resizeObserver.observe(this.root);
      if (options.domLayout === "normal") this.resizeObserver.observe(container);
    }

    this.applyTheme(options.theme);
  }

  private fitShortFrame(container: HTMLElement, height: number): void {
    const classes = this.root.classList;
    if (height <= 0 || height >= MIN_FRAME_HEIGHT) {
      classes.remove(SHORT_FRAME);
      return;
    }
    if (classes.contains(SHORT_FRAME)) {
      // Recheck a previously constrained frame. A heightless host grows when
      // the fallback is restored, so it must no longer use the compact floor.
      const before = container.clientHeight;
      classes.remove(SHORT_FRAME);
      if (container.clientHeight !== before) return;
    }
    classes.add(SHORT_FRAME);
  }

  /** WebKit can omit loadingdone for local faces; ready still resolves for each loading cycle. */
  private onFontsLoading = (): void => {
    void document.fonts.ready.then(this.scheduleLayout);
  };

  private scheduleLayout = (): void => {
    if (this.resizeRaf || this.core.isDisposed()) return;
    this.resizeRaf = requestAnimationFrame(() => {
      this.resizeRaf = 0;
      const height = this.pendingHostHeight;
      const host = this.root.parentElement;
      this.pendingHostHeight = undefined;
      // Finish ResizeObserver delivery before applying changes that can resize its host.
      if (height !== undefined && host) this.fitShortFrame(host, height);
      // Retain the bounded window and its editor when the whole grid is hidden.
      if (this.observedWidth || this.observedHeight) this.core.relayout("viewport");
    });
  };

  applyAriaLabels(options: Pick<ResolvedGridOptions, "ariaLabel" | "ariaLabelledBy" | "ariaDescribedBy">): void {
    if (options.ariaLabelledBy) {
      this.root.setAttribute("aria-labelledby", options.ariaLabelledBy);
      this.root.removeAttribute("aria-label");
    } else {
      this.root.removeAttribute("aria-labelledby");
      this.root.setAttribute("aria-label", options.ariaLabel);
    }
    if (options.ariaDescribedBy) this.root.setAttribute("aria-describedby", options.ariaDescribedBy);
    else this.root.removeAttribute("aria-describedby");
  }

  setHeaderRowCount(depth: number): void {
    this.headerDepth = depth;
    for (const pane of PANES) {
      const container = this.headerRowContainers[pane];
      const rows = this.headerRows[pane];
      while (rows.length < depth) {
        const row = el("div", "mach-header-row");
        row.setAttribute("role", "row");
        row.setAttribute("aria-rowindex", String(rows.length + 1));
        container.appendChild(row);
        rows.push(row);
      }
      while (rows.length > depth) {
        rows.pop()!.remove();
      }
    }
    this.applyHeaderHeight();
  }

  getHeaderRowCount(): number {
    return this.headerDepth;
  }

  private applyHeaderHeight(): void {
    this.headerEl.style.height = `${this.headerDepth * this.core.gridOptions.headerHeight}px`;
    for (const pane of PANES) {
      const rows = this.headerRows[pane];
      rows.forEach((row, i) => {
        row.style.top = `${i * this.core.gridOptions.headerHeight}px`;
        row.style.height = `${this.core.gridOptions.headerHeight}px`;
      });
    }
  }

  setPaneWidths(left: number, right: number): void {
    this.applyPaneWidth("left", left);
    this.applyPaneWidth("right", right);
  }

  private applyPaneWidth(pane: PaneType, width: number): void {
    const hp = this.headerPanes[pane];
    const bp = this.bodyPanes[pane];
    hp.style.width = `${width}px`;
    bp.style.width = `${width}px`;
    const hidden = width <= 0;
    hp.classList.toggle("mach-pane--hidden", hidden);
    bp.classList.toggle("mach-pane--hidden", hidden);
  }

  measureViewportWidth(): number {
    // ColumnModel subtracts pinned panes itself; measuring the center here
    // subtracts them twice after the first layout. Exclude only the scrollbar.
    const center = this.bodyViewports.center;
    const scrollbarWidth = Math.max(0, center.offsetWidth - center.clientWidth);
    return Math.max(0, this.bodyEl.clientWidth - scrollbarWidth);
  }

  updateHeights(rowHeight: number, headerHeight: number): void {
    this.root.style.setProperty("--mach-row-h", `${rowHeight}px`);
    this.root.style.setProperty("--mach-header-h", `${headerHeight}px`);
    this.applyHeaderHeight();
  }

  applySize(size: GridSize): void {
    for (const s of SIZE_CLASSES) {
      this.root.classList.toggle(`mach-size--${s}`, s === size);
    }
    syncPortalThemes(this.root);
  }

  private themeUnsub: (() => void) | null = null;

  applyTheme(theme: ThemeMode): void {
    if (!this.root) return;
    this.themeUnsub?.();
    this.themeUnsub = null;
    const mq = theme === "auto" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined;
    const apply = () => {
      this.root.classList.toggle("mach-theme-dark", theme === "dark" || mq?.matches === true);
      syncPortalThemes(this.root);
    };
    apply();
    if (mq) {
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", apply);
        this.themeUnsub = () => mq.removeEventListener("change", apply);
      } else if (typeof mq.addListener === "function") {
        mq.addListener(apply);
        this.themeUnsub = () => mq.removeListener(apply);
      }
    }
  }

  setStriped(on: boolean): void {
    this.root.classList.toggle("mach-striped", on);
  }

  setCellBorders(on: boolean): void {
    this.root.classList.toggle("mach-cell-borders", on);
  }

  applyDomLayout(layout: import("../types/options").DomLayoutMode): void {
    this.root.classList.toggle("mach-dom-layout--auto-height", layout === "autoHeight");
    const host = this.root.parentElement;
    if (!host) return;
    if (layout === "normal") this.resizeObserver?.observe(host);
    else {
      this.resizeObserver?.unobserve?.(host);
      this.pendingHostHeight = undefined;
      this.root.classList.remove(SHORT_FRAME);
    }
  }

  setCustomClass(className: string | null | undefined): void {
    for (const token of this.customClassTokens) this.root.classList.remove(token);
    this.customClassTokens = [];
    for (const token of String(className ?? "").split(/\s+/).filter(Boolean)) {
      if (this.root.classList.contains(token)) continue;
      this.root.classList.add(token);
      this.customClassTokens.push(token);
    }
    syncPortalThemes(this.root);
  }

  private resolveOverlayContent(overlay: OverlayState): OverlayValue {
    try {
      const { content } = overlay;
      const resolved = typeof content === "function" ? content() : content;
      if (resolved && typeof resolved === "object" && "el" in resolved) {
        overlay.cleanup = resolved.destroy;
        return resolved.el;
      }
      return resolved;
    } catch (error) {
      this.core.reportError(error, "overlayTemplate");
      return "";
    }
  }

  private renderOverlayContent(
    type: OverlayType,
    resolved: OverlayValue,
    allowUnsafeHtml: boolean
  ): void {
    if (resolved instanceof HTMLElement) {
      this.overlayContent.replaceChildren(resolved);
      return;
    }
    if (resolved) {
      if (allowUnsafeHtml) this.overlayContent.innerHTML = resolved;
      else this.overlayContent.textContent = resolved;
      return;
    }
    if (type !== "loading") {
      this.overlayContent.replaceChildren();
      return;
    }
    const spinner = el("div", "mach-spinner");
    spinner.setAttribute("aria-label", "loading");
    this.overlayContent.replaceChildren(spinner);
  }

  showOverlay(type: OverlayType, content: OverlayTemplate, allowUnsafeHtml = false): void {
    const previous = this.currentOverlay;
    if (this.core.isDisposed() || (previous?.type === type && previous.content === content &&
      previous.allowUnsafeHtml === allowUnsafeHtml)) return;
    const next: OverlayState = this.currentOverlay = { type, content, allowUnsafeHtml };
    // Cleanup and template callbacks can synchronously replace the active overlay.
    this.cleanupOverlayContent(previous?.cleanup);
    if (this.currentOverlay !== next) return;
    const resolved = this.resolveOverlayContent(next);
    if (this.currentOverlay !== next) {
      this.cleanupOverlayContent(next.cleanup);
      return;
    }
    this.overlayWrapper.style.display = "";
    this.root.classList.add("mach-has-overlay");
    this.overlayWrapper.setAttribute("role", type === "error" ? "alert" : "status");
    this.root.setAttribute("aria-busy", type === "loading" ? "true" : "false");
    this.renderOverlayContent(type, resolved, allowUnsafeHtml);
  }

  hideOverlay(): void {
    const previous = this.currentOverlay;
    if (!previous) return;
    this.currentOverlay = undefined;
    this.overlayWrapper.style.display = "none";
    this.root.classList.remove("mach-has-overlay");
    this.root.setAttribute("aria-busy", "false");
    this.cleanupOverlayContent(previous.cleanup);
    if (!this.currentOverlay) this.overlayContent.replaceChildren();
  }

  setInfiniteLoading(active: boolean, text: string): void {
    if (!this.infiniteLoadingEl) return;
    if (active) {
      if (this.infiniteLoadingText.textContent !== text) this.infiniteLoadingText.textContent = text;
      this.infiniteLoadingEl.style.display = "";
      this.root.setAttribute("aria-busy", "true");
    } else {
      this.infiniteLoadingEl.style.display = "none";
      if (this.currentOverlay?.type !== "loading") this.root.setAttribute("aria-busy", "false");
    }
  }

  destroy(): void {
    document.fonts?.removeEventListener("loading", this.onFontsLoading);
    this.themeUnsub?.();
    this.themeUnsub = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.resizeRaf) cancelAnimationFrame(this.resizeRaf);
    this.resizeRaf = 0;
    const cleanup = this.currentOverlay?.cleanup;
    this.currentOverlay = undefined;
    this.cleanupOverlayContent(cleanup);
    this.root?.remove();
  }

  private cleanupOverlayContent(cleanup?: () => void): void {
    if (!cleanup) return;
    try {
      cleanup();
    } catch (error) {
      this.core.reportError(error, "overlayTemplate.destroy");
    }
  }

}
