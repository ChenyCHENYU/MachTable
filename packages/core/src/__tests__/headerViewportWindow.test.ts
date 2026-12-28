// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { GridCore } from "../core/gridCore";
import { ColumnViewportIndex } from "../services/columnViewportIndex";
import type { ColDef, GridOptions } from "../index";

const grids: GridCore[] = [];
afterEach(() => {
  grids.splice(0).forEach(grid => grid.destroy());
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount(options: GridOptions = {}) {
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 300 } });
  document.body.append(host);
  const columns: ColDef[] = Array.from({ length: 60 }, (_, index) => ({ field: `c${index}`, width: 80, resizable: true }));
  const grid = new GridCore(host, {
    rowKey: "id", pagination: false, rowNumber: false, columnLayout: "normal", enableColumnResize: true,
    columnDefs: columns, rowData: [{ id: "one" }], ...options
  });
  grids.push(grid);
  const viewport = grid.skeleton.bodyViewports.center;
  let width = 320;
  Object.defineProperties(viewport, { clientWidth: { get: () => width }, clientHeight: { value: 300 } });
  grid.api.view.refreshLayout();
  return { grid, viewport, resize: (next: number) => { width = next; grid.relayout("viewport"); } };
}

function headerIds(grid: GridCore): string[] {
  return Array.from(grid.skeleton.headerRowContainers.center.querySelectorAll<HTMLElement>(".mach-header-cell--leaf"), cell => cell.dataset.colId!);
}

function pointer(type: string, x = 160): PointerEvent {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
  return event as PointerEvent;
}

it.each([0, 1])("updates the passive header window without scrolling when %i data rows are present", rowCount => {
  const { grid, viewport, resize } = mount({ rowData: rowCount ? [{ id: "one" }] : [] });
  expect(headerIds(grid)).toEqual(["c0", "c1", "c2", "c3", "c4", "c5"]);
  const range = vi.spyOn(ColumnViewportIndex.prototype, "visibleRange");
  resize(960);
  expect(viewport.scrollLeft).toBe(0);
  expect(headerIds(grid)).toEqual(Array.from({ length: 14 }, (_, index) => `c${index}`));
  expect(range).toHaveBeenCalledOnce();
  resize(320);
  expect(headerIds(grid)).toEqual(["c0", "c1", "c2", "c3", "c4", "c5"]);
});

it("updates the same header window when a committed column width exposes more columns", () => {
  const { grid, viewport } = mount({ columnDefs: Array.from({ length: 60 }, (_, index) => ({
    field: `c${index}`, width: index === 0 ? 320 : 80
  })) });
  expect(headerIds(grid)).toEqual(["c0", "c1", "c2"]);
  grid.api.columns.setWidth("c0", 80);
  expect(viewport.scrollLeft).toBe(0);
  expect(headerIds(grid)).toEqual(["c0", "c1", "c2", "c3", "c4", "c5"]);
});

it("reveals a keyboard-focused header even when overscan has already mounted it", () => {
  const { grid, viewport } = mount();
  const header = grid.skeleton.headerRowContainers.center.querySelector<HTMLElement>('[data-col-id="c3"]')!;
  header.focus();
  header.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  expect((document.activeElement as HTMLElement).dataset.colId).toBe("c4");
  expect(viewport.scrollLeft).toBe(80);
});

it("keeps the visible portion of an oversized cell when navigating or revealing it again", () => {
  const { grid, viewport } = mount({
    columnDefs: [{ field: "notes", width: 700 }, { field: "status", width: 80 }],
    rowHeight: 600, rowData: [{ id: "one" }, { id: "two" }]
  });
  viewport.scrollLeft = 150;
  viewport.scrollTop = 120;
  const down = () => grid.skeleton.root.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })
  );
  down(); // Focus the first cell, whose bounds contain the entire viewport.
  expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([150, 120]);
  down(); // Move to row two in the same wide column.
  expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([150, 600]);
  grid.api.view.scrollToRow(1, "nearest");
  expect(viewport.scrollTop).toBe(600);
});

it("updates grouped and pinned headers through the same passive viewport path", () => {
  const { grid, resize } = mount({ columnDefs: [
    { field: "left", pinned: "left", width: 80 },
    ...Array.from({ length: 3 }, (_, group) => ({
      groupId: `g${group}`, headerName: `Group ${group}`,
      children: Array.from({ length: 20 }, (_, index) => ({ field: `c${group * 20 + index}`, width: 80 }))
    })),
    { field: "right", pinned: "right", width: 80 }
  ] });
  resize(1760);
  expect(headerIds(grid)).toContain("c23");
  expect(grid.skeleton.headerRowContainers.center.querySelector('[data-group-id="g1"]')).not.toBeNull();
  expect(grid.skeleton.headerRowContainers.left.querySelector('[data-col-id="left"]')).not.toBeNull();
  expect(grid.skeleton.headerRowContainers.right.querySelector('[data-col-id="right"]')).not.toBeNull();
});

it.each(["viewport", "public", "font"] as const)("keeps a native header input intact during %s layout and catches up after blur", async mode => {
  const columns: ColDef[] = Array.from({ length: 60 }, (_, index) => ({
    field: `c${index}`, width: 80,
    ...(index === 1 && { headerComponent: () => document.createElement("input") })
  }));
  const { grid, viewport, resize } = mount({ columnDefs: columns });
  const input = grid.skeleton.headerRowContainers.center.querySelector<HTMLInputElement>("input")!;
  input.value = "draft";
  input.focus();
  input.setSelectionRange(1, 3);
  if (mode === "font") grid.skeleton.root.style.fontFamily = "monospace";
  resize(960);
  if (mode === "public") grid.api.view.refreshLayout();
  expect(document.activeElement).toBe(input);
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe("draft");
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  input.blur();
  await Promise.resolve();
  expect(viewport.scrollLeft).toBe(0);
  expect(headerIds(grid)).toContain("c13");
});

it("catches up after a retained header loses focus without a blur event during a modal remount", () => {
  const { grid, resize } = mount({ columnDefs: Array.from({ length: 60 }, (_, index) => ({
    field: `c${index}`, width: 80, headerComponent: () => document.createElement("input")
  })) });
  const input = grid.skeleton.headerRowContainers.center.querySelector<HTMLInputElement>("input")!;
  input.focus();
  resize(960);
  grid.skeleton.root.hidden = true;
  input.remove();
  grid.skeleton.root.hidden = false;
  grid.api.view.refreshLayout();
  expect(headerIds(grid)).toContain("c13");
});

it("keeps an active resize handle until pointerup then publishes the latest window", async () => {
  const { grid, resize } = mount();
  const handle = grid.skeleton.headerRowContainers.center.querySelector<HTMLElement>('[data-col-id="c1"] .mach-header-resize')!;
  handle.dispatchEvent(pointer("pointerdown"));
  resize(960);
  expect(handle.isConnected).toBe(true);
  expect(handle.classList.contains("mach-header-resize--active")).toBe(true);
  expect(grid.skeleton.root.querySelector(".mach-column-resize-guide")).not.toBeNull();
  window.dispatchEvent(pointer("pointerup"));
  await Promise.resolve();
  expect(grid.skeleton.root.querySelector(".mach-column-resize-guide")).toBeNull();
  expect(headerIds(grid)).toContain("c13");
});

it.each(["pointercancel", "blur"])("releases an out-of-view drag header on %s", async end => {
  const { grid, viewport, resize } = mount();
  const header = grid.skeleton.headerRowContainers.center.querySelector<HTMLElement>('[data-col-id="c1"]')!;
  header.dispatchEvent(pointer("pointerdown"));
  window.dispatchEvent(pointer("pointermove", 180));
  expect(header.classList.contains("mach-header-cell--dragging")).toBe(true);
  viewport.scrollLeft = 960;
  resize(960);
  expect(header.isConnected).toBe(true);
  expect(grid.skeleton.root.classList.contains("mach-root--dragging")).toBe(true);
  window.dispatchEvent(end === "blur" ? new Event("blur") : pointer(end, 180));
  await Promise.resolve();
  expect(grid.skeleton.root.classList.contains("mach-root--dragging")).toBe(false);
  expect(header.isConnected).toBe(false);
  expect(headerIds(grid)).toContain("c13");
});

it("does not rebuild header components when geometry leaves their column window unchanged", () => {
  const mountHeader = vi.fn(() => document.createElement("span"));
  const { grid, resize } = mount({ columnDefs: Array.from({ length: 60 }, (_, index) => ({
    field: `c${index}`, width: 80, headerComponent: mountHeader
  })) });
  const header = grid.skeleton.headerRowContainers.center.querySelector('[data-col-id="c1"]');
  mountHeader.mockClear();
  resize(319);
  expect(mountHeader).not.toHaveBeenCalled();
  expect(grid.skeleton.headerRowContainers.center.querySelector('[data-col-id="c1"]')).toBe(header);
});

it("releases a deferred viewport update when the grid is destroyed", async () => {
  const { grid, resize } = mount({ columnDefs: Array.from({ length: 60 }, (_, index) => ({
    field: `c${index}`, width: 80, headerComponent: () => document.createElement("input")
  })) });
  const input = grid.skeleton.headerRowContainers.center.querySelector<HTMLInputElement>("input")!;
  input.focus();
  resize(960);
  input.blur();
  const build = vi.spyOn(grid.headerRenderer, "build");
  grid.destroy();
  await Promise.resolve();
  window.dispatchEvent(pointer("pointerup"));
  expect(build).not.toHaveBeenCalled();
});
