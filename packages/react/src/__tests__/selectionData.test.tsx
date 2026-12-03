import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MachTable } from "../MachTable";
import { useMachTableController, type UseMachTableControllerReturn } from "../useMachTableController";
import { useMachTableQuery } from "../useMachTableQuery";

interface Row { id: string; status: string; detail?: { note: string } }
const cleanups: Array<() => void> = [];
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await act(cleanup); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("React selection data commits", () => {
  it("bounds inline nested rowData feedback while rendering external immutable changes and exposing latest references", async () => {
    let controller!: UseMachTableControllerReturn<Row>, renders = 0;
    function Harness({ status, note }: { status: string; note: string }) {
      renders++;
      if (renders > 20) throw new Error("Selection data caused an unbounded React render loop");
      controller = useMachTableController<Row>();
      return createElement("div", null, createElement(MachTable<Row>, {
        apiRef: controller.table.apiRef, rowKey: "id", rowSelection: "multiple", pagination: false,
        rowData: [{ id: "1", status, detail: { note } }], columnDefs: [{ field: "status" }]
      }), createElement("output", null, `${controller.selectedRows[0]?.status ?? ""}/${controller.selectedRows[0]?.detail?.note ?? ""}`));
    }
    const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
    cleanups.push(() => root.unmount());
    await act(async () => root.render(createElement(Harness, { status: "draft", note: "before" })));
    const api = controller.table.api!; await act(async () => api.selection.setById("1"));
    expect(host.querySelector("output")?.textContent).toBe("draft/before");
    expect(controller.selectedRows[0]).toBe(api.selection.getRows()[0]);
    await act(async () => root.render(createElement(Harness, { status: "released", note: "after" })));
    expect(host.querySelector("output")?.textContent).toBe("released/after");
    expect(controller.selectedRows[0]).toBe(api.selection.getRows()[0]);
    expect(controller.selectedCount).toBe(1);
  });

  it("keeps the local controller on current selected row references and removes deleted selection", async () => {
    let controller!: UseMachTableControllerReturn<Row>;
    let rows: Row[] = [{ id: "1", status: "draft" }];
    const changed = vi.fn();
    function Harness() {
      controller = useMachTableController<Row>();
      return createElement(MachTable<Row>, {
        apiRef: controller.table.apiRef, rowKey: "id", rowSelection: "multiple", pagination: false,
        rowData: rows, columnDefs: [{ field: "status" }], onSelectionChanged: changed
      });
    }
    const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
    cleanups.push(() => root.unmount()); await act(async () => root.render(createElement(Harness)));
    const api = controller.table.api!;
    await act(async () => api.selection.setById("1"));
    const fresh = { id: "1", status: "released" }; rows = [fresh];
    await act(async () => root.render(createElement(Harness)));
    expect(controller.selectedRows[0]).toBe(fresh);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(changed.mock.calls[1][0]).toMatchObject({ source: "data", selectedRows: [fresh] });
    const latest = { id: "1", status: "completed" };
    await act(async () => api.rows.transact({ update: [latest] }));
    expect(controller.selectedRows[0]).toBe(latest);
    await act(async () => api.rows.transact({ remove: [latest] }));
    expect(controller.selectedRows).toEqual([]);
    expect(controller.selectedCount).toBe(0);
  });

  it.each(["page", "preserve", "query"] as const)("preserves %s remote selection intent across data projections", async selectionScope => {
    let controller!: UseMachTableControllerReturn<Row>;
    let pageRows: Row[] = [{ id: "1", status: "old" }, { id: "shared", status: "old" }];
    const queryParams = {};
    function Harness() {
      const query = useMachTableQuery<Row>({ query: queryParams, rowKey: "id", mode: "manual", selectionScope,
        request: async () => ({ rows: pageRows, total: 8 }) });
      controller = useMachTableController({ query });
      return createElement(MachTable<Row>, { ...controller.bindings, apiRef: controller.table.apiRef,
        rowSelection: "multiple", columnDefs: [{ field: "status" }] });
    }
    const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
    cleanups.push(() => root.unmount()); await act(async () => root.render(createElement(Harness)));
    await act(async () => controller.reload());
    const api = controller.table.api!;
    await act(async () => { await api.whenReady(); });
    await act(async () => api.selection.selectAll());
    pageRows = [{ id: "shared", status: "fresh" }, { id: "3", status: "fresh" }];
    await act(async () => controller.reload());
    expect(controller.query!.selectedKeys).toEqual(selectionScope === "page" ? ["shared"] : ["1", "shared"]);
    expect(controller.selectedRows.find(row => row.id === "shared")).toBe(pageRows[0]);
    expect(api.selection.getIds()).toEqual(["shared"]);
  });

  it("preserves allMatching exclusions and accepts subsequent user deselection", async () => {
    let controller!: UseMachTableControllerReturn<Row>;
    let pageRows: Row[] = [{ id: "1", status: "old" }, { id: "2", status: "old" }];
    const queryParams = {};
    function Harness() {
      const query = useMachTableQuery<Row>({ query: queryParams, rowKey: "id", mode: "manual",
        request: async () => ({ rows: pageRows, total: 8 }) });
      controller = useMachTableController({ query });
      return createElement(MachTable<Row>, { ...controller.bindings, apiRef: controller.table.apiRef,
        rowSelection: "multiple", columnDefs: [{ field: "status" }] });
    }
    const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
    cleanups.push(() => root.unmount()); await act(async () => root.render(createElement(Harness)));
    await act(async () => controller.reload()); const api = controller.table.api!;
    await act(async () => { await api.whenReady(); });
    await act(async () => controller.query!.selectAllMatching());
    await act(async () => api.selection.setById("2", false, false));
    pageRows = [{ id: "1", status: "fresh" }, { id: "2", status: "fresh" }, { id: "3", status: "new" }];
    await act(async () => controller.reload());
    expect(controller.query!.selectionState).toEqual({ mode: "allMatching", excludedKeys: ["2"] });
    expect(controller.selectedRows).toEqual([pageRows[0], pageRows[2]]);
    expect(controller.selectedCount).toBe(7);
    expect(api.selection.getIds()).toEqual(["1", "3"]);
    await act(async () => api.selection.setById("1", false, false));
    expect(controller.query!.selectionState).toEqual({ mode: "allMatching", excludedKeys: ["2", "1"] });
  });
});
