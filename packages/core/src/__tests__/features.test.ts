// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createGrid, LOCALE_EN } from "../index";
import type { GridApi, ColDef } from "../index";
import { GridCore } from "../core/gridCore";

interface Row {
  id: string;
  name: string;
  score?: number;
  dept?: string;
  hasChildren?: boolean;
  children?: Row[];
}

function createHost(): HTMLElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(host, "clientHeight", { value: 400, configurable: true });
  document.body.appendChild(host);
  return host;
}

describe("index column", () => {
  it("renders sequential numbers respecting offset", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { colId: "idx", headerName: "#", type: "index", width: 60 },
        { field: "name", headerName: "Name" }
      ],
      rowData: [{ id: "1", name: "a" }, { id: "2", name: "b" }, { id: "3", name: "c" }],
      indexOffset: 10,
      rowKey: (row) => row.id
    });
    const firstRow = host.querySelector('.mach-row[data-index="0"]');
    expect(firstRow?.textContent?.trim().startsWith("11")).toBe(true);
    api.destroy();
  });
});

describe("selectable rows", () => {
  it("disables checkbox and excludes from select-all", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { colId: "sel", headerName: "", width: 46, checkboxSelection: true, sortable: false, resizable: false, movable: false, selectable: (p) => (p.data?.score ?? 0) > 1 }
      ],
      rowData: [
        { id: "1", name: "a", score: 1 },
        { id: "2", name: "b", score: 2 }
      ],
      rowSelection: "multiple",
      rowKey: (row) => row.id
    });
    const checkboxes = host.querySelectorAll<HTMLInputElement>(".mach-row-checkbox");
    expect(checkboxes[0].disabled).toBe(true);
    expect(checkboxes[1].disabled).toBe(false);

    api.selection.selectAll(true);
    expect(api.selection.getRows().length).toBe(1);
    expect(api.selection.getRows()[0].id).toBe("2");
    api.destroy();
  });

  it("ignores rejected replacement targets and can clear a previously selected locked row", () => {
    const host = createHost();
    const rows: Row[] = [
      { id: "locked", name: "a", score: 0 },
      { id: "first", name: "b", score: 1 },
      { id: "second", name: "c", score: 1 }
    ];
    const api = createGrid(host, {
      columnDefs: [{ colId: "sel", width: 46, checkboxSelection: true, selectable: ({ data }) => (data?.score ?? 0) > 0 }],
      rowData: rows,
      rowSelection: "multiple",
      rowKey: "id"
    });
    api.selection.setById("first");
    api.selection.setById("locked");
    api.selection.setRows([rows[0]]);
    expect(api.selection.getIds()).toEqual(["first"]);
    expect(host.querySelector<HTMLInputElement>('.mach-row[data-id="locked"] .mach-row-checkbox')?.checked).toBe(false);

    api.selection.setRows([rows[0], rows[1], rows[2]]);
    expect(api.selection.getIds()).toEqual(["first", "second"]);
    api.rows.transact({ update: [{ ...rows[2], score: 0 }] });
    api.selection.setById("second", false);
    expect(api.selection.getIds()).toEqual(["first"]);
    api.selection.clear();
    expect(api.selection.getIds()).toEqual([]);
    api.destroy();
  });
});

describe("singleClickEdit", () => {
  it("starts editing on single click when enabled", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "name", headerName: "Name", editable: true },
        { field: "score", headerName: "Score" }
      ],
      rowData: [{ id: "1", name: "a", score: 5 }],
      singleClickEdit: true,
      rowKey: (row) => row.id
    });
    const cell = host.querySelector('.mach-cell[data-col-id="name"]') as HTMLElement;
    cell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(host.querySelector(".mach-editor-input")).toBeTruthy();
    api.destroy();
  });
});

describe("validate on edit", () => {
  it("blocks invalid value and keeps editor open", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        {
          field: "score",
          headerName: "Score",
          editable: true,
          validate: (value) => (typeof value === "number" && value >= 0 && value <= 100 ? true : "请输入 0-100")
        }
      ],
      rowData: [{ id: "1", name: "a", score: 5 }],
      rowKey: (row) => row.id
    });
    api.editing.startCell({ rowIndex: 0, colId: "score" });
    const input = host.querySelector(".mach-editor-input") as HTMLInputElement;
    input.value = "200";
    api.editing.stop();

    const editorEl = host.querySelector(".mach-editor-invalid");
    expect(editorEl).toBeTruthy();
    expect(api.rows.getById("1")?.data?.score).toBe(5);

    input.value = "50";
    host.querySelector(".mach-editor-invalid")?.dispatchEvent(new Event("input", { bubbles: true }));
    api.editing.stop();
    expect(api.rows.getById("1")?.data?.score).toBe(50);
    api.destroy();
  });

  it("awaits async validation and keeps invalid editors recoverable", async () => {
    const host = createHost();
    let resolveValidation: ((result: true | string) => void) | undefined;
    const api = createGrid<Row>(host, {
      columnDefs: [
        {
          field: "name",
          editable: true,
          validate: () => new Promise<true | string>((resolve) => {
            resolveValidation = resolve;
          })
        }
      ],
      rowData: [{ id: "1", name: "before" }],
      rowKey: (row) => row.id
    });

    api.editing.startCell({ rowIndex: 0, colId: "name" });
    const input = host.querySelector(".mach-editor-input") as HTMLInputElement;
    input.value = "after";
    const stopping = api.editing.stop();
    expect(input.getAttribute("aria-busy")).toBe("true");
    expect(input.inert).toBe(true);

    resolveValidation?.("Already exists");
    await expect(stopping).resolves.toBe(false);
    expect(api.rows.getById("1")?.data?.name).toBe("before");
    expect(host.querySelector(".mach-editor-invalid")).toBe(input);
    expect(input.inert).toBe(false);

    input.dispatchEvent(new Event("input", { bubbles: true }));
    const secondStop = api.editing.stop();
    resolveValidation?.(true);
    await expect(secondStop).resolves.toBe(true);
    expect(api.rows.getById("1")?.data?.name).toBe("after");
    expect(host.querySelector(".mach-editor-input")).toBeNull();
    api.destroy();
  });

  it("cancels an in-flight async validation without applying stale results", async () => {
    const host = createHost();
    let resolveValidation: ((result: true) => void) | undefined;
    const api = createGrid<Row>(host, {
      columnDefs: [{
        field: "name",
        editable: true,
        validate: () => new Promise<true>((resolve) => { resolveValidation = resolve; })
      }],
      rowData: [{ id: "1", name: "before" }],
      rowKey: (row) => row.id
    });

    api.editing.startCell({ rowIndex: 0, colId: "name" });
    (host.querySelector(".mach-editor-input") as HTMLInputElement).value = "stale";
    const validation = api.editing.stop();
    await expect(api.editing.stop({ cancel: true })).resolves.toBe(true);
    resolveValidation?.(true);
    await expect(validation).resolves.toBe(false);
    expect(api.rows.getById("1")?.data?.name).toBe("before");
    api.destroy();
  });
});

describe("row span", () => {
  it("autoRowSpan merges consecutive equal values", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "dept", headerName: "Dept", autoRowSpan: true },
        { field: "name", headerName: "Name" }
      ],
      rowData: [
        { id: "1", dept: "A", name: "a" },
        { id: "2", dept: "A", name: "b" },
        { id: "3", dept: "B", name: "c" }
      ],
      rowKey: (row) => row.id
    });

    const row0 = host.querySelector('.mach-row[data-index="0"]');
    const cells0 = row0?.querySelectorAll(".mach-cell");
    const deptCell0 = cells0?.[0] as HTMLElement;
    expect(deptCell0.style.height).toBe("72px");

    const row1 = host.querySelector('.mach-row[data-index="1"]');
    const deptCell1 = row1?.querySelectorAll(".mach-cell")[0] as HTMLElement;
    expect(deptCell1.style.display).toBe("none");
    api.destroy();
  });

  it("custom rowSpan callback overrides", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "name", headerName: "Name", rowSpan: (p) => (p.rowIndex === 0 ? 3 : 1) },
        { field: "score", headerName: "Score" }
      ],
      rowData: [
        { id: "1", name: "a", score: 1 },
        { id: "2", name: "b", score: 2 },
        { id: "3", name: "c", score: 3 }
      ],
      rowKey: (row) => row.id
    });
    const row0 = host.querySelector('.mach-row[data-index="0"]');
    const nameCell = row0?.querySelectorAll(".mach-cell")[0] as HTMLElement;
    expect(nameCell.style.height).toBe("108px");
    api.destroy();
  });
});

describe("summary footer", () => {
  it("reuses the column window and all-column results across pixel scrolling", () => {
    const host = createHost();
    const centerColumns: ColDef<Row>[] = Array.from({ length: 60 }, (_, index) => ({
      colId: `c${index}`, field: "score", headerName: "Q", width: 80
    }));
    const columnDefs: ColDef<Row>[] = [
      { colId: "left", field: "score", width: 88, pinned: "left" }, ...centerColumns,
      { colId: "right", field: "score", width: 88, pinned: "right" }
    ];
    const summaryMethod = vi.fn(({ colId, values }: { colId: string; values: unknown[] }) => `${colId}: ${values[0]}`);
    const grid = new GridCore<Row>(host, {
      rowKey: "id", pagination: false, rowNumber: false, columnLayout: "normal", showSummary: true,
      columnDefs, rowData: [{ id: "one", name: "a", score: 3 }], summaryMethod
    });
    try {
      const viewport = grid.skeleton.bodyViewports.center;
      Object.defineProperties(viewport, { clientWidth: { value: 640 }, clientHeight: { value: 300 } });
      summaryMethod.mockClear();
      grid.api.view.refreshLayout();
      expect(summaryMethod.mock.calls.map(([params]) => params.colId)).toEqual(columnDefs.map(column => column.colId));
      summaryMethod.mockClear();

      viewport.scrollLeft = 1610;
      grid.bodyRenderer.syncScroll();
      const center = host.querySelector(".mach-footer-row--center")!;
      const cells = center.querySelectorAll<HTMLElement>(".mach-footer-cell");
      expect(cells).toHaveLength(13);
      expect(cells[0].textContent).toBe("c18: 3");
      expect(cells[0].style.left).toBe("1440px");
      expect(cells[0].getAttribute("aria-colindex")).toBe("20");
      expect(host.querySelector<HTMLElement>(".mach-footer-row--right")?.style.width).toBe("88px");

      viewport.scrollLeft = 1612;
      grid.bodyRenderer.syncScroll();
      expect((center.firstElementChild as HTMLElement).style.transform).toBe("translateX(-1612px)");
      expect(center.querySelector(".mach-footer-cell")).toBe(cells[0]);
      expect(summaryMethod).not.toHaveBeenCalled();

      grid.api.rows.setData([{ id: "two", name: "b", score: 7 }]);
      expect(center.textContent).toContain("c18: 7");
      expect(summaryMethod).toHaveBeenCalledTimes(columnDefs.length);

      grid.api.updateOptions({ showSummary: false });
      expect((center.parentElement as HTMLElement).style.display).toBe("none");
      viewport.scrollLeft = 2410;
      grid.bodyRenderer.syncScroll();
      grid.api.updateOptions({ showSummary: true });
      expect((center.firstElementChild as HTMLElement).style.transform).toBe("translateX(-2410px)");
      expect(center.querySelector(".mach-footer-cell")?.textContent).toBe("c28: 7");
    } finally {
      grid.destroy();
      host.remove();
    }
  });

  it.each(["narrower schema", "same column count", "destroy"] as const)("retains summary ownership across %s inside its callback", async action => {
    const host = createHost();
    let change = false;
    const calculated: string[] = [];
    const next: ColDef<Row>[] = action === "narrower schema" ? [{ field: "dept" }] : [{ field: "dept" }, { field: "id" }];
    const api = createGrid<Row>(host, {
      rowKey: "id", rowNumber: false, pagination: false, showSummary: true,
      columnDefs: [{ field: "name" }, { field: "score" }], rowData: [{ id: "1", name: "n", dept: "d", score: 3 }],
      summaryMethod: ({ colId }) => {
        calculated.push(colId);
        if (change) {
          change = false;
          if (action === "destroy") api.destroy();
          else api.columns.setDefinitions(next);
        }
        return `summary:${colId}`;
      }
    });
    try {
      await api.whenReady();
      calculated.length = 0;
      change = true;
      api.view.refreshLayout();
      const fields = action === "destroy" ? [] : next.map(column => column.field!);
      expect(calculated).toEqual(["name", ...fields]);
      expect(Array.from(host.querySelectorAll(".mach-footer-cell"), cell => cell.textContent)).toEqual(fields.map(field => `summary:${field}`));
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("renders summary values per column", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "name", headerName: "Name" },
        { field: "score", headerName: "Score" }
      ],
      rowData: [
        { id: "1", name: "a", score: 10 },
        { id: "2", name: "b", score: 20 }
      ],
      showSummary: true,
      summaryMethod: ({ colId, values }) => {
        if (colId === "score") return `合计 ${values.reduce((a, v) => a + Number(v ?? 0), 0)}`;
        return "";
      },
      rowKey: (row) => row.id
    });
    const footer = host.querySelector(".mach-footer") as HTMLElement;
    expect(footer.style.display).toBe("");
    expect(footer.textContent).toContain("合计 30");

    api.filtering.setQuickText("a");
    expect(footer.textContent).toContain("合计 10");
    api.destroy();
  });
});

describe("manual sorting / filtering (server mode)", () => {
  it("keeps client order when manual flags are set", () => {
    const host = createHost();
    const sortListener = vi.fn();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "name", headerName: "Name" },
        { field: "score", headerName: "Score" }
      ],
      rowData: [
        { id: "1", name: "c", score: 3 },
        { id: "2", name: "a", score: 1 },
        { id: "3", name: "b", score: 2 }
      ],
      manualSorting: true,
      manualFiltering: true,
      rowKey: (row) => row.id
    });
    api.on("sortChanged", sortListener);

    api.sorting.setModel([{ colId: "score", direction: "asc" }]);
    expect(sortListener).toHaveBeenCalled();
    expect(api.sorting.getModel()).toEqual([{ colId: "score", direction: "asc" }]);
    expect(api.rows.getAt(0)?.data?.name).toBe("c");

    api.filtering.setModel({ score: { type: "number", conditions: [{ match: "equals", value: 1 }] } });
    expect(api.rows.getCount()).toBe(3);

    api.destroy();
  });
});

describe("row drag", () => {
  it("reorders rows via api and emits event", () => {
    const host = createHost();
    const dragListener = vi.fn();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { colId: "drag", headerName: "", rowDrag: true, width: 40, sortable: false, resizable: false, movable: false },
        { field: "name", headerName: "Name" }
      ],
      rowData: [
        { id: "1", name: "a" },
        { id: "2", name: "b" },
        { id: "3", name: "c" }
      ],
      rowKey: (row) => row.id
    });
    api.on("rowDragEnd", dragListener);

    expect(host.querySelector(".mach-row-drag-handle")).toBeTruthy();
    expect(api.rows.reorder(0, 2)).toBe(true);
    expect(api.rows.getAt(0)?.data?.name).toBe("b");
    expect(api.rows.getAt(1)?.data?.name).toBe("c");
    expect(api.rows.getAt(2)?.data?.name).toBe("a");
    api.destroy();
  });

  it("always removes the drag indicator and global drag state on pointer up", () => {
    const host = createHost();
    const api = createGrid<Row>(host, {
      columnDefs: [
        { colId: "drag", rowDrag: true, width: 40 },
        { field: "name" }
      ],
      rowData: [
        { id: "1", name: "a" },
        { id: "2", name: "b" }
      ],
      rowKey: (row) => row.id,
      pagination: false
    });
    const handle = host.querySelector(".mach-row-drag-handle")!;
    handle.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientY: 1 }));
    expect(host.querySelector(".mach-row-drop-indicator")).toBeTruthy();
    window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientY: 80 }));
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientY: 80 }));
    expect(host.querySelector(".mach-row-drop-indicator")).toBeNull();
    expect(host.querySelector(".mach-root")?.classList.contains("mach-root--row-dragging")).toBe(false);
    api.destroy();
  });
});

describe("tree data", () => {
  const treeRows: Row[] = [
    {
      id: "r1",
      name: "华东",
      score: 0,
      children: [
        { id: "c1", name: "上海", score: 10 },
        { id: "c2", name: "杭州", score: 20 }
      ]
    },
    {
      id: "r2",
      name: "华南",
      score: 0,
      children: [{ id: "c3", name: "深圳", score: 30 }]
    }
  ];

  function treeDefs(): ColDef<Row>[] {
    return [
      { colId: "sel", headerName: "", width: 46, checkboxSelection: true, sortable: false, resizable: false, movable: false },
      { field: "name", headerName: "名称" },
      { field: "score", headerName: "分数", type: "rightAligned" }
    ];
  }

  it("renders only roots when collapsed and children when expanded", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: treeDefs(),
      rowData: treeRows,
      treeData: true,
      rowKey: (row) => row.id
    });
    expect(api.rows.getCount()).toBe(2);

    api.hierarchy.setRowExpanded("r1", true);
    expect(api.rows.getCount()).toBe(4);
    expect(api.rows.getAt(1)?.data?.name).toBe("上海");

    api.hierarchy.setRowExpanded("r1", false);
    expect(api.rows.getCount()).toBe(2);

    api.hierarchy.setAllDetailsExpanded(true);
    expect(api.rows.getCount()).toBe(5);
    api.destroy();
  });

  it("keeps a tree toggle mounted during a real click when range selection is enabled", () => {
    const host = createHost();
    const api = createGrid<Row>(host, {
      columnDefs: treeDefs(),
      rowData: treeRows,
      treeData: true,
      enableRangeSelection: true,
      pagination: false,
      rowKey: "id"
    });
    const toggle = host.querySelector<HTMLElement>(".mach-detail-toggle")!;

    toggle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    // Browsers retarget click to the cell if mousedown replaces this element.
    expect(toggle.isConnected).toBe(true);
    expect(api.selection.getRange()).toBeNull();
    toggle.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    toggle.click();
    expect(api.rows.getCount()).toBe(4);

    host.querySelector<HTMLElement>(".mach-detail-toggle")!.click();
    expect(api.rows.getCount()).toBe(2);
    api.destroy();
  });

  it("cascades selection to children with tri-state parents", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: treeDefs(),
      rowData: treeRows,
      treeData: true,
      rowSelection: "multiple",
      rowKey: (row) => row.id
    });
    api.hierarchy.setAllDetailsExpanded(true);

    api.selection.setById("c1", true, false);
    const findRowById = (id: string) =>
      Array.from(host.querySelectorAll<HTMLElement>(".mach-row")).find((r) => r.dataset.id === id);
    const r1Checkbox = findRowById("r1")?.querySelector<HTMLInputElement>(".mach-row-checkbox");
    expect(r1Checkbox?.checked).toBe(false);
    expect(r1Checkbox?.indeterminate).toBe(true);

    api.selection.setById("c2", true, false);
    const r1Checkbox2 = findRowById("r1")?.querySelector<HTMLInputElement>(".mach-row-checkbox");
    expect(r1Checkbox2?.checked).toBe(true);
    expect(r1Checkbox2?.indeterminate).toBe(false);
    expect(api.selection.getRows().length).toBe(3);
    api.destroy();
  });

  it("keeps disabled tree rows unchecked during cascade and tri-state derivation", () => {
    const host = createHost();
    const columnDefs = treeDefs();
    const locked = new Set(["c1", "r2", "c4"]);
    columnDefs[0] = { ...columnDefs[0], selectable: ({ node }) => !locked.has(node.id) };
    const api = createGrid(host, {
      columnDefs,
      rowData: [...treeRows, { id: "r3", name: "华北", children: [{ id: "c4", name: "天津" }] }],
      treeData: true,
      rowSelection: "multiple",
      rowKey: "id",
      defaultExpandAll: true
    });
    const checkbox = (id: string) =>
      host.querySelector<HTMLInputElement>(`.mach-row[data-id="${id}"] .mach-row-checkbox`)!;
    api.selection.setById("r1");
    expect(api.selection.getIds()).toEqual(["r1", "c2"]);
    expect(checkbox("r1").checked).toBe(true);
    expect(checkbox("r1").indeterminate).toBe(false);
    expect(checkbox("c1").disabled).toBe(true);
    expect(checkbox("c1").checked).toBe(false);

    api.selection.setById("c3", true, false);
    expect(api.selection.getIds()).toEqual(["r1", "c2", "c3"]);
    expect(checkbox("r2").disabled).toBe(true);
    expect(checkbox("r2").checked).toBe(false);
    api.selection.setById("r1", false, false);
    expect(api.selection.getIds()).toEqual(["c3"]);
    api.selection.setById("r3");
    expect(api.selection.getIds()).toEqual(["r3"]);
    expect(checkbox("c4").disabled).toBe(true);
    expect(checkbox("c4").checked).toBe(false);
    api.destroy();
  });

  it("filters keep ancestors of matching rows", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: treeDefs(),
      rowData: treeRows,
      treeData: true,
      rowKey: (row) => row.id
    });
    api.filtering.setQuickText("深圳");
    expect(api.rows.getCount()).toBe(1);
    expect(api.rows.getAt(0)?.data?.name).toBe("华南");

    api.hierarchy.setRowExpanded("r2", true);
    expect(api.rows.getCount()).toBe(2);
    expect(api.rows.getAt(1)?.data?.name).toBe("深圳");
    api.destroy();
  });

  it("removes a subtree recursively (grandchildren included)", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "名称" }],
      rowData: [
        {
          id: "p1",
          name: "父1",
          children: [
            {
              id: "c1",
              name: "子1",
              children: [{ id: "g1", name: "孙1" }, { id: "g2", name: "孙2" }]
            }
          ]
        },
        { id: "p2", name: "父2" }
      ],
      treeData: true,
      defaultExpandAll: true,
      rowKey: (row) => row.id
    });
    expect(api.rows.getCount()).toBe(5);

    const p1 = api.rows.getById("p1");
    api.rows.transact({ remove: [p1!.data!] });

    expect(api.rows.getCount()).toBe(1);
    expect(api.rows.getById("c1")).toBeUndefined();
    expect(api.rows.getById("g1")).toBeUndefined();
    expect(api.rows.getById("g2")).toBeUndefined();
    expect(api.rows.getById("p2")).toBeTruthy();
    api.destroy();
  });

  it("adds nested tree transactions with correct depth and rejects duplicate child ids", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "名称" }],
      rowData: [],
      treeData: true,
      rowKey: (row) => row.id
    });

    api.rows.transact({
      add: [
        {
          id: "parent",
          name: "父",
          children: [{ id: "child", name: "子", children: [{ id: "grandchild", name: "孙" }] }]
        }
      ]
    });
    api.hierarchy.setRowExpanded("parent", true);
    api.hierarchy.setRowExpanded("child", true);

    expect(api.rows.getCount()).toBe(3);
    expect(api.rows.getAt(2)?.id).toBe("grandchild");
    const grandchildIndent = host.querySelector<HTMLElement>(
      '.mach-row[data-index="2"] .mach-tree-indent'
    );
    expect(grandchildIndent?.style.width).toBe("32px");

    api.rows.transact({
      add: [{ id: "duplicate", name: "父", children: [{ id: "duplicate", name: "重复子" }] }]
    });
    expect(api.rows.getById("duplicate")?.data?.name).toBe("父");
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("transaction.add"),
      expect.any(Error)
    );

    error.mockRestore();
    api.destroy();
  });

  it("sorts siblings without flattening tree", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: treeDefs(),
      rowData: [
        { id: "r1", name: "B", score: 0, children: [{ id: "c1", name: "y", score: 0 }, { id: "c2", name: "x", score: 0 }] },
        { id: "r2", name: "A", score: 0 }
      ],
      treeData: true,
      rowKey: (row) => row.id
    });
    api.sorting.setModel([{ colId: "name", direction: "asc" }]);
    expect(api.rows.getAt(0)?.data?.name).toBe("A");

    api.hierarchy.setRowExpanded("r1", true);
    expect(api.rows.getAt(1)?.data?.name).toBe("B");
    expect(api.rows.getAt(2)?.data?.name).toBe("x");
    expect(api.rows.getAt(3)?.data?.name).toBe("y");
    api.destroy();
  });

  it("loads lazy children once, deduplicates requests and exposes loading state", async () => {
    const host = createHost();
    let resolveRequest!: (rows: readonly Row[]) => void;
    const loadTreeChildren = vi.fn(() => new Promise<readonly Row[]>((resolve) => { resolveRequest = resolve; }));
    const loaded = vi.fn();
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name" }],
      rowData: [{ id: "parent", name: "Parent", hasChildren: true }],
      treeData: true,
      rowKey: (row) => row.id,
      isTreeRowExpandable: ({ data }) => data.hasChildren === true,
      loadTreeChildren,
      onTreeChildrenLoaded: loaded
    });

    expect(api.hierarchy.setRowExpanded("parent", true)).toBe(true);
    expect(api.hierarchy.isTreeRowLoading("parent")).toBe(true);
    const duplicate = api.hierarchy.loadTreeChildren("parent");
    await Promise.resolve();
    expect(loadTreeChildren).toHaveBeenCalledTimes(1);
    resolveRequest([{ id: "child", name: "Child" }]);
    await duplicate;

    expect(api.hierarchy.isTreeRowLoading("parent")).toBe(false);
    expect(api.rows.getCount()).toBe(2);
    expect(api.rows.getById("child")?.data?.name).toBe("Child");
    expect(loaded).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      rowNode: expect.objectContaining({ treeChildrenLoaded: true, treeLoading: false })
    }));
    await api.hierarchy.loadTreeChildren("parent");
    expect(loadTreeChildren).toHaveBeenCalledTimes(1);
    api.destroy();
  });

  it("extends a checked lazy parent to its selectable children before publishing selection", async () => {
    const observed: string[][] = [];
    const api = createGrid<Row>(createHost(), {
      columnDefs: [{ checkboxSelection: true, colId: "sel", selectable: ({ data, rowIndex }) => data?.id !== "blocked" && rowIndex >= 0 }],
      rowData: [{ id: "p", name: "Parent", hasChildren: true }, { id: "other", name: "Other" }],
      treeData: true,
      rowSelection: "multiple",
      rowKey: "id",
      isTreeRowExpandable: ({ data }) => data.hasChildren === true,
      loadTreeChildren: async () => [{ id: "eligible", name: "Child" }, { id: "blocked", name: "Blocked" }],
      onSelectionChanged: (event) => {
        const child = event.api.rows.getById("eligible");
        expect(child ? [child.rowIndex, child.selected] : null).toEqual(child ? [1, true] : null);
        observed.push(event.selectedNodes.map(({ id }) => id));
      }
    });

    api.selection.setById("p");
    api.selection.setById("other", true, false);
    api.hierarchy.setRowExpanded("p", true);
    await api.hierarchy.loadTreeChildren("p");
    expect(api.selection.getIds().sort()).toEqual(["eligible", "other", "p"]);
    expect(observed).toEqual([["p"], ["p", "other"], ["p", "eligible", "other"]]);
    api.destroy();
  });

  it.each([true, false])("honors current parent selection and cascade setting (%s) on lazy completion", async (cascade) => {
    let resolveChildren!: (children: Row[]) => void;
    const host = createHost();
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name" }],
      rowData: [{ id: "p", name: "Parent", hasChildren: true }],
      treeData: true,
      rowSelection: "multiple",
      autoCheckedChildren: cascade,
      rowKey: "id",
      loadTreeChildren: () => new Promise((resolve) => { resolveChildren = resolve; })
    });
    api.selection.setById("p");
    const request = api.hierarchy.loadTreeChildren("p");
    await Promise.resolve();
    if (cascade) api.selection.setById("p", false);
    resolveChildren([{ id: "child", name: "Child" }]);
    await request;
    expect(api.selection.getIds()).toEqual(cascade ? [] : ["p"]);
    api.destroy();
  });

  it("ignores a superseded lazy response and keeps loaded child selection by stable ID", async () => {
    let settleStale!: (children: Row[]) => void;
    const loadTreeChildren = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { settleStale = resolve; }))
      .mockResolvedValueOnce([{ id: "child", name: "Child" }])
      .mockResolvedValueOnce([{ id: "child", name: "Updated" }, { id: "new", name: "New" }]);
    const api = createGrid<Row>(createHost(), {
      columnDefs: [{ field: "name" }],
      rowData: [{ id: "p", name: "Parent", hasChildren: true }],
      treeData: true,
      rowSelection: "multiple",
      rowKey: "id",
      loadTreeChildren
    });
    api.selection.setById("p");
    const stale = api.hierarchy.loadTreeChildren("p");
    await Promise.resolve();
    await api.hierarchy.loadTreeChildren("p", { force: true });
    settleStale([{ id: "stale", name: "Stale" }]);
    await expect(stale).resolves.toEqual([]);
    expect(api.selection.getIds()).toEqual(["p", "child"]);
    await api.hierarchy.loadTreeChildren("p", { force: true });
    expect(api.selection.getRows().map(({ name }) => name)).toEqual(["Updated"]);
    api.destroy();
  });

  it("surfaces lazy tree failures and supports an atomic retry", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const host = createHost();
    const failure = new Error("offline");
    const loadTreeChildren = vi.fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce([{ id: "child", name: "Recovered" }]);
    const failed = vi.fn();
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name" }],
      rowData: [{ id: "parent", name: "Parent", hasChildren: true }],
      treeData: true,
      rowKey: (row) => row.id,
      isTreeRowExpandable: ({ data }) => data.hasChildren === true,
      loadTreeChildren,
      onTreeChildrenLoadFailed: failed
    });

    await expect(api.hierarchy.loadTreeChildren("parent")).rejects.toBe(failure);
    expect(api.rows.getById("parent")?.treeLoadError).toBe(failure);
    expect(failed).toHaveBeenCalledTimes(1);
    await api.hierarchy.loadTreeChildren("parent", { force: true });
    expect(api.rows.getById("parent")?.treeLoadError).toBeUndefined();
    expect(api.rows.getById("child")?.data?.name).toBe("Recovered");
    api.destroy();
    consoleError.mockRestore();
  });

  it("keeps the previous lazy subtree when replacement IDs are invalid", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const host = createHost();
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name" }],
      rowData: [
        { id: "parent", name: "Parent", children: [{ id: "old", name: "Old child" }] },
        { id: "reserved", name: "Reserved root" }
      ],
      treeData: true,
      rowKey: (row) => row.id,
      isTreeRowExpandable: ({ data }) => data.id === "parent",
      loadTreeChildren: async () => [{ id: "reserved", name: "Duplicate" }]
    });

    await expect(api.hierarchy.loadTreeChildren("parent", { force: true })).rejects.toThrow("Duplicate row id: reserved");
    expect(api.rows.getById("old")?.data?.name).toBe("Old child");
    expect(api.rows.getById("reserved")?.data?.name).toBe("Reserved root");
    api.destroy();
    consoleError.mockRestore();
  });

  it("treats an explicit empty children array as an already loaded leaf", async () => {
    const loadTreeChildren = vi.fn(async () => [{ id: "unexpected", name: "Unexpected" }]);
    const api = createGrid<Row>(createHost(), {
      columnDefs: [{ field: "name" }],
      rowData: [{ id: "leaf", name: "Leaf", hasChildren: true, children: [] }],
      treeData: true,
      rowKey: (row) => row.id,
      isTreeRowExpandable: ({ data }) => data.hasChildren === true,
      loadTreeChildren
    });

    expect(api.hierarchy.setRowExpanded("leaf", true)).toBe(false);
    await expect(api.hierarchy.loadTreeChildren("leaf")).resolves.toEqual([]);
    expect(loadTreeChildren).not.toHaveBeenCalled();
    api.destroy();
  });

  it("rejects cyclic lazy children before mutating a generated-id tree", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const child: { name: string; children?: unknown[] } = { name: "Cycle" };
    child.children = [child];
    const api = createGrid<{ name: string; hasChildren?: boolean; children?: unknown[] }>(createHost(), {
      columnDefs: [{ field: "name" }],
      rowData: [{ name: "Parent", hasChildren: true }],
      treeData: true,
      isTreeRowExpandable: ({ data }) => data.hasChildren === true,
      loadTreeChildren: async () => [child]
    });
    const parentId = api.rows.getAt(0)!.id;

    await expect(api.hierarchy.loadTreeChildren(parentId)).rejects.toThrow("cyclic object graph");
    expect(api.rows.getCount()).toBe(1);
    api.destroy();
    consoleError.mockRestore();
  });
});

describe("locale", () => {
  it("localizes filter panel and column menu", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "Name", filter: "text" }],
      rowData: [{ id: "1", name: "a" }],
      columnMenu: true,
      locale: LOCALE_EN,
      rowKey: (row) => row.id
    });
    const filterBtn = host.querySelector<HTMLButtonElement>(".mach-filter-btn")!;
    const menuBtn = host.querySelector<HTMLButtonElement>(".mach-menu-btn")!;
    expect(filterBtn.title).toBe("Name · Filter");
    expect(menuBtn.title).toBe("Name · Column Settings");
    expect(filterBtn.getAttribute("aria-haspopup")).toBe("dialog");
    expect(menuBtn.getAttribute("aria-haspopup")).toBe("dialog");
    filterBtn.click();
    const panel = document.querySelector(".mach-filter-panel") as HTMLElement;
    expect(panel).toBeTruthy();
    const options = Array.from(panel.querySelectorAll("option")).map((o) => o.textContent);
    expect(options).toContain("Contains");
    const nativeSelect = panel.querySelector<HTMLSelectElement>(".mach-filter-select")!;
    const trigger = panel.querySelector<HTMLButtonElement>(".mach-filter-select-trigger")!;
    expect(nativeSelect.hidden).toBe(true);
    expect(trigger.getAttribute("role")).toBe("combobox");
    expect(trigger.textContent).toContain("Contains");
    trigger.click();
    const listbox = document.querySelector<HTMLElement>(".mach-filter-listbox")!;
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(listbox.classList.contains("mach-select-listbox--open")).toBe(true);
    const notEquals = [...listbox.querySelectorAll<HTMLButtonElement>("[role=option]")]
      .find((option) => option.textContent === "Not Equals")!;
    notEquals.click();
    expect(nativeSelect.value).toBe("notEquals");
    expect(trigger.textContent).toContain("Not Equals");
    trigger.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(document.body.contains(panel)).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(panel.querySelector(".mach-filter-btn-apply")?.textContent).toBe("Apply");
    api.destroy();
  });

  it("preserves set-filter selections that are hidden by search", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "Name", filter: "set" }],
      rowData: [
        { id: "1", name: "alpha" },
        { id: "2", name: "beta" },
        { id: "3", name: "gamma" }
      ],
      locale: LOCALE_EN,
      rowKey: (row) => row.id
    });
    const filterBtn = host.querySelector<HTMLButtonElement>(".mach-filter-btn")!;
    filterBtn.click();
    const panel = document.querySelector<HTMLElement>(".mach-filter-panel")!;
    const beta = [...panel.querySelectorAll<HTMLLabelElement>(".mach-filter-set-item")]
      .find((label) => label.textContent === "beta")!;
    const betaCheckbox = beta.querySelector<HTMLInputElement>("input")!;
    betaCheckbox.checked = false;
    betaCheckbox.dispatchEvent(new Event("change"));

    const search = panel.querySelector<HTMLInputElement>(".mach-filter-input--search")!;
    search.value = "alpha";
    search.dispatchEvent(new Event("input"));
    panel.querySelector<HTMLButtonElement>(".mach-filter-btn-apply")!.click();

    expect(api.filtering.getModel()).toEqual({ name: { type: "set", values: ["alpha", "gamma"] } });
    expect(api.rows.getCount()).toBe(2);
    expect(filterBtn.title).toBe("Name · Filter active");
    expect(filterBtn.getAttribute("aria-label")).toBe(filterBtn.title);
    api.filtering.setModel(null);
    expect(filterBtn.title).toBe("Name · Filter");
    api.destroy();
  });

  it("keeps a filter open when its own dropdown covers the filter trigger", async () => {
    vi.useFakeTimers();
    const host = createHost();
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name", filter: "text" }], rowData: [{ id: "1", name: "a" }]
    });
    const originalHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    try {
      const anchor = host.querySelector<HTMLButtonElement>(".mach-filter-btn")!;
      anchor.click();
      const panel = document.querySelector<HTMLElement>(".mach-filter-panel")!;
      const trigger = panel.querySelector<HTMLButtonElement>(".mach-filter-select-trigger")!;
      vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 10, width: 20 }));
      vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 100, width: 20 }));
      trigger.click();
      const option = document.querySelector<HTMLButtonElement>(".mach-filter-listbox [role=option]")!;
      let headerHit: Element = option;
      const hitTest = vi.fn((x: number) => x === 20 ? headerHit : trigger);
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hitTest });

      anchor.parentElement!.dispatchEvent(new Event("transitionend", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(32);
      expect(hitTest).toHaveBeenCalledWith(20, 0);
      expect(panel.isConnected).toBe(true);
      expect(option.isConnected).toBe(true);

      headerHit = host;
      window.dispatchEvent(new Event("resize"));
      await vi.advanceTimersByTimeAsync(32);
      expect(panel.isConnected).toBe(false);
      expect(option.isConnected).toBe(false);
    } finally {
      api.destroy();
      host.remove();
      if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
      else Reflect.deleteProperty(document, "elementFromPoint");
      vi.useRealTimers();
    }
  });

  it.each([
    { source: "inferred", values: undefined },
    { source: "configured", values: [1, "1", null, "1", null, 1] }
  ])("keeps $source set-filter options distinct and removes duplicates", ({ values }) => {
    interface MixedRow { id: string; value: string | number | null }
    const host = createHost();
    const api = createGrid<MixedRow>(host, {
      columnDefs: [{ field: "value", filter: "set", filterParams: { values } }],
      rowData: [
        { id: "number", value: 1 },
        { id: "string", value: "1" },
        { id: "null", value: null }
      ],
      rowKey: "id"
    });
    host.querySelector<HTMLButtonElement>(".mach-filter-btn")!.click();
    const panel = document.querySelector<HTMLElement>(".mach-filter-panel")!;
    const checkboxes = panel.querySelectorAll<HTMLInputElement>(".mach-filter-set-item input");
    expect(checkboxes).toHaveLength(3);
    checkboxes[1].checked = false;
    checkboxes[1].dispatchEvent(new Event("change"));
    panel.querySelector<HTMLButtonElement>(".mach-filter-btn-apply")!.click();

    expect(api.filtering.getModel()).toEqual({ value: { type: "set", values: [1, null] } });
    expect(api.rows.getCount()).toBe(2);
    api.destroy();
  });
});

describe("column workbench", () => {
  it("reads the column model once per list build and moves a search result within its visible siblings", () => {
    const host = createHost();
    const grid = new GridCore<Row>(host, {
      rowNumber: false,
      columnDefs: [
        ...Array.from({ length: 40 }, (_, i) => ({ colId: `root-${i}`, field: "name" })),
        { groupId: "metrics", children: [
          { colId: "earlier", field: "score" }, { colId: "hidden", field: "id", hide: true }, { colId: "target", field: "dept" }
        ] },
        { colId: "fixed", field: "id", pinned: "right" }
      ]
    });
    try {
      const reads = vi.spyOn(grid.columnModel, "getColumns");
      grid.api.columns.openWorkbench();
      expect(reads).toHaveBeenCalledTimes(1);
      const panel = document.querySelector<HTMLElement>(".mach-column-workbench")!;
      const search = panel.querySelector<HTMLInputElement>('input[type="search"]')!;
      search.value = "target";
      reads.mockClear();
      search.dispatchEvent(new Event("input"));
      expect(reads).toHaveBeenCalledTimes(1);
      const moves = () => [...panel.querySelectorAll<HTMLButtonElement>(".mach-column-workbench-move")];
      expect(moves().map(button => button.disabled)).toEqual([false, true]);
      moves()[0]!.click();
      expect(moves().map(button => button.disabled)).toEqual([true, false]);
      expect(grid.columnModel.getColumns().slice(-4).map(column => column.id))
        .toEqual(["target", "hidden", "earlier", "fixed"]);
    } finally {
      grid.destroy();
      host.remove();
    }
  });

  it("searches, pins, reorders and closes through the public API", () => {
    const host = createHost();
    const api = createGrid<Row>(host, {
      columnDefs: [
        { field: "name", headerName: "Name" },
        { field: "score", headerName: "Score" },
        { field: "dept", headerName: "Department" }
      ],
      rowData: [{ id: "1", name: "A", score: 1, dept: "R&D" }]
    });
    expect(api.columns.getWorkbenchItems().map((item) => item.label)).toEqual(["Name", "Score", "Department"]);

    api.columns.openWorkbench();
    const panel = document.querySelector<HTMLElement>('.mach-column-panel[role="dialog"]')!;
    const search = panel.querySelector<HTMLInputElement>(".mach-column-workbench-search")!;
    search.value = "score";
    search.dispatchEvent(new Event("input"));
    expect(panel.querySelectorAll(".mach-column-workbench-item")).toHaveLength(1);

    const pin = panel.querySelector<HTMLSelectElement>(".mach-column-workbench-pin")!;
    const pinTrigger = panel.querySelector<HTMLButtonElement>(".mach-column-workbench-pin-control .mach-select-trigger")!;
    expect(pin.hidden).toBe(true);
    expect(pinTrigger.textContent).toContain("取消固定");
    pinTrigger.click();
    expect(document.querySelector(".mach-select-listbox--open")).toBeTruthy();
    pinTrigger.click();
    pin.value = "right";
    pin.dispatchEvent(new Event("change"));
    expect(api.columns.getWorkbenchItems().find((item) => item.colId === "score")?.pinned).toBe("right");
    api.columns.closeWorkbench();
    expect(document.querySelector(".mach-column-panel")).toBeNull();
    expect(document.querySelector(".mach-select-listbox--open")).toBeNull();
    api.destroy();
  });
});
