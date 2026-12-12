// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createGrid } from "../index";
import { createRemoteSelection } from "../adapter";

type Row = { id: string; locked?: boolean };
const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

function setup(pageOnly = false) {
  const host = document.body.appendChild(document.createElement("div"));
  let rows: Row[] = [{ id: "a", locked: true }, { id: "b" }];
  const api = createGrid<Row>(host, {
    rowKey: "id", rowSelection: "multiple", rowData: rows,
    columnDefs: [{ field: "id", checkboxSelection: true, selectable: ({ data }) => !data?.locked }]
  });
  disposers.push(() => { api.destroy(); host.remove(); });
  const published = vi.fn();
  const remote = createRemoteSelection<Row>(row => row.id, () => rows, () => api, () => pageOnly, () => published(remote.snapshot()));
  api.on("selectionChanged", remote.onSelectionChanged);
  const accept = (next: Row[]) => {
    rows = next;
    remote.acceptPage(new Map(next.map(row => [row.id, row])));
  };
  const render = () => {
    api.rows.setData(rows);
    remote.syncVisibleSelection();
  };
  return { api, remote, accept, render, published };
}

it("only publishes valid keys and never rejects a newer page against previous same-ID data", () => {
  const { remote, accept, render, published } = setup();
  remote.setKeys(["other", "a", "b"]);
  expect(published).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ selectedKeys: ["other", "b"] }));
  accept([{ id: "a" }, { id: "b", locked: true }]);
  remote.applySelectionState({ mode: "explicit", selectedKeys: ["a", "b", "other"] });
  expect(remote.snapshot().selectedKeys).toEqual(["a", "b", "other"]);
  render();
  expect(remote.snapshot(true).selectedKeys).toEqual(["a", "other"]);
  expect(remote.snapshot().selectedRows).toEqual([{ id: "a" }]);
  remote.clearSelection();
  expect(remote.snapshot().selectedKeys).toEqual([]);
});

it("does not turn a temporary lock into a permanent allMatching user exclusion", () => {
  const { api, remote, accept, render } = setup();
  remote.selectAllMatching();
  expect(remote.snapshot().selectedRows).toEqual([{ id: "b" }]);
  api.selection.clear();
  expect(remote.snapshot().selectionState).toEqual({ mode: "allMatching", excludedKeys: ["b"] });
  accept([{ id: "a" }, { id: "b" }]);
  render();
  expect(api.selection.getIds()).toEqual(["a"]);
  expect(remote.snapshot().selectedRows).toEqual([{ id: "a" }]);
});

it.each([false, true])("replaces only the intended selection scope, pageOnly=%s", (pageOnly) => {
  const { api, remote, accept, render } = setup(pageOnly);
  api.selection.setById("b");
  accept([{ id: "c" }]);
  render();
  api.selection.setById("c");
  expect(remote.snapshot().selectedKeys).toEqual(pageOnly ? ["c"] : ["b", "c"]);
});
