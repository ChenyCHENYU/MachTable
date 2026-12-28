// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createGrid, validateGridOptions, type FilterModel, type GridOptions } from "../index";

type Row = { id: string; amount: number; status: string };
const rows = Array.from({ length: 6 }, (_, i) => ({ id: String(i + 1), amount: i + 1, status: i < 3 ? "a" : "b" }));
const between: FilterModel = { amount: { type: "number", operator: "and", conditions: [
  { match: "greaterThan", value: 1 }, { match: "lessThan", value: 4 }
] } };
const cleanups: (() => void)[] = [];
afterEach(() => { for (const close of cleanups.splice(0)) close(); });

function mount(extra: GridOptions<Row> = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  const api = createGrid<Row>(host, {
    rowData: rows, rowKey: "id", rowNumber: false, pagination: false, rowSelection: "multiple",
    columnDefs: [
      { colId: "sel", checkboxSelection: true, selectable: ({ data }) => data?.status !== "locked" },
      { field: "id" }, { field: "amount", filter: "number" }, { field: "status", filter: "set" }
    ], ...extra
  });
  cleanups.push(() => { api.destroy(); host.remove(); });
  api.view.flush();
  const open = (id: string) => {
    api.view.flush();
    host.querySelector<HTMLButtonElement>(`.mach-header-cell[data-col-id="${id}"] .mach-filter-btn`)!.click();
    return document.querySelector<HTMLElement>(".mach-filter-panel")!;
  };
  return { api, host, open };
}

it("reports invalid option types exactly once, including array-shaped pagination", () => {
  const issues = validateGridOptions({ enableColumnResize: 1, pagination: [], rowHeight: "px" });
  expect(issues.map(issue => issue.option).sort()).toEqual(["enableColumnResize", "pagination", "rowHeight"]);
  expect(issues.every(issue => issue.code === "INVALID_OPTION_VALUE")).toBe(true);
});

it.each(["page", "filter"])("limits both header actions to the current %s", scope => {
  const { api, host } = mount({ pagination: scope === "page" && { pageSize: 3 } });
  api.selection.setById("1");
  if (scope === "page") api.pagination.setPage(2);
  else api.filtering.setModel({ status: { type: "set", values: ["b"] } });
  api.view.flush();
  const header = host.querySelector<HTMLInputElement>(".mach-select-all")!;
  header.click();
  expect(api.selection.getIds()).toEqual(["1", "4", "5", "6"]);
  header.click();
  expect(api.selection.getIds()).toEqual(["1"]);
  api.selection.clear();
  expect(api.selection.getIds()).toEqual([]);
});

it("clears the range anchor with the selection", () => {
  const { api, host } = mount();
  const click = (i: number, shiftKey = false) => host.querySelector(`.mach-row[data-index="${i}"] [data-col-id="id"]`)!
    .dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey }));
  click(0);
  api.view.resetInteraction();
  click(2, true);
  expect(api.selection.getIds()).toEqual(["3"]);
});

it.each(["replacement", "transaction", "batch"])("reconciles locked selected rows once per %s", mode => {
  const { api } = mount();
  api.selection.setRows(rows.slice(0, 2));
  const updated = { ...rows[0], status: "locked" };
  const changed = vi.fn();
  api.on("selectionChanged", changed);
  if (mode === "replacement") api.rows.setData([updated, ...rows.slice(1)]);
  else if (mode === "transaction") api.rows.transact({ update: [updated] });
  else {
    api.rows.transactAsync({ update: [updated] });
    api.rows.flushTransactions();
  }
  expect(api.selection.getIds()).toEqual(["2"]);
  expect(api.rows.getById("1")?.selected).toBe(false);
  expect(changed).toHaveBeenCalledOnce();
  expect(changed.mock.calls[0][0]).toMatchObject({ source: "data", selectedRows: [rows[1]] });
  api.columns.setVisible("sel", false);
  api.selection.setById("1");
  expect(api.selection.getIds()).toEqual(["2"]);
});

it("preserves every condition on apply and edits only the displayed condition", () => {
  const { api, open } = mount();
  api.filtering.setModel(between);
  const changed = vi.fn();
  api.on("filterChanged", changed);
  open("amount").querySelector<HTMLButtonElement>(".mach-filter-btn-apply")!.click();
  expect(api.filtering.getModel()).toEqual(between);
  expect(api.rows.getCount()).toBe(2);
  expect(changed).not.toHaveBeenCalled();
  const input = open("amount").querySelector<HTMLInputElement>(".mach-filter-input")!;
  input.value = "0";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(api.rows.getCount()).toBe(3);
  expect(api.filtering.getModel().amount).toMatchObject({ operator: "and", conditions: [{ value: 0 }, { value: 4 }] });
});

it.each([["missing"], ["b", "a"], [null, "a"]].map(values => ({ values })))("keeps restored set values $values even when absent or covering the page", ({ values }) => {
  const { api, open } = mount();
  const model: FilterModel = { status: { type: "set", values } };
  api.filtering.setModel(model);
  const panel = open("status");
  expect(panel.querySelectorAll("input:checked")).toHaveLength(values.length);
  panel.querySelector<HTMLButtonElement>(".mach-filter-btn-apply")!.click();
  expect(api.filtering.getModel()).toEqual(model);
});

it("retains OR when changing a later condition without rewriting the first", () => {
  const { api, open } = mount();
  api.filtering.setModel({ amount: { type: "number", operator: "or", conditions: [
    { match: "equals", value: 1 }, { match: "equals", value: 4 }
  ] } });
  const panel = open("amount");
  panel.querySelectorAll<HTMLInputElement>(".mach-filter-input:not(.mach-filter-input--second)")[1].value = "6";
  panel.querySelector<HTMLButtonElement>(".mach-filter-btn-apply")!.click();
  expect(api.filtering.getModel().amount).toMatchObject({ operator: "or", conditions: [{ value: 1 }, { value: 6 }] });
  expect(api.rows.getCount()).toBe(2);
});

it("isolates filter snapshots, state and event drafts from the active projection", () => {
  const { api } = mount();
  const mutate = (model: FilterModel) => {
    if (model.amount.type === "number") model.amount.conditions[0].value = 5;
    if (model.status.type === "set") model.status.values.push("b");
  };
  const model: FilterModel = { ...between, status: { type: "set", values: ["a"] } };
  api.on("filterChanged", event => mutate(event.filterModel));
  api.filtering.setModel(model);
  mutate(api.state.get().filterModel!);
  mutate(api.filtering.getModel());
  expect(api.filtering.getModel()).toEqual(model);
  expect(api.rows.getCount()).toBe(2);
});

it("retains workbench rows, focus and scroll while recomputing move bounds", () => {
  const { api } = mount({ columnDefs: Array.from({ length: 50 }, (_, i) => ({ colId: String(i), field: "id" })) });
  api.columns.openWorkbench();
  const list = document.querySelector<HTMLElement>(".mach-column-panel-list")!;
  const items = Array.from(list.children);
  const box = items[0].querySelector<HTMLInputElement>("input")!;
  box.focus();
  list.scrollTop = 17;
  box.click();
  expect(items.every(row => row.isConnected)).toBe(true);
  expect(document.activeElement).toBe(box);
  expect(list.scrollTop).toBe(17);
  const up = items[1].querySelector<HTMLButtonElement>(".mach-column-workbench-move")!;
  expect(up.disabled).toBe(true);
  box.click();
  expect(up.disabled).toBe(false);
  up.click();
  expect(list.firstElementChild).toBe(items[1]);
  expect(up.disabled).toBe(true);
});
