// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGrid, type GridApi, type GridPersistenceOptions, type GridState, type GridStateStore } from "../index";

interface Row { id: string; name: string }
const mounted: GridApi<Row>[] = [];
const persistence = (key: string, store: GridStateStore, debounceMs = 0): GridPersistenceOptions => ({
  key, store, debounceMs, sections: ["columns"]
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function mount(store: GridStateStore, debounceMs = 0) {
  const host = document.body.appendChild(document.createElement("div"));
  const api = createGrid<Row>(host, {
    rowKey: "id", rowNumber: false, pagination: false,
    columnDefs: [{ field: "name", width: 120 }], rowData: [{ id: "1", name: "Alpha" }],
    persistence: persistence("A", store, debounceMs)
  });
  mounted.push(api);
  return api;
}

function snapshot(api: GridApi<Row>, width: number): GridState {
  return { ...api.state.get(), columns: [{ colId: "name", width, widthMode: "manual", flex: null }] };
}

afterEach(() => {
  for (const api of mounted.splice(0)) api.destroy();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("persistence identity boundaries", () => {
  it("flushes a debounced snapshot to its original key before an asynchronous replacement restore", async () => {
    vi.useFakeTimers();
    const incoming = deferred<GridState>();
    const save = vi.fn();
    const store: GridStateStore = { load: key => key === "A" ? null : incoming.promise, save };
    const api = mount(store, 30);
    const savedB = snapshot(api, 170);
    api.columns.setWidth("name", 240);
    api.updateOptions({ persistence: persistence("B", store, 30) });
    await vi.advanceTimersByTimeAsync(40);
    expect(save).toHaveBeenCalledExactlyOnceWith("A", expect.objectContaining({
      columns: [expect.objectContaining({ colId: "name", width: 240 })]
    }));
    incoming.resolve(savedB);
    await vi.advanceTimersByTimeAsync(40);
    expect(api.columns.getState()[0].width).toBe(170);
    expect(save).toHaveBeenCalledOnce();
  });

  it.each([false, true])("retains old queued work when switching identity (same key, different store: %s)", async differentStore => {
    const first = deferred<void>();
    const writes: { target: string; width: number | undefined }[] = [];
    const save = (target: string, key: string, state: Parameters<GridStateStore["save"]>[1]) => {
      writes.push({ target: `${target}:${key}`, width: state.columns?.[0].width });
      return writes.length === 1 ? first.promise : undefined;
    };
    const store: GridStateStore = { load: () => null, save: (key, state) => save("old", key, state) };
    const replacement: GridStateStore = { load: () => null, save: (key, state) => save("new", key, state) };
    const api = mount(store);
    api.columns.setWidth("name", 180);
    api.columns.setWidth("name", 240);
    api.updateOptions({ persistence: persistence(differentStore ? "A" : "B", differentStore ? replacement : store) });
    api.columns.setWidth("name", 300);
    first.resolve();
    await vi.waitFor(() => expect(writes).toEqual([
      { target: "old:A", width: 180 }, { target: "old:A", width: 240 },
      { target: differentStore ? "new:A" : "old:B", width: 300 }
    ]));
  });

  it("coalesces repeated snapshots only within their captured identity", async () => {
    const first = deferred<void>();
    const save = vi.fn().mockImplementationOnce(() => first.promise);
    const store: GridStateStore = { load: () => null, save };
    const api = mount(store);
    api.columns.setWidth("name", 180);
    api.columns.setWidth("name", 240);
    api.updateOptions({ persistence: persistence("B", store) });
    api.columns.setWidth("name", 300);
    api.updateOptions({ persistence: persistence("A", store) });
    api.columns.setWidth("name", 360);
    first.resolve();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(save.mock.calls.map(([key, state]) => [key, state.columns[0].width])).toEqual([
      ["A", 180], ["A", 360], ["B", 300]
    ]);
  });

  it("queues a synchronous save callback's mutation behind its pending promise", async () => {
    const first = deferred<void>();
    const save = vi.fn<GridStateStore["save"]>(() => {
      if (save.mock.calls.length !== 1) return;
      api.columns.setWidth("name", 240);
      return first.promise;
    });
    const api = mount({ load: () => null, save });
    api.columns.setWidth("name", 180);
    expect(save).toHaveBeenCalledOnce();
    first.resolve();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls.map(([, state]) => state.columns?.[0].width)).toEqual([180, 240]);
  });

  it("preserves a reentrant identity change made while the previous debounce is flushed", () => {
    const save = vi.fn((key: string) => {
      if (key === "A") api.updateOptions({ persistence: persistence("C", store) });
    });
    const store: GridStateStore = { load: () => null, save };
    const api = mount(store, 30);
    api.columns.setWidth("name", 240);
    api.updateOptions({ persistence: persistence("B", store) });
    expect(save).toHaveBeenCalledOnce();
    expect(api.getOption("persistence")).toMatchObject({ key: "C" });
  });

  it("finishes destruction once when a pending save callback calls destroy again", () => {
    const onGridDestroyed = vi.fn();
    const save = vi.fn<GridStateStore["save"]>(() => api.destroy());
    const api = mount({ load: () => null, save }, 30);
    api.updateOptions({ onGridDestroyed });
    api.columns.setWidth("name", 240);

    api.destroy();

    expect(save).toHaveBeenCalledExactlyOnceWith("A", expect.objectContaining({
      columns: [expect.objectContaining({ colId: "name", width: 240 })]
    }));
    expect(onGridDestroyed).toHaveBeenCalledOnce();
  });

  it("flushes the previous debounce when persistence is disabled and ignores later changes", () => {
    const save = vi.fn();
    const api = mount({ load: () => null, save }, 30);
    api.columns.setWidth("name", 240);
    api.updateOptions({ persistence: false });
    api.columns.setWidth("name", 300);
    expect(save).toHaveBeenCalledExactlyOnceWith("A", expect.objectContaining({
      columns: [expect.objectContaining({ colId: "name", width: 240 })]
    }));
  });

  it("keeps the existing debounce when only the options object changes", async () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const store: GridStateStore = { load: () => null, save };
    const api = mount(store, 30);
    api.columns.setWidth("name", 240);
    api.updateOptions({ persistence: persistence("A", store, 30) });
    await vi.advanceTimersByTimeAsync(20);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    expect(save).toHaveBeenCalledOnce();
  });

  it("uses the new sections for a pending debounce when the storage identity stays the same", async () => {
    vi.useFakeTimers();
    const save = vi.fn<GridStateStore["save"]>();
    const store: GridStateStore = { load: () => null, save };
    const api = mount(store, 30);
    const sortModel = [{ colId: "name", direction: "asc" }] as const;
    api.sorting.setModel([...sortModel]);
    api.columns.setWidth("name", 240);
    api.updateOptions({ persistence: { ...persistence("A", store, 30), sections: ["sort"] } });
    await vi.advanceTimersByTimeAsync(30);
    expect(save).toHaveBeenCalledExactlyOnceWith("A", expect.objectContaining({ sortModel, columns: [] }));
  });

  it("keeps only each identity's latest snapshot and drains captured work after destruction", async () => {
    const first = deferred<void>();
    const save = vi.fn().mockImplementationOnce(() => first.promise);
    const store: GridStateStore = { load: () => null, save };
    const api = mount(store);
    api.columns.setWidth("name", 180);
    for (let width = 200; width <= 240; width++) api.columns.setWidth("name", width);
    api.updateOptions({ persistence: persistence("B", store, 30) });
    api.columns.setWidth("name", 300);
    api.destroy();
    expect(api.columns.setWidth("name", 400)).toBe(false);
    expect(save).toHaveBeenCalledOnce();
    first.resolve();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(save.mock.calls.map(([key, state]) => [key, state.columns[0].width])).toEqual([
      ["A", 180], ["A", 240], ["B", 300]
    ]);
  });
});
