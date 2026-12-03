// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGrid, type GridApi, type GridOptions } from "../index";

interface Row { id: string; a: string; b: number; c: number; d: string }
const apis: GridApi<Row>[] = [];
afterEach(() => { apis.splice(0).forEach(api => api.destroy()); document.body.replaceChildren(); vi.restoreAllMocks(); });

function grid(options: GridOptions<Row> = {}) {
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 400 } });
  document.body.appendChild(host);
  const api = createGrid<Row>(host, {
    rowKey: "id", rowNumber: false, pagination: false, enableRangeSelection: true,
    columnDefs: (["a", "b", "c", "d"] as const).map(field => ({ field, width: 100, editable: true })),
    rowData: Array.from({ length: 4 }, (_, index) => ({ id: String(index), a: `a${index}`, b: index + 1, c: index + 10, d: `d${index}` })),
    ...options
  });
  apis.push(api);
  const cell = (row: number, colId: string) => host.querySelector<HTMLElement>(`.mach-row[data-index='${row}'] [data-col-id='${colId}']`)!;
  const select = (row: number, colId: string, endRow = row, endCol = colId) => {
    cell(row, colId).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    cell(endRow, endCol).dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    window.dispatchEvent(new MouseEvent("mouseup"));
  };
  const copy = () => {
    let text: string | null = null;
    const event = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { setData: (_type: string, value: string) => { text = value; } } });
    host.querySelector(".mach-root")!.dispatchEvent(event);
    return text;
  };
  return { api, host, cell, select, copy };
}

describe("range projection ownership", () => {
  it.each(["hide-before", "hide-selected", "move", "pin"] as const)("clears and notifies instead of reinterpreting selected columns after %s", action => {
    const { api, host, select, copy } = grid({ statusBar: { panels: ["rangeAggregate"] } });
    select(0, "b", 1, "c");
    expect(copy()).toBe("1\t10\n2\t11");
    const changed = vi.fn();
    api.on("rangeSelectionChanged", changed);
    if (action === "hide-before") api.columns.setVisible("a", false);
    else if (action === "hide-selected") api.columns.setVisible("b", false);
    else if (action === "move") api.columns.move("d", 1);
    else api.columns.setPinned("c", "left");
    expect(api.selection.getRange()).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0].range).toBeNull();
    expect(copy()).toBeNull();
    expect(host.querySelector(".mach-statusbar-item--rangeAggregate")?.textContent).toBe("");
    expect(host.querySelector(".mach-cell--range")).toBeNull();
  });

  it("invalidates ranges inside an API batch before getRange, copy or final layout can use shifted columns", () => {
    const { api, select, copy } = grid();
    select(0, "b");
    const changed = vi.fn();
    api.on("rangeSelectionChanged", changed);
    api.batch(() => {
      api.columns.setVisible("a", false);
      expect(api.selection.getRange()).toBeNull();
      expect(copy()).toBeNull();
    });
    expect(changed).toHaveBeenCalledOnce();
  });

  it.each(["mousemove", "mouseup"] as const)("cancels an old fill gesture before %s can apply it to a batched column projection", eventType => {
    const { api, host, select } = grid();
    select(0, "b");
    host.querySelector(".mach-fill-handle")!.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientY: 120 }));
    const changed = vi.fn();
    api.on("rangeSelectionChanged", changed);
    api.batch(() => {
      api.columns.setVisible("a", false);
      window.dispatchEvent(new MouseEvent(eventType, { clientY: 120 }));
      if (eventType === "mousemove") window.dispatchEvent(new MouseEvent("mouseup", { clientY: 120 }));
    });
    expect(api.selection.getRange()).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0].range).toBeNull();
    expect(Array.from({ length: 4 }, (_, index) => api.rows.getById(String(index))?.data?.b)).toEqual([1, 2, 3, 4]);
    expect(host.querySelector(".mach-root--filling")).toBeNull();
  });

  it("exposes cleared row ranges from model callbacks and copy inside an API batch", () => {
    const { api, select, copy } = grid();
    select(0, "b", 1, "c");
    const seen = vi.fn();
    api.on("modelUpdated", () => seen(api.selection.getRange()));
    api.batch(() => {
      api.sorting.setModel([{ colId: "b", direction: "desc" }]);
      expect(copy()).toBeNull();
    });
    expect(seen).toHaveBeenCalledWith(null);
  });

  it("notifies once even when the new projection has no columns or rows", () => {
    const { api, select } = grid();
    select(0, "b");
    const changed = vi.fn();
    api.on("rangeSelectionChanged", changed);
    api.batch(() => {
      for (const column of ["a", "b", "c", "d"]) api.columns.setVisible(column, false);
      api.rows.setData([]);
    });
    expect(api.selection.getRange()).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0].range).toBeNull();
  });

  it.each(["sort", "filter", "page", "reorder", "replace"] as const)("clears positional row ranges and clipboard fallback after %s", action => {
    const { api, select, copy } = grid({ pagination: { pageSize: 2 } });
    select(0, "b", 1, "c");
    const changed = vi.fn();
    api.on("rangeSelectionChanged", changed);
    if (action === "sort") api.sorting.setModel([{ colId: "b", direction: "desc" }]);
    else if (action === "filter") api.filtering.setQuickText("a1");
    else if (action === "page") api.pagination.setPage(2);
    else if (action === "reorder") api.rows.reorder(0, 1);
    else api.rows.setData([{ id: "0", a: "replacement", b: 20, c: 30, d: "new" }]);
    expect(api.selection.getRange()).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
    expect(copy()).toBeNull();
  });

  it("resets interaction without disturbing adjusted columns, filtering or sorting", () => {
    const { api, select } = grid({ rowSelection: "multiple", pagination: { pageSize: 2 } });
    api.columns.setWidth("b", 160);
    api.filtering.setModel({ a: { type: "text", conditions: [{ match: "contains", value: "a" }] } });
    api.sorting.setModel([{ colId: "b", direction: "desc" }]);
    api.pagination.setPage(2);
    api.selection.setById("0");
    select(0, "b", 1, "c");
    const columns = api.columns.getState();
    const filter = api.filtering.getModel();
    const sort = api.sorting.getModel();
    expect(api.selection.getRange()).not.toBeNull();
    expect(api.selection.getIds()).toEqual(["0"]);

    api.view.resetInteraction();
    expect(api.pagination.getPage()).toBe(1);
    expect(api.selection.getIds()).toEqual([]);
    expect(api.selection.getRange()).toBeNull();
    expect(api.columns.getState()).toEqual(columns);
    expect(api.filtering.getModel()).toEqual(filter);
    expect(api.sorting.getModel()).toEqual(sort);
  });

  it("keeps the selected rectangle through ordinary edits, width, metadata state and viewport updates", async () => {
    const { api, host, cell, select, copy } = grid();
    select(0, "b", 1, "c");
    const before = api.selection.getRange();
    const changed = vi.fn();
    api.on("rangeSelectionChanged", changed);
    api.columns.setWidth("b", 150);
    api.columns.setState(api.columns.getState());
    api.updateOptions({ headerHeight: 36 });
    api.view.refreshLayout();
    api.editing.startCell({ rowIndex: 0, colId: "b" });
    cell(0, "b").querySelector<HTMLInputElement>("input")!.value = "7";
    await api.editing.stop();
    expect(api.selection.getRange()).toEqual(before);
    expect(copy()).toBe("7\t10\n2\t11");
    expect(changed).not.toHaveBeenCalled();
    expect(host.querySelectorAll(".mach-cell--range")).toHaveLength(4);
  });

  it("retains normal focused-cell copy after an explicit range clear and supports a fresh keyboard range after projection changes", () => {
    const { api, host, select, copy } = grid();
    select(0, "b");
    api.selection.clearRange();
    expect(copy()).toBe("1");
    select(0, "b");
    api.columns.setVisible("a", false);
    select(1, "b");
    host.querySelector(".mach-root")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true, cancelable: true }));
    expect(api.selection.getRange()).toEqual({ row1: 1, row2: 1, colId1: "b", colId2: "c" });
    expect(copy()).toBe("2\t11");
  });
});
