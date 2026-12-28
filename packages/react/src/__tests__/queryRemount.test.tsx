import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GridApi, ColDef } from "@agile-team/mach-table";
import { MachTable } from "../MachTable";
import { useMachTableQuery, type UseMachTableQueryReturn } from "../useMachTableQuery";

type Row = { id: string; locked?: boolean };
const columns: ColDef<Row>[] = [{ field: "id", sortable: true, filter: "text", checkboxSelection: true, selectable: ({ data }) => !data?.locked }];
const disposers: (() => Promise<void>)[] = [];
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
  vi.restoreAllMocks();
});

async function mount(mode: "auto" | "manual") {
  const source = {};
  const request = vi.fn(async () => ({ rows: [{ id: "a" }, { id: "b" }] as Row[], total: 2 }));
  const apiRef = { current: null as GridApi<Row> | null };
  let remote!: UseMachTableQueryReturn<Row>;
  function Harness({ instance }: { instance: number }) {
    remote = useMachTableQuery<Row>({ query: source, rowKey: "id", request, mode });
    return createElement(MachTable<Row>, { ...remote.bindings, key: instance, apiRef, columnDefs: columns, rowSelection: "multiple" });
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  disposers.push(async () => { await act(async () => root.unmount()); host.remove(); });
  let instance = 0;
  const remount = async () => {
    await act(async () => root.render(createElement(Harness, { instance: ++instance })));
    await act(async () => { await apiRef.current!.whenReady(); });
    return apiRef.current!;
  };
  const api = await remount();
  if (mode === "manual") await act(async () => remote.reload());
  return { api, remount, request, get remote() { return remote; } };
}

it.each(["auto", "manual"] as const)("restores %s criteria and selection on remount with no extra request", async (mode) => {
  const fixture = await mount(mode);
  const { api, request, remount } = fixture;
  await act(async () => {
    api.sorting.setModel([{ colId: "id", direction: "desc" }]);
    api.filtering.setModel({ id: { type: "text", conditions: [{ match: "contains", value: "a" }] } });
    api.filtering.setQuickText("a");
  });
  await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["a"] }));
  const count = request.mock.calls.length;
  const replacement = await remount();
  expect(replacement.sorting.getModel()).toEqual([{ colId: "id", direction: "desc" }]);
  expect(replacement.filtering.getModel()).toEqual(fixture.remote.filterModel);
  expect(replacement.filtering.getQuickText()).toBe("a");
  expect(replacement.selection.getIds()).toEqual(["a"]);
  expect(request).toHaveBeenCalledTimes(count);
});

it("drops newly disabled explicit keys on the accepted page only", async () => {
  const fixture = await mount("manual");
  await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["off-page", "a", "b"] }));
  fixture.request.mockResolvedValueOnce({ rows: [{ id: "a", locked: true }, { id: "b" }], total: 2 });
  await act(async () => fixture.remote.reload());
  expect(fixture.api.selection.getIds()).toEqual(["b"]);
  expect(fixture.remote.selectedKeys).toEqual(["off-page", "b"]);
  expect(fixture.remote.selectionState).toEqual({ mode: "explicit", selectedKeys: ["off-page", "b"] });
  expect(fixture.remote.selectedRows).toEqual([{ id: "b" }]);
});

it("handles fully disabled selections without retaining another row or growing the allMatching exclusions", async () => {
  const fixture = await mount("manual");
  const { api, request } = fixture;
  const locked = { id: "a", locked: true };
  const available = { id: "b" };
  await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["a"] }));
  request.mockResolvedValueOnce({ rows: [locked, available], total: 2 });
  await act(async () => fixture.remote.reload());
  expect(api.selection.getIds()).toEqual([]);
  expect(fixture.remote.selectedKeys).toEqual([]);
  await act(async () => fixture.remote.selectAllMatching());
  expect(fixture.remote.selectionState).toEqual({ mode: "allMatching", excludedKeys: [] });
  expect(fixture.remote.selectedRows).toEqual([available]);
  expect(api.selection.getIds()).toEqual(["b"]);
  await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["a"] }));
  expect(api.selection.getIds()).toEqual([]);
});
