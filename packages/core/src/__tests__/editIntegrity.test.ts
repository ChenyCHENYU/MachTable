// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createGrid, type GridOptions } from "../index";

interface Row { id: string; name: string; status: string }
function grid(options: Partial<GridOptions<Row>> = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 360 } });
  const api = createGrid<Row>(host, {
    rowKey: "id",
    columnDefs: [{ field: "name", editable: true }],
    rowData: ["1", "2"].map(id => ({ id, name: "A", status: "open" })),
    ...options
  });
  onTestFinished(() => { api.destroy(); host.remove(); });
  const edit = (value: string, rowIndex = 0) => {
    expect(api.editing.startCell({ rowIndex, colId: "name" })).toBe(true);
    host.querySelector<HTMLInputElement>(".mach-editor-input")!.value = value;
    void api.editing.stop();
  };
  return { api, host, edit };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe("editing integrity", () => {
  it.each(["update", "same reference", "reinsert"] as const)("acknowledges only surviving targets after transaction %s", async mode => {
    const { api, edit } = grid();
    edit("B");
    edit("B", 1);
    const pending = deferred();
    const saving = api.editing.save(() => pending.promise);
    const before = api.rows.getById("1")!.data!;
    const next = mode === "same reference" ? before : { ...before };
    next.name = "C";
    if (mode === "reinsert") api.rows.transact({ remove: [before], add: [next], addIndex: 0 });
    else api.rows.transact({ update: [next] });
    pending.resolve();
    expect((await saving).saved).toHaveLength(2);
    expect(api.editing.getDirtyRowIds()).toEqual([]);
    expect(api.editing.rollback()).toBe(false);
    expect(next.name).toBe("C");
  });

  it("keeps a replacement's new edit even when equal to the old submitted value", async () => {
    const { api, edit } = grid();
    edit("B");
    const pending = deferred();
    const saving = api.editing.save(() => pending.promise);
    api.rows.transact({ update: [{ id: "1", name: "C", status: "open" }] });
    edit("B");
    pending.resolve();
    await saving;
    expect(api.editing.getChanges()[0]?.cells[0]).toMatchObject({ originalValue: "C", value: "B" });
  });

  it("ignores superseded acknowledgements only for the successfully saved rows", async () => {
    const { api, edit } = grid();
    edit("B");
    edit("B", 1);
    const pending = deferred();
    const first = api.editing.save(() => pending.promise);
    edit("C");
    edit("C", 1);
    await api.editing.save(() => ({ savedRowIds: ["1"] }));
    pending.resolve();
    await first;
    expect(api.editing.getDirtyRowIds()).toEqual(["2"]);
    expect(api.editing.getChanges()[0].cells[0]).toMatchObject({ originalValue: "B", value: "C" });
    api.editing.rollback();
    expect(api.rows.getById("1")?.data?.name).toBe("C");
    expect(api.rows.getById("2")?.data?.name).toBe("B");
  });

  it.each(["cell", "fullRow"] as const)("preserves a failed %s editor and commits only after a successful retry", async editType => {
    const onGridError = vi.fn();
    const el = document.createElement("input");
    const { api, host } = grid({
      editType,
      suppressWarnings: true,
      onGridError,
      columnDefs: [
        { field: "name", editable: true },
        { field: "status", editable: true, cellEditor: () => ({ el, getValue() {
          if (!el.value) throw new Error("Required");
          return el.value;
        } }) }
      ]
    });
    expect(api.editing.startCell({ rowIndex: 0, colId: "status" })).toBe(true);
    if (editType === "fullRow") host.querySelector<HTMLInputElement>(".mach-editor-input")!.value = "B";
    expect(await api.editing.commit()).toBe(false);
    expect(onGridError).toHaveBeenCalledOnce();
    expect(el.getAttribute("aria-invalid")).toBe("true");
    expect(el.isConnected).toBe(true);
    expect(api.rows.getById("1")?.data).toMatchObject({ name: "A", status: "open" });
    expect(api.editing.getChanges()).toHaveLength(0);
    el.value = "closed";
    expect(await api.editing.commit()).toBe(true);
    expect(api.rows.getById("1")?.data).toMatchObject({ name: editType === "fullRow" ? "B" : "A", status: "closed" });
  });

  it("removes discarded history while preserving independent edits", () => {
    const { api, edit } = grid({ columnDefs: [{ field: "name", editable: true, valueSetter: ({ data, newValue }) => {
      data.name = newValue;
      return true;
    } }] });
    edit("untouched", 1);
    edit("B");
    edit("C");
    expect(api.editing.rollback(["1"])).toBe(true);
    expect(api.editing.undo()).toBe(true);
    expect(api.rows.getById("1")?.data?.name).toBe("A");
    expect(api.rows.getById("2")?.data?.name).toBe("A");
    expect(api.editing.canUndo()).toBe(false);
    expect(api.editing.getChanges()).toHaveLength(0);
  });

  it("keeps the undo and redo cursors at a rejected write for retry", () => {
    let locked = false;
    const { api, edit } = grid({ columnDefs: [{ field: "name", editable: true, valueSetter: ({ data, newValue }) => {
      if (locked) return false;
      data.name = newValue;
      return true;
    } }] });
    edit("B");
    locked = true;
    expect(api.editing.undo()).toBe(false);
    expect(api.editing.canRedo()).toBe(false);
    locked = false;
    expect(api.editing.undo()).toBe(true);
    locked = true;
    expect(api.editing.redo()).toBe(false);
    expect(api.editing.canUndo()).toBe(false);
    locked = false;
    expect(api.editing.redo()).toBe(true);
    expect(api.rows.getById("1")?.data?.name).toBe("B");
  });
});
