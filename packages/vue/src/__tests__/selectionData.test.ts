import { createApp, defineComponent, h, isReadonly, nextTick, ref, shallowRef } from "vue";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { MachTable } from "../MachTable";
import { useMachTableController, type UseMachTableControllerReturn } from "../useMachTableController";
import { useMachTable, type UseMachTableSelectionReturn } from "../index";

interface Row { id: string; status: string; detail?: { note: string } }
const cleanups: Array<() => void> = [];
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Vue selection data commits", () => {
  it("offers opt-in read-only selection snapshots through the lean hook across replacements and removals", async () => {
    const rows = shallowRef<Row[]>([{ id: "1", status: "draft" }]);
    let table!: UseMachTableSelectionReturn<Row>;
    const columns = [{ field: "status" as const }];
    const host = document.body.appendChild(document.createElement("div"));
    const app = createApp(defineComponent({ setup() {
      table = useMachTable<Row>({ selection: true });
      expectTypeOf(table.selectedRows.value).toEqualTypeOf<readonly Row[]>();
      return () => h(MachTable, { ref: table.ref, rowKey: "id", rowSelection: "multiple",
        pagination: false, rowData: rows.value, columnDefs: columns });
    } }));
    app.mount(host); cleanups.push(() => app.unmount()); await nextTick(); await nextTick();
    const api = table.api.value!;
    await api.whenReady();
    expect(table.ready.value).toBe(true);
    expect(isReadonly(table.selectedRows)).toBe(true);
    expect(table.selectedRows.value).toEqual([]);
    api.selection.setById("1");
    expect(table.selectedRows.value[0]).toBe(rows.value[0]);
    const fresh = { id: "1", status: "released" }; rows.value = [fresh]; await nextTick();
    expect(table.selectedRows.value[0]).toBe(fresh);
    const latest = { id: "1", status: "completed" };
    api.rows.transact({ update: [latest] });
    expect(table.selectedRows.value[0]).toBe(latest);
    api.rows.transact({ remove: [latest] });
    expect(table.selectedRows.value).toEqual([]);
    api.rows.setData([fresh]); api.selection.setById("1"); api.rows.setData([]);
    expect(table.selectedRows.value).toEqual([]);
  });

  it("bounds inline nested rowData feedback while rendering external immutable changes and exposing latest references", async () => {
    let controller!: UseMachTableControllerReturn<Row>, renders = 0;
    const status = ref("draft"), note = ref("before");
    const host = document.body.appendChild(document.createElement("div"));
    const app = createApp(defineComponent({ setup() {
      controller = useMachTableController<Row>({ config: {
        rowKey: "id", rowSelection: "multiple", pagination: false, columnDefs: [{ field: "status" }]
      } });
      return () => {
        if (++renders > 20) throw new Error("Selection data caused an unbounded Vue render loop");
        return h("div", [h(MachTable, { ...controller.bindings.value, ref: controller.table.ref,
          rowData: [{ id: "1", status: status.value, detail: { note: note.value } }] }),
        h("output", `${controller.selectedRows.value[0]?.status ?? ""}/${controller.selectedRows.value[0]?.detail?.note ?? ""}`)]);
      };
    } }));
    const error = vi.fn(); app.config.errorHandler = error;
    app.mount(host); cleanups.push(() => app.unmount()); await nextTick(); await nextTick();
    const api = controller.table.api.value!; api.selection.setById("1"); await nextTick(); await nextTick();
    expect(error).not.toHaveBeenCalled();
    expect(host.querySelector("output")?.textContent).toBe("draft/before");
    expect(controller.selectedRows.value[0]).toBe(api.selection.getRows()[0]);
    status.value = "released"; note.value = "after"; await nextTick(); await nextTick();
    expect(error).not.toHaveBeenCalled();
    expect(host.querySelector("output")?.textContent).toBe("released/after");
    expect(controller.selectedRows.value[0]).toBe(api.selection.getRows()[0]);
    expect(controller.selectedCount.value).toBe(1);
  });

  it("keeps local controller and direct listeners on current prop and transaction row references", async () => {
    const rows = shallowRef<Row[]>([{ id: "1", status: "draft" }]);
    let controller!: UseMachTableControllerReturn<Row>;
    const changed = vi.fn();
    const host = document.body.appendChild(document.createElement("div"));
    const app = createApp(defineComponent({ setup() {
      controller = useMachTableController<Row>({ config: {
        rowKey: "id", rowSelection: "multiple", pagination: false, columnDefs: [{ field: "status" }]
      } });
      return () => h(MachTable, { ...controller.bindings.value, ref: controller.table.ref, rowData: rows.value, onSelectionChanged: changed });
    } }));
    app.mount(host); cleanups.push(() => app.unmount()); await nextTick(); await nextTick();
    const api = controller.table.api.value!;
    api.selection.setById("1");
    const fresh = { id: "1", status: "released" }; rows.value = [fresh]; await nextTick();
    expect(controller.selectedRows.value[0]).toBe(fresh);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(changed.mock.calls[1][0]).toMatchObject({ source: "data", selectedRows: [fresh] });
    const latest = { id: "1", status: "completed" };
    api.rows.transact({ update: [latest] });
    expect(controller.selectedRows.value[0]).toBe(latest);
    api.rows.transact({ remove: [latest] });
    expect(controller.selectedRows.value).toEqual([]);
    expect(controller.selectedCount.value).toBe(0);
  });

  it.each(["page", "preserve", "query"] as const)("does not reinterpret %s remote page projection as deselection", async selectionScope => {
    let pageRows: Row[] = [{ id: "1", status: "old" }, { id: "shared", status: "old" }];
    let controller!: UseMachTableControllerReturn<Row>;
    const host = document.body.appendChild(document.createElement("div"));
    const app = createApp(defineComponent({ setup() {
      controller = useMachTableController<Row>({
        config: { rowSelection: "multiple", columnDefs: [{ field: "status" }] },
        query: { query: {}, rowKey: "id", mode: "manual", selectionScope, request: async () => ({ rows: pageRows, total: 8 }) }
      });
      return () => h(MachTable, { ...controller.bindings.value, ref: controller.table.ref });
    } }));
    app.mount(host); cleanups.push(() => app.unmount()); await nextTick(); await controller.reload();
    const api = controller.table.api.value!; await api.whenReady(); api.selection.selectAll();
    pageRows = [{ id: "shared", status: "fresh" }, { id: "3", status: "fresh" }];
    await controller.reload();
    expect(controller.query!.selectedKeys.value).toEqual(selectionScope === "page" ? ["shared"] : ["1", "shared"]);
    expect(controller.selectedRows.value.find(row => row.id === "shared")).toBe(pageRows[0]);
    expect(api.selection.getIds()).toEqual(["shared"]);
  });

  it("preserves allMatching exclusions while replacing accepted page rows", async () => {
    let pageRows: Row[] = [{ id: "1", status: "old" }, { id: "2", status: "old" }];
    let controller!: UseMachTableControllerReturn<Row>;
    const host = document.body.appendChild(document.createElement("div"));
    const app = createApp(defineComponent({ setup() {
      controller = useMachTableController<Row>({
        config: { rowSelection: "multiple", columnDefs: [{ field: "status" }] },
        query: { query: {}, rowKey: "id", mode: "manual", request: async () => ({ rows: pageRows, total: 8 }) }
      });
      return () => h(MachTable, { ...controller.bindings.value, ref: controller.table.ref });
    } }));
    app.mount(host); cleanups.push(() => app.unmount()); await nextTick(); await controller.reload();
    const api = controller.table.api.value!;
    await api.whenReady();
    controller.query!.selectAllMatching(); api.selection.setById("2", false, false);
    pageRows = [{ id: "1", status: "fresh" }, { id: "2", status: "fresh" }, { id: "3", status: "new" }];
    await controller.reload();
    expect(controller.query!.selectionState.value).toEqual({ mode: "allMatching", excludedKeys: ["2"] });
    expect(controller.selectedRows.value).toEqual([pageRows[0], pageRows[2]]);
    expect(controller.selectedCount.value).toBe(7);
    expect(api.selection.getIds()).toEqual(["1", "3"]);
    api.selection.setById("1", false, false);
    expect(controller.query!.selectionState.value).toEqual({ mode: "allMatching", excludedKeys: ["2", "1"] });
  });
});
