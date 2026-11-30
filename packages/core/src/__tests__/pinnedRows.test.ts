// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createGrid } from "../index";
import type { GridApi, ColDef } from "../index";

interface Row {
  id: string;
  name: string;
  amount: number;
}

const rows: Row[] = [
  { id: "1", name: "a", amount: 10 },
  { id: "2", name: "b", amount: 20 },
  { id: "3", name: "c", amount: 30 }
];

function createHost(): HTMLElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(host, "clientHeight", { value: 400, configurable: true });
  document.body.appendChild(host);
  return host;
}

function scrollToColumn(host: HTMLElement, left: number): void {
  const viewport = host.querySelector<HTMLElement>(".mach-body-viewport--scroll")!;
  Object.defineProperty(viewport, "clientWidth", { value: 640, configurable: true });
  viewport.scrollLeft = left;
  viewport.dispatchEvent(new Event("scroll"));
}

function wideColumns(renderer: ColDef<Row>["cellRenderer"]): ColDef<Row>[] {
  return [
    { field: "name", colId: "left", pinned: "left", width: 80 },
    ...Array.from({ length: 500 }, (_, i): ColDef<Row> => ({ field: "name", colId: `c${i}`, width: 80, cellRenderer: renderer })),
    { field: "name", colId: "right", pinned: "right", width: 80 }
  ];
}

describe("pinned top/bottom rows", () => {
  const defs: ColDef<Row>[] = [
    { colId: "sel", headerName: "", width: 46, checkboxSelection: true, sortable: false, resizable: false, movable: false },
    { field: "name", headerName: "名称", width: 150 },
    { field: "amount", headerName: "金额", width: 120, type: "rightAligned" }
  ];

  it("renders pinned top and bottom rows with formatted values", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: defs,
      rowData: rows,
      pinnedTopRowData: [{ id: "t", name: "汇总行", amount: 60 }],
      pinnedBottomRowData: [{ id: "b", name: "均值行", amount: 20 }],
      rowKey: (row) => row.id
    });

    const top = host.querySelector(".mach-pinned-rows--top") as HTMLElement;
    const bottom = host.querySelector(".mach-pinned-rows--bottom") as HTMLElement;
    expect(top.style.display).toBe("");
    expect(bottom.style.display).toBe("");
    expect(top.textContent).toContain("汇总行");
    expect(top.textContent).toContain("60");
    expect(bottom.textContent).toContain("均值行");

    const checkboxCells = top.querySelectorAll(".mach-cell--selection");
    expect(checkboxCells.length).toBe(1);
    expect(checkboxCells[0].textContent).toBe("");
    api.destroy();
  });

  it("setters update data dynamically and hide when empty", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: defs,
      rowData: rows,
      rowKey: (row) => row.id
    });
    const top = host.querySelector(".mach-pinned-rows--top") as HTMLElement;
    expect(top.style.display).toBe("none");

    api.view.setPinnedRows("top", [{ id: "t", name: "新增", amount: 1 }]);
    expect(top.style.display).toBe("");
    expect(api.view.getPinnedRows("top").length).toBe(1);

    api.view.setPinnedRows("top", null);
    expect(top.style.display).toBe("none");
    expect(api.view.getPinnedRows("top").length).toBe(0);

    api.view.setPinnedRows("bottom", [{ id: "b", name: "底", amount: 2 }]);
    expect(api.view.getPinnedRows("bottom")[0].name).toBe("底");
    api.destroy();
  });

  it("syncs center segment with horizontal scroll", async () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: [
        ...defs,
        { field: "pad", headerName: "填充", width: 900 }
      ],
      rowData: rows,
      pinnedTopRowData: [{ id: "t", name: "顶", amount: 1 }],
      rowKey: (row) => row.id
    });
    const topSeg = host.querySelector(".mach-pinned-rows--top .mach-pinned-seg--center") as HTMLElement;
    const viewport = host.querySelector(".mach-body-viewport--scroll") as HTMLElement;
    Object.defineProperty(viewport, "scrollLeft", { value: 120, configurable: true, writable: true });
    viewport.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(topSeg.style.transform).toContain("-120");
    api.destroy();
  });

  it("reuses focused fixed-row cells and only mounts newly visible center columns", async () => {
    const host = createHost();
    const destroy = vi.fn();
    const create = vi.fn(() => ({ el: document.createElement("input"), destroy }));
    const api = createGrid<Row>(host, {
      rowNumber: false, columnLayout: "normal", columnDefs: wideColumns(create),
      pinnedTopRowData: rows.slice(0, 2), pinnedBottomRowData: rows.slice(0, 2)
    });
    try {
      const center = ".mach-pinned-seg--center .mach-cell";
      const top = host.querySelector(".mach-pinned-rows--top")!;
      scrollToColumn(host, 320);
      await vi.waitFor(() => expect(host.querySelectorAll(center)).toHaveLength(48));
      expect(top.querySelector(`${center}[data-col-id="c2"]`)).not.toBeNull();
      const left = top.querySelector('.mach-cell[data-col-id="left"]');
      const right = top.querySelector('.mach-cell[data-col-id="right"]');
      const input = top.querySelector<HTMLInputElement>(`${center}[data-col-id="c5"] input`)!;
      input.value = "draft";
      input.focus();
      destroy.mockClear();
      create.mockClear();

      scrollToColumn(host, 400);
      await vi.waitFor(() => expect(top.querySelector(`${center}[data-col-id="c14"]`)).not.toBeNull());
      expect(host.querySelectorAll(center)).toHaveLength(48);
      expect(create).toHaveBeenCalledTimes(4);
      expect(destroy).toHaveBeenCalledTimes(4);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("draft");
      const entering = top.querySelector<HTMLElement>(`${center}[data-col-id="c14"]`)!;
      expect(entering.getAttribute("aria-colindex")).toBe("16");
      expect(entering.style.left).toBe("1120px");
      expect(entering.style.width).toBe("80px");
      expect(top.querySelector('.mach-cell[data-col-id="left"]')).toBe(left);
      expect(top.querySelector('.mach-cell[data-col-id="right"]')).toBe(right);
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it.each(["mount", "unmount"])("retains new fixed rows when a center renderer changes data during %s", async (phase) => {
    const host = createHost();
    let armed = false;
    const change = () => {
      if (!armed) return;
      armed = false;
      api.view.setPinnedRows("top", [rows[1]]);
    };
    const retired = vi.fn();
    const api = createGrid<Row>(host, {
      rowNumber: false, columnLayout: "normal",
      columnDefs: wideColumns(({ column, data }) => {
        const label = document.createElement("span");
        label.textContent = data!.name;
        if (phase === "mount" && column.id === "c14") change();
        return { el: label, destroy: () => {
          if (data === rows[0] && column.id === "c14") retired();
          if (phase === "unmount" && column.id === "c2") change();
        } };
      }),
      pinnedTopRowData: [rows[0]]
    });
    try {
      const top = host.querySelector(".mach-pinned-rows--top")!;
      const cells = ".mach-pinned-seg--center .mach-cell";
      scrollToColumn(host, 320);
      await vi.waitFor(() => expect(top.querySelectorAll(cells)).toHaveLength(12));
      retired.mockClear();
      armed = true;
      scrollToColumn(host, 400);
      await vi.waitFor(() => expect(top.querySelector(`${cells}[data-col-id="c14"]`)?.textContent).toBe("b"));
      expect(top.querySelectorAll(cells)).toHaveLength(12);
      expect(top.querySelector(`${cells}[data-col-id="c2"]`)).toBeNull();
      expect(retired).toHaveBeenCalledTimes(phase === "mount" ? 1 : 0);
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it.each(["replace columns", "destroy the grid"])("ends the old fixed-row rebuild when a renderer can %s", action => {
    const host = createHost();
    let armed = false;
    const retire = vi.fn();
    const column: ColDef<Row> = { field: "name", width: 120, cellRenderer: ({ data }) => {
      if (armed && data === rows[0]) {
        armed = false;
        if (action === "replace columns") api.columns.setDefinitions([{ field: "amount", width: 120 }]);
        else api.destroy();
        return { el: document.createElement("div"), destroy: retire };
      }
      return data?.name;
    } };
    const api = createGrid<Row>(host, {
      rowNumber: false, columnDefs: [column], pinnedTopRowData: [rows[0]], pinnedBottomRowData: [rows[1]]
    });
    try {
      armed = true;
      expect(() => api.columns.setDefinitions([{ ...column }])).not.toThrow();
      expect(retire).toHaveBeenCalledOnce();
      if (action === "replace columns") {
        const cell = ".mach-pinned-seg--center .mach-cell";
        expect([...host.querySelectorAll(cell)].map(el => el.textContent)).toEqual(["10", "20"]);
      } else {
        expect(host.querySelector(".mach-root")).toBeNull();
      }
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("excludes pinned rows from csv export and row selection", () => {
    const host = createHost();
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: defs,
      rowData: rows,
      pinnedTopRowData: [{ id: "t", name: "汇总", amount: 60 }],
      rowSelection: "multiple",
      rowKey: (row) => row.id
    });
    const lines = api.io.exportCsv().split("\r\n");
    expect(lines.length).toBe(4);
    expect(lines.join("")).not.toContain("汇总");
    expect(api.rows.getCount()).toBe(3);
    api.destroy();
  });
});
