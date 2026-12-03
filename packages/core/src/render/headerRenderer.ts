import type { GridCore } from "../core/gridCore";
import { columnLabel, type Column } from "../services/column";
import type { ColumnGroup } from "../services/columnGroup";
import type { PaneType } from "../services/columnModel";
import { bindListeners, clamp, COLUMN_TOOLS_ICON, el, FILTER_ICON, SORT_ASC_ICON, SORT_DESC_ICON } from "../lib/dom";
import { setRendererDestroyer, takeRendererDestroyer } from "./runtimeState";
import { PANES } from "./skeleton";

type HeaderContext = Pick<
  GridCore<any>,
  | "columnDragService"
  | "columnMenu"
  | "columnModel"
  | "columnSizing"
  | "commitColumnWidths"
  | "cycleSort"
  | "emit"
  | "filterPopup"
  | "api"
  | "getLocaleText"
  | "isDisposed"
  | "moveColumn"
  | "gridOptions"
  | "relayoutColumns"
  | "reportError"
  | "resizeService"
  | "rowModel"
  | "selectionService"
  | "skeleton"
  | "tooltipService"
>;

interface HeaderCell {
  column: Column;
  el: HTMLElement;
  sortEl: HTMLElement;
  filterBtn?: HTMLButtonElement;
  selectAllEl?: HTMLInputElement;
}

interface GroupCell {
  group: ColumnGroup<any>;
  el: HTMLElement;
  pane: PaneType;
  first: number;
  lastExcl: number;
}

type HeaderComponentOutput = string | HTMLElement | { el: HTMLElement; destroy?: () => void } | null | undefined;
interface ColumnWindow { first: number; lastExcl: number }
interface PaneHeaders {
  pane: PaneType;
  leaves: HeaderCell[];
  groups: GroupCell[];
  rows: HTMLElement[][];
  created: HeaderCell[];
  createdGroups: GroupCell[];
}

const HEADER_CONTROL_SELECTOR = ".mach-header-resize, .mach-filter-btn, .mach-menu-btn, .mach-select-all";

function isHeaderControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest(HEADER_CONTROL_SELECTOR) != null;
}

function isHorizontalArrow(key: string): boolean {
  return key === "ArrowLeft" || key === "ArrowRight";
}

function applyHeaderClass(cell: HTMLElement, headerClass: string | string[] | undefined): void {
  if (typeof headerClass === "string") cell.classList.add(headerClass);
  else if (Array.isArray(headerClass)) cell.classList.add(...headerClass);
}

/** @internal Header callbacks receive public parameters, never the rendering service. */
export class HeaderRenderer {
  private leafCells: HeaderCell[] = [];
  private groupCells: GroupCell[] = [];
  private centerFirst = 0;
  private centerLastExcl = Number.MAX_SAFE_INTEGER;
  private windowOwners: HeaderCell[] = [];
  private windowUpdateQueued = false;
  private generation = 0;
  private centerSource: readonly Column[] = [];

  constructor(private core: HeaderContext) {}

  build(range = this.core.columnModel.getCenterWindow()): void {
    const generation = ++this.generation;
    this.core.tooltipService.dismissHeader();
    this.setWindowOwners([]);
    this.core.resizeService.cancelResize();
    if (!this.isCurrent(generation)) return;
    this.clearCells(false);
    if (!this.isCurrent(generation)) return;
    const model = this.core.columnModel;
    this.core.skeleton.setHeaderRowCount(model.getHeaderDepth());
    for (const pane of PANES) {
      for (const row of this.core.skeleton.headerRows[pane]) row.replaceChildren();
    }
    this.renderPanes(PANES, range, model.getPaneColumns("center").slice(range.first, range.lastExcl), generation);
  }

  private refreshPresentation(created: readonly HeaderCell[], createdGroups: readonly GroupCell[], structural: boolean): void {
    if (!this.core.gridOptions.suppressHeaderFocus) {
      this.updateTabStop(this.leafCells.find(cell => cell.el.tabIndex === 0) ?? this.leafCells[0]);
    }
    if (structural) this.applyLayout();
    else this.layoutCells(created, createdGroups);
    this.refreshSortIndicators(created);
    this.refreshFilterIcons(created);
    this.refreshSelectAllCheckbox(created);
  }

  updateColumnWindow(first?: number, lastExcl?: number, releaseOwner = false): void {
    if (this.core.isDisposed()) return;
    if (first === undefined || lastExcl === undefined) {
      const range = this.core.columnModel.getCenterWindow();
      first = range.first;
      lastExcl = range.lastExcl;
    }
    const source = this.core.columnModel.getPaneColumns("center");
    if (source !== this.centerSource) return this.build({ first, lastExcl });
    if (first === this.centerFirst && lastExcl === this.centerLastExcl && !releaseOwner &&
      (this.windowOwners.length === 0 || this.windowOwners.every(cell => this.ownsCell(cell)))) return;
    this.core.tooltipService.dismissHeader();
    const generation = ++this.generation;
    const columns = source.slice(first, lastExcl);
    const needed = new Set(columns);
    // Only native focus, one resize handle and one dragged source can outlive
    // the viewport. Ordinary evicted headers never enter this bounded record.
    const owners = this.leafCells.filter(cell => this.core.columnModel.paneOf(cell.column) === "center" &&
      !needed.has(cell.column) && this.ownsCell(cell)).slice(0, 3);
    if (owners.length) {
      columns.push(...owners.map(cell => cell.column));
      columns.sort((left, right) => this.core.columnModel.getFlatIndex(left.id) - this.core.columnModel.getFlatIndex(right.id));
    }
    this.renderPanes(["center"], { first, lastExcl }, columns, generation, owners);
  }

  private ownsCell(cell: HeaderCell): boolean {
    return cell.el.contains(document.activeElement) || cell.el.classList.contains("mach-header-cell--dragging") ||
      cell.el.querySelector(".mach-header-resize--active") !== null;
  }

  private setWindowOwners(owners: HeaderCell[]): void {
    const wasActive = this.windowOwners.length > 0;
    this.windowOwners = owners;
    const active = owners.length > 0;
    if (active === wasActive) return;
    bindListeners(window, active, { pointerup: this.onWindowOwnerEnd, pointercancel: this.onWindowOwnerEnd });
    bindListeners(this.core.skeleton.root, active, { focusout: this.onWindowOwnerEnd });
  }

  private onWindowOwnerEnd = (): void => {
    if (this.windowUpdateQueued) return;
    this.windowUpdateQueued = true;
    queueMicrotask(() => {
      this.windowUpdateQueued = false;
      if (this.windowOwners.length && !this.core.isDisposed()) this.updateColumnWindow(undefined, undefined, true);
    });
  };

  private isCurrent(generation: number, source?: readonly Column[]): boolean {
    return generation === this.generation && !this.core.isDisposed() &&
      (!source || this.core.columnModel.getPaneColumns("center") === source);
  }

  private collectPane(pane: PaneType, columns: readonly Column[], generation: number, source: readonly Column[]): PaneHeaders {
    const previousLeaves = new Map(this.leafCells.map(cell => [cell.column, cell]));
    const previousGroups = new Map(this.groupCells.filter(cell => cell.pane === pane).map(cell => [cell.group, cell]));
    const plan: PaneHeaders = { pane, leaves: [], groups: [], rows: this.core.skeleton.headerRows[pane].map(() => []), created: [], createdGroups: [] };
    const groups = new Set<ColumnGroup>();
    const depth = this.core.columnModel.getHeaderDepth();
    for (const column of columns) {
      let cell = previousLeaves.get(column);
      if (!cell) {
        cell = this.createLeafCell(column, depth - column.level, this.core.gridOptions.headerHeight);
        plan.created.push(cell);
      }
      // Column callbacks can regroup immediately while api.batch defers the next build.
      if (!this.isCurrent(generation, source)) break;
      plan.leaves.push(cell);
      plan.rows[column.level].push(cell.el);
      let level = column.level - 1;
      for (let group = column.parentGroup; group && !groups.has(group); group = group.parent, level--) {
        groups.add(group);
        let current = previousGroups.get(group);
        if (!current) {
          current = this.createGroupCell(group, pane);
          if (!current) continue;
          plan.createdGroups.push(current);
        }
        plan.groups.push(current);
        plan.rows[level].push(current.el);
      }
    }
    return plan;
  }

  private renderPanes(panes: readonly PaneType[], range: ColumnWindow, center: readonly Column[], generation: number, owners?: HeaderCell[]): void {
    const source = this.core.columnModel.getPaneColumns("center");
    const plans = new Map<PaneType, PaneHeaders>();
    const created: HeaderCell[] = [];
    const createdGroups: GroupCell[] = [];
    for (const pane of panes) {
      const plan = this.collectPane(pane, pane === "center" ? center : this.core.columnModel.getPaneColumns(pane), generation, source);
      plans.set(pane, plan);
      created.push(...plan.created);
      createdGroups.push(...plan.createdGroups);
      if (!this.isCurrent(generation, source)) {
        for (const cell of created) this.destroyCell(cell, false);
        return;
      }
    }
    if (owners) this.setWindowOwners(owners);
    const before = this.leafCells;
    const groups = this.groupCells;
    this.leafCells = PANES.flatMap(pane => plans.get(pane)?.leaves ?? before.filter(cell => this.core.columnModel.paneOf(cell.column) === pane));
    this.groupCells = PANES.flatMap(pane => plans.get(pane)?.groups ?? groups.filter(cell => cell.pane === pane));
    this.centerFirst = range.first;
    this.centerLastExcl = range.lastExcl;
    this.centerSource = source;
    const retained = new Set(this.leafCells);
    const evicted = before.filter(cell => !retained.has(cell));
    const retainedGroups = new Set(this.groupCells);
    for (const cell of evicted) cell.el.remove();
    for (const cell of groups) if (!retainedGroups.has(cell)) cell.el.remove();
    // Ownership changes before callbacks: reentrant clear/dispose cannot claim
    // an evicted instance twice or wipe a newer renderer tree.
    for (const cell of evicted) this.destroyCell(cell, false);
    if (!this.isCurrent(generation, source)) return;
    for (const plan of plans.values()) {
      this.placePane(plan, generation, source);
      if (!this.isCurrent(generation, source)) return;
    }
    this.refreshPresentation(created, createdGroups, panes.length === PANES.length);
  }

  private placePane(plan: PaneHeaders, generation: number, source: readonly Column[]): void {
    plan.rows.forEach((cells, index) => {
      const row = this.core.skeleton.headerRows[plan.pane][index];
      let cursor = row.firstElementChild;
      for (const cell of cells) {
        if (!this.isCurrent(generation, source)) return;
        // Drag indicators belong to the pointer service, not to this renderer.
        while (cursor && !cursor.classList.contains("mach-header-cell")) cursor = cursor.nextElementSibling;
        if (cell === cursor) cursor = cell.nextElementSibling;
        else row.insertBefore(cell, cursor);
      }
    });
  }

  /** Only currently rendered headers inside the requested pane can own a drag. */
  getCellElement(colId: string, pane: PaneType): HTMLElement | null {
    const container = this.core.skeleton.headerRowContainers[pane];
    return this.leafCells.find(cell => cell.column.id === colId && container.contains(cell.el))?.el ?? null;
  }

  private createLeafCell(column: Column, rowSpan: number, perRowHeight: number): HeaderCell {
    const cellEl = el("div", "mach-header-cell mach-header-cell--leaf");
    if (column.hasCheckbox) cellEl.classList.add("mach-header-cell--selection");
    cellEl.dataset.colId = column.id;
    cellEl.setAttribute("role", "columnheader");
    cellEl.style.height = `${rowSpan * perRowHeight}px`;
    this.applyLeafPresentation(cellEl, column);
    this.attachHeaderFocus(cellEl, column);

    const selectAllEl = this.appendSelectAll(cellEl, column);
    this.appendHeaderContent(cellEl, column);
    const sortEl = el("span", "mach-sort-indicator");
    cellEl.appendChild(sortEl);
    const filterBtn = column.filterable ? this.appendHeaderTool(cellEl, column, true) : undefined;
    if (this.core.gridOptions.columnMenu && !column.hasCheckbox && !column.colDef.suppressColumnMenu) {
      this.appendHeaderTool(cellEl, column, false);
    }
    this.appendResizeHandle(cellEl, column);
    this.attachLeafInteractions(cellEl, column);
    return { column, el: cellEl, sortEl, filterBtn, selectAllEl };
  }

  private applyLeafPresentation(cellEl: HTMLElement, column: Column): void {
    const colDef = column.colDef;
    applyHeaderClass(cellEl, colDef.headerClass);
    if (colDef.headerTooltip) cellEl.setAttribute("title", colDef.headerTooltip);
    const headerAlign = colDef.headerAlign ?? colDef.align;
    if (headerAlign === "center") cellEl.classList.add("mach-header-cell--center");
    else if (headerAlign === "right") cellEl.classList.add("mach-header-cell--right");
  }

  private attachHeaderFocus(cellEl: HTMLElement, column: Column): void {
    if (this.core.gridOptions.suppressHeaderFocus) return;
    cellEl.tabIndex = -1;
    cellEl.addEventListener("mousedown", () => this.focusHeaderCell(column));
    cellEl.addEventListener("keydown", (event: KeyboardEvent) => this.onHeaderKeyDown(event, column));
  }

  private appendSelectAll(cellEl: HTMLElement, column: Column): HTMLInputElement | undefined {
    if (!column.hasCheckbox || this.core.gridOptions.rowSelection !== "multiple") return undefined;
    const checkbox = el("input", "mach-select-all");
    checkbox.type = "checkbox";
    checkbox.setAttribute("aria-label", "select all rows");
    checkbox.addEventListener("click", (event) => event.stopPropagation());
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) this.core.selectionService.selectAll(true);
      else this.core.selectionService.deselectAll();
    });
    cellEl.appendChild(checkbox);
    return checkbox;
  }

  private appendHeaderContent(cellEl: HTMLElement, column: Column): void {
    const colDef = column.colDef;
    let output: HeaderComponentOutput;
    try {
      output = colDef.headerComponent?.({ colDef, column, api: this.core.api });
    } catch (error) {
      this.core.reportError(error, "headerComponent", { colId: column.id });
      output = null;
    }
    if (output instanceof HTMLElement) output = { el: output };
    const label = el("span", "mach-header-label");
    if (!column.sortable && !column.movable) label.style.cursor = "default";
    if (output && typeof output === "object" && output.el instanceof HTMLElement) {
      label.classList.add("mach-header-label--custom");
      label.appendChild(output.el);
      setRendererDestroyer(cellEl, output.destroy);
    } else label.textContent = typeof output === "string" ? output : columnLabel(column);
    cellEl.appendChild(label);
  }

  private toolLabel(column: Column, key: "columnFilter" | "columnFilterActive" | "columnSettings"): string {
    const label = columnLabel(column);
    return `${label} · ${this.core.getLocaleText(key)}`;
  }

  private appendHeaderTool(cellEl: HTMLElement, column: Column, filter: boolean): HTMLButtonElement {
    const button = el("button", filter ? "mach-filter-btn" : "mach-menu-btn");
    button.type = "button";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    if (!filter) {
      button.title = this.toolLabel(column, "columnSettings");
      button.setAttribute("aria-label", button.title);
    }
    button.innerHTML = filter ? FILTER_ICON : COLUMN_TOOLS_ICON;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      (filter ? this.core.filterPopup : this.core.columnMenu).toggle(column, button);
    });
    cellEl.appendChild(button);
    return button;
  }

  private appendResizeHandle(cellEl: HTMLElement, column: Column): void {
    if (!this.canResizeColumn(column)) return;
    const resizeEl = el("div", "mach-header-resize");
    resizeEl.setAttribute("aria-hidden", "true");
    resizeEl.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      this.core.resizeService.startResize(event, column);
    });
    resizeEl.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      this.core.api.columns.autoSize(column.id);
    });
    resizeEl.addEventListener("click", (event) => event.stopPropagation());
    cellEl.appendChild(resizeEl);
  }

  private attachLeafInteractions(cellEl: HTMLElement, column: Column): void {
    cellEl.addEventListener("click", (event) => {
      if (this.core.columnDragService.didDrag() || isHeaderControl(event.target)) return;
      if (column.sortable) this.core.cycleSort(column, event.shiftKey);
    });
    cellEl.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || isHeaderControl(event.target)) return;
      this.core.columnDragService.onPointerDown(event, column);
    });
  }

  private createGroupCell(group: ColumnGroup, pane: PaneType): GroupCell | undefined {
    const model = this.core.columnModel;
    // A pane group is created from a visible leaf. Structural changes rebuild its bounds.
    const leaves = group.getLeafColumns().filter(column => !column.hide && model.paneOf(column) === pane);
    if (leaves.length === 0) return;
    const first = model.getFlatIndex(leaves[0].id) - model.getPaneOffset(pane);
    const cellEl = el("div", "mach-header-cell mach-header-cell--group");
    if (group.groupId) cellEl.dataset.groupId = group.groupId;
    cellEl.setAttribute("role", "columnheader");
    cellEl.setAttribute("aria-colspan", String(leaves.length));
    cellEl.style.height = `${this.core.gridOptions.headerHeight}px`;
    applyHeaderClass(cellEl, group.def.headerClass);
    const labelEl = el("span", "mach-header-label mach-header-label--group");
    labelEl.textContent = group.headerName;
    cellEl.appendChild(labelEl);
    return { group, el: cellEl, pane, first, lastExcl: first + leaves.length };
  }

  applyLayout(): void {
    this.layoutCells(this.leafCells, this.groupCells);
    const widths = this.core.columnModel.paneWidths;
    for (const pane of PANES) {
      for (const row of this.core.skeleton.headerRows[pane]) row.style.width = `${widths[pane].totalWidth()}px`;
    }
    this.core.skeleton.setPaneWidths(widths.left.totalWidth(), widths.right.totalWidth());
  }

  private layoutCells(leaves: readonly HeaderCell[], groups: readonly GroupCell[]): void {
    const model = this.core.columnModel;
    for (const pane of PANES) {
      const offsets = model.paneWidths[pane];
      const paneStart = model.getPaneOffset(pane);
      for (const cell of leaves) {
        if (model.paneOf(cell.column) !== pane) continue;
        const index = model.getFlatIndex(cell.column.id);
        cell.el.style.width = `${cell.column.currentWidth}px`;
        cell.el.style.left = `${offsets.offsetAt(index - paneStart)}px`;
        cell.el.setAttribute("aria-colindex", String(index + 1));
      }

    }
    for (const { el, pane, first, lastExcl } of groups) {
      const offsets = model.paneWidths[pane];
      const left = offsets.offsetAt(first);
      el.style.left = `${left}px`;
      el.style.width = `${offsets.offsetAt(lastExcl) - left}px`;
    }
  }

  private onHeaderKeyDown(e: KeyboardEvent, column: Column): void {
    if (this.core.isDisposed()) return;
    if (this.activateHeaderFromKeyboard(e, column)) return;
    if (this.resizeColumnFromKeyboard(e, column)) return;
    if (this.moveColumnFromKeyboard(e, column)) return;
    if (this.focusAdjacentHeader(e, column)) return;
    this.focusBoundaryHeader(e);
  }

  private activateHeaderFromKeyboard(event: KeyboardEvent, column: Column): boolean {
    if (event.key !== "Enter" && event.key !== " ") return false;
    if (isHeaderControl(event.target)) return true;
    event.preventDefault();
    if (column.sortable) this.core.cycleSort(column, event.shiftKey);
    return true;
  }

  private resizeColumnFromKeyboard(event: KeyboardEvent, column: Column): boolean {
    if (!event.altKey || !isHorizontalArrow(event.key)) return false;
    if (!this.canResizeColumn(column)) return true;
    const delta = event.key === "ArrowRight" ? 24 : -24;
    this.core.columnModel.setColumnWidth(column, column.currentWidth + delta);
    this.core.relayoutColumns();
    this.core.commitColumnWidths([column]);
    event.preventDefault();
    return true;
  }

  private moveColumnFromKeyboard(event: KeyboardEvent, column: Column): boolean {
    if (!event.ctrlKey || !isHorizontalArrow(event.key)) return false;
    if (!column.movable) return true;
    event.preventDefault();
    const pane = this.core.columnModel.paneOf(column);
    const siblings = this.core.columnModel.getPaneColumns(pane);
    const from = siblings.indexOf(column);
    if (from < 0) return true;
    const offset = event.key === "ArrowRight" ? 1 : -1;
    const to = clamp(from + offset, 0, siblings.length - 1);
    if (to !== from) this.core.moveColumn(column.id, to);
    return true;
  }

  private focusAdjacentHeader(event: KeyboardEvent, column: Column): boolean {
    if (event.altKey || event.ctrlKey || event.metaKey || !isHorizontalArrow(event.key)) {
      return false;
    }
    event.preventDefault();
    const columns = this.core.columnModel.getOrderedVisible();
    const current = columns.indexOf(column);
    if (current < 0) return true;
    const offset = event.key === "ArrowRight" ? 1 : -1;
    const next = clamp(current + offset, 0, columns.length - 1);
    this.focusHeaderCell(columns[next]);
    return true;
  }

  private focusBoundaryHeader(event: KeyboardEvent): boolean {
    if (event.key !== "Home" && event.key !== "End") return false;
    event.preventDefault();
    const columns = this.core.columnModel.getOrderedVisible();
    if (columns.length === 0) return true;
    const index = event.key === "Home" ? 0 : columns.length - 1;
    this.focusHeaderCell(columns[index]);
    return true;
  }

  private focusHeaderCell(column: Column): void {
    let target = this.leafCells.find((cell) => cell.column.id === column.id);
    if (!target && !column.pinned) {
      this.core.columnModel.scrollColumnIntoView(column);
      this.updateColumnWindow();
      target = this.leafCells.find((cell) => cell.column.id === column.id);
    }
    if (!target) return;
    this.updateTabStop(target);
    target.el.focus({ preventScroll: true });
  }

  private updateTabStop(target?: HeaderCell): void {
    for (const cell of this.leafCells) {
      const tabIndex = cell === target ? 0 : -1;
      if (cell.el.tabIndex !== tabIndex) cell.el.tabIndex = tabIndex;
    }
  }

  private canResizeColumn(column: Column): boolean {
    return this.core.gridOptions.enableColumnResize && column.resizable;
  }

  refreshSortIndicators(cells: readonly HeaderCell[] = this.leafCells): void {
    const model = this.core.columnModel.getSortModel();
    for (const hc of cells) {
      const idx = model.findIndex((s) => s.colId === hc.column.id);
      if (idx >= 0) {
        const dir = model[idx].direction;
        hc.sortEl.innerHTML = hc.column.sortable
          ? (dir === "asc" ? SORT_ASC_ICON : SORT_DESC_ICON) + (model.length > 1 ? `<span class="mach-sort-badge">${idx + 1}</span>` : "")
          : "";
        hc.el.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");
        hc.el.classList.add("mach-header-cell--sorted");
      } else {
        hc.sortEl.innerHTML = "";
        hc.el.removeAttribute("aria-sort");
        hc.el.classList.remove("mach-header-cell--sorted");
      }
    }
  }

  refreshFilterIcons(cells: readonly HeaderCell[] = this.leafCells): void {
    const fm = this.core.rowModel.getFilterModel();
    for (const hc of cells) {
      if (!hc.filterBtn) continue;
      const active = fm[hc.column.id] != null;
      hc.filterBtn.classList.toggle("mach-filter-btn--active", active);
      hc.filterBtn.title = this.toolLabel(hc.column, active ? "columnFilterActive" : "columnFilter");
      hc.filterBtn.setAttribute("aria-label", hc.filterBtn.title);
    }
  }

  refreshSelectAllCheckbox(cells: readonly HeaderCell[] = this.leafCells): void {
    for (const hc of cells) {
      if (!hc.selectAllEl) continue;
      const { all, some } = this.core.selectionService.getSelectAllState();
      hc.selectAllEl.checked = all;
      hc.selectAllEl.indeterminate = some;
    }
  }

  destroy(): void {
    this.generation++;
    this.setWindowOwners([]);
    this.clearCells(true);
  }

  private clearCells(destroying: boolean): void {
    const cells = this.leafCells;
    this.leafCells = [];
    this.groupCells = [];
    for (const cell of cells) this.destroyCell(cell, destroying);
  }

  private destroyCell(cell: HeaderCell, destroying: boolean): void {
    const destroy = takeRendererDestroyer(cell.el);
    if (!destroy) return;
    try {
      destroy();
    } catch (error) {
      if (destroying) console.error("[mach-table] headerComponent destroy error", error);
      else this.core.reportError(error, "headerComponent.destroy", { colId: cell.column.id });
    }
  }
}
