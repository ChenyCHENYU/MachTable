import type { GridCore } from "../core/gridCore";
import type { Column } from "../services/column";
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
  position: "top" | "bottom";
  root: HTMLElement;
  segments: Record<PaneType, HTMLElement>;
  data: any[];
  nodes: RowNode[];
  pass: number;
}

/** @internal Renderer callbacks receive public cell parameters, never this service. */
export class PinnedRowsRenderer {
  private sides: SideState[] = [];
  private centerFirst = 0;
  private centerLast = 0;

  constructor(private core: PinnedRowsContext) {}

  init(): void {
    this.sides = [
      this.createSide(this.core.skeleton.pinnedTopEl, "top"),
      this.createSide(this.core.skeleton.pinnedBottomEl, "bottom")
    ];
  }

  private createSide(root: HTMLElement, position: SideState["position"]): SideState {
    const centerViewport = el("div", "mach-pinned-viewport");
    const state: SideState = {
      root, position,
      segments: { left: el("div"), center: el("div"), right: el("div") },
      data: [], nodes: [], pass: 0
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
    if (this.core.isDisposed()) return;
    this.sides[0].data = top ?? [];
    this.sides[1].data = bottom ?? [];
    this.rebuild();
    this.core.relayout();
  }

  setRows(position: "top" | "bottom", rows: any[] | null): void {
    const side = this.sides[position === "top" ? 0 : 1];
    if (this.core.isDisposed() || !side) return;
    side.data = rows ?? [];
    this.rebuildSide(side);
    this.core.relayout();
  }

  getRows(position: "top" | "bottom"): any[] {
    return this.sides[position === "top" ? 0 : 1]?.data.slice() ?? [];
  }

  rebuild(): void {
    const passes = this.sides.map((side) => side.pass);
    for (const [index, side] of this.sides.entries()) {
      if (side.pass === passes[index]) this.rebuildSide(side);
    }
  }

  private rebuildSide(side: SideState): void {
    const pass = this.clearCells(side);
    if (!this.isCurrent(side, pass)) return;
    side.root.style.display = side.data.length > 0 ? "" : "none";
    const nodes = side.data.map((data, i): RowNode => ({ id: `__pinned_${side.position}_${i}`, data, rowIndex: -1, selected: false }));
    const height = `${this.core.gridOptions.rowHeight}px`;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const appearance = resolveRowAppearance(this.core, node, side.position);
      if (!this.isCurrent(side, pass)) return;
      for (const pane of PANES) {
        const wrapper = el("div", "mach-pinned-row");
        applyRowAppearance(wrapper, appearance);
        wrapper.style.height = height;
        wrapper.setAttribute("role", "row");
        side.segments[pane].appendChild(wrapper);
        if (pane !== "center" && !this.syncRow(side, pass, wrapper, node, pane, i)) return;
      }
    }
    side.nodes = nodes;
    this.syncCenter(side);
  }

  updateColumnWindow(first: number, lastExcl: number): void {
    if (first === this.centerFirst && lastExcl === this.centerLast) return;
    this.centerFirst = first;
    this.centerLast = lastExcl;
    for (const side of this.sides) this.syncCenter(side);
  }

  private syncCenter(side: SideState): void {
    if (!side.nodes.length) return;
    const pass = ++side.pass;
    const rows = side.segments.center.children;
    for (let i = 0; i < rows.length; i++) {
      if (!this.syncRow(side, pass, rows[i] as HTMLElement, side.nodes[i], "center", i)) return;
    }
  }

  private syncRow(side: SideState, pass: number, row: HTMLElement, node: RowNode, pane: PaneType, rowIndex: number): boolean {
    const model = this.core.columnModel;
    const columns = model.getPaneColumns(pane);
    const offset = model.getPaneOffset(pane) + 1;
    const last = pane === "center" ? Math.min(this.centerLast, columns.length) : columns.length;
    let index = pane === "center" ? Math.min(this.centerFirst, last) : 0;
    let next = row.firstElementChild as HTMLElement | null;
    while (index < last || next) {
      const position = offset + index;
      const mounted = next ? cellIndex(next) : Infinity;
      if (next && (index === last || mounted < position)) {
        const cell = next;
        next = next.nextElementSibling as HTMLElement | null;
        cell.remove();
        cleanupCellContent(this.core, cell);
        if (!this.isCurrent(side, pass)) return false;
        continue;
      }
      // Cells that remain in the window keep their DOM and renderer instance.
      if (next && mounted === position) {
        next = next.nextElementSibling as HTMLElement | null;
      } else {
        const column = columns[index];
        const cell = this.createCell(node, column, position, side.position, rowIndex);
        if (!this.isCurrent(side, pass)) {
          cleanupCellContent(this.core, cell);
          return false;
        }
        this.layoutCell(cell, column, model.paneWidths[pane].offsetAt(index));
        row.insertBefore(cell, next);
        if (!this.isCurrent(side, pass)) return false;
      }
      index++;
    }
    return true;
  }

  private isCurrent(side: SideState, pass: number): boolean {
    return side.pass === pass && !this.core.isDisposed();
  }

  private createCell(node: RowNode, column: Column, position: number, side: SideState["position"], rowIndex: number): HTMLElement {
    const cell = el("div", "mach-cell");
    cell.dataset.colId = column.id;
    cell.setAttribute("role", "gridcell");
    cell.setAttribute("aria-colindex", String(position));
    if (column.hasCheckbox) cell.classList.add("mach-cell--selection");
    else if (!column.isDetailToggle && !column.colDef.rowDrag && column.colDef.type !== "index") {
      try {
        renderDataCell(this.core, cell, node, column);
      } catch (err) {
        this.core.reportError(err, "pinnedRow.render", { colId: column.id, side, rowIndex });
      }
    }
    return cell;
  }

  private layoutCell(cell: HTMLElement, column: Column, left: number): void {
    cell.style.width = `${column.currentWidth}px`;
    cell.style.left = `${left}px`;
  }

  applyLayout(): void {
    const cm = this.core.columnModel;
    for (const side of this.sides) {
      const hidden = side.data.length === 0;
      for (const pane of PANES) {
        const width = cm.paneWidths[pane].totalWidth();
        const segment = side.segments[pane];
        if (pane !== "center") segment.classList.toggle("mach-pane--hidden", hidden || width <= 0);
        segment.style.width = `${width}px`;
        const cols = cm.getPaneColumns(pane);
        const offsets = cm.paneWidths[pane];
        const globalColOffset = cm.getPaneOffset(pane) + 1;
        for (const row of segment.children) {
          for (const cell of row.children) {
            const index = cellIndex(cell) - globalColOffset;
            const column = cols[index];
            if (column) this.layoutCell(cell as HTMLElement, column, offsets.offsetAt(index));
          }
        }
      }
    }
  }

  onScrollLeft(scrollLeft: number): void {
    const transform = `translateX(${-scrollLeft}px)`;
    for (const side of this.sides) side.segments.center.style.transform = transform;
  }

  refresh(): void {
    this.rebuild();
    this.applyLayout();
  }

  destroy(): void {
    for (const side of this.sides.splice(0)) this.clearCells(side);
  }

  private clearCells(side: SideState): number {
    const pass = ++side.pass;
    side.nodes = [];
    // Detach before cleanup so reentrant renders cannot reclaim old cells.
    const panes = PANES.map(pane => Array.from(side.segments[pane].children, row => Array.from(row.children)));
    for (const pane of PANES) {
      if (side.pass !== pass) break;
      side.segments[pane].replaceChildren();
    }
    for (let i = 0; i < panes[0].length; i++) {
      for (const rows of panes) {
        for (const cell of rows[i] ?? []) cleanupCellContent(this.core, cell as HTMLElement);
      }
    }
    return pass;
  }
}

function cellIndex(cell: Element): number {
  return Number(cell.getAttribute("aria-colindex"));
}
