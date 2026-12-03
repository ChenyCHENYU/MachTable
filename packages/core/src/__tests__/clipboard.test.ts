// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createGrid, toTsv, parseTsv } from "../index";
import type { GridApi, ColDef } from "../index";

interface Row {
  id: string;
  name: string;
  score: number;
  note?: string;
}

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: String(i), name: `n${i}`, score: i + 1 }));
}

function createHost(): HTMLElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(host, "clientHeight", { value: 400, configurable: true });
  document.body.appendChild(host);
  return host;
}

function createRangeGrid(overrides: Partial<Parameters<typeof createGrid<Row>>[1]> = {}) {
  const host = createHost();
  const columnDefs: ColDef<Row>[] = [
    { field: "id", headerName: "ID", width: 80 },
    { field: "name", headerName: "Name", width: 120, editable: true },
    { field: "score", headerName: "Score", width: 100, editable: true, type: "rightAligned" }
  ];
  const api: GridApi<Row> = createGrid<Row>(host, {
    columnDefs,
    rowData: makeRows(6),
    enableRangeSelection: true,
    rowKey: (row) => row.id,
    ...overrides
  });
  return { api, host };
}

function cellAt(host: HTMLElement, row: number, colId: string): HTMLElement {
  const rowEl = host.querySelector(`.mach-row[data-index="${row}"]`);
  const cell = rowEl?.querySelector(`.mach-cell[data-col-id="${colId}"]`);
  if (!cell) throw new Error(`cell ${row}/${colId} not found`);
  return cell as HTMLElement;
}

describe("tsv codec", () => {
  it("escapes and round-trips special characters", () => {
    const rows = [["a\tb", 'say "hi"', "line1\nline2", "plain"]];
    const tsv = toTsv(rows);
    expect(tsv).toBe('"a\tb"\t"say ""hi"""\t"line1\nline2"\tplain');
    expect(parseTsv(tsv)).toEqual(rows);
  });

  it("parses crlf rows and trailing cells", () => {
    expect(parseTsv("a\tb\r\nc\td")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseTsv("solo")).toEqual([["solo"]]);
    expect(parseTsv("")).toEqual([]);
  });

  it.each([false, true])("preserves coercion and quoting with formula protection %s", (protectFormulas) => {
    const values = [null, undefined, false, 0, -4.5, "000123", "=SUM(A1:A2)", "\r", "多行\n值", 'a"b', "end"];
    expect(parseTsv(toTsv([values], protectFormulas))).toEqual([[
      "", "", "false", "0", "-4.5", "000123", `${protectFormulas ? "'" : ""}=SUM(A1:A2)`, "\r", "多行\n值", 'a"b', "end"
    ]]);
  });
});

describe("range selection", () => {
  it("changes range adornments without replacing pointer targets or destroying renderers", () => {
    const destroyed = vi.fn();
    const { api, host } = createRangeGrid({
      columnDefs: [
        { field: "id", width: 80 },
        { field: "name", width: 120, editable: true, cellRenderer: ({ value }) => {
          const text = document.createElement("span");
          text.textContent = String(value);
          return { el: text, destroy: destroyed };
        } },
        { field: "score", width: 100, editable: true }
      ]
    });
    const cell = cellAt(host, 0, "name");
    const text = cell.firstChild!;
    const trigger = cell.querySelector(".mach-cell-edit-trigger");
    const scoreText = cellAt(host, 1, "score").firstChild;
    destroyed.mockClear();

    // Native double-click recognition needs the original pointer target to
    // remain attached between mousedown, click and the second mousedown.
    for (const detail of [1, 2]) {
      text.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, detail }));
      expect(cell.firstChild).toBe(text);
      expect(cell.querySelector(".mach-cell-edit-trigger")).toBe(trigger);
      expect(destroyed).not.toHaveBeenCalled();
    }
    expect(cell.classList.contains("mach-cell--range")).toBe(true);
    cellAt(host, 1, "score").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    window.dispatchEvent(new MouseEvent("mouseup"));
    expect(cellAt(host, 1, "score").firstChild).toBe(scoreText);
    expect(host.querySelectorAll(".mach-cell--range")).toHaveLength(4);
    api.selection.clearRange();
    expect(host.querySelectorAll(".mach-cell--range")).toHaveLength(0);
    expect(cell.firstChild).toBe(text);
    expect(destroyed).not.toHaveBeenCalled();
    api.destroy();
    expect(destroyed).toHaveBeenCalledTimes(6);
  });

  it("selects range via mousedown + mouseover drag", () => {
    const { api, host } = createRangeGrid();
    cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    cellAt(host, 2, "score").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    window.dispatchEvent(new MouseEvent("mouseup"));

    const range = api.selection.getRange();
    expect(range).toEqual({ row1: 0, row2: 2, colId1: "name", colId2: "score" });
    expect(host.querySelectorAll(".mach-cell--range").length).toBe(6);
    expect(host.querySelectorAll(".mach-cell--range-top").length).toBe(2);
    api.destroy();
  });

  it("extends range with shift+arrow and cancels with escape", () => {
    const { api, host } = createRangeGrid();
    cellAt(host, 1, "id").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    const root = host.querySelector(".mach-root") as HTMLElement;
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true, cancelable: true }));
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true, cancelable: true }));

    expect(api.selection.getRange()).toEqual({ row1: 1, row2: 2, colId1: "id", colId2: "name" });

    root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(api.selection.getRange()).toBeNull();
    expect(host.querySelectorAll(".mach-cell--range").length).toBe(0);
    api.destroy();
  });

  it("emits rangeSelectionChanged events", () => {
    const listener = vi.fn();
    const { api, host } = createRangeGrid();
    api.on("rangeSelectionChanged", listener);
    cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].range).toEqual({ row1: 0, row2: 0, colId1: "name", colId2: "name" });
    api.destroy();
  });
});

describe("clipboard copy/paste", () => {
  it("copy event writes tsv of the range", () => {
    const { api, host } = createRangeGrid();
    cellAt(host, 0, "id").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    cellAt(host, 1, "name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));

    let captured = "";
    const ev = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", {
      value: { setData: (_type: string, value: string) => (captured = value) }
    });
    (host.querySelector(".mach-root") as HTMLElement).dispatchEvent(ev);

    expect(captured).toBe("0\tn0\n1\tn1");
    expect(ev.defaultPrevented).toBe(true);
    api.destroy();
  });

  it("cut copies and clears editable cells", () => {
    const { api, host } = createRangeGrid();
    cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    cellAt(host, 1, "name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));

    let captured = "";
    const ev = new Event("cut", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", {
      value: { setData: (_type: string, value: string) => (captured = value) }
    });
    (host.querySelector(".mach-root") as HTMLElement).dispatchEvent(ev);

    expect(captured).toBe("n0\nn1");
    expect(api.rows.getById("0")?.data?.name).toBeNull();
    expect(api.rows.getById("1")?.data?.name).toBeNull();
    expect(api.rows.getById("0")?.data?.score).toBe(1);
    api.destroy();
  });

  it.each(["denied", "moved", "replaced", "succeeded"] as const)("checks clipboard success and the original cut target (%s)", async (result) => {
    const { api, host } = createRangeGrid();
    let complete!: () => void;
    let deny!: (reason: Error) => void;
    const pending = new Promise<void>((resolve, reject) => { complete = resolve; deny = reject; });
    const writeText = vi.fn(() => pending);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const focus = (row: number) => {
      cellAt(host, row, "name").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      window.dispatchEvent(new MouseEvent("mouseup"));
    };
    try {
      focus(0);
      host.querySelector(".mach-root")!.dispatchEvent(new Event("cut", { bubbles: true, cancelable: true }));
      expect(writeText).toHaveBeenCalledWith("n0");
      expect(api.rows.getById("0")?.data?.name).toBe("n0");
      if (result === "moved") focus(1);
      if (result === "replaced") api.rows.transact({ update: [{ id: "0", name: "server", score: 1 }] });
      if (result === "denied") deny(new Error("Clipboard permission denied"));
      else complete();
      await pending.catch(() => undefined);
      await Promise.resolve();

      expect(api.rows.getById("0")?.data?.name).toBe(result === "succeeded" ? null : result === "replaced" ? "server" : "n0");
      expect(api.rows.getById("1")?.data?.name).toBe("n1");
      expect(api.editing.canUndo()).toBe(result === "succeeded");
    } finally {
      api.destroy();
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("paste writes values into editable cells with numeric coercion", () => {
    const changed = vi.fn();
    const { api, host } = createRangeGrid({ onCellValueChanged: changed });
    cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));

    const ev = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", {
      value: { getData: () => "pasted\t42\nrows2\t7" }
    });
    (host.querySelector(".mach-root") as HTMLElement).dispatchEvent(ev);

    expect(api.rows.getById("0")?.data?.name).toBe("pasted");
    expect(api.rows.getById("0")?.data?.score).toBe(42);
    expect(api.rows.getById("1")?.data?.name).toBe("rows2");
    expect(api.rows.getById("1")?.data?.score).toBe(7);
    expect(changed).toHaveBeenCalledTimes(4);

    const row0 = host.querySelector('.mach-row[data-index="0"]');
    expect(row0?.textContent).toContain("pasted");
    api.destroy();
  });

  it("delete key clears editable range cells only", () => {
    const { api, host } = createRangeGrid();
    cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    cellAt(host, 1, "score").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));

    (host.querySelector(".mach-root") as HTMLElement).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })
    );

    expect(api.rows.getById("0")?.data?.name).toBeNull();
    expect(api.rows.getById("1")?.data?.score).toBeNull();
    expect(api.rows.getById("0")?.data?.id).toBe("0");
    api.destroy();
  });

  it.each([["Delete", true], ["Backspace", false]] as const)("%s clears a single cell through validation and undo", (key, enableRangeSelection) => {
    const rowEditValidator = vi.fn(() => null);
    const { api, host } = createRangeGrid({ enableRangeSelection, rowEditValidator });
    const press = (colId: string) => {
      cellAt(host, 0, colId).click();
      host.querySelector(".mach-root")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    };
    try {
      press("id");
      expect(api.rows.getById("0")?.data?.id).toBe("0");
      expect(rowEditValidator).not.toHaveBeenCalled();
      press("name");
      expect(rowEditValidator).toHaveBeenCalledOnce();
      expect(api.rows.getById("0")?.data?.name).toBeNull();
      expect(api.editing.undo()).toBe(true);
      expect(api.rows.getById("0")?.data?.name).toBe("n0");
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("suppressClipboard disables copy and paste handlers", () => {
    const { api, host } = createRangeGrid({ suppressClipboard: true });
    cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));

    let captured = "";
    const copyEv = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(copyEv, "clipboardData", {
      value: { setData: (_t: string, v: string) => (captured = v) }
    });
    (host.querySelector(".mach-root") as HTMLElement).dispatchEvent(copyEv);
    expect(captured).toBe("");

    const pasteEv = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEv, "clipboardData", { value: { getData: () => "x" } });
    (host.querySelector(".mach-root") as HTMLElement).dispatchEvent(pasteEv);
    expect(api.rows.getById("0")?.data?.name).toBe("n0");
    api.destroy();
  });
});

describe("context menu", () => {
  it.each(["destroy", "reopen"] as const)("keeps menu ownership when the item callback requests %s", (operation) => {
    const open = () => cellAt(host, 0, "name").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    let first = true;
    const { api, host } = createRangeGrid({
      contextMenu: true,
      getContextMenuItems: () => {
        if (!first) return [{ label: "new menu", action: vi.fn() }];
        first = false;
        if (operation === "destroy") api.destroy();
        else open();
        return [{ label: "previous menu", action: vi.fn() }];
      }
    });
    try {
      open();
      const menus = [...document.querySelectorAll(".mach-context-menu")];
      expect(menus.map(menu => menu.textContent)).toEqual(operation === "destroy" ? [] : ["new menu"]);
    } finally {
      api.destroy();
      host.remove();
    }
    expect(document.querySelector(".mach-context-menu")).toBeNull();
  });

  it.each([false, true])("invalidates stale items after same-id row replacement (custom: %s)", (custom) => {
    const action = vi.fn();
    const { api, host } = createRangeGrid({
      contextMenu: true,
      suppressClipboard: true,
      ...(custom ? { getContextMenuItems: () => [{ label: "操作", action }] } : {})
    });
    try {
      let stale: HTMLButtonElement | null = null;
      // A listener registered before opening can run before the menu's own dismissal listener.
      api.on("modelUpdated", () => stale?.click());
      cellAt(host, 0, "name").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      stale = document.querySelector<HTMLButtonElement>(".mach-context-menu button");
      expect(stale).not.toBeNull();
      api.rows.setData([{ id: "0", name: "new data", score: 1 }]);
      expect(document.querySelector(".mach-context-menu")).toBeNull();
      stale?.click();
      expect(action).not.toHaveBeenCalled();
      expect(api.rows.getById("0")?.data?.name).toBe("new data");
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it.each(["schema", "order", "range", "page"] as const)("closes when the %s changes", (change) => {
    const { api, host } = createRangeGrid({ contextMenu: true, pagination: { pageSize: 2 } });
    try {
      cellAt(host, 0, "name").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      expect(document.querySelector(".mach-context-menu")).not.toBeNull();
      if (change === "schema") api.columns.setDefinitions([{ field: "name" }]);
      else if (change === "order") api.columns.move("name", 0);
      else if (change === "range") api.selection.clearRange();
      else api.pagination.setPage(2);
      expect(document.querySelector(".mach-context-menu")).toBeNull();
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("retains clear when the grid disables clipboard menu items", () => {
    const { api, host } = createRangeGrid({ contextMenu: true, suppressClipboard: true });
    try {
      cellAt(host, 0, "name").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".mach-context-menu button"));
      expect(buttons.map(button => button.textContent)).toEqual(["清除内容"]);
      buttons[0].click();
      expect(api.rows.getById("0")?.data?.name).toBeNull();
    } finally {
      api.destroy();
      host.remove();
    }
  });

  it("opens built-in menu with locale items and closes on escape", () => {
    const { api, host } = createRangeGrid({ contextMenu: true });
    cellAt(host, 0, "name").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })
    );

    const menu = document.querySelector(".mach-context-menu") as HTMLElement;
    expect(menu).toBeTruthy();
    const items = Array.from(menu.querySelectorAll("button")).map((b) => b.textContent);
    expect(items).toContain("复制");
    expect(items).toContain("粘贴");
    expect(items).toContain("清除内容");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".mach-context-menu")).toBeNull();
    api.destroy();
  });
});

describe("column virtualization", () => {
  it("only renders visible columns for wide grids", () => {
    const host = createHost();
    const manyCols: ColDef<Row>[] = Array.from({ length: 60 }, (_, i) => ({
      colId: `c${i}`,
      field: "name",
      headerName: `Col${i}`,
      width: 120
    }));
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: manyCols,
      rowData: makeRows(10),
      rowKey: (row) => row.id
    });

    const viewport = host.querySelector(".mach-body-viewport--scroll") as HTMLElement;
    Object.defineProperty(viewport, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(viewport, "scrollLeft", { value: 0, configurable: true, writable: true });
    api.view.refreshLayout();

    const row0 = host.querySelector('.mach-row[data-index="0"]') as HTMLElement;
    const cells = Array.from(row0.querySelectorAll(".mach-cell")) as HTMLElement[];
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.length).toBeLessThan(30);
    expect(cells.every((c) => c.style.display !== "none")).toBe(true);

    const leaving = cellAt(host, 0, "c0");
    const retained = [cellAt(host, 0, "c5"), cellAt(host, 1, "c5")];
    viewport.scrollLeft = 480;
    api.view.refreshLayout();
    expect(leaving.isConnected).toBe(false);
    expect(cellAt(host, 0, "c5")).toBe(retained[0]);
    expect(cellAt(host, 1, "c5")).toBe(retained[1]);

    Object.defineProperty(viewport, "scrollLeft", { value: 3600, configurable: true });
    api.view.refreshLayout();
    const row0b = host.querySelector('.mach-row[data-index="0"]') as HTMLElement;
    const cellsB = Array.from(row0b.querySelectorAll(".mach-cell")) as HTMLElement[];
    expect(cellsB.length).toBeLessThan(30);
    const firstVisibleCol = cellsB[0].dataset.colId;
    expect(Number(firstVisibleCol?.slice(1))).toBeGreaterThanOrEqual(25);
    api.destroy();
  });

  it("renders all columns when grid fits viewport", () => {
    const host = createHost();
    const cols: ColDef<Row>[] = Array.from({ length: 25 }, (_, i) => ({
      colId: `c${i}`,
      field: "name",
      headerName: `Col${i}`,
      width: 20
    }));
    const api: GridApi<Row> = createGrid<Row>(host, {
      columnDefs: cols,
      rowData: makeRows(3),
      rowKey: (row) => row.id
    });
    const viewport = host.querySelector<HTMLElement>(".mach-body-viewport--scroll")!;
    Object.defineProperty(viewport, "clientWidth", { value: 4096 });
    api.view.refreshLayout();
    const cells = viewport.querySelectorAll<HTMLElement>('.mach-row[data-index="0"] .mach-cell');
    expect(cells).toHaveLength(25);
    expect(Array.from(cells).every(cell => cell.style.display !== "none")).toBe(true);
    api.destroy();
  });
});

describe("native cell control ownership", () => {
  it.each(["button", "a", "input", "textarea", "select"] as const)("preserves %s keyboard activation and navigation", tag => {
    const { api, host } = createRangeGrid({ rowSelection: "multiple" });
    const cell = cellAt(host, 0, "name");
    cell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new MouseEvent("mouseup"));
    const control = document.createElement(tag);
    if (control instanceof HTMLAnchorElement) control.href = "#details";
    cell.append(control);
    const range = api.selection.getRange();
    for (const key of ["Enter", " ", "ArrowDown", "Tab", "Delete", "Escape"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      control.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(host.querySelector(".mach-cell-editor-shell")).toBeNull();
    expect(api.selection.getRange()).toEqual(range);
    api.destroy();
    host.remove();
  });

  it("preserves an inline input's clipboard without clearing or replacing grid values", () => {
    const { api, host } = createRangeGrid();
    const cell = cellAt(host, 0, "name");
    cell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new MouseEvent("mouseup"));
    const input = document.createElement("input");
    input.value = "draft";
    cell.append(input);
    const setData = vi.fn();
    const getData = vi.fn(() => "replacement");
    for (const type of ["copy", "cut", "paste"]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { setData, getData } });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(setData).not.toHaveBeenCalled();
    expect(getData).not.toHaveBeenCalled();
    expect(api.rows.getById("0")?.data?.name).toBe("n0");
    expect(input.value).toBe("draft");
    api.destroy();
    host.remove();
  });

  it("respects events already claimed by a renderer", () => {
    const { api, host } = createRangeGrid();
    cellAt(host, 0, "name").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new MouseEvent("mouseup"));
    const event = new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true });
    event.preventDefault();
    host.querySelector(".mach-root")!.dispatchEvent(event);
    expect(api.rows.getById("0")?.data?.name).toBe("n0");
    api.destroy();
    host.remove();
  });
});
