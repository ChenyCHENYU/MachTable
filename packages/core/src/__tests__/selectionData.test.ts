// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { GridCore } from "../core/gridCore";
import type { GridOptions, SelectionChangedEvent } from "../index";

interface Row { id: string; status: string; children?: Row[] }
const cores: GridCore<Row>[] = [];
afterEach(() => { for (const core of cores.splice(0)) core.destroy(); document.body.replaceChildren(); });

function mount(extra: GridOptions<Row> = {}): GridCore<Row> {
  const host = document.body.appendChild(document.createElement("div"));
  const core = new GridCore<Row>(host, {
    rowKey: "id", pagination: false, rowNumber: false, rowSelection: "multiple",
    rowData: [{ id: "1", status: "draft" }, { id: "2", status: "draft" }],
    columnDefs: [{ field: "id", width: 100 }, { field: "status", width: 100 }], ...extra
  });
  cores.push(core);
  return core;
}

describe("selection snapshots after data commits", () => {
  it("resolves a keyless batch in at most one pass, preserving first identity and request order", () => {
    const rows = Array.from({ length: 128 }, (_, index) => ({ id: String(index), status: "draft" }));
    const core = mount({ rowKey: undefined, rowData: [...rows, rows[23]] });
    const nodes = core.rowModel.getAllNodes();
    let reads = 0;
    for (const node of nodes) {
      const data = node.data;
      Object.defineProperty(node, "data", { configurable: true, get: () => { reads++; return data; } });
    }
    // Count lookup work separately from the existing selection publication and cell refresh.
    const original = core.selectionService.applySelection.bind(core.selectionService);
    let lookupReads = 0;
    vi.spyOn(core.selectionService, "applySelection").mockImplementation((...args) => {
      lookupReads = reads;
      return original(...args);
    });
    const changed = vi.fn();
    core.api.on("selectionChanged", changed);
    core.api.selection.setRows([rows[120], ...rows.slice(23, 40), rows[23], { ...rows[0] }]);
    expect(lookupReads).toBeLessThanOrEqual(nodes.length);
    expect(core.api.selection.getIds()).toEqual([nodes[120].id, ...nodes.slice(23, 40).map(node => node.id)]);
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0].selectedRows).toEqual([...rows.slice(23, 40), rows[120]]);
    reads = 0;
    core.api.selection.setRows([rows[1], rows[0]]);
    expect(lookupReads).toBe(2);
    reads = 0;
    core.api.selection.setRows([rows[0]]);
    expect(lookupReads).toBe(1);
  });

  it("uses the first eligible requested row in single mode and keeps unmatched clearOthers semantics", () => {
    const rows = [{ id: "first", status: "draft" }, { id: "second", status: "draft" }];
    const { api } = mount({ rowKey: undefined, rowData: rows, rowSelection: "single" });
    api.selection.setRows([{ ...rows[0] }, rows[1], rows[0]]);
    expect(api.selection.getRows()).toEqual([rows[1]]);
    api.selection.setRows([{ ...rows[0] }, { ...rows[1] }], false);
    expect(api.selection.getRows()).toEqual([rows[1]]);
    api.selection.setRows([{ ...rows[0] }, { ...rows[1] }]);
    expect(api.selection.getRows()).toEqual([]);
  });

  it("preserves strict equality for keyless primitive rows", () => {
    const host = document.body.appendChild(document.createElement("div"));
    const core = new GridCore<number>(host, { rowData: [0, NaN, 7], columnDefs: [], rowSelection: "multiple" });
    try {
      core.api.selection.setRows([7, NaN, -0]);
      expect(core.api.selection.getRows()).toEqual([0, 7]);
    } finally { core.destroy(); }
  });

  it("removes a previously selected disabled row without clearing other rows", () => {
    let locked = false;
    const core = mount({
      columnDefs: [{ field: "id", checkboxSelection: true, selectable: ({ data }) => !locked || data?.id !== "1" }]
    });
    core.api.selection.selectAll();
    locked = true;
    core.api.selection.setById("1", false, true);
    expect(core.api.selection.getIds()).toEqual(["2"]);
    core.api.selection.clear();
    expect(core.api.selection.getIds()).toEqual([]);
  });

  it("does not refresh the selection header or publish when both data snapshots have no selection", () => {
    const core = mount();
    const refresh = vi.spyOn(core.headerRenderer, "refreshSelectAllCheckbox");
    const changed = vi.fn(); core.api.on("selectionChanged", changed);
    core.rowModel.setRowData([{ id: "1", status: "fresh" }]);
    core.rowModel.setRowData([]);
    expect(refresh).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("publishes fresh same-ID rows and removals once without inventing user selection intent", () => {
    const core = mount(), { api } = core;
    api.selection.setById("1");
    const emit = vi.spyOn(core, "emit");
    const changed = vi.fn(); api.on("selectionChanged", changed);
    const fresh = { id: "1", status: "released" };
    api.rows.setData([fresh]);
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0]).toMatchObject({ source: "data", selectedRows: [fresh] });
    expect(changed.mock.calls[0][0].selectedRows[0]).toBe(fresh);
    expect(api.selection.getIds()).toEqual(["1"]);
    expect(emit.mock.calls.find(([type]) => type === "selectionChanged")?.[2]).toBe(false);
    changed.mockClear();
    api.rows.setData([fresh]);
    expect(changed).not.toHaveBeenCalled();
    api.rows.setData([]);
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0]).toMatchObject({ source: "data", selectedRows: [] });
    expect(api.selection.getIds()).toEqual([]);
    const selectionCalls = emit.mock.calls.filter(([type]) => type === "selectionChanged");
    expect(selectionCalls[selectionCalls.length - 1]?.[2]).toBe(true);
  });

  it("keeps transactions, selected node flags and saved IDs consistent after removing and reusing an ID", () => {
    const { api } = mount(); api.selection.setById("1");
    const changed = vi.fn(); api.on("selectionChanged", changed);
    const fresh = { id: "1", status: "released" };
    api.rows.transact({ update: [fresh] });
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0].selectedRows[0]).toBe(fresh);
    changed.mockClear();
    api.rows.transact({ remove: [fresh], add: [{ id: "1", status: "new" }] });
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0]).toMatchObject({ source: "data", selectedRows: [] });
    expect(api.selection.getIds()).toEqual([]);
    expect(api.state.get().selectedRowIds).toEqual([]);
    expect(api.rows.getById("1")?.selected).toBe(false);
    expect(api.selection.getRows()).toEqual([]);
  });

  it("does not scan selected rows for unselected updates, sorting, filtering or scrolling", () => {
    const core = mount(), { api } = core; api.selection.setById("1");
    const changed = vi.fn(); api.on("selectionChanged", changed);
    const scan = vi.spyOn(core.selectionService, "getSelectedNodes");
    api.rows.transact({ update: [{ id: "2", status: "released" }] });
    api.sorting.setModel([{ colId: "status", direction: "desc" }]);
    api.filtering.setQuickText("draft");
    core.bodyRenderer.syncScroll();
    expect(changed).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
  });

  it("publishes only the final selection snapshot of an asynchronous transaction batch", async () => {
    const { api } = mount(); api.selection.setById("1");
    const changed = vi.fn(); api.on("selectionChanged", changed);
    const first = api.rows.transactAsync({ update: [{ id: "1", status: "released" }] });
    const second = api.rows.transactAsync({ remove: [{ id: "1", status: "released" }] });
    api.rows.flushTransactions(); await Promise.all([first, second]);
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][0]).toMatchObject({ source: "data", selectedRows: [] });
    expect(api.selection.getIds()).toEqual([]);
  });

  it("reconciles a checked tree subtree when children or the parent are removed", () => {
    const child = { id: "child", status: "draft" };
    const parent = { id: "parent", status: "draft", children: [child] };
    const { api } = mount({ treeData: true, autoCheckedChildren: true, rowData: [parent] });
    api.selection.setById("parent");
    expect(api.selection.getIds()).toEqual(["parent", "child"]);
    const changed = vi.fn(); api.on("selectionChanged", changed);
    api.rows.transact({ remove: [child] });
    expect(api.selection.getIds()).toEqual(["parent"]);
    expect(api.rows.getById("parent")?.selected).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
    changed.mockClear();
    api.rows.transact({ remove: [parent] });
    expect(api.selection.getIds()).toEqual([]);
    expect(changed).toHaveBeenCalledOnce();
  });

  it("keeps disabled parents out of the selected rows when a keyed tree is rebuilt", async () => {
    const rows = [{ id: "parent", status: "locked", children: [{ id: "child", status: "ready" }] }];
    const { api } = mount({
      rowData: rows, treeData: true, defaultExpandAll: true,
      columnDefs: [{ colId: "sel", checkboxSelection: true, selectable: ({ data, rowIndex }) => data?.status !== "locked" && rowIndex >= 0 }]
    });
    api.selection.setById("child");
    const observed: string[][] = [];
    api.on("modelUpdated", () => observed.push(api.selection.getIds()));
    api.rows.setData(rows);
    api.rows.transact({ add: [{ id: "other", status: "ready" }] });
    const pending = api.rows.transactAsync({ remove: [{ id: "other", status: "ready" }] });
    api.rows.flushTransactions();
    await pending;
    expect(observed).toEqual([["child"], ["child"], ["child"]]);
    expect(api.selection.getIds()).toEqual(["child"]);
    expect(api.rows.getById("parent")?.selected).toBe(false);
    api.rows.transact({ update: [{ id: "child", status: "locked" }] });
    expect(api.selection.getRows()).toEqual([]);
    expect(api.rows.getById("child")?.selected).toBe(false);
  });

  it("detaches a removed tree child before the same transaction reuses its ID for a new root", () => {
    const child = { id: "child", status: "old" };
    const parent = { id: "parent", status: "draft", children: [child] };
    const core = mount({ treeData: true, autoCheckedChildren: true, rowData: [parent] });
    core.api.selection.setById("parent");
    const replacement = { id: "child", status: "new root" };
    core.api.rows.transact({ remove: [child], add: [replacement] });
    expect(core.rowModel.getChildrenIds("parent")).toEqual([]);
    expect(core.api.rows.getById("child")?.data).toBe(replacement);
    expect(core.api.rows.getById("child")?.selected).toBe(false);
    expect(core.api.selection.getIds()).toEqual(["parent"]);
    expect(core.api.rows.getCount()).toBe(2);
  });

  it.each(["replace", "destroy"] as const)("does not overwrite a reentrant %s from a data-selection observer", (action) => {
    const { api } = mount(); api.selection.setById("1");
    const latest = { id: "1", status: "latest" };
    const events: SelectionChangedEvent<Row>[] = [];
    api.on("selectionChanged", event => {
      events.push(event);
      if (events.length !== 1) return;
      if (action === "destroy") api.destroy();
      else api.rows.setData([latest]);
    });
    const trailing = vi.fn(); api.on("selectionChanged", trailing);
    expect(() => api.rows.setData([{ id: "1", status: "intermediate" }])).not.toThrow();
    if (action === "destroy") expect(api.isDestroyed()).toBe(true);
    else {
      expect(events).toHaveLength(2);
      expect(events[1].selectedRows[0]).toBe(latest);
      expect(trailing.mock.calls[trailing.mock.calls.length - 1]?.[0].selectedRows[0]).toBe(latest);
      expect(api.selection.getRows()[0]).toBe(latest);
      api.rows.setData([latest]);
      expect(events).toHaveLength(2);
    }
  });
});
