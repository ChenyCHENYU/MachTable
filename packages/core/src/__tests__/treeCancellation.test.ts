// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { GridCore } from "../core/gridCore";
import type { GridOptions } from "../types/options";

interface Row { id: string; name: string }
const cores: GridCore<Row>[] = [];
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function mount(options: Partial<GridOptions<Row>>) {
  const host = document.body.appendChild(document.createElement("div"));
  const core = new GridCore<Row>(host, {
    rowKey: "id", rowNumber: false, pagination: false, treeData: true,
    columnDefs: [{ field: "name" }], rowData: [{ id: "parent", name: "Parent" }],
    isTreeRowExpandable: () => true, ...options
  });
  cores.push(core);
  return { core, api: core.api };
}

afterEach(() => {
  for (const core of cores.splice(0)) core.destroy();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("lazy tree cancellation ownership", () => {
  const cases = (["remove", "replace", "destroy", "force"] as const).flatMap(action =>
    (["resolve", "reject"] as const).map(late => ({ action, late })));

  it.each(cases)("releases a $action waiter before the transport's late $late", async ({ action, late }) => {
    const pending = deferred<readonly Row[]>();
    const loaded = vi.fn();
    const failed = vi.fn();
    const errors = vi.fn();
    let signal!: AbortSignal;
    let calls = 0;
    const { api } = mount({
      onTreeChildrenLoaded: loaded, onTreeChildrenLoadFailed: failed, onGridError: errors,
      loadTreeChildren: params => {
        if (++calls > 1) return Promise.resolve([{ id: "current", name: "Current" }]);
        signal = params.signal;
        return pending.promise;
      }
    });
    const request = api.hierarchy.loadTreeChildren("parent");
    await Promise.resolve();
    expect(calls).toBe(1);
    if (action === "remove") api.rows.transact({ remove: [{ id: "parent", name: "Parent" }] });
    else if (action === "replace") api.rows.setData([{ id: "replacement", name: "Replacement" }]);
    else if (action === "destroy") api.destroy();
    else await api.hierarchy.loadTreeChildren("parent", { force: true });

    expect(signal.aborted).toBe(true);
    expect(await Promise.race([request, tick().then(() => "still waiting")])).toEqual([]);
    if (late === "resolve") pending.resolve([{ id: "obsolete", name: "Obsolete" }]);
    else pending.reject(new Error("obsolete transport failure"));
    await tick();
    expect(api.rows.getById("obsolete")).toBeUndefined();
    expect(failed).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(loaded).toHaveBeenCalledTimes(action === "force" ? 1 : 0);
    if (action === "force") expect(api.rows.getById("current")?.data?.name).toBe("Current");
  });

  it("keeps the replacement request registered when a refresh callback cancels before registration", async () => {
    const pending = deferred<readonly Row[]>();
    const loader = vi.fn(() => pending.promise);
    const { core, api } = mount({ loadTreeChildren: loader });
    let replacement!: Promise<readonly Row[]>;
    const update = core.requestUpdate.bind(core);
    vi.spyOn(core, "requestUpdate").mockImplementationOnce(request => {
      update(request);
      replacement = api.hierarchy.loadTreeChildren("parent", { force: true });
    });
    const obsolete = api.hierarchy.loadTreeChildren("parent");
    const duplicate = api.hierarchy.loadTreeChildren("parent");
    expect(duplicate).toBe(replacement);
    expect(await Promise.race([obsolete, tick().then(() => "still waiting")])).toEqual([]);
    expect(loader).toHaveBeenCalledOnce();
    expect(api.hierarchy.isTreeRowLoading("parent")).toBe(true);
    pending.resolve([{ id: "current", name: "Current" }]);
    await expect(duplicate).resolves.toEqual([{ id: "current", name: "Current" }]);
    expect(api.hierarchy.isTreeRowLoading("parent")).toBe(false);
    expect(api.rows.getById("current")?.data?.name).toBe("Current");
  });

  it.each(["promise", "throw"] as const)("settles a cancellation triggered inside a loader returning %s", async kind => {
    const pending = deferred<readonly Row[]>();
    const errors = vi.fn();
    const failed = vi.fn();
    const { api } = mount({
      onGridError: errors, onTreeChildrenLoadFailed: failed,
      loadTreeChildren: () => {
        api.rows.setData([{ id: "replacement", name: "Replacement" }]);
        if (kind === "throw") throw new Error("obsolete loader threw after cancellation");
        return pending.promise;
      }
    });
    const request = api.hierarchy.loadTreeChildren("parent");
    expect(await Promise.race([request, tick().then(() => "still waiting")])).toEqual([]);
    if (kind === "promise") pending.reject(new Error("late rejection after synchronous cancellation"));
    await tick();
    expect(api.rows.getById("replacement")?.data?.name).toBe("Replacement");
    expect(errors).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  });

  it.each(["throw", "reject"] as const)("preserves an active loader's explicit %s failure", async kind => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = new Error("active transport failure");
    const failed = vi.fn();
    const errors = vi.fn();
    const { api } = mount({
      onTreeChildrenLoadFailed: failed, onGridError: errors,
      loadTreeChildren: () => {
        if (kind === "throw") throw failure;
        return Promise.reject(failure);
      }
    });
    await expect(api.hierarchy.loadTreeChildren("parent")).rejects.toBe(failure);
    expect(api.rows.getById("parent")?.treeLoadError).toBe(failure);
    expect(api.hierarchy.isTreeRowLoading("parent")).toBe(false);
    expect(failed).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledOnce();
  });
});
