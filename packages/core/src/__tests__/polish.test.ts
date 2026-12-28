// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { createGrid, selectionColumn, indexColumn, actionsColumn } from "../index";
import type { GridApi, ColDef } from "../index";

interface Row {
  id: string;
  name: string;
  status: string;
  remark?: string;
}

const rows: Row[] = [
  { id: "1", name: "a", status: "运行中", remark: "" },
  { id: "2", name: "b", status: "故障", remark: "" },
  { id: "3", name: "c", status: "待机", remark: "" }
];

function createHost(): HTMLElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(host, "clientHeight", { value: 400, configurable: true });
  document.body.appendChild(host);
  return host;
}

function cellAt(host: HTMLElement, row: number, colId: string): HTMLElement {
  const cells = host.querySelectorAll(`.mach-row[data-index="${row}"] .mach-cell[data-col-id="${colId}"]`);
  if (cells.length === 0) throw new Error(`cell ${row}/${colId} missing`);
  return cells[0] as HTMLElement;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("rich tooltip", () => {
  it("shows custom tooltip after delay and hides on leave", () => {
    vi.useFakeTimers();
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "Name" }],
      rowData: rows,
      rowKey: (row) => row.id,
      tooltipComponent: (p) => `提示: ${p.formatted} (行${p.rowIndex + 1})`
    });

    cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    expect(document.querySelector(".mach-tooltip")).toBeNull();

    vi.advanceTimersByTime(600);
    const tip = document.querySelector(".mach-tooltip") as HTMLElement;
    expect(tip).toBeTruthy();
    expect(tip.textContent).toBe("提示: a (行1)");

    host.querySelector(".mach-body")!.dispatchEvent(new MouseEvent("mouseleave"));
    expect(document.querySelector(".mach-tooltip")).toBeNull();
    api.destroy();
  });

  it("gives rich body tooltips sole ownership and restores native titles when disabled", () => {
    vi.useFakeTimers();
    const host = createHost();
    const nativeTitle = vi.fn(({ value }: { value: unknown }) => `原生 ${value}`);
    const readValue = vi.fn(({ data }: { data: Row | null }) => data?.name ?? "");
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name", valueGetter: readValue, tooltipValueGetter: nativeTitle }],
      rowData: rows,
      pinnedTopRowData: [rows[1]],
      tooltipShowDelay: 0,
      tooltipComponent: ({ formatted }) => `提示 ${formatted}`
    });

    try {
      const cell = () => cellAt(host, 0, "name");
      expect(cell().hasAttribute("title")).toBe(false);
      expect(host.querySelector(".mach-pinned-row [data-col-id=name]")?.getAttribute("title")).toBe("原生 b");
      nativeTitle.mockClear();
      readValue.mockClear();
      cell().dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      vi.advanceTimersByTime(1);
      expect(document.querySelector(".mach-tooltip")?.textContent).toBe("提示 a");
      expect(nativeTitle).not.toHaveBeenCalled();
      expect(readValue).toHaveBeenCalledTimes(1);

      api.updateOptions({ tooltipComponent: undefined });
      expect(document.querySelector(".mach-tooltip")).toBeNull();
      expect(cell().title).toBe("原生 a");

      api.updateOptions({ tooltipComponent: () => "新提示" });
      expect(cell().hasAttribute("title")).toBe(false);
      cell().dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      vi.advanceTimersByTime(1);
      expect(document.querySelector(".mach-tooltip")?.textContent).toBe("新提示");
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("only reads the hovered cell after its delay and cannot reopen a destroyed grid's tooltip", () => {
    vi.useFakeTimers();
    const host = createHost();
    const read = vi.fn(({ data }: { data: Row | null }) => data?.name ?? "");
    const render = vi.fn(({ api }: { api: GridApi<Row> }) => {
      api.destroy();
      return "已关闭";
    });
    const api = createGrid<Row>(host, {
      columnDefs: [{ field: "name", valueGetter: read }], rowData: rows,
      tooltipComponent: render, tooltipShowDelay: 100
    });
    try {
      read.mockClear();
      cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      cellAt(host, 1, "name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      expect(read).not.toHaveBeenCalled();
      vi.advanceTimersByTime(101);
      expect(read).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledTimes(1);
      expect(document.querySelector(".mach-tooltip")).toBeNull();
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("respects tooltipShowDelay and suppresses native title", () => {
    vi.useFakeTimers();
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "Name" }],
      rowData: rows,
      rowKey: (row) => row.id,
      tooltipShowDelay: 100,
      tooltipComponent: () => "T"
    });
    expect(cellAt(host, 0, "name").getAttribute("title")).toBeNull();

    cellAt(host, 1, "name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    vi.advanceTimersByTime(100);
    expect(document.querySelector(".mach-tooltip")).toBeTruthy();
    api.destroy();
  });
});

describe("header descriptions", () => {
  it("resolves field, column ID and static descriptions and treats lookup values as plain text", () => {
    vi.useFakeTimers();
    const host = createHost();
    const headerTooltips = Object.assign(Object.create({ inherited: "inherited text" }), {
      name: "<strong>字段说明</strong>", display: "ID 说明", formula: "公式说明", status: "通用状态"
    });
    const api = createGrid(host, {
      columnDefs: [
        { field: "name", colId: "display" }, { colId: "formula" },
        { field: "status", headerTooltip: "此列覆盖" }, { field: "inherited" }
      ],
      headerTooltips,
      tooltipShowDelay: 0
    });

    try {
      const hoverHeader = (id: string) => {
        const header = host.querySelector<HTMLElement>(`.mach-header-cell[data-col-id="${id}"]`)!;
        header.querySelector(".mach-header-label")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        vi.advanceTimersByTime(1);
        return header;
      };
      const tooltip = () => document.querySelector<HTMLElement>(".mach-tooltip");

      const display = hoverHeader("display");
      expect(tooltip()?.textContent).toBe("<strong>字段说明</strong>");
      expect(tooltip()?.querySelector("strong")).toBeNull();
      api.updateOptions({ headerTooltips: { display: "更新后的列说明", formula: "公式说明", status: "通用状态" } });
      expect(tooltip()?.textContent).toBe("更新后的列说明");
      expect(host.querySelector('.mach-header-cell[data-col-id="display"]')).toBe(display);

      hoverHeader("formula");
      expect(tooltip()?.textContent).toBe("公式说明");
      expect(hoverHeader("status").getAttribute("title")).toBe("此列覆盖");
      expect(tooltip()).toBeNull();

      api.updateOptions({ headerTooltips });
      hoverHeader("inherited");
      expect(tooltip()).toBeNull();
      hoverHeader("display");
      expect(tooltip()?.textContent).toBe("<strong>字段说明</strong>");
      api.updateOptions({ headerTooltips: undefined });
      expect(tooltip()).toBeNull();
      hoverHeader("display");
      expect(tooltip()).toBeNull();
    } finally {
      api.destroy();
      host.remove();
    }
  });
});

describe("flash on change", () => {
  it("adds flash class after edit and after undo", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "Name", editable: true }],
      rowData: rows,
      rowKey: (row) => row.id
    });

    api.editing.startCell({ rowIndex: 0, colId: "name" });
    const input = host.querySelector(".mach-editor-input") as HTMLInputElement;
    input.value = "changed";
    api.editing.stop();

    expect(cellAt(host, 0, "name").classList.contains("mach-cell--flash")).toBe(true);

    api.editing.undo();
    expect(cellAt(host, 0, "name").classList.contains("mach-cell--flash")).toBe(true);
    api.destroy();
  });

  it("can be disabled via flashCells: false", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "Name", editable: true }],
      rowData: rows,
      rowKey: (row) => row.id,
      flashCells: false
    });
    api.editing.startCell({ rowIndex: 0, colId: "name" });
    const input = host.querySelector(".mach-editor-input") as HTMLInputElement;
    input.value = "x";
    api.editing.stop();
    expect(cellAt(host, 0, "name").classList.contains("mach-cell--flash")).toBe(false);
    api.destroy();
  });
});

describe("custom context menu", () => {
  it("renders custom items with separator/danger and invokes action", () => {
    const host = createHost();
    const action = vi.fn();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "Name" }],
      rowData: rows,
      rowKey: (row) => row.id,
      contextMenu: true,
      getContextMenuItems: (p) => [
        { label: `编辑 ${p.value}`, action },
        { separator: true },
        { label: "删除", danger: true, action }
      ]
    });

    cellAt(host, 1, "name").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 30 })
    );
    const menu = document.querySelector(".mach-context-menu") as HTMLElement;
    expect(menu).toBeTruthy();
    const items = menu.querySelectorAll("button");
    expect(items.length).toBe(2);
    expect(items[0].textContent).toBe("编辑 b");
    expect(items[1].classList.contains("mach-context-menu-item--danger")).toBe(true);
    expect(menu.querySelectorAll(".mach-context-menu-separator").length).toBe(1);

    items[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(action).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".mach-context-menu")).toBeNull();
    api.destroy();
  });

  it("returning null suppresses the menu", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "Name" }],
      rowData: rows,
      rowKey: (row) => row.id,
      contextMenu: true,
      getContextMenuItems: () => null
    });
    cellAt(host, 0, "name").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 30 })
    );
    expect(document.querySelector(".mach-context-menu")).toBeNull();
    api.destroy();
  });
});

describe("colSpan", () => {
  it("extends cell width and hides covered cells", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        { field: "name", headerName: "Name", width: 100, colSpan: (p) => (p.rowIndex === 0 ? 2 : 1) },
        { field: "status", headerName: "Status", width: 80 },
        { field: "remark", headerName: "Remark", width: 120 }
      ],
      rowData: rows,
      rowKey: (row) => row.id
    });

    const row0name = cellAt(host, 0, "name");
    const row0status = cellAt(host, 0, "status");
    const widths = api.columns.getState().map(column => column.width!);
    expect(Number.parseFloat(row0name.style.width)).toBe(widths[0] + widths[1]);
    expect(row0status.style.display).toBe("none");

    const row1name = cellAt(host, 1, "name");
    const row1status = cellAt(host, 1, "status");
    expect(row1name.style.width).toBe("100px");
    expect(row1status.style.display).toBe("");
    api.destroy();
  });

  it("keeps wide rows virtualized and renders only the span that reaches the viewport", async () => {
    const host = createHost();
    const coveredSpan = vi.fn(() => 200);
    const api = createGrid(host, {
      rowKey: "id",
      rowNumber: false,
      columnDefs: [
        { colId: "left", pinned: "left", width: 80 },
        ...Array.from({ length: 500 }, (_, index): ColDef => ({
          colId: `c${index}`, field: `c${index}`, width: 80,
          colSpan: index === 0 ? ({ data }) => data.span : index === 1 ? coveredSpan : undefined
        })),
        { colId: "right", pinned: "right", width: 80 }
      ],
      rowData: [{ id: "wide", c0: "Anchor", c100: "Value", span: 110 }]
    });
    const viewport = host.querySelector<HTMLElement>(".mach-body-viewport--scroll")!;
    Object.defineProperty(viewport, "clientWidth", { value: 400 });
    api.view.refreshLayout();
    const anchor = cellAt(host, 0, "c0");
    const widthChanges = new MutationObserver(() => {});
    widthChanges.observe(anchor, { attributes: true, attributeFilter: ["style"], attributeOldValue: true });
    viewport.scrollLeft = 100 * 80;
    api.view.refreshLayout();
    // 最终宽度正确还不够：中途收窄会使 WebKit 把编辑输入的滚动位置拉回起点。
    expect(widthChanges.takeRecords().some(record => /(?:^|;)\s*width:\s*80px(?:;|$)/.test(record.oldValue ?? ""))).toBe(false);
    widthChanges.disconnect();

    const row = host.querySelector(".mach-pane--center .mach-row[data-index='0']")!;
    const cell = (id: string) => row.querySelector<HTMLElement>(`[data-col-id="${id}"]`)!;
    expect(row.querySelectorAll(".mach-cell").length).toBeLessThan(14);
    expect(cell("c0").textContent).toBe("Anchor");
    expect(cell("c0").style.width).toBe("8800px");
    expect(cell("c0").getAttribute("aria-colspan")).toBe("110");
    expect(cell("c100").style.left).toBe("8000px");
    expect(cell("c100").getAttribute("aria-hidden")).toBe("true");
    expect(coveredSpan).not.toHaveBeenCalled();
    expect(cellAt(host, 0, "left").style.left).toBe("0px");
    expect(cellAt(host, 0, "right").style.left).toBe("0px");

    api.rows.transact({ update: [{ id: "wide", c0: "Anchor", c100: "Value", span: 2 }] });
    expect(cell("c0").style.display).toBe("none");
    expect(cell("c100").getAttribute("aria-hidden")).toBeNull();
    expect(cell("c100").textContent).toBe("Value");
    expect(coveredSpan).not.toHaveBeenCalled();

    const root = host.querySelector(".mach-root")!;
    cell("c100").click();
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", cancelable: true }));
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
    expect(viewport.scrollLeft).toBe(0);
    viewport.dispatchEvent(new Event("scroll"));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(cell("c0").style.display).toBe("");
    expect(cell("c0").getAttribute("aria-colspan")).toBe("2");
    expect(root.getAttribute("aria-activedescendant")).toBe(cell("c0").id);
    api.rows.transact({ update: [{ id: "wide", c0: "Anchor", span: 1 }] });
    expect(cell("c0").style.width).toBe("80px");
    expect(cell("c0").getAttribute("aria-colspan")).toBeNull();
    api.columns.setWidth("c0", 100);
    expect(cell("c0").style.width).toBe("100px");
    api.destroy();
  });
});

describe("autoHeight", () => {
  it("uses bounded cached DOM measurements for wrapped text", () => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    const measured: string[] = [];
    const measureMock = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.style.height !== "auto") return original.call(this);
      measured.push(this.textContent ?? "");
      return { ...original.call(this), height: (this.textContent?.length ?? 0) > 20 ? 80 : 20 };
    });

    const host = createHost();
    const data: Row[] = [
      { id: "1", name: "short", status: "ok" },
      { id: "2", name: "a".repeat(80), status: "ok" }
    ];
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [{ field: "name", headerName: "名称", width: 150, wrapText: true, autoHeight: true }],
      rowData: data,
      rowKey: (row) => row.id
    });

    const rowsEls = Array.from(host.querySelectorAll(".mach-row[data-index]")) as HTMLElement[];
    const rowShort = rowsEls.find((r) => r.dataset.index === "0")!;
    const rowLong = rowsEls.find((r) => r.dataset.index === "1")!;
    expect(parseInt(rowShort.style.height)).toBeLessThanOrEqual(40);
    expect(parseInt(rowLong.style.height)).toBeGreaterThan(40);
    expect(measured).toHaveLength(3);
    api.view.refreshLayout();
    expect(measured).toHaveLength(3);

    measureMock.mockRestore();
    api.destroy();
  });
});

describe("preset columns", () => {
  it("lays out split group headers in their own pinned panes", () => {
    const host = createHost();
    const api = createGrid(host, {
      rowNumber: false,
      columnDefs: [{ groupId: "group", headerName: "分组", children: [
        { field: "id", pinned: "left", width: 120 },
        { field: "name", width: 200 },
        { field: "status", pinned: "right", width: 100 }
      ] }], rowData: rows
    });
    for (const [pane, width] of [["left", "120px"], ["center", "200px"], ["right", "100px"]]) {
      expect(host.querySelector<HTMLElement>(`.mach-header-pane.mach-pane--${pane} .mach-header-cell--group`)?.style.width).toBe(width);
    }
    api.destroy();
  });

  it("selectionColumn + indexColumn + actionsColumn compose concisely", () => {
    const clicked: string[] = [];
    const host = createHost();
    const columnDefs: ColDef<Row>[] = [
      selectionColumn(),
      indexColumn(),
      { field: "name", headerName: "名称", flex: 1 },
      actionsColumn({
        actions: [
          { icon: "edit", title: "编辑", onClick: (p) => clicked.push(p.data!.id) },
          { icon: "delete", title: "删除", variant: "danger", onClick: () => clicked.push("del") }
        ]
      })
    ];
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs,
      rowData: rows,
      rowSelection: "multiple",
      enableRangeSelection: true,
      columnMenu: true,
      rowKey: (row) => row.id
    });

    expect(host.querySelectorAll(".mach-row-checkbox").length).toBeGreaterThan(0);
    const selectionCell = cellAt(host, 0, "sel");
    selectionCell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    selectionCell.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(selectionCell.querySelector<HTMLInputElement>(".mach-row-checkbox")?.checked).toBe(true);
    const selectedRow = host.querySelector<HTMLElement>('.mach-row[data-index="0"]');
    expect(selectedRow?.classList.contains("mach-row--selected")).toBe(true);
    expect(selectedRow?.getAttribute("aria-selected")).toBe("true");
    expect(api.selection.getRange()).toBeNull();
    expect(selectionCell.classList.contains("mach-cell--focus")).toBe(true);
    expect(selectionCell.classList.contains("mach-cell--range")).toBe(false);
    expect(cellAt(host, 0, "idx").textContent).toBe("1");
    expect(cellAt(host, 0, "idx").classList.contains("mach-cell--center")).toBe(true);
    expect(host.querySelector<HTMLElement>('.mach-header-cell[data-col-id="sel"]')?.style.width).toBe("40px");
    expect(host.querySelector<HTMLElement>('.mach-header-cell[data-col-id="idx"]')?.style.width).toBe("52px");
    expect(host.querySelector('.mach-header-cell[data-col-id="idx"]')?.classList.contains("mach-header-cell--center")).toBe(true);
    expect(host.querySelector('.mach-header-cell[data-col-id="sel"] .mach-menu-btn')).toBeNull();
    expect(host.querySelector('.mach-header-cell[data-col-id="idx"] .mach-menu-btn')).toBeNull();
    expect(host.querySelector('.mach-header-cell[data-col-id="op"] .mach-menu-btn')).toBeNull();
    const dataTools = host.querySelector<HTMLButtonElement>('.mach-header-cell[data-col-id="name"] .mach-menu-btn')!;
    expect(dataTools.querySelector("svg")).toBeTruthy();
    expect(dataTools.textContent).not.toContain("⋯");
    const opCell = cellAt(host, 0, "op");
    const btns = opCell.querySelectorAll(".mach-action-btn");
    expect(btns.length).toBe(2);
    btns[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(clicked).toEqual(["1"]);
    api.destroy();
  });
});
