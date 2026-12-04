import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGrid, type GridApi } from "@agile-team/mach-table";
import { useMachTableEditing, type UseMachTableEditingReturn } from "../useMachTableEditing";

interface Row { id: string; name: string }
const cleanups: Array<() => Promise<void>> = [];

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mountEditing() {
  const host = document.createElement("div");
  const hooksHost = document.createElement("div");
  document.body.append(host, hooksHost);
  const rows = Array.from({ length: 4 }, (_, index) => ({ id: String(index + 1), name: `row-${index + 1}` }));
  const api = createGrid(host, {
    rowKey: "id", rowData: rows, columnDefs: [{ field: "name", editable: true }],
    pagination: { pageSize: 2, pageSizeOptions: [2] }
  });
  await api.whenReady();
  const table = { api, apiRef: { current: api as GridApi<Row> | null }, ready: true };
  let editing!: UseMachTableEditingReturn<Row>;
  function Harness() { editing = useMachTableEditing(table); return null; }
  const root = createRoot(hooksHost);
  await act(async () => root.render(createElement(Harness)));
  cleanups.push(async () => { await act(async () => root.unmount()); api.destroy(); });
  return { api, table, host, rows, get editing() { return editing; } };
}

it("reveals a changed client row on its own page before opening its editor", async () => {
  const view = await mountEditing();
  await act(async () => {
    view.api.editing.startCell({ rowIndex: 0, colId: "name" });
    view.host.querySelector<HTMLInputElement>(".mach-editor-input")!.value = "changed-row-1";
    await view.api.editing.stop();
    view.api.pagination.setPage(2);
  });

  act(() => {
    expect(view.editing.reveal("1", { colId: "name", edit: true, position: "nearest" })).toBe(true);
  });
  expect(view.api.pagination.getPage()).toBe(1);
  const input = view.host.querySelector<HTMLInputElement>(".mach-editor-input")!;
  expect(input.value).toBe("changed-row-1");
  await act(async () => { input.value = "correct-row-1"; await view.api.editing.stop(); });
  expect(view.api.rows.getById("1")!.data!.name).toBe("correct-row-1");
  expect(view.api.rows.getById("3")!.data!.name).toBe("row-3");
});

it("does not reveal a filtered or unavailable row", async () => {
  const view = await mountEditing();
  act(() => view.api.filtering.setQuickText("row-4"));
  expect(view.editing.reveal("1", "name", true)).toBe(false);
  expect(view.editing.reveal("missing", "name", true)).toBe(false);
  expect(view.host.querySelector(".mach-editor-input")).toBeNull();
});

it("rejects a replacement snapshot installed synchronously while changing page", async () => {
  const view = await mountEditing();
  act(() => view.api.pagination.setPage(2));
  view.api.on("paginationChanged", () => view.api.rows.setData(view.rows.map(row => ({ ...row, name: `new-${row.id}` }))));
  act(() => { expect(view.editing.reveal("1", "name", true)).toBe(false); });
  expect(view.host.querySelector(".mach-editor-input")).toBeNull();
});

it("stops if the workflow changes API ownership during page navigation", async () => {
  const view = await mountEditing();
  act(() => view.api.pagination.setPage(2));
  view.api.on("paginationChanged", () => { view.table.apiRef.current = null; });
  act(() => { expect(view.editing.reveal("1", "name", true)).toBe(false); });
  expect(view.host.querySelector(".mach-editor-input")).toBeNull();
});
