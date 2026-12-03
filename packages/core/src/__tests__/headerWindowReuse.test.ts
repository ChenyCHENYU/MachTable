// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { GridCore } from "../core/gridCore";
import { ColumnGroup } from "../services/columnGroup";
import type { ColDef, ColDefOrGroup, GridApi } from "../index";

const grids: GridCore[] = [];
afterEach(() => {
  grids.splice(0).forEach(grid => grid.destroy());
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount(options: {
  columns?(column: (id: string) => ColDef): ColDefOrGroup[];
  onMount?(id: string, api: GridApi): void;
  onDestroy?(id: string, api: GridApi): void;
} = {}) {
  const mounted: string[] = [];
  const destroyed: string[] = [];
  const allCreated: number[] = [];
  const disposeCounts = new Map<number, number>();
  const column = (id: string): ColDef => ({
    field: id, width: 80, resizable: true,
    headerComponent: ({ api }) => {
      const token = allCreated.length;
      allCreated.push(token);
      mounted.push(id);
      const input = document.createElement("input");
      input.value = id;
      input.dataset.instance = String(token);
      options.onMount?.(id, api);
      return { el: input, destroy: () => {
        disposeCounts.set(token, (disposeCounts.get(token) ?? 0) + 1);
        destroyed.push(id);
        options.onDestroy?.(id, api);
      } };
    }
  });
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: 640 }, clientHeight: { value: 300 } });
  document.body.append(host);
  const grid = new GridCore(host, {
    rowKey: "id", pagination: false, rowNumber: false, columnLayout: "normal", enableColumnResize: true,
    columnDefs: options.columns?.(column) ?? Array.from({ length: 60 }, (_, index) => column(`c${index}`)),
    rowData: [{ id: "one" }]
  });
  grids.push(grid);
  const viewport = grid.skeleton.bodyViewports.center;
  Object.defineProperties(viewport, { clientWidth: { value: 640 }, clientHeight: { value: 300 } });
  grid.api.view.refreshLayout();
  const scroll = (left: number) => { viewport.scrollLeft = left; grid.bodyRenderer.syncScroll(); };
  scroll(800);
  mounted.length = 0;
  destroyed.length = 0;
  const header = (id: string, pane: "left" | "center" | "right" = "center") =>
    grid.skeleton.headerRowContainers[pane].querySelector<HTMLElement>(`[data-col-id="${id}"]`)!;
  const ids = () => Array.from(grid.skeleton.headerRowContainers.center.querySelectorAll<HTMLElement>(".mach-header-cell--leaf"), cell => cell.dataset.colId!);
  return { grid, scroll, header, ids, column, mounted, destroyed, allCreated, disposeCounts };
}

function pointer(type: string, x = 160): PointerEvent {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
  return event as PointerEvent;
}

it("reuses all eleven shared headers when a twelve-column window moves by one column", () => {
  const view = mount();
  expect(view.ids()).toHaveLength(12);
  const retained = Array.from({ length: 11 }, (_, index) => `c${index + 9}`).map(id => [id, view.header(id)] as const);
  view.scroll(880);
  expect(view.ids()).toEqual(Array.from({ length: 12 }, (_, index) => `c${index + 9}`));
  for (const [id, element] of retained) expect(view.header(id)).toBe(element);
  expect(view.mounted).toEqual(["c20"]);
  expect(view.destroyed).toEqual(["c8"]);
});

it("preserves group identity and full group geometry while pinned headers remain mounted", () => {
  const view = mount({ columns: column => [
    { ...column("left"), pinned: "left" },
    ...Array.from({ length: 6 }, (_, group) => ({
      groupId: `g${group}`, headerName: `Group ${group}`,
      children: Array.from({ length: 10 }, (_, index) => column(`c${group * 10 + index}`))
    })),
    { ...column("right"), pinned: "right" }
  ] });
  const center = view.grid.skeleton.headerRowContainers.center;
  const group = center.querySelector<HTMLElement>('[data-group-id="g1"]')!;
  const left = view.header("left", "left");
  const right = view.header("right", "right");
  view.scroll(880);
  expect(center.querySelector('[data-group-id="g1"]')).toBe(group);
  expect(group.style.left).toBe("800px");
  expect(group.style.width).toBe("800px");
  expect(center.querySelector('[data-group-id="g2"]')).not.toBeNull();
  expect(view.header("left", "left")).toBe(left);
  expect(view.header("right", "right")).toBe(right);
  expect(view.mounted).toEqual(["c20"]);
  expect(view.destroyed).toEqual(["c8"]);
});

it("preserves native input draft, selection and focus while inserting adjacent headers", () => {
  const view = mount();
  const input = view.header("c10").querySelector("input")!;
  input.value = "draft";
  input.focus();
  input.setSelectionRange(1, 3);
  view.scroll(880);
  expect(view.header("c10").querySelector("input")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  expect(input.value).toBe("draft");
  expect(view.ids()).toContain("c20");
  expect(view.mounted).toEqual(["c20"]);
});

it("leaves retained sort SVGs and pinned presentation untouched", () => {
  const view = mount({ columns: column => [
    { ...column("left"), pinned: "left", sortable: true },
    ...Array.from({ length: 60 }, (_, index) => ({ ...column(`c${index}`), sortable: true })),
    { ...column("right"), pinned: "right" }
  ] });
  view.grid.api.sorting.setModel([{ colId: "left", direction: "asc" }, { colId: "c10", direction: "desc" }]);
  const pinned = view.header("left", "left");
  const pinnedSort = pinned.querySelector(".mach-sort-indicator svg");
  const retainedSort = view.header("c10").querySelector(".mach-sort-indicator svg");
  const tabs = new MutationObserver(() => undefined);
  tabs.observe(view.grid.skeleton.headerEl, { subtree: true, attributeFilter: ["tabindex"] });
  expect(retainedSort).not.toBeNull();
  view.scroll(880);
  const tabWrites = tabs.takeRecords();
  tabs.disconnect();
  expect(tabWrites).toHaveLength(0);
  expect(view.header("c10").querySelector(".mach-sort-indicator svg")).toBe(retainedSort);
  expect(pinned.querySelector(".mach-sort-indicator svg")).toBe(pinnedSort);
  const stops = Array.from(view.grid.skeleton.headerEl.querySelectorAll<HTMLElement>(".mach-header-cell--leaf")).filter(cell => cell.tabIndex === 0);
  expect(stops).toEqual([pinned]);
});

it("does not re-enumerate stable wide groups during consecutive one-column scrolls", () => {
  const view = mount({ columns: column => Array.from({ length: 2 }, (_, group) => ({
    groupId: `g${group}`, headerName: `Group ${group}`,
    children: Array.from({ length: 100 }, (_, index) => column(`c${group * 100 + index}`))
  })) });
  const group = view.grid.skeleton.headerRowContainers.center.querySelector<HTMLElement>('[data-group-id="g0"]')!;
  const enumerate = vi.spyOn(ColumnGroup.prototype, "getLeafColumns");
  for (let step = 1; step <= 6; step++) view.scroll(800 + step * 80);
  expect(enumerate).not.toHaveBeenCalled();
  expect(view.grid.skeleton.headerRowContainers.center.querySelector('[data-group-id="g0"]')).toBe(group);
  expect(group.style.width).toBe("8000px");
});

it("resizes retained group headers from the width index without enumerating leaves", () => {
  const view = mount({ columns: column => [
    column("lead"),
    { groupId: "wide", children: Array.from({ length: 100 }, (_, index) => column(`c${index}`)) }
  ] });
  const group = view.grid.skeleton.headerRowContainers.center.querySelector<HTMLElement>('[data-group-id="wide"]')!;
  const enumerate = vi.spyOn(ColumnGroup.prototype, "getLeafColumns");
  view.grid.api.columns.setWidth("lead", 120);
  for (let step = 1; step <= 6; step++) view.grid.api.columns.setWidth("c6", 80 + step * 20);
  expect(enumerate).not.toHaveBeenCalled();
  expect([group.style.left, group.style.width, group.getAttribute("aria-colspan")]).toEqual(["120px", "8120px", "100"]);
});

it("rebuilds split group bounds after moving, hiding and pinning leaves", () => {
  const { grid } = mount({ columns: column => [
    { ...column("lead"), pinned: "left" },
    { groupId: "outer", children: [
      { ...column("left"), pinned: "left" },
      { groupId: "inner", children: [column("c0"), column("c1"), { ...column("right"), headerName: "R", pinned: "right" }] }
    ] }
  ] });
  const bounds = (pane: "left" | "center" | "right", id: string) => {
    const cell = grid.skeleton.headerRowContainers[pane].querySelector<HTMLElement>(`[data-group-id="${id}"]`);
    return cell && [cell.style.left, cell.style.width, cell.getAttribute("aria-colspan")];
  };
  expect(bounds("left", "outer")).toEqual(["80px", "80px", "1"]);
  expect(bounds("center", "inner")).toEqual(["0px", "160px", "2"]);
  expect(bounds("right", "inner")).toEqual(["0px", "80px", "1"]);

  grid.api.columns.move("c1", 0);
  grid.api.columns.setVisible("c0", false);
  grid.api.columns.setPinned("c1", "left");
  grid.api.columns.setWidth("lead", 100);
  grid.api.columns.setWidth("c1", 120);
  expect(bounds("left", "outer")).toEqual(["100px", "200px", "2"]);
  expect(bounds("left", "inner")).toEqual(["180px", "120px", "1"]);
  expect(bounds("center", "inner")).toBeNull();
  expect(bounds("right", "inner")).toEqual(["0px", "80px", "1"]);
});

it("retains only the focused out-of-window owner, then releases it on blur", async () => {
  const view = mount();
  const input = view.header("c8").querySelector("input")!;
  input.focus();
  input.value = "draft";
  view.scroll(880);
  expect(view.ids()).toHaveLength(13);
  expect(view.ids()).toContain("c20");
  expect(document.activeElement).toBe(input);
  expect(view.destroyed).toEqual([]);
  input.blur();
  await Promise.resolve();
  expect(view.ids()).toHaveLength(12);
  expect(view.destroyed).toEqual(["c8"]);
});

it.each(["resize", "drag"] as const)("keeps an out-of-window %s owner until its pointer interaction ends", async mode => {
  const view = mount();
  const cell = view.header("c8");
  if (mode === "resize") cell.querySelector<HTMLElement>(".mach-header-resize")!.dispatchEvent(pointer("pointerdown"));
  else {
    cell.dispatchEvent(pointer("pointerdown"));
    window.dispatchEvent(pointer("pointermove", 180));
  }
  view.scroll(880);
  expect(cell.isConnected).toBe(true);
  expect(view.ids()).toHaveLength(13);
  expect(view.destroyed).toEqual([]);
  window.dispatchEvent(pointer("pointercancel", 180));
  await Promise.resolve();
  expect(view.ids()).toHaveLength(12);
  expect(view.destroyed).toEqual(["c8"]);
});

it("cleans a disjoint window exactly once and assigns a new tab stop", () => {
  const view = mount();
  view.scroll(2560);
  expect(view.ids()).toHaveLength(12);
  expect(view.mounted).toHaveLength(12);
  expect(view.destroyed).toHaveLength(12);
  const stops = Array.from(view.grid.skeleton.headerEl.querySelectorAll<HTMLElement>(".mach-header-cell--leaf")).filter(cell => cell.tabIndex === 0);
  expect(stops).toEqual([view.header(view.ids()[0])]);
  view.grid.destroy();
  expect(view.allCreated.every(token => view.disposeCounts.get(token) === 1)).toBe(true);
});

it("remounts headers on renderer/schema replacement even when column IDs stay the same", () => {
  const view = mount();
  const old = view.header("c10");
  const token = Number(old.querySelector<HTMLElement>("input")!.dataset.instance);
  view.grid.api.columns.setDefinitions(Array.from({ length: 60 }, (_, index) => view.column(`c${index}`)));
  expect(view.header("c10")).not.toBe(old);
  expect(view.disposeCounts.get(token)).toBe(1);
  view.grid.destroy();
  expect(view.allCreated.every(instance => view.disposeCounts.get(instance) === 1)).toBe(true);
});

it.each(["mount", "destroy"] as const)("abandons an old window pass if a header %s callback replaces the schema", stage => {
  let armed = false;
  const replace = (api: GridApi) => api.columns.setDefinitions([{ field: "replacement", width: 80 }]);
  const view = mount({
    onMount: (id, api) => { if (armed && stage === "mount" && id === "c20") { armed = false; replace(api); } },
    onDestroy: (id, api) => { if (armed && stage === "destroy" && id === "c8") { armed = false; replace(api); } }
  });
  armed = true;
  view.scroll(880);
  expect(view.ids()).toEqual(["replacement"]);
  view.grid.destroy();
  expect(view.allCreated.every(token => view.disposeCounts.get(token) === 1)).toBe(true);
});

it.each(["hide", "pin"] as const)("keeps the current window if an entering group leaf requests a batched %s", action => {
  let armed = false;
  const view = mount({
    columns: column => Array.from({ length: 60 }, (_, index) => index === 20
      ? { groupId: "single", children: [column("c20")] }
      : column(`c${index}`)),
    onMount: (id, api) => {
      if (!armed || id !== "c20") return;
      armed = false;
      if (action === "hide") api.columns.setVisible(id, false);
      else api.columns.setPinned(id, "right");
    }
  });
  const previous = view.ids();
  const focused = view.header("c10").querySelector("input")!;
  focused.focus();
  armed = true;
  view.grid.api.batch(() => {
    view.scroll(880);
    expect(view.ids()).toEqual(previous);
    expect(document.activeElement).toBe(focused);
    expect(view.disposeCounts.get(view.allCreated[view.allCreated.length - 1])).toBe(1);
  });
  expect(armed).toBe(false);
  expect(view.ids()).not.toContain("c20");
  expect(view.grid.skeleton.headerRowContainers.center.querySelector('[data-group-id="single"]')).toBeNull();
  if (action === "pin") expect(view.header("c20", "right")).toBeTruthy();
  view.grid.destroy();
  expect(view.allCreated.every(token => view.disposeCounts.get(token) === 1)).toBe(true);
});

it.each(["mount", "destroy"] as const)("disposes each instance once if a header %s callback destroys the grid", stage => {
  let armed = false;
  const view = mount({
    onMount: (id, api) => { if (armed && stage === "mount" && id === "c20") api.destroy(); },
    onDestroy: (id, api) => { if (armed && stage === "destroy" && id === "c8") api.destroy(); }
  });
  armed = true;
  view.scroll(880);
  expect(view.grid.api.isDestroyed()).toBe(true);
  expect(view.allCreated.every(token => view.disposeCounts.get(token) === 1)).toBe(true);
});
