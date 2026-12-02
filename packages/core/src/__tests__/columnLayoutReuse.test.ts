// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { GridCore } from "../core/gridCore";
import { ColumnViewportIndex } from "../services/columnViewportIndex";
import type { ColDef, GridOptions } from "../index";

const grids: GridCore[] = [];
afterEach(() => {
  grids.splice(0).forEach((grid) => grid.destroy());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function mount(options: GridOptions = {}): GridCore {
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 300 } });
  document.body.appendChild(host);
  const grid = new GridCore(host, {
    rowKey: "id", pagination: false, rowNumber: false,
    columnDefs: Array.from({ length: 100 }, (_, index) => ({ field: `c${index}`, width: 80 })),
    rowData: [{ id: "one", c0: "before" }],
    ...options
  });
  grids.push(grid);
  return grid;
}

function bodyCell(grid: GridCore, colId: string): HTMLElement {
  return grid.skeleton.root.querySelector<HTMLElement>(`.mach-pane--center .mach-cell[data-col-id="${colId}"]`)!;
}

function revealCenter(grid: GridCore): void {
  Object.defineProperty(grid.skeleton.bodyViewports.center, "clientWidth", { value: 800 });
  grid.relayout("viewport");
}

describe("pooled column layout prefix reuse", () => {
  it("mounts only fixed panes while hidden and restores the correct center window on reveal", () => {
    const paint = vi.fn(() => "rendered");
    const grid = mount({
      columnLayout: "normal",
      pinnedTopRowData: [{ id: "top" }],
      columnDefs: [
        { field: "left", pinned: "left", width: 80 },
        ...Array.from({ length: 500 }, (_, index) => ({ field: `c${index}`, width: 80, cellRenderer: paint })),
        { field: "right", pinned: "right", width: 80 }
      ]
    });
    const { root, bodyViewports } = grid.skeleton;
    const headers = () => root.querySelectorAll(".mach-header-pane.mach-pane--center .mach-header-cell--leaf");
    const viewport = bodyViewports.center;
    expect(headers()).toHaveLength(0);
    expect(viewport.querySelectorAll(".mach-cell")).toHaveLength(0);
    expect(root.querySelector(".mach-pinned-row .mach-cell[data-col-id='c0']")).toBeNull();
    expect(paint).not.toHaveBeenCalled();
    for (const pane of ["left", "right"] as const) {
      expect(bodyViewports[pane].querySelector(`.mach-cell[data-col-id='${pane}']`)).toBeTruthy();
      expect(root.querySelector(`.mach-header-cell[data-col-id='${pane}']`)).toBeTruthy();
    }

    let width = 1;
    Object.defineProperty(viewport, "clientWidth", { get: () => width });
    grid.relayout("viewport");
    expect(headers()).toHaveLength(3);
    expect(bodyCell(grid, "c0").textContent).toBe("rendered");

    width = 620;
    viewport.scrollLeft = 8_000;
    grid.bodyRenderer.syncScroll();
    grid.relayout("viewport");
    expect(headers()).toHaveLength(12);
    expect(bodyCell(grid, "c0")).toBeNull();
    expect(bodyCell(grid, "c100").getAttribute("aria-colindex")).toBe("102");
    expect(root.querySelector(".mach-pinned-row .mach-cell[data-col-id='c100']")).toBeTruthy();
  });

  it("preserves the mounted edit when ResizeObserver reports a hidden grid", async () => {
    let onResize!: ResizeObserverCallback;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { onResize = callback; }
      observe() {}
      disconnect() {}
    });
    const grid = mount({
      columnLayout: "normal",
      columnDefs: Array.from({ length: 60 }, (_, index) => ({ field: `c${index}`, width: 80, editable: true }))
    });
    let width = 620;
    const viewport = grid.skeleton.bodyViewports.center;
    Object.defineProperty(viewport, "clientWidth", { get: () => width });
    const report = async (height: number) => {
      onResize([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    await report(300);
    await grid.api.editing.startCell({ rowIndex: 0, colId: "c0" });
    const input = bodyCell(grid, "c0").querySelector("input")!;
    input.value = "draft";
    const layout = vi.spyOn(grid, "relayout");

    width = 0;
    await report(0);
    expect(layout).not.toHaveBeenCalled();
    expect(input.isConnected).toBe(true);
    expect(grid.api.rows.getById("one")?.data?.c0).toBe("before");

    width = 620;
    await report(300);
    expect(layout).toHaveBeenCalledExactlyOnceWith("viewport");
    expect(bodyCell(grid, "c0").querySelector("input")).toBe(input);
    expect(input.value).toBe("draft");
  });

  it("reuses fixed-size cells and summary results when the viewport gets narrower", () => {
    const paint = vi.fn(() => "rendered");
    const summaryMethod = vi.fn(() => "total");
    const grid = mount({
      showSummary: true, summaryMethod,
      pinnedTopRowData: [{ id: "top" }],
      columnDefs: Array.from({ length: 60 }, (_, index) => ({ field: `c${index}`, width: 80, cellRenderer: paint })),
      rowData: Array.from({ length: 200 }, (_, index) => ({ id: String(index) }))
    });
    const viewport = grid.skeleton.bodyViewports.center;
    Object.defineProperty(viewport, "clientHeight", { value: 300 });
    const resize = (width: number) => Object.defineProperty(viewport, "clientWidth", { value: width, configurable: true });
    resize(960);
    grid.api.view.refreshLayout();
    const retained = bodyCell(grid, "c1");
    const rightmost = bodyCell(grid, "c13");
    expect(rightmost.isConnected).toBe(true);
    paint.mockClear();
    summaryMethod.mockClear();
    const pinLayout = vi.spyOn(grid.pinnedRowsRenderer, "applyLayout");
    const summaryRefresh = vi.spyOn(grid.summaryRenderer, "refresh");
    const headerLayout = vi.spyOn(grid.headerRenderer, "applyLayout");

    resize(959);
    grid.relayout("viewport");
    expect(headerLayout).not.toHaveBeenCalled();

    resize(810);
    grid.relayout("viewport");

    expect(paint).not.toHaveBeenCalled();
    expect(summaryMethod).not.toHaveBeenCalled();
    expect(pinLayout).not.toHaveBeenCalled();
    expect(summaryRefresh).not.toHaveBeenCalled();
    expect(bodyCell(grid, "c1")).toBe(retained);
    expect(rightmost.isConnected).toBe(false);
    resize(960);
    grid.relayout("viewport");
    expect(bodyCell(grid, "c13").textContent).toBe("rendered");
    expect(summaryMethod).not.toHaveBeenCalled();
    grid.api.view.refreshLayout();
    expect(summaryMethod).toHaveBeenCalled();
  });

  it("samples the loaded rows once for a batch of explicit auto-width measurements", () => {
    const grid = mount({
      rowData: Array.from({ length: 200 }, (_, index) => ({ id: String(index), c0: String(index) })),
      columnLayout: "normal"
    });
    const sample = vi.spyOn(grid.columnSizing, "sampleRows");
    grid.api.columns.autoSizeAll();
    expect(sample).toHaveBeenCalledOnce();
    expect(sample.mock.results[0].value).toHaveLength(100);
  });

  it("does not sample rows to update the widths of fixed columns", () => {
    const grid = mount();
    const sample = vi.spyOn(grid.columnSizing, "sampleRows");
    grid.api.rows.setData([{ id: "two", c0: "after" }]);
    grid.api.view.refreshLayout();
    expect(sample).not.toHaveBeenCalled();
  });

  it("only takes the shared width sample when a scoped refresh reaches a content-sized column", () => {
    const grid = mount({ columnDefs: [{ field: "id", width: 100 }, { field: "c0" }, { field: "c1" }] });
    const sample = vi.spyOn(grid.columnSizing, "sampleRows");
    grid.api.view.refreshCells({ columns: ["id"], rowIds: ["one"] });
    expect(sample).not.toHaveBeenCalled();
    grid.api.view.refreshCells({ columns: ["c0", "c1"], rowIds: ["one"] });
    expect(sample).toHaveBeenCalledOnce();
  });

  it("keeps one column geometry across panes without measuring widths during a scroll", () => {
    const grid = mount({ pinnedTopRowData: [{ id: "top", c0: "pinned" }] });
    const viewport = grid.skeleton.bodyViewports.center;
    Object.defineProperties(viewport, { clientWidth: { value: 320 }, clientHeight: { value: 300 } });
    grid.api.view.refreshLayout();
    grid.api.columns.setWidth("c0", 160);
    grid.api.columns.setPinned("c1", "left");
    grid.api.columns.move("c3", 1);
    const scan = vi.spyOn(ColumnViewportIndex.prototype, "update");

    for (const left of [1, 2, 41, 81, 121, 161]) {
      viewport.scrollLeft = left;
      grid.bodyRenderer.syncScroll();
    }

    expect(scan).not.toHaveBeenCalled();
    const root = grid.skeleton.root;
    const offset = (selector: string) => root.querySelector<HTMLElement>(selector)?.style.left;
    expect(offset('.mach-header-cell[data-col-id="c3"]')).toBe("160px");
    expect(bodyCell(grid, "c3").style.left).toBe("160px");
    expect(offset('.mach-pinned-row .mach-cell[data-col-id="c3"]')).toBe("160px");
    expect(offset('.mach-header-cell[data-col-id="c1"]')).toBe("0px");
  });

  it("never slices the hidden prefix of a span-free wide table while scrolling", () => {
    const grid = mount({ columnLayout: "normal" });
    const viewport = grid.skeleton.bodyViewports.center;
    Object.defineProperties(viewport, { clientWidth: { value: 320 }, clientHeight: { value: 300 } });
    grid.api.view.refreshLayout();
    const slice = vi.spyOn(grid.columnModel.getPaneColumns("center"), "slice");
    for (const index of [40, 41, 42]) {
      viewport.scrollLeft = index * 80;
      grid.bodyRenderer.syncScroll();
    }
    expect(slice.mock.calls).not.toContainEqual([0, expect.any(Number)]);
    expect(bodyCell(grid, "c42").style.left).toBe(`${42 * 80}px`);
  });

  it("mounts only entering body renderers when a span-free window moves", () => {
    const destroy = vi.fn();
    const render = vi.fn(() => ({ el: document.createElement("button"), destroy }));
    const grid = mount({ columnLayout: "normal", columnDefs: Array.from({ length: 60 }, (_, index) => ({
      field: `c${index}`, width: 80, cellRenderer: render
    })) });
    const viewport = grid.skeleton.bodyViewports.center;
    Object.defineProperties(viewport, { clientWidth: { value: 640 }, clientHeight: { value: 300 } });
    viewport.scrollLeft = 320;
    grid.api.view.refreshLayout();
    grid.bodyRenderer.syncScroll();
    const retained = bodyCell(grid, "c5");
    const button = retained.querySelector("button")!;
    const retainedAttributes = vi.spyOn(retained, "setAttribute");
    button.focus();
    destroy.mockClear();
    render.mockClear();

    viewport.scrollLeft = 400;
    grid.bodyRenderer.syncScroll();

    expect(render).toHaveBeenCalledOnce();
    expect(destroy).toHaveBeenCalledOnce();
    expect(bodyCell(grid, "c5").firstElementChild).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(retainedAttributes).not.toHaveBeenCalledWith("aria-colindex", "6");
    expect(bodyCell(grid, "c14").getAttribute("aria-colindex")).toBe("15");
    expect(bodyCell(grid, "c14").style.left).toBe("1120px");
    expect(bodyCell(grid, "c14").style.width).toBe("80px");
  });

  it.each(["replace columns", "destroy the grid"] as const)("abandons a recycled body window when cleanup can %s", action => {
    let armed = false;
    const destroy = vi.fn(() => {
      if (!armed) return;
      armed = false;
      if (action === "replace columns") grid.api.columns.setDefinitions([{ field: "id", width: 120 }]);
      else grid.api.destroy();
    });
    const grid = mount({ columnLayout: "normal", columnDefs: Array.from({ length: 60 }, (_, index) => ({
      field: `c${index}`, width: 80, cellRenderer: index === 2
        ? () => ({ el: document.createElement("span"), destroy }) : undefined
    })) });
    const viewport = grid.skeleton.bodyViewports.center;
    Object.defineProperties(viewport, { clientWidth: { value: 640 }, clientHeight: { value: 300 } });
    viewport.scrollLeft = 320;
    grid.api.view.refreshLayout();
    grid.bodyRenderer.syncScroll();
    destroy.mockClear();

    armed = true;
    viewport.scrollLeft = 400;
    expect(() => grid.bodyRenderer.syncScroll()).not.toThrow();
    expect(destroy).toHaveBeenCalledOnce();
    if (action === "replace columns") {
      expect(bodyCell(grid, "id").textContent).toBe("one");
      expect(grid.skeleton.root.querySelectorAll(".mach-header-cell--leaf")).toHaveLength(1);
    } else {
      expect(grid.api.isDestroyed()).toBe(true);
      expect(grid.skeleton.root.isConnected).toBe(false);
    }
  });

  it("reuses visible order until moving, hiding, or pinning changes its snapshot", () => {
    const { api, columnModel } = mount();
    const initial = columnModel.getOrderedVisible();
    api.columns.setWidth("c0", 160);
    expect(columnModel.getOrderedVisible()).toBe(initial);
    api.columns.move("c2", 0);
    const reordered = columnModel.getOrderedVisible();
    expect(reordered[0].id).toBe("c2");
    api.columns.setVisible("c0", false);
    const withoutHidden = columnModel.getOrderedVisible();
    expect(withoutHidden.some(column => column.id === "c0")).toBe(false);
    api.columns.setPinned("c1", "left");
    expect(columnModel.getOrderedVisible()[0].id).toBe("c1");
    expect(initial.slice(0, 3).map(column => column.id)).toEqual(["c0", "c1", "c2"]);
    expect(reordered[0].id).toBe("c2");
  });

  it("lays out the bounded cell pool without rescanning every column", () => {
    const grid = mount();
    revealCenter(grid);
    const scan = vi.spyOn(ColumnViewportIndex.prototype, "update");
    grid.bodyRenderer.applyCellLayout();
    expect(scan).not.toHaveBeenCalled();
    expect(bodyCell(grid, "c1").style.left).toBe("80px");
    grid.api.columns.setWidth("c0", 160);
    scan.mockClear();
    grid.bodyRenderer.applyCellLayout();
    expect(scan).not.toHaveBeenCalled();
    expect(bodyCell(grid, "c1").style.left).toBe("160px");
  });

  it.each(["valueGetter", "cellRenderer", "getRowHeight"] as const)("uses the current prefix after %s changes columns", (source) => {
    let armed = false;
    const replace = () => {
      if (!armed) return;
      armed = false;
      grid.api.columns.setDefinitions(defs(160));
    };
    const defs = (width: number): ColDef[] => Array.from({ length: 100 }, (_, index) => ({
      field: `c${index}`, width: index === 0 ? width : 80,
      ...(index === 0 && source === "valueGetter" ? { valueGetter: () => { replace(); return "value"; } } : {}),
      ...(index === 0 && source === "cellRenderer" ? { cellRenderer: () => { replace(); return "rendered"; } } : {})
    }));
    const grid = mount({ columnDefs: defs(80), ...(source === "getRowHeight" ? { getRowHeight: () => { replace(); return 30; } } : {}) });
    revealCenter(grid);
    armed = true;
    grid.api.rows.setData([{ id: "two", c0: "after" }]);
    expect(armed).toBe(false);
    expect(bodyCell(grid, "c0").style.width).toBe("160px");
    expect(bodyCell(grid, "c1").style.left).toBe("160px");
    expect(bodyCell(grid, "c2").style.left).toBe("240px");
  });
});
