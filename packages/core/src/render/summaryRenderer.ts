import type { GridCore } from "../core/gridCore";
import type { Column } from "../services/column";
import type { PaneType } from "../services/columnModel";
import { el } from "../lib/dom";
import { formatText } from "../lib/locale";
import { isDataRow, type RowNode } from "../types/row";
import { PANES } from "./skeleton";

type SummaryContext = Pick<
  GridCore<any>,
  "columnModel" | "getLocaleText" | "readCellValue" | "isDisposed" | "gridOptions" | "reportError" | "rowModel" | "skeleton"
>;
type SummaryMethod = NonNullable<SummaryContext["gridOptions"]["summaryMethod"]>;

/** @internal Summary rendering is owned by Core and never exposed through callbacks. */
export class SummaryRenderer {
  private footerEl: HTMLElement | null = null;
  private rows = {} as Record<PaneType, HTMLElement>;
  private values = new Map<Column, string>();
  private first = 0;
  private lastExcl = 0;
  private refreshPass = 0;

  constructor(private core: SummaryContext) {}

  init(): void {
    this.footerEl = el("div", "mach-footer");
    this.footerEl.style.display = "none";
    this.footerEl.setAttribute("role", "row");
    this.core.skeleton.root.appendChild(this.footerEl);
    for (const pane of PANES) {
      const row = el("div", `mach-footer-row mach-footer-row--${pane}`);
      row.style.height = `${this.core.gridOptions.rowHeight}px`;
      this.footerEl.appendChild(row);
      this.rows[pane] = row;
      if (pane === "center") {
        const strip = row.appendChild(el("div"));
        strip.style.cssText = "position:relative;height:100%";
        this.rows.center = strip;
      }
    }
  }

  updateColumnWindow(first: number, lastExcl: number, scrollLeft: number): void {
    const changed = this.first !== first || this.lastExcl !== lastExcl;
    this.first = first;
    this.lastExcl = lastExcl;
    if (this.footerEl?.style.display !== "") return;
    this.scrollCenter(scrollLeft);
    if (changed) this.layoutPane("center");
  }

  refresh(recalculate = true): void {
    if (!this.footerEl || this.core.isDisposed()) return;
    const pass = recalculate ? ++this.refreshPass : this.refreshPass;
    const show = this.core.gridOptions.showSummary;
    this.footerEl.style.display = show ? "" : "none";
    if (!show || (recalculate && !this.recalculateValues(pass))) return;
    this.scrollCenter(this.core.skeleton.bodyViewports.center.scrollLeft);
    for (const pane of PANES) this.layoutPane(pane);
  }

  private scrollCenter(scrollLeft: number): void {
    const style = this.rows.center.style;
    const transform = `translateX(${-scrollLeft}px)`;
    if (style.transform !== transform) style.transform = transform;
  }

  // Keep summaryMethod semantics independent of which columns are mounted.
  private recalculateValues(pass: number): boolean {
    const method = this.core.gridOptions.summaryMethod;
    const model = this.core.columnModel;
    const columns = method ? model.getOrderedVisible() : model.getPaneColumns("left").slice(0, 1);
    const rows = this.core.rowModel.getDisplayedRows().filter(isDataRow);
    const values = new Map<Column, string>();
    for (const column of columns) {
      if (column.hasCheckbox || column.isDetailToggle || column.colDef.rowDrag) continue;
      const text = method ? this.customValue(column, rows, method, pass)
        : formatText(this.core.getLocaleText("totalRowsLabel"), rows.length);
      if (pass !== this.refreshPass) return false;
      values.set(column, text);
    }
    this.values = values;
    return true;
  }

  private customValue(column: Column, rows: RowNode[], method: SummaryMethod, pass: number): string {
    try {
      const values: unknown[] = [];
      for (const node of rows) {
        values.push(this.core.readCellValue(node, column));
        if (pass !== this.refreshPass) return "";
      }
      return method({ colId: column.id, column, values });
    } catch (error) {
      if (pass === this.refreshPass) this.core.reportError(error, "summaryMethod", { colId: column.id });
      return "";
    }
  }

  private layoutPane(pane: PaneType): void {
    const model = this.core.columnModel;
    const columns = model.getPaneColumns(pane);
    const offsets = model.paneWidths[pane];
    const row = this.rows[pane];
    const center = pane === "center";
    const end = center ? Math.min(this.lastExcl, columns.length) : columns.length;
    const first = center ? Math.min(this.first, end) : 0;
    if (!center) row.style.width = `${offsets.totalWidth()}px`;
    while (row.children.length > end - first) row.lastElementChild!.remove();
    const offset = model.getPaneOffset(pane);
    for (let i = first; i < end; i++) {
      const cell = row.children[i - first] as HTMLElement | undefined
        ?? row.appendChild(el("div", "mach-footer-cell", { role: "cell" }));
      const column = columns[i];
      cell.style.left = `${offsets.offsetAt(i)}px`;
      cell.style.width = `${column.currentWidth}px`;
      cell.setAttribute("aria-colindex", String(offset + i + 1));
      const text = this.values.get(column) ?? "";
      if (cell.textContent !== text) cell.textContent = text;
    }
  }

  destroy(): void {
    this.refreshPass++;
    this.footerEl?.remove();
    this.footerEl = null;
    this.values.clear();
  }
}
