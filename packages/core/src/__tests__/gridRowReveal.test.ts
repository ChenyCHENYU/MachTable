// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGrid } from "../index";
import { revealGridRow } from "../lib/gridRowReveal";
import type { GridApi, GridOptions } from "../index";

interface Row { id: string; name: string }
const grids: GridApi<Row>[] = [];

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
});
afterEach(() => {
  for (const api of grids.splice(0)) api.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mountGrid(options: Partial<GridOptions<Row>> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const api = createGrid<Row>(host, {
    rowKey: "id", columnDefs: [{ field: "name", editable: true }],
    rowData: Array.from({ length: 4 }, (_, index) => ({ id: String(index + 1), name: `row-${index + 1}` })),
    pagination: { pageSize: 2, pageSizeOptions: [2] }, ...options
  });
  grids.push(api);
  await api.whenReady();
  return { api, host };
}

it("reveals a never-visited client page using the current filtered sort order", async () => {
  const { api } = await mountGrid();
  api.sorting.setModel([{ colId: "name", direction: "desc" }]);
  expect(revealGridRow(() => api, "1")).toBe(true);
  expect(api.pagination.getPage()).toBe(2);
  expect(api.rows.getAt(1)?.id).toBe("1");
});

it.each([{ override: false, scrollTop: 0 }, { override: true, scrollTop: 15 }])(
  "uses nearest alignment on the current page and applies a page override only after navigation ($override)",
  async ({ override, scrollTop }) => {
    const { api, host } = await mountGrid({
      rowData: Array.from({ length: 8 }, (_, index) => ({ id: String(index + 1), name: `row-${index + 1}` })),
      rowHeight: 30,
      pagination: { pageSize: 4 }
    });
    const viewport = host.querySelector<HTMLElement>(".mach-body-viewport--scroll")!;
    Object.defineProperty(viewport, "clientHeight", { value: 60 });
    const options = { position: "nearest", positionOnPageChange: override ? "middle" : undefined } as const;
    expect(revealGridRow(() => api, "2", options)).toBe(true);
    expect(api.pagination.getPage()).toBe(1);
    expect(viewport.scrollTop).toBe(0);
    expect(revealGridRow(() => api, "6", options)).toBe(true);
    expect(api.pagination.getPage()).toBe(2);
    expect(viewport.scrollTop).toBe(scrollTop);
    expect(host.querySelector(".mach-editor-input")).toBeNull();
  }
);

it("finds a newly added client row while another page is active", async () => {
  const { api } = await mountGrid();
  api.pagination.setPage(2);
  api.rows.transact({ add: [{ id: "5", name: "row-5" }] });
  expect(revealGridRow(() => api, "5", "name", true)).toBe(true);
  expect(api.pagination.getPage()).toBe(3);
  expect(api.rows.getAt(0)?.id).toBe("5");
});

it("counts expanded detail rows before seeking the exact client page", async () => {
  const { api } = await mountGrid({ pagination: { pageSize: 1 }, masterDetail: true, detailRowRenderer: () => "Details" });
  api.hierarchy.setRowExpanded("1", true);
  expect(revealGridRow(() => api, "2")).toBe(true);
  expect(api.pagination.getPage()).toBe(3);
  expect(api.rows.getAt(0)?.id).toBe("2");
});

it("uses the displayed projection when a loaded row has no assigned view index", async () => {
  const { api } = await mountGrid();
  api.rows.getById("3")!.rowIndex = -1;
  expect(revealGridRow(() => api, "3")).toBe(true);
  expect(api.pagination.getPage()).toBe(2);
  expect(api.rows.getAt(0)?.id).toBe("3");
});

it("does not clear filters or fetch a missing server-page record", async () => {
  const { api, host } = await mountGrid({
    rowData: [{ id: "3", name: "row-3" }, { id: "4", name: "row-4" }],
    pagination: { mode: "server", page: 2, pageSize: 2, total: 4 }
  });
  const pageChanged = vi.fn();
  api.on("paginationChanged", pageChanged);
  expect(revealGridRow(() => api, "1", "name", true)).toBe(false);
  expect(api.pagination.getPage()).toBe(2);
  expect(pageChanged).not.toHaveBeenCalled();
  expect(host.querySelector(".mach-editor-input")).toBeNull();
  expect(revealGridRow(() => api, "3", "name", true)).toBe(true);
  expect(api.pagination.getPage()).toBe(2);
  expect(host.querySelector<HTMLInputElement>(".mach-editor-input")!.value).toBe("row-3");
});

it.each(["server", "remote"] as const)("rejects an unavailable %s node even when its cached identity is known", async (mode) => {
  const { api } = await mountGrid();
  const setPage = vi.fn(api.pagination.setPage);
  const cachedApi: GridApi<Row> = {
    ...api,
    rows: { ...api.rows, getAt: () => undefined },
    pagination: { ...api.pagination, setPage },
    getOption: (() => mode === "server" ? { mode: "server" } : false) as GridApi<Row>["getOption"]
  };
  expect(revealGridRow(() => cachedApi, "1", "name", true)).toBe(false);
  expect(setPage).not.toHaveBeenCalled();
});

it.each(["return", "destroy"] as const)("does not open a displaced editor when page navigation synchronously triggers %s", async (action) => {
  const { api, host } = await mountGrid();
  api.pagination.setPage(2);
  api.on("paginationChanged", () => {
    if (action === "destroy") api.destroy();
    else if (api.pagination.getPage() === 1) api.pagination.setPage(2);
  });
  expect(revealGridRow(() => api, "1", "name", true)).toBe(false);
  expect(host.querySelector(".mach-editor-input")).toBeNull();
});

it("revalidates the requested node after scroll callbacks run", async () => {
  const { api, host } = await mountGrid({ pagination: false });
  const scroll = vi.fn(() => api.rows.setData([{ id: "1", name: "replacement" }]));
  const callbackApi: GridApi<Row> = { ...api, view: { ...api.view, scrollToRow: scroll } };
  expect(revealGridRow(() => callbackApi, "1", "name", true)).toBe(false);
  expect(scroll).toHaveBeenCalledWith(0, "middle");
  expect(host.querySelector(".mach-editor-input")).toBeNull();
});

it("returns false for a missing owner, destroyed grid, or unavailable column", async () => {
  const { api } = await mountGrid({ pagination: false });
  expect(revealGridRow<Row>(() => null, "1")).toBe(false);
  expect(revealGridRow(() => api, "1", "missing", true)).toBe(false);
  api.destroy();
  expect(revealGridRow(() => api, "1")).toBe(false);
});
