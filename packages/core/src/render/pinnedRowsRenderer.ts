import type { GridCore } from "../core/gridCore";
import type { PaneType } from "../services/columnModel";
import type { RowNode } from "../types/row";
import { el } from "../lib/dom";
import { applyRowAppearance, resolveRowAppearance } from "./rowAppearance";
import { renderDataCell, cleanupCellContent } from "./cellContent";
import { PANES } from "./skeleton";

type PinnedRowsContext = Pick<
  GridCore<any>,
  | "columnModel"
  | "api"
  | "readCellValue"
  | "isDisposed"
  | "gridOptions"
  | "relayout"
  | "reportError"
  | "resolveCellRenderer"
  | "skeleton"
>;

interface SideState {
  root: HTMLElement;
  segments: Record<PaneType, HTMLElement>;
  data: any[];
}

/** @internal Renderer callbacks receive public cell parameters, never this service. */
export class PinnedRowsRenderer {
  private top: SideState | null = null;
  private bottom: SideState | null = null;

  constructor(private core: PinnedRowsContext) {}

  init(): void {
    this.top = this.createSide(this.core.skeleton.pinnedTopEl);
    this.bottom = this.createSide(this.core.skeleton.pinnedBottomEl);
  }

  private createSide(root: HTMLElement): SideState {
    const centerViewport = el("div", "mach-pinned-viewport");
    const state: SideState = {
      root,
      segments: { left: el("div"), center: el("div"), right: el("div") },
      data: []
    };
    for (const pane of PANES) {
      state.segments[pane].className = `mach-pinned-seg mach-pinned-seg--${pane}`;
      if (pane !== "center") state.segments[pane].classList.add("mach-pane--hidden");
      else centerViewport.appendChild(state.segments[pane]);
    }
    root.append(state.segments.left, centerViewport, state.segments.right);
    return state;
  }

  setData(top: any[] | null, bottom: any[] | null): void {
    if (this.core.isDisposed() || !this.top || !this.bottom) return;
    this.top.data = top ?? [];
    this.bottom.data = bottom ?? [];
    this.rebuild();
    this.core.relayout();
  }

  setRows(position: "top" | "bottom", rows: any[] | null): void {
    const side = this[position];
    if (this.core.isDisposed() || !side) return;
    side.data = rows ?? [];
    this.rebuildSide(side, position);
    this.core.relayout();
  }

  getRows(position: "top" | "bottom"): any[] {
    return this[position]?.data.slice() ?? [];
  }

  rebuild(): void {
    if (!this.top || !this.bottom) return;
    this.rebuildSide(this.top, "top");
    this.rebuildSide(this.bottom, "bottom");
  }

  private rebuildSide(side: SideState, sideName: "top" | "bottom"): void {
    this.clearCells(side);
    for (const pane of PANES) side.segments[pane].replaceChildren();
    side.root.style.display = side.data.length > 0 ? "" : "none";
    if (side.data.length === 0) return;

    const rowHeight = this.core.gridOptions.rowHeight;
    const cm = this.core.columnModel;

    side.data.forEach((data, i) => {
      const node: RowNode<any> = {
        id: `__pinned_${sideName}_${i}`,
        data,
        rowIndex: -1,
        selected: false
      };
      const appearance = resolveRowAppearance(this.core, node, sideName);
      for (const pane of PANES) {
        const wrapper = el("div", "mach-pinned-row");
        applyRowAppearance(wrapper, appearance);
        wrapper.style.height = `${rowHeight}px`;
        wrapper.setAttribute("role", "row");
        for (const col of cm.getPaneColumns(pane)) {
          const cell = el("div", "mach-cell");
          cell.dataset.colId = col.id;
          cell.setAttribute("role", "gridcell");
          if (col.hasCheckbox) cell.classList.add("mach-cell--selection");
          if (!col.hasCheckbox && !col.isDetailToggle && !col.colDef.rowDrag && col.colDef.type !== "index") {
            try {
              renderDataCell(this.core, cell, node, col);
            } catch (err) {
              this.core.reportError(err, "pinnedRow.render", { colId: col.id, side: sideName, rowIndex: i });
            }
          }
          wrapper.appendChild(cell);
        }
        side.segments[pane].appendChild(wrapper);
      }
    });
  }

  applyLayout(): void {
    if (!this.top || !this.bottom) return;
    const cm = this.core.columnModel;
    for (const side of [this.top, this.bottom]) {
      const hidden = side.data.length === 0;
      for (const pane of PANES) {
        const width = cm.paneWidths[pane].totalWidth();
        const segment = side.segments[pane];
        if (pane !== "center") segment.classList.toggle("mach-pane--hidden", hidden || width <= 0);
        segment.style.width = `${width}px`;
        const cols = cm.getPaneColumns(pane);
        const offsets = cm.paneWidths[pane];
        const globalColOffset = cm.getPaneOffset(pane);
        for (const row of segment.children) {
          const cells = row.children;
          const count = Math.min(cols.length, cells.length);
          for (let i = 0; i < count; i++) {
            const cell = cells[i] as HTMLElement;
            cell.style.width = `${cols[i].currentWidth}px`;
            cell.style.left = `${offsets.offsetAt(i)}px`;
            cell.setAttribute("aria-colindex", String(globalColOffset + i + 1));
          }
        }
      }
    }
  }

  onScrollLeft(scrollLeft: number): void {
    if (this.top) this.top.segments.center.style.transform = `translateX(${-scrollLeft}px)`;
    if (this.bottom) this.bottom.segments.center.style.transform = `translateX(${-scrollLeft}px)`;
  }

  refresh(): void {
    this.rebuild();
    this.applyLayout();
  }

  destroy(): void {
    if (this.top) this.clearCells(this.top);
    if (this.bottom) this.clearCells(this.bottom);
    this.top = null;
    this.bottom = null;
  }

  private clearCells(side: SideState): void {
    // Preserve row-first cleanup order and snapshot before invoking user callbacks.
    const panes = PANES.map(pane => Array.from(side.segments[pane].children, row => Array.from(row.children)));
    for (let i = 0; i < panes[0].length; i++) {
      for (const rows of panes) {
        for (const cell of rows[i] ?? []) cleanupCellContent(this.core, cell as HTMLElement);
      }
    }
  }
}
