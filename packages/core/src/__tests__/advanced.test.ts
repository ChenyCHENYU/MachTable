// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  createGrid,
  buildColDefsFromSchema,
  describeFilter,
  isColDefGroup,
  indexColumn,
  selectionColumn
} from "../index";
import type { GridApi, ColDef, ColDefGroup } from "../index";
import { normalizeMachTableConfig, resolveMachTableGridOptions } from "../lib/configuration";

interface Row {
  id: string;
  name: string;
  score: number;
}

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: String(i), name: `n${i}`, score: i }));
}

function createHost(): HTMLElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(host, "clientHeight", { value: 400, configurable: true });
  document.body.appendChild(host);
  return host;
}

describe("describeFilter", () => {
  it("summarizes text and number filters", () => {
    expect(describeFilter({ type: "text", conditions: [{ match: "contains", value: "abc" }] })).toBe("包含 abc");
    expect(describeFilter({ type: "number", conditions: [{ match: "inRange", value: 1, value2: 9 }] })).toBe("范围 1~9");
    expect(describeFilter({ type: "number", conditions: [{ match: "greaterThan", value: 5 }] })).toBe("> 5");
    expect(describeFilter({ type: "text", conditions: [{ match: "blank" }] })).toBe("为空");
    expect(describeFilter({ type: "set", values: ["a", "b"] })).toBe("已选 2 项");
  });
});

describe("buildColDefsFromSchema", () => {
  it("maps field types to colDef behaviors", () => {
    const defs = buildColDefsFromSchema<Row>({
      fields: [
        { field: "name", title: "名称", type: "string", filterable: true },
        { field: "score", title: "分数", type: "number" },
        { field: "id", title: "编号", type: "select", options: [{ label: "一", value: "1" }], editable: true }
      ]
    });
    expect(defs.length).toBe(3);
    const name = defs[0] as ColDef<Row>;
    expect(name.filter).toBe("text");
    const score = defs[1] as ColDef<Row>;
    expect(score.type).toBeUndefined();
    expect(score.filter).toBe("number");
    const id = defs[2] as ColDef<Row>;
    expect(id.cellEditor).toBe("select");
    expect(id.cellEditorParams?.options).toEqual([{ label: "一", value: "1" }]);
    expect(id.valueFormatter?.({ value: "1" } as any)).toBe("一");
  });

  it.each(["list", "detail"])("inherits the %s scene while keeping explicit field overrides", (preset) => {
    const schema = buildColDefsFromSchema({ fields: [
      { field: "score", type: "number" },
      { field: "disabled", type: "number", filterable: false, sortable: false, resizable: false },
      { field: "enabled", type: "date", filterable: true, sortable: true, resizable: true }
    ] });
    const host = createHost();
    const { options } = resolveMachTableGridOptions(normalizeMachTableConfig(), preset, {
      // Explicitly enable the grid-wide switch so the assertions distinguish column policies.
      enableColumnResize: true,
      columnDefs: schema.map((column) => ({ ...column }))
    });
    const api = createGrid(host, options);
    const header = (id: string) => host.querySelector<HTMLElement>(`.mach-header-cell[data-col-id="${id}"]`)!;
    const list = preset === "list";
    try {
      expect(header("score").querySelector(".mach-filter-btn") !== null).toBe(list);
      expect(header("score").querySelector(".mach-header-resize") !== null).toBe(list);
      header("score").click();
      expect(api.sorting.getModel()).toEqual(list ? [{ colId: "score", direction: "asc" }] : []);
      expect(header("disabled").querySelector(".mach-filter-btn, .mach-header-resize")).toBeNull();
      expect(header("enabled").querySelector(".mach-header-resize")).not.toBeNull();
      header("enabled").querySelector<HTMLButtonElement>(".mach-filter-btn")!.click();
      expect(document.querySelector<HTMLInputElement>(".mach-filter-panel .mach-filter-input")?.type).toBe("date");
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it.each([
    [undefined, "number"],
    [true, "number"],
    ["text", "text"]
  ] as const)("resolves %s filtering policy to a %s filter", (filter, expected) => {
    const host = createHost();
    const api = createGrid(host, {
      defaultColDef: { filter },
      columnDefs: buildColDefsFromSchema({ fields: [{ field: "score", type: "number" }] })
    });
    try {
      host.querySelector<HTMLButtonElement>('.mach-header-cell[data-col-id="score"] .mach-filter-btn')!.click();
      expect(document.querySelector<HTMLInputElement>(".mach-filter-panel .mach-filter-input")?.type).toBe(expected);
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("builds grouped headers from schema groups", () => {
    const defs = buildColDefsFromSchema<Row>({
      fields: [
        { field: "id", title: "ID" },
        { field: "name", title: "名称" },
        { field: "score", title: "分数" }
      ],
      groups: [{ title: "基本信息", fields: ["name", "score"] }]
    });
    expect(defs.length).toBe(2);
    expect(isColDefGroup(defs[0])).toBe(false);
    expect(isColDefGroup(defs[1])).toBe(true);
    const group = defs[1] as ColDefGroup<Row>;
    expect(group.headerName).toBe("基本信息");
    expect(group.children.length).toBe(2);
  });

  it("edits blank numeric and date cells according to the schema type", async () => {
    const host = createHost();
    const api = createGrid(host, {
      rowKey: "id",
      rowData: [{ id: "1", amount: null, due: null }],
      columnDefs: buildColDefsFromSchema({ fields: [
        { field: "amount", type: "number", editable: true },
        { field: "due", type: "date", editable: true }
      ] })
    });
    try {
      for (const [colId, type, value] of [["amount", "number", "42.50"], ["due", "date", "2026-11-06"]]) {
        expect(api.editing.startCell({ rowIndex: 0, colId })).toBe(true);
        const input = host.querySelector<HTMLInputElement>(".mach-editor-input")!;
        expect(input.type).toBe(type);
        input.value = value;
        await api.editing.stop();
      }
      expect(api.rows.getById("1")?.data).toEqual({ id: "1", amount: 42.5, due: "2026-11-06" });
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("formats boolean and date fields", () => {
    const defs = buildColDefsFromSchema<any>({
      fields: [
        { field: "ok", type: "boolean" },
        { field: "at", type: "date", format: "datetime" }
      ]
    });
    const okDef = defs[0] as ColDef<any>;
    const atDef = defs[1] as ColDef<any>;
    expect((okDef.valueFormatter as any)({ value: true })).toBe("是");
    expect((atDef.valueFormatter as any)({ value: "2024-05-06T08:09:00.000Z" })).toContain("2024-05-06");
  });
});

describe("master detail", () => {
  const cols: ColDef<Row>[] = [
    { field: "id", headerName: "ID" },
    { field: "name", headerName: "Name" }
  ];

  it("expands and collapses detail rows with custom renderer", () => {
    const host = createHost();
    const renderer = vi.fn((params: any) => {
      const div = document.createElement("div");
      div.className = "detail-content";
      div.textContent = `detail-${params.data.id}`;
      return div;
    });
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: cols,
      rowData: makeRows(5),
      masterDetail: true,
      detailRowHeight: 200,
      detailRowRenderer: renderer,
      rowKey: (row) => row.id
    });

    expect(api.rows.getCount()).toBe(5);
    expect(api.hierarchy.isRowExpanded("1")).toBe(false);

    expect(api.hierarchy.setRowExpanded("1", true)).toBe(true);
    expect(api.rows.getCount()).toBe(6);
    expect(api.hierarchy.isRowExpanded("1")).toBe(true);
    expect(renderer).toHaveBeenCalled();
    expect(host.querySelector(".detail-content")?.textContent).toBe("detail-1");

    expect(api.hierarchy.setRowExpanded("1", false)).toBe(true);
    expect(api.rows.getCount()).toBe(5);

    api.hierarchy.setRowExpanded("2", !api.hierarchy.isRowExpanded("2"));
    api.hierarchy.setRowExpanded("3", !api.hierarchy.isRowExpanded("3"));
    expect(api.rows.getCount()).toBe(7);

    api.hierarchy.setAllDetailsExpanded(false);
    expect(api.rows.getCount()).toBe(5);

    api.hierarchy.setAllDetailsExpanded(true);
    expect(api.rows.getCount()).toBe(10);
    api.destroy();
  });

  it("emits detailToggled and keeps selection on masters only", () => {
    const host = createHost();
    const listener = vi.fn();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: cols,
      rowData: makeRows(3),
      masterDetail: true,
      rowSelection: "multiple",
      rowKey: (row) => row.id
    });
    api.on("detailToggled", listener);
    api.hierarchy.setRowExpanded("0", true);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ rowId: "0", expanded: true }));

    api.selection.setById("0");
    expect(api.selection.getRows().length).toBe(1);
    api.destroy();
  });

  it("csv export skips detail rows", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: cols,
      rowData: makeRows(3),
      masterDetail: true,
      rowKey: (row) => row.id
    });
    api.hierarchy.setRowExpanded("0", true);
    const lines = api.io.exportCsv().split("\r\n");
    expect(lines.length).toBe(4);
    api.destroy();
  });
});

describe("grouped headers", () => {
  it("renders multi-level header rows and group cells", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "id", headerName: "ID" },
        {
          headerName: "业务信息",
          children: [
            { field: "name", headerName: "名称" },
            { headerName: "指标", children: [{ field: "score", headerName: "分数" }] }
          ]
        }
      ] as (ColDef<Row> | ColDefGroup<Row>)[],
      rowData: makeRows(2)
    });

    expect(host.querySelectorAll(".mach-header-row").length).toBeGreaterThanOrEqual(3);
    const groupCells = host.querySelectorAll(".mach-header-cell--group");
    const texts = Array.from(groupCells).map((c) => c.textContent);
    expect(texts).toContain("业务信息");
    expect(texts).toContain("指标");

    expect(host.querySelectorAll(".mach-header-cell--leaf").length).toBe(3);
    const firstRow = host.querySelector('.mach-row[data-index="0"]');
    expect(firstRow?.textContent).toContain("n0");
    api.destroy();
  });

  it("supports custom header component", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        {
          field: "name",
          headerName: "Name",
          headerComponent: () => {
            const span = document.createElement("span");
            span.className = "custom-header";
            span.textContent = "自定义表头";
            return span;
          }
        },
        { field: "score", headerName: "Score" }
      ],
      rowData: makeRows(2)
    });
    expect(host.querySelector(".custom-header")?.textContent).toBe("自定义表头");
    api.destroy();
  });
});

describe("column state persistence", () => {
  it("persists and restores column state via localStorage key", () => {
    localStorage.clear();
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "id", headerName: "ID" },
        { field: "name", headerName: "Name" }
      ],
      rowData: makeRows(2),
      persistence: { key: "test-key", sections: ["columns"], debounceMs: 0 },
      rowKey: (row) => row.id
    });

    api.columns.setState([
      { colId: "id", width: 222 },
      { colId: "name", hide: true }
    ]);

    const saved = localStorage.getItem("mach-table:grid-state:test-key");
    expect(saved).toBeTruthy();
    expect(JSON.parse(saved!).state.columns.some((s: any) => s.colId === "id" && s.width === 222)).toBe(true);

    api.destroy();

    const host2 = createHost();
    const api2: GridApi<Row> = createGrid<Row>(host2, {
      columnDefs: [
        { field: "id", headerName: "ID" },
        { field: "name", headerName: "Name" }
      ],
      rowData: makeRows(2),
      persistence: { key: "test-key", sections: ["columns"], debounceMs: 0 }
    });
    expect(api2.columns.getState().find((s) => s.colId === "id")?.width).toBe(222);
    expect(api2.columns.getState().find((s) => s.colId === "name")?.hide).toBe(true);
    api2.destroy();
    localStorage.clear();
  });

  it("persists column order across reload", () => {
    localStorage.clear();
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "id", headerName: "ID" },
        { field: "name", headerName: "Name" },
        { field: "score", headerName: "Score" }
      ],
      rowData: makeRows(2),
      persistence: { key: "order-key", sections: ["columns"], debounceMs: 0 }
    });
    api.columns.move("score", 0);
    api.destroy();

    const host2 = createHost();
    const api2: GridApi<Row> = createGrid<Row>(host2, {
      columnDefs: [
        { field: "id", headerName: "ID" },
        { field: "name", headerName: "Name" },
        { field: "score", headerName: "Score" }
      ],
      rowData: makeRows(2),
      persistence: { key: "order-key", sections: ["columns"], debounceMs: 0 }
    });
    const headerTexts = Array.from(host2.querySelectorAll(".mach-header-cell--leaf")).map((c) => c.textContent);
    expect(headerTexts[0]).toBe("Score");
    api2.destroy();
    localStorage.clear();
  });

  it("keeps non-movable utility columns in their declared panes and order", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { colId: "selection", checkboxSelection: true, pinned: "left", movable: false },
        { colId: "index", type: "index", pinned: "left", movable: false },
        { field: "id", headerName: "ID" },
        { field: "name", headerName: "Name" }
      ],
      rowData: makeRows(2)
    });

    api.columns.setState([
      { colId: "id", pinned: "left" },
      { colId: "index", pinned: null },
      { colId: "selection", pinned: null },
      { colId: "name", pinned: null }
    ]);

    const headers = Array.from(host.querySelectorAll<HTMLElement>(".mach-header-cell--leaf"));
    expect(headers.map((header) => header.dataset.colId)).toEqual(["selection", "index", "id", "name"]);
    expect(api.columns.getState().find((state) => state.colId === "selection")?.pinned).toBe("left");
    expect(api.columns.getState().find((state) => state.colId === "index")?.pinned).toBe("left");
    api.destroy();
  });

  it("restores legacy persisted state without moving business columns before selection and index", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        selectionColumn<Row>(),
        indexColumn<Row>({ headerName: "序号" }),
        { field: "id", headerName: "订单编号", pinned: "left" },
        { field: "name", headerName: "客户名称" }
      ],
      rowData: makeRows(2)
    });

    api.columns.setState([
      { colId: "id", pinned: "left" },
      { colId: "sel", pinned: "left" },
      { colId: "idx", pinned: "left" },
      { colId: "name", pinned: null }
    ]);

    const ids = Array.from(host.querySelectorAll<HTMLElement>(".mach-header-cell--leaf")).map(
      (header) => header.dataset.colId
    );
    expect(ids).toEqual(["sel", "idx", "id", "name"]);
    api.destroy();
  });

  it("single selection keeps only the latest row", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { colId: "sel", headerName: "", width: 46, checkboxSelection: true, sortable: false, resizable: false, movable: false },
        { field: "id", headerName: "ID" }
      ],
      rowData: makeRows(3),
      rowSelection: "single",
      rowKey: (row) => row.id
    });
    api.selection.setById("0");
    expect(api.selection.getRows().length).toBe(1);
    api.selection.setById("1");
    expect(api.selection.getRows().length).toBe(1);
    expect(api.selection.getRows()[0].id).toBe("1");
    const radio = host.querySelector(".mach-row-checkbox");
    expect(radio?.getAttribute("type")).toBe("radio");
    api.destroy();
  });

  it("does not change checked rows when using row clicks to navigate", () => {
    const host = createHost();
    const onRowClicked = vi.fn();
    const api = createGrid<Row>(host, {
      columnDefs: [selectionColumn(), { field: "name" }],
      rowData: makeRows(3),
      rowKey: "id",
      rowSelection: "multiple",
      selectOnRowClick: false,
      onRowClicked
    });

    try {
      const cell = host.querySelector<HTMLElement>('.mach-row[data-id="2"] [data-col-id="name"]')!;
      api.selection.setById("0");
      host.querySelector<HTMLInputElement>('.mach-row[data-id="1"] .mach-row-checkbox')!.click();
      cell.click();
      expect(onRowClicked).toHaveBeenCalledWith(expect.objectContaining({ rowNode: expect.objectContaining({ id: "2" }) }));
      expect(api.selection.getIds()).toEqual(["0", "1"]);

      api.updateOptions({ selectOnRowClick: undefined });
      cell.click();
      expect(api.selection.getIds()).toEqual(["2"]);
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it.each(["single", "none"] as const)("enforces %s through selection APIs and restoration", (mode) => {
    const data = makeRows(3);
    const api = createGrid<Row>(createHost(), {
      columnDefs: [{ field: "id", checkboxSelection: true }],
      rowData: data, rowKey: "id", rowSelection: mode
    });
    api.selection.setById("0");
    api.selection.setById("1", true, false);
    expect(api.selection.getIds()).toEqual(mode === "single" ? ["1"] : []);
    api.selection.setRows(data);
    expect(api.selection.getIds()).toEqual(mode === "single" ? ["0"] : []);
    api.state.apply({ ...api.state.get(), selectedRowIds: ["1", "2"] }, { sections: ["selection"] });
    expect(api.selection.getIds()).toEqual(mode === "single" ? ["1"] : []);
    api.selection.clear();
    expect(api.selection.getIds()).toEqual([]);
    api.destroy();
  });

  it("reduces existing selection when switching modes and does not cascade a single tree selection", () => {
    const api = createGrid(createHost(), {
      columnDefs: [{ field: "id", checkboxSelection: true }],
      rowData: [{ id: "parent", children: [{ id: "first" }, { id: "second" }] }],
      rowKey: "id", treeData: true, defaultExpandAll: true, rowSelection: "multiple"
    });
    api.selection.selectAll();
    expect(api.selection.getIds()).toHaveLength(3);
    api.selection.setMode("single");
    expect(api.selection.getIds()).toEqual(["parent"]);
    api.selection.setById("first", true, false);
    expect(api.selection.getIds()).toEqual(["first"]);
    api.selection.setById("parent");
    expect(api.selection.getIds()).toEqual(["parent"]);
    api.updateOptions({ rowSelection: "multiple" });
    api.selection.selectAll();
    api.updateOptions({ rowSelection: "single" });
    expect(api.selection.getIds()).toEqual(["parent"]);
    api.updateOptions({ rowSelection: "none" });
    api.selection.setById("second");
    expect(api.selection.getIds()).toEqual([]);
    api.destroy();
  });

  it("clears restored selection when every previously selected row became locked", () => {
    let locked = false;
    const data = makeRows(2);
    const api = createGrid(createHost(), {
      columnDefs: [{ field: "id", checkboxSelection: true, selectable: () => !locked }],
      rowData: data, rowKey: "id", rowSelection: "multiple"
    });
    api.selection.setRows(data);
    locked = true;
    api.selection.setMode("single");
    expect(api.selection.getIds()).toEqual([]);
    locked = false;
    api.selection.setById("0");
    locked = true;
    api.state.apply({ ...api.state.get(), selectedRowIds: ["1"] }, { sections: ["selection"] });
    expect(api.selection.getIds()).toEqual([]);
    api.destroy();
  });
});
