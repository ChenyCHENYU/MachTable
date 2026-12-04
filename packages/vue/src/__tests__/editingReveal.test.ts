import { effectScope, ref, shallowRef, type EffectScope } from "vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGrid, type GridApi } from "@agile-team/mach-table";
import { useMachTableEditing } from "../useMachTableEditing";

interface Row { id: string; name: string }
const cleanups: Array<() => void> = [];

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mountEditing() {
  const host = document.createElement("div");
  document.body.append(host);
  const rows = Array.from({ length: 4 }, (_, index) => ({ id: String(index + 1), name: `row-${index + 1}` }));
  const api = createGrid(host, {
    rowKey: "id", rowData: rows, columnDefs: [{ field: "name", editable: true }],
    pagination: { pageSize: 2, pageSizeOptions: [2] }
  });
  await api.whenReady();
  const apiRef = shallowRef<GridApi<Row> | null>(api);
  const scope: EffectScope = effectScope();
  const editing = scope.run(() => useMachTableEditing({ api: apiRef, ref: ref(null), ready: shallowRef(true) }))!;
  cleanups.push(() => { scope.stop(); api.destroy(); });
  return { api, apiRef, editing, host, rows };
}

it("reveals a changed client row on its own page before opening its editor", async () => {
  const { api, editing, host } = await mountEditing();
  api.editing.startCell({ rowIndex: 0, colId: "name" });
  host.querySelector<HTMLInputElement>(".mach-editor-input")!.value = "changed-row-1";
  await api.editing.stop();
  api.pagination.setPage(2);

  expect(editing.reveal("1", { colId: "name", edit: true, position: "nearest" })).toBe(true);
  expect(api.pagination.getPage()).toBe(1);
  const input = host.querySelector<HTMLInputElement>(".mach-editor-input")!;
  expect(input.value).toBe("changed-row-1");
  input.value = "correct-row-1";
  await api.editing.stop();
  expect(api.rows.getById("1")!.data!.name).toBe("correct-row-1");
  expect(api.rows.getById("3")!.data!.name).toBe("row-3");
});

it("does not reveal a filtered or unavailable row", async () => {
  const { api, editing, host } = await mountEditing();
  api.filtering.setQuickText("row-4");
  expect(editing.reveal("1", "name", true)).toBe(false);
  expect(editing.reveal("missing", "name", true)).toBe(false);
  expect(host.querySelector(".mach-editor-input")).toBeNull();
});

it("rejects a replacement snapshot installed synchronously while changing page", async () => {
  const { api, editing, host, rows } = await mountEditing();
  api.pagination.setPage(2);
  api.on("paginationChanged", () => api.rows.setData(rows.map(row => ({ ...row, name: `new-${row.id}` }))));
  expect(editing.reveal("1", "name", true)).toBe(false);
  expect(host.querySelector(".mach-editor-input")).toBeNull();
});

it("stops if the workflow changes API ownership during page navigation", async () => {
  const { api, apiRef, editing, host } = await mountEditing();
  api.pagination.setPage(2);
  api.on("paginationChanged", () => { apiRef.value = null; });
  expect(editing.reveal("1", "name", true)).toBe(false);
  expect(host.querySelector(".mach-editor-input")).toBeNull();
});
