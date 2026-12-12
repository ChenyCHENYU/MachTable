import { createApp, defineComponent, h, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GridState } from "@agile-team/mach-table";
import { MachTable } from "../MachTable";
import { useMachTableController, type UseMachTableControllerOptions, type UseMachTableControllerReturn } from "../useMachTableController";
import type { MachTablePageResult, MachTablePageRequest } from "../useMachTableQuery";

type Row = { id: string };
const columns = [{ field: "id", sortable: true, filter: "text" as const }];
const rows = [{ id: "first" }];
const disposers: (() => void)[] = [];
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.restoreAllMocks();
});

function criteria(): Pick<GridState, "sortModel" | "filterModel" | "advancedFilterModel" | "quickFilterText"> {
  const filter = { type: "text" as const, conditions: [{ match: "contains" as const, value: "first" }] };
  return {
    sortModel: [{ colId: "id", direction: "desc" }],
    filterModel: { id: filter },
    advancedFilterModel: { version: 1, root: { kind: "condition", colId: "id", filter } },
    quickFilterText: "first"
  };
}

function initialState(): GridState {
  return {
    version: 2, columns: [], ...criteria(),
    pagination: { enabled: true, page: 1, pageSize: 20 },
    selectedRowIds: [], expandedRowIds: [], expandedGroupIds: []
  };
}

async function mount(options: UseMachTableControllerOptions<Row> = {}) {
  const key = ref(0);
  const request = vi.fn(async () => ({ rows, total: 1 }));
  let controller!: UseMachTableControllerReturn<Row>;
  const host = document.body.appendChild(document.createElement("div"));
  const app = createApp(defineComponent({ setup() {
    controller = useMachTableController<Row>({ ...options,
      query: { query: {}, rowKey: "id", request, ...options.query }
    });
    return () => h(MachTable, { ...controller.bindings.value, key: key.value, ref: controller.table.ref, columnDefs: columns });
  } }));
  app.mount(host);
  disposers.push(() => { app.unmount(); host.remove(); });
  await vi.waitFor(() => expect(controller.table.ready.value).toBe(true));
  const remount = async () => {
    const previous = controller.table.api.value;
    key.value++;
    await nextTick();
    await vi.waitFor(() => {
      expect(controller.table.ready.value).toBe(true);
      expect(controller.table.api.value).not.toBe(previous);
    });
    return controller.table.api.value!;
  };
  return { controller, request, remount };
}

describe("Vue remote criteria across grid replacement", () => {
  it("restores remote criteria and selection without another request", async () => {
    const { controller, request, remount } = await mount({ config: { rowSelection: "multiple" } });
    const remote = controller.query!;
    const api = controller.table.api.value!;
    api.state.apply({ ...api.state.get(), ...criteria() }, { sections: ["sort", "filter"] });
    await vi.waitFor(() => expect(remote.loading.value).toBe(false));
    remote.applySelectionState({ mode: "explicit", selectedKeys: ["first"] });
    const requests = request.mock.calls.length;

    const replacement = await remount();
    expect(replacement.sorting.getModel()).toEqual(remote.sortModel.value);
    expect(replacement.filtering.getModel()).toEqual(remote.filterModel.value);
    expect(replacement.filtering.getAdvancedModel()).toEqual(remote.advancedFilterModel.value);
    expect(replacement.filtering.getQuickText()).toBe(remote.bindings.value.quickFilterText);
    expect(replacement.selection.getIds()).toEqual(["first"]);
    expect(request).toHaveBeenCalledTimes(requests);
  });

  it("keeps cleared criteria empty when the replacement has initial defaults", async () => {
    const { controller, request, remount } = await mount({ config: { initialState: initialState() } });
    const remote = controller.query!;
    const api = controller.table.api.value!;
    expect(api.sorting.getModel()).toEqual(criteria().sortModel);
    api.sorting.setModel(null);
    api.filtering.clear();
    await vi.waitFor(() => expect(remote.loading.value).toBe(false));
    const requests = request.mock.calls.length;

    const replacement = await remount();
    expect(replacement.sorting.getModel()).toEqual([]);
    expect(replacement.filtering.getModel()).toEqual({});
    expect(replacement.filtering.getAdvancedModel()).toBeNull();
    expect(replacement.filtering.getQuickText()).toBeNull();
    expect(remote.sortModel.value).toEqual([]);
    expect(remote.filterModel.value).toEqual({});
    expect(request).toHaveBeenCalledTimes(requests);
  });

  it.each(["initialState", "persistence"] as const)("leaves first %s hydration intact and requests only once", async (source) => {
    const state = initialState();
    const config = source === "initialState" ? { initialState: state }
      : { persistence: { key: "remote-first-hydration", sections: ["sort", "filter"] as const,
        store: { load: () => state, save: vi.fn() } } };
    const { controller, request } = await mount({ config });
    const api = controller.table.api.value!;
    expect(api.sorting.getModel()).toEqual(state.sortModel);
    expect(api.filtering.getModel()).toEqual(state.filterModel);
    expect(api.filtering.getAdvancedModel()).toEqual(state.advancedFilterModel);
    expect(api.filtering.getQuickText()).toBe(state.quickFilterText);
    expect(request).toHaveBeenCalledOnce();
  });

  it("keeps replacement criteria when its old asynchronous preferences arrive later", async () => {
    const saved = initialState();
    let restore!: (state: GridState) => void;
    const pending = new Promise<GridState>((resolve) => { restore = resolve; });
    const load = vi.fn<() => GridState | Promise<GridState>>()
      .mockReturnValueOnce(saved).mockReturnValue(pending);
    const { controller, request, remount } = await mount({
      config: { persistence: { key: "remote-late-hydration", sections: ["sort", "filter"], store: { load, save: vi.fn() } } }
    });
    controller.table.api.value!.sorting.setModel([{ colId: "id", direction: "asc" }]);
    await vi.waitFor(() => expect(controller.query!.loading.value).toBe(false));
    const requests = request.mock.calls.length;
    const replacement = await remount();
    expect(load).toHaveBeenCalledTimes(2);
    restore(saved);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(replacement.sorting.getModel()).toEqual([{ colId: "id", direction: "asc" }]);
    expect(replacement.sorting.getModel()).toEqual(controller.query!.sortModel.value);
    expect(request).toHaveBeenCalledTimes(requests);
  });

  it.each([false, true])("preserves manual criteria and a submitted request: %s", async (submitted) => {
    let resolve!: (result: MachTablePageResult<Row>) => void;
    let signal!: AbortSignal;
    const pending = new Promise<MachTablePageResult<Row>>((done) => { resolve = done; });
    const request = vi.fn(async (params: MachTablePageRequest<Record<string, unknown>>) => {
      signal = params.signal;
      return pending;
    });
    const { controller, remount } = await mount({
      query: { query: {}, rowKey: "id", request, mode: "manual" }
    });
    const remote = controller.query!;
    const api = controller.table.api.value!;
    api.state.apply({ ...api.state.get(), ...criteria() }, { sections: ["sort", "filter"] });
    await nextTick();
    const loading = submitted ? controller.reload() : undefined;
    const replacement = await remount();
    expect(replacement.sorting.getModel()).toEqual(remote.sortModel.value);
    expect(replacement.filtering.getModel()).toEqual(remote.filterModel.value);
    expect(replacement.filtering.getAdvancedModel()).toEqual(remote.advancedFilterModel.value);
    expect(replacement.filtering.getQuickText()).toBe("first");
    expect(request).toHaveBeenCalledTimes(submitted ? 1 : 0);
    expect(remote.loading.value).toBe(submitted);
    if (submitted) {
      expect(signal.aborted).toBe(false);
      resolve({ rows, total: 1 });
      await loading;
      expect(remote.rows.value).toEqual(rows);
      expect(request).toHaveBeenCalledOnce();
    }
  });
});

it("drops newly disabled explicit keys on the accepted page only", async () => {
  const request = vi.fn(async () => ({ rows: [{ id: "a" }, { id: "b" }], total: 2 }));
  const { controller } = await mount({
    config: { rowSelection: "multiple", defaultColDef: { checkboxSelection: true, selectable: ({ data }) => !!data && !("locked" in data) } },
    query: { query: {}, rowKey: "id", mode: "manual", request }
  });
  const remote = controller.query!;
  await remote.reload();
  remote.applySelectionState({ mode: "explicit", selectedKeys: ["off-page", "a", "b"] });
  const locked = { id: "a", locked: true };
  request.mockResolvedValueOnce({ rows: [locked, { id: "b" }], total: 2 });
  await remote.reload();
  expect(controller.table.api.value!.selection.getIds()).toEqual(["b"]);
  expect(remote.selectedKeys.value).toEqual(["off-page", "b"]);
  expect(remote.selectionState.value).toEqual({ mode: "explicit", selectedKeys: ["off-page", "b"] });
  expect(remote.selectedRows.value).toEqual([{ id: "b" }]);
});
