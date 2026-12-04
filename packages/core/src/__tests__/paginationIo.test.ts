// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createGrid, downloadFile } from "../index";
import type { GridApi, ColDef, FilterChangedEvent } from "../index";

interface Row {
  id: string;
  name: string;
  score: number;
}

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `n${i}`, score: i + 1 }));
}

function createHost(): HTMLElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(host, "clientHeight", { value: 400, configurable: true });
  document.body.appendChild(host);
  return host;
}

function createPagedGrid(rowCount: number, cfg: Record<string, any> = {}) {
  const host = createHost();
  const columnDefs: ColDef<Row>[] = [
    { colId: "idx", headerName: "#", type: "index", width: 60 },
    { field: "id", headerName: "ID", width: 90 },
    { field: "name", headerName: "Name" },
    { field: "score", headerName: "Score", width: 90, type: "rightAligned" }
  ];
  const api: GridApi<Row> = createGrid<Row>(host, {
    columnDefs,
    rowData: makeRows(rowCount),
    rowKey: (row) => row.id,
    pagination: { pageSize: 20, ...cfg }
  });
  return { api, host };
}

describe("pagination", () => {
  it("is enabled by default and slices rows by pageSize", () => {
    const { api, host } = createPagedGrid(55);
    expect(api.pagination.isEnabled()).toBe(true);
    expect(api.rows.getCount()).toBe(20);
    expect(api.pagination.getPageCount()).toBe(3);
    expect(api.pagination.getTotalRowCount()).toBe(55);

    const bar = host.querySelector(".mach-pagination") as HTMLElement;
    expect(bar).toBeTruthy();
    expect(bar.style.display).toBe("");
    expect(bar.textContent).toContain("共 55 条");
    expect(bar.textContent).toContain("1 / 3");
    expect(bar.querySelector(".mach-pagination-jump")).toBeNull();
    const nativeSize = bar.querySelector<HTMLSelectElement>(".mach-pagination-size")!;
    const sizeTrigger = bar.querySelector<HTMLButtonElement>(".mach-pagination-size-control .mach-select-trigger")!;
    expect(nativeSize.hidden).toBe(true);
    expect(sizeTrigger.textContent).toContain("20 条/页");
    sizeTrigger.click();
    const sizeOption = [...document.querySelectorAll<HTMLButtonElement>(".mach-select-listbox [role=option]")]
      .find((option) => option.textContent === "50 条/页")!;
    sizeOption.click();
    expect(api.pagination.getPageSize()).toBe(50);
    api.destroy();
    expect(document.querySelector(".mach-select-listbox--open")).toBeNull();
  });

  it("navigates pages via api and ui buttons with disabled bounds", () => {
    const { api, host } = createPagedGrid(45);
    expect(api.pagination.getPage()).toBe(1);
    expect(api.rows.getAt(0)?.data?.id).toBe("r0");

    api.pagination.setPage(2);
    expect(api.pagination.getPage()).toBe(2);
    expect(api.rows.getCount()).toBe(20);
    expect(api.rows.getAt(0)?.data?.id).toBe("r20");

    api.pagination.setPage(99);
    expect(api.pagination.getPage()).toBe(3);
    api.pagination.setPage(0);
    expect(api.pagination.getPage()).toBe(1);

    const next = host.querySelector(".mach-pagination-next") as HTMLButtonElement;
    const prev = host.querySelector(".mach-pagination-prev") as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    next.click();
    expect(api.pagination.getPage()).toBe(2);
    expect(prev.disabled).toBe(false);

    api.pagination.setPage(3);
    const last = host.querySelector(".mach-pagination-last") as HTMLButtonElement;
    expect(last.disabled).toBe(true);
    const first = host.querySelector(".mach-pagination-first") as HTMLButtonElement;
    first.click();
    expect(api.pagination.getPage()).toBe(1);
    api.destroy();
  });

  it("index column keeps absolute numbering across pages", () => {
    const { api, host } = createPagedGrid(45);
    api.pagination.setPage(2);
    const firstRow = host.querySelector('.mach-row[data-index="0"]') as HTMLElement;
    expect(firstRow.textContent?.trimStart().startsWith("21")).toBe(true);
    api.destroy();
  });

  it("jumps by keyboard or button, synchronizes page changes and ignores invalid input", () => {
    const { api, host } = createPagedGrid(155, { showPageJump: true });
    const listener = vi.fn();
    api.on("paginationChanged", listener);
    const jump = host.querySelector<HTMLElement>(".mach-pagination-jump")!;
    const input = jump.querySelector("input")!;
    const confirm = jump.querySelector("button")!;
    const enter = (value: string) => {
      input.value = value;
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true, bubbles: true }));
    };

    expect(input.value).toBe("1");
    enter("5");
    expect(api.rows.getAt(0)?.data?.id).toBe("r80");
    expect(listener).toHaveBeenCalledTimes(1);
    for (const value of ["5", "  ", "text", "2.5", "2e1", "-2"]) {
      enter(value);
      expect(input.value).toBe("5");
    }
    expect(listener).toHaveBeenCalledTimes(1);
    input.value = "4";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(input.value).toBe("5");

    input.value = "999";
    confirm.click();
    expect(input.value).toBe("8");
    enter("0");
    expect(input.value).toBe("1");
    api.pagination.setPage(3);
    expect(input.value).toBe("3");
    api.rows.setData(makeRows(5));
    expect(host.querySelector(".mach-pagination-jump")).toBeNull();
    api.rows.setData(makeRows(155));
    expect(host.querySelector<HTMLInputElement>(".mach-pagination-jump input")?.value).toBe("1");
    api.destroy();
  });

  it("creates and removes the optional jump control when pagination options change", () => {
    const { api, host } = createPagedGrid(100);
    api.pagination.setPage(2);
    const listener = vi.fn();
    api.on("paginationChanged", listener);
    const sizes = [10, 10, 0];
    api.updateOptions({ pagination: { showPageJump: true, showTotal: false, showPageSizeSelector: false, pageSizeOptions: sizes } });
    expect(host.querySelector(".mach-pagination-jump")).toBeTruthy();
    expect(api.pagination.getPage()).toBe(2);
    expect(api.rows.getAt(0)?.data?.id).toBe("r20");
    expect(host.querySelector<HTMLElement>(".mach-pagination-total")?.hidden).toBe(true);
    expect(host.querySelector(".mach-pagination-size-control")).toBeNull();
    api.updateOptions({ pagination: { showPageJump: false, showTotal: true, showPageSizeSelector: true } });
    expect(host.querySelector(".mach-pagination-jump")).toBeNull();
    expect(host.querySelector<HTMLElement>(".mach-pagination-total")?.hidden).toBe(false);
    expect(host.querySelector(".mach-pagination-size-control")).toBeTruthy();
    expect(listener).not.toHaveBeenCalled();
    api.pagination.setPageSize(17);
    expect(host.querySelector<HTMLSelectElement>("select.mach-pagination-size")?.value).toBe("17");
    expect(sizes).toEqual([10, 10, 0]);
    api.destroy();
  });

  it("notifies server pagination listeners after the new rows are accepted and preserves remote mode on visual changes", () => {
    const { api } = createPagedGrid(2, { mode: "server", page: 1, pageSize: 2, total: 6 });
    const observed: unknown[] = [];
    api.on("paginationChanged", (event) => observed.push([event.page, event.total, api.rows.getAt(0)?.data?.id, event.source]));
    api.updateOptions({ rowData: makeRows(6).slice(2, 4), pagination: { page: 2, total: 8 } });
    api.updateOptions({ pagination: { showPageJump: true } });
    expect(observed).toEqual([[2, 8, "r2", "options"]]);
    expect(api.getOption("pagination")).toMatchObject({ mode: "server", page: 2, total: 8, showPageJump: true });
    api.destroy();
  });

  it("keeps requested pagination when switching data sources and normalizes invalid sizes", () => {
    const { api } = createPagedGrid(6, { pageSize: 3 });
    api.updateOptions({ datasource: { getRows: () => undefined } });
    expect(api.pagination.isEnabled()).toBe(false);
    api.updateOptions({ datasource: undefined, pagination: { pageSize: 2 } });
    expect(api.pagination.isEnabled()).toBe(true);
    expect(api.pagination.getPageCount()).toBe(3);
    expect(api.rows.getCount()).toBe(2);
    api.updateOptions({ pagination: { pageSize: -5 } });
    api.pagination.setPageSize(Infinity);
    expect(api.pagination.getPageSize()).toBe(2);
    api.destroy();
  });

  it("setPageSize keeps first visible row in view and updates count", () => {
    const { api } = createPagedGrid(100);
    api.pagination.setPage(3);
    api.pagination.setPageSize(50);
    expect(api.pagination.getPageSize()).toBe(50);
    expect(api.pagination.getPage()).toBe(1);
    expect(api.pagination.getPageCount()).toBe(2);
    expect(api.rows.getCount()).toBe(50);
    api.destroy();
  });

  it("hides the bar when no rows or single short page via config off", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      rowData: [],
      rowKey: (row) => row.id
    });
    const bar = host.querySelector(".mach-pagination") as HTMLElement;
    expect(bar.style.display).toBe("none");
    api.destroy();

    const host2 = createHost();
    const api2: GridApi<Row> = createGrid<Row>(host2, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      rowData: makeRows(8),
      pagination: false,
      rowKey: (row) => row.id
    });
    expect(api2.pagination.isEnabled()).toBe(false);
    expect(api2.rows.getCount()).toBe(8);
    const bar2 = host2.querySelector(".mach-pagination") as HTMLElement;
    expect(bar2.style.display).toBe("none");
    api2.destroy();
  });

  it("filters re-clamp page and keep pagination stable", () => {
    const { api } = createPagedGrid(45);
    api.pagination.setPage(3);
    api.filtering.setQuickText("n1");
    expect(api.pagination.getTotalRowCount()).toBe(11);
    expect(api.pagination.getPage()).toBe(1);
    expect(api.rows.getCount()).toBe(11);
    api.destroy();
  });

  it("csv export covers all pages, headersOnly emits header row only", () => {
    const { api } = createPagedGrid(45);
    const lines = api.io.exportCsv().split("\r\n");
    expect(lines.length).toBe(46);

    const template = api.io.exportCsv({ headersOnly: true }).split("\r\n");
    expect(template.length).toBe(1);
    expect(template[0]).toContain("ID");
    api.destroy();
  });

  it("runtime toggle via updateOptions", () => {
    const { api } = createPagedGrid(45);
    api.updateOptions({ pagination: false });
    expect(api.pagination.isEnabled()).toBe(false);
    expect(api.rows.getCount()).toBe(45);

    api.updateOptions({ pagination: { pageSize: 10 } });
    expect(api.pagination.isEnabled()).toBe(true);
    expect(api.rows.getCount()).toBe(10);
    expect(api.pagination.getPageCount()).toBe(5);
    api.destroy();
  });

  it("emits paginationChanged", () => {
    const listener = vi.fn();
    const { api } = createPagedGrid(45);
    api.on("paginationChanged", listener);
    api.pagination.setPage(2);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ page: 2, pageCount: 3, total: 45 }));
    api.destroy();
  });

  it("supports controlled server pages without slicing the supplied rows", () => {
    const listener = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const api = createGrid(host, {
      columnDefs: [{ field: "id" }],
      rowData: [{ id: 21 }, { id: 22 }],
      pagination: { mode: "server", page: 3, pageSize: 10, total: 42, showPageJump: true },
      onPaginationChanged: listener
    });
    expect(api.rows.getCount()).toBe(2);
    expect(api.pagination.getPage()).toBe(3);
    expect(api.pagination.getPageCount()).toBe(5);
    expect(api.pagination.getTotalRowCount()).toBe(42);
    const input = host.querySelector<HTMLInputElement>(".mach-pagination-jump input")!;
    const jump = host.querySelector<HTMLButtonElement>(".mach-pagination-go")!;
    expect(input.value).toBe("3");
    listener.mockClear();
    input.value = "5";
    jump.click();
    jump.click();
    expect(listener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ page: 5, total: 42 }));
    api.updateOptions({ pagination: { mode: "server", page: 4, pageSize: 10, total: 33, showPageJump: true } });
    expect(input.value).toBe("4");
    expect(api.pagination.getPage()).toBe(4);
    expect(api.pagination.getPageCount()).toBe(4);
    api.destroy();
  });

  it("auto-disabled in infinite mode", async () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      blockSize: 30,
      rowKey: (row) => row.id,
      datasource: {
        getRows(params) {
          setTimeout(() => params.onSuccess(makeRows(30), 90), 0);
        }
      }
    });
    expect(api.pagination.isEnabled()).toBe(false);
    await new Promise((r) => setTimeout(r, 15));
    expect(api.rows.getCount()).toBe(30);
    api.destroy();
  });
});

describe("watermark", () => {
  it("renders pointer-free overlay when enabled and hides when off", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      rowData: makeRows(3),
      watermark: { text: "机密文件" }
    });
    const mark = host.querySelector(".mach-watermark") as HTMLElement;
    expect(mark).toBeTruthy();
    expect(mark.style.display).toBe("");
    expect(getComputedStyle(mark).pointerEvents).toBe("none");

    api.updateOptions({ watermark: false });
    expect(mark.style.display).toBe("none");
    api.destroy();
  });

  it("hidden by default", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      rowData: makeRows(3)
    });
    const mark = host.querySelector(".mach-watermark") as HTMLElement;
    expect(mark.style.display).toBe("none");
    api.destroy();
  });
});

describe("empty state", () => {
  it("retains the filtered-empty action through layout and updates it with the locale", async () => {
    const host = createHost();
    const api = createGrid<Row>(host, { columnDefs: [{ field: "name" }], rowData: makeRows(2) });
    try {
      await api.whenReady();
      api.filtering.setQuickText("no matches");
      const reset = host.querySelector<HTMLButtonElement>(".mach-empty button")!;
      const icon = host.querySelector(".mach-empty svg");
      reset.focus();
      api.view.refreshLayout();
      expect(host.querySelector(".mach-empty button")).toBe(reset);
      expect(host.querySelector(".mach-empty svg")).toBe(icon);
      expect(document.activeElement).toBe(reset);
      api.updateOptions({ locale: { noMatchingRows: "本次无匹配", clearFilters: "清除筛选" } });
      expect(host.querySelector(".mach-empty__title")?.textContent).toBe("本次无匹配");
      expect(host.querySelector(".mach-empty button")?.textContent).toBe("清除筛选");
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("distinguishes local filtering from empty data and clears all filters with one event", () => {
    const host = createHost();
    const changed = vi.fn();
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name", filter: "text" }],
      rowData: makeRows(2), onFilterChanged: changed
    });
    api.filtering.setModel({ name: { type: "text", conditions: [{ match: "equals", value: "n0" }] } });
    api.filtering.setQuickText("other");
    expect(host.querySelector(".mach-empty__title")?.textContent).toBe("没有符合筛选条件的行");
    changed.mockClear();
    host.querySelector<HTMLButtonElement>(".mach-empty button")!.click();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(api.filtering.isPresent()).toBe(false);
    expect(host.querySelector(".mach-empty")).toBeNull();
    api.rows.setData([]);
    api.filtering.setQuickText("other");
    expect(host.querySelector(".mach-empty__title")?.textContent).toBe("没有可显示的行");
    expect(host.querySelector(".mach-empty button")).toBeNull();
    api.destroy();
  });

  it("clears the three filter models together without changing sort, columns or selection", () => {
    const host = createHost();
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name", filter: "text" }, { field: "score", filter: "number" }],
      rowData: makeRows(3), rowKey: "id", rowSelection: "multiple"
    });
    try {
      api.sorting.setModel([{ colId: "score", direction: "desc" }]);
      api.columns.setPinned("score", "left");
      api.selection.setById("r0", true);
      api.filtering.setModel({ name: { type: "text", conditions: [{ match: "equals", value: "n0" }] } });
      api.filtering.setAdvancedModel({ version: 1, root: { kind: "condition", colId: "score",
        filter: { type: "number", conditions: [{ match: "greaterThan", value: 1 }] } } });
      api.filtering.setQuickText("other");
      const before = api.state.get();
      const changed = vi.fn(({ api, filterModel, advancedFilterModel }: FilterChangedEvent<Row>) => ({
        filterModel,
        advancedFilterModel,
        quickFilterText: api.filtering.getQuickText(),
        isPresent: api.filtering.isPresent()
      }));
      api.on("filterChanged", changed);

      api.filtering.clear();
      api.filtering.clear();

      expect(changed).toHaveBeenCalledOnce();
      expect(changed).toHaveReturnedWith({
        filterModel: {}, advancedFilterModel: null, quickFilterText: null, isPresent: false
      });
      expect(api.state.get().columns).toEqual(before.columns);
      expect(api.sorting.getModel()).toEqual(before.sortModel);
      expect(api.selection.getIds()).toEqual(["r0"]);
      expect(api.rows.getCount()).toBe(3);
      expect(api.rows.getAt(0)?.id).toBe("r2");
    } finally {
      api.destroy();
      host.remove();
    }
  });
  it("shows built-in illustration with locale text", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      rowData: []
    });
    const empty = host.querySelector(".mach-empty") as HTMLElement;
    expect(empty).toBeTruthy();
    expect(empty.querySelector("svg")).toBeTruthy();
    expect(empty.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 96 84");
    expect(empty.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(empty.querySelector('rect[rx="9"]')).toBeTruthy();
    expect(empty.querySelector('circle[r="9"]')).toBeTruthy();
    expect(empty.textContent).toContain("暂无数据");
    expect(empty.textContent).toContain("没有可显示的行");
    api.destroy();
  });

  it("keeps locale text as text and uses no SVG ids shared between grids", () => {
    const host = createHost();
    const api = createGrid<Row>(host, { rowData: [], locale: { emptyRows: '<img src=x onerror=alert(1)>', emptyRowsHint: '自定义说明' } });
    const node = host.querySelector(".mach-empty")!;
    expect(node.querySelector("img")).toBeNull();
    expect(node.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(node.querySelector("svg [id]")).toBeNull();
    expect(node.textContent).toContain('自定义说明');
    api.destroy();
  });

  it("custom template overrides built-in", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      rowData: [],
      overlayNoRowsTemplate: '<div class="custom-empty">EMPTY</div>',
      allowUnsafeOverlayHtml: true
    });
    expect(host.querySelector(".custom-empty")).toBeTruthy();
    expect(host.querySelector(".mach-empty")).toBeNull();
    api.destroy();
  });
});

describe("loading state", () => {
  it.each(["noRows", null] as const)("keeps the new overlay when cleanup reenters during %s", async (replacement) => {
    const host = createHost();
    const releaseError = vi.fn();
    const releaseLoading = vi.fn(() => api.view.setOverlay("error"));
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "id" }], rowData: makeRows(1), overlayNoRowsTemplate: "Previous empty request",
      overlayLoadingTemplate: () => ({ el: document.createElement("span"), destroy: releaseLoading }),
      overlayErrorTemplate: () => {
        const el = document.createElement("span");
        el.textContent = "Current error";
        return { el, destroy: releaseError };
      }
    });
    try {
      await api.whenReady();
      api.view.setOverlay("loading");
      api.view.setOverlay(replacement);
      expect(host.querySelector(".mach-overlay[role=alert]")?.textContent).toBe("Current error");
      expect(releaseLoading).toHaveBeenCalledOnce();
      expect(releaseError).not.toHaveBeenCalled();
    } finally {
      api.destroy();
      host.remove();
    }
    expect(releaseError).toHaveBeenCalledOnce();
  });

  it("releases an unmounted overlay result when its factory replaces the current overlay", async () => {
    const host = createHost();
    const stale = document.createElement("span");
    const cleanup = vi.fn();
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "id" }], rowData: makeRows(1), overlayErrorTemplate: "Current error",
      overlayLoadingTemplate: () => {
        api.view.setOverlay("error");
        return { el: stale, destroy: cleanup };
      }
    });
    try {
      await api.whenReady();
      api.view.setOverlay("loading");
      expect(host.querySelector(".mach-overlay[role=alert]")?.textContent).toBe("Current error");
      expect(stale.isConnected).toBe(false);
      expect(cleanup).toHaveBeenCalledOnce();
    } finally {
      api.destroy();
      host.remove();
    }
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("shows a polished accessible loading state by default", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      rowData: [],
      loading: true
    });
    const loading = host.querySelector(".mach-loading") as HTMLElement;
    expect(loading).toBeTruthy();
    expect(loading.querySelectorAll(".mach-loading__row")).toHaveLength(3);
    expect(loading.querySelector(".mach-spinner")).toBeNull();
    expect(loading.textContent).toContain("加载中");
    expect(host.querySelector(".mach-root")?.getAttribute("aria-busy")).toBe("true");
    api.destroy();
  });

  it("keeps custom loading overlays authoritative", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "id", headerName: "ID" }],
      rowData: [],
      loading: true,
      overlayLoadingTemplate: () => {
        const custom = document.createElement("div");
        custom.className = "custom-loading";
        return custom;
      }
    });
    expect(host.querySelector(".custom-loading")).toBeTruthy();
    expect(host.querySelector(".mach-loading")).toBeNull();
    api.destroy();
  });
});

describe("print", () => {
  it("opens window with print document and returns true", () => {
    const written: string[] = [];
    const fakeWin: any = {
      document: {
        write: (html: string) => written.push(html),
        close: () => undefined
      },
      focus: () => undefined,
      print: () => undefined
    };
    const openSpy = vi.spyOn(window, "open").mockReturnValue(fakeWin);
    const { api } = createPagedGrid(45);
    const ok = api.io.print({ title: "设备清单" });
    expect(ok).toBe(true);
    expect(written.length).toBe(1);
    expect(written[0]).toContain("设备清单");
    expect(written[0]).toContain("<table>");
    expect(written[0]).toContain("n44");
    openSpy.mockRestore();
    api.destroy();
  });

  it("returns false when popup blocked", () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const { api } = createPagedGrid(10);
    expect(api.io.print()).toBe(false);
    openSpy.mockRestore();
    api.destroy();
  });
});

describe("importCsv", () => {
  const csv = "ID,Name,Score\nr101,导入甲,88\nr102,导入乙,66";

  it("replace mode maps headers to fields with numeric coercion", () => {
    const { api } = createPagedGrid(3);
    expect(api.io.importCsv(csv)).toBe(true);
    expect(api.pagination.getTotalRowCount()).toBe(2);
    const first = api.rows.getById("r101");
    expect(first?.data).toBeTruthy();
    expect((first?.data as any).score).toBe(88);
    expect((first?.data as any).name).toBe("导入甲");
    api.destroy();
  });

  it("append mode adds to existing rows", () => {
    const { api } = createPagedGrid(3);
    api.io.importCsv(csv, { mode: "append" });
    expect(api.pagination.getTotalRowCount()).toBe(5);
    api.destroy();
  });

  it("paste mode routes through paste pipeline", () => {
    const { api } = createPagedGrid(10);
    api.pagination.setPage(1);
    api.io.importCsv(",,\nr103,粘贴行,50", { mode: "paste" });
    api.destroy();
  });

  it("returns false for empty input", () => {
    const { api } = createPagedGrid(3);
    expect(api.io.importCsv("")).toBe(false);
    api.destroy();
  });
});

describe("downloadFile", () => {
  it("creates anchor with blob url", () => {
    if (!("createObjectURL" in URL)) {
      Object.defineProperty(URL, "createObjectURL", {
        value: () => "blob:test",
        configurable: true
      });
    }
    const clickSpy = vi.fn();
    const anchor = document.createElement("a");
    anchor.click = clickSpy;
    const createSpy = vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      if (tag === "a") return anchor;
      return document.createElementNS("http://www.w3.org/1999/xhtml", tag) as any;
    });
    const urlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    const ok = downloadFile("t.csv", "a,b", "text/csv");
    expect(ok).toBe(true);
    expect(clickSpy).toHaveBeenCalled();
    expect(anchor.download).toBe("t.csv");
    urlSpy.mockRestore();
    createSpy.mockRestore();
  });
});
