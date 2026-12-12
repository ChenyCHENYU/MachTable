import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { GridApi, PaginationChangedEvent, SortChangedEvent } from "@agile-team/mach-table";
import { useMachTableQuery, type MachTablePageResult, type UseMachTableQueryOptions, type UseMachTableQueryReturn } from "../useMachTableQuery";

type Row = { id: string };
const disposers: (() => Promise<void>)[] = [];
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => { for (const dispose of disposers.splice(0)) await dispose(); document.body.textContent = ""; });

function deferred() {
  let resolve!: (result: MachTablePageResult<Row>) => void;
  const promise = new Promise<MachTablePageResult<Row>>((done) => { resolve = done; });
  return { promise, resolve };
}

async function setup(options: Partial<UseMachTableQueryOptions<Row, { status: string }>> = {}) {
  let query = { status: "old" };
  const request = vi.fn<UseMachTableQueryOptions<Row, { status: string }>["request"]>();
  const onSuccess = vi.fn();
  let remote!: UseMachTableQueryReturn<Row>;
  function Harness() {
    remote = useMachTableQuery({ query, request, onSuccess, rowKey: "id", initialPage: 3,
      pageSize: 2, immediate: false, ...options });
    return null;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Harness)));
  disposers.push(async () => { await act(async () => root.unmount()); });
  return {
    get remote() { return remote; }, request, onSuccess,
    async changeQuery() { query = { status: "new" }; await act(async () => root.render(createElement(Harness))); }
  };
}

describe("React remote page recovery", () => {
  it.each(["auto", "manual"] as const)("keeps a layout-effect submission ahead of the same render's source watcher in %s mode", async (mode) => {
    type Criteria = { status: string };
    const request = vi.fn<UseMachTableQueryOptions<Row, Criteria>["request"]>(async ({ query }) =>
      ({ rows: [{ id: query.status }], total: 1 }));
    let remote!: UseMachTableQueryReturn<Row>;
    let submission: Promise<boolean> | undefined;

    function Harness({ query, submit }: { query: Criteria; submit?: string }) {
      remote = useMachTableQuery({ query, rowKey: "id", immediate: false, mode, request });
      useLayoutEffect(() => {
        if (submit) submission = remote.submitQuery({ status: submit });
      }, [submit]);
      return null;
    }

    const root = createRoot(document.createElement("div"));
    disposers.push(async () => { await act(async () => root.unmount()); });
    await act(async () => root.render(createElement(Harness, { query: { status: "initial" } })));
    await act(async () => root.render(createElement(Harness, { query: { status: "earlier" }, submit: "submitted" })));
    await expect(submission).resolves.toBe(true);
    expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["submitted"]);
    await act(async () => root.render(createElement(Harness, { query: { status: "later" } })));
    if (mode === "manual") await act(async () => remote.retry());
    expect(remote.rows).toEqual([{ id: "later" }]);
    expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["submitted", "later"]);
  });

  it("submits one detached query from page one, carrying it through paging and retry until the source changes", async () => {
    const fixture = await setup();
    const { request, onSuccess } = fixture;
    const firstPage = deferred();
    const criteria = { status: "submitted" };
    request.mockReturnValueOnce(firstPage.promise);
    await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["prior"] }));
    await act(async () => {
      const submission = fixture.remote.submitQuery(criteria);
      criteria.status = "edited later";
      expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ page: 1, query: { status: "submitted" } }));
      firstPage.resolve({ rows: [{ id: "first" }], total: 4 });
      expect(await submission).toBe(true);
    });
    expect(fixture.remote.selectedKeys).toEqual([]);
    expect(fixture.remote.page).toBe(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);

    request.mockResolvedValueOnce({ rows: [{ id: "second" }], total: 4 });
    await act(async () => fixture.remote.bindings.onPaginationChanged?.({ page: 2, pageSize: 2 } as PaginationChangedEvent<Row>));
    expect(fixture.remote.rows).toEqual([{ id: "second" }]);
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, query: { status: "submitted" } }));

    request.mockRejectedValueOnce(new Error("transport failed"));
    await act(async () => { expect(await fixture.remote.submitQuery(criteria)).toBe(false); });
    expect(fixture.remote.rows).toEqual([{ id: "second" }]);
    request.mockResolvedValueOnce({ rows: [], total: 0 });
    await act(async () => fixture.remote.retry());
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, query: { status: "edited later" } }));

    request.mockResolvedValueOnce({ rows: [{ id: "external" }], total: 1 });
    await fixture.changeQuery();
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, query: { status: "new" } }));
    expect(fixture.remote.rows).toEqual([{ id: "external" }]);
  });

  it("settles replaced and aborted submissions promptly, and accepts an empty page", async () => {
    const fixture = await setup({ mode: "manual", clearSelectionOnQueryChange: false });
    const pending = deferred();
    fixture.request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ rows: [], total: 0 });
    await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["prior"] }));
    await act(async () => {
      const replaced = fixture.remote.submitQuery({ status: "stale" });
      const accepted = fixture.remote.submitQuery({ status: "empty" });
      expect(await replaced).toBe(false);
      expect(await accepted).toBe(true);
      pending.resolve({ rows: [{ id: "stale" }], total: 1 });
    });
    expect(fixture.remote.selectedKeys).toEqual(["prior"]);
    expect(fixture.remote.rows).toEqual([]);
    expect(fixture.onSuccess).toHaveBeenCalledTimes(1);

    fixture.request.mockReturnValueOnce(deferred().promise);
    await act(async () => {
      const canceled = fixture.remote.submitQuery({ status: "cancel me" });
      fixture.remote.abort();
      expect(await canceled).toBe(false);
    });
    expect(fixture.remote.loading).toBe(false);
    expect(fixture.remote.error).toBeNull();
  });

  it("does not overwrite a newer submission started by a transport's abort listener", async () => {
    const fixture = await setup();
    let newest!: Promise<boolean>;
    fixture.request.mockImplementationOnce(({ signal }) => {
      signal.addEventListener("abort", () => { newest = fixture.remote.submitQuery({ status: "newest" }); }, { once: true });
      return deferred().promise;
    }).mockResolvedValueOnce({ rows: [{ id: "newest" }], total: 1 });
    await act(async () => {
      const first = fixture.remote.submitQuery({ status: "first" });
      const replaced = fixture.remote.submitQuery({ status: "replaced" });
      expect(await first).toBe(false);
      expect(await replaced).toBe(false);
      expect(await newest).toBe(true);
    });
    expect(fixture.request.mock.calls.map(([{ query }]) => query.status)).toEqual(["first", "newest"]);
    expect(fixture.remote.rows).toEqual([{ id: "newest" }]);
  });

  it.each([0, 25])("keeps a newer request started during sort cancellation with debounce %i", async (debounceMs) => {
    const { remote, request } = await setup({ debounceMs });
    let newest!: Promise<boolean>;
    request.mockImplementationOnce(({ signal }) => {
      signal.addEventListener("abort", () => { newest = remote.submitQuery({ status: "newest" }); }, { once: true });
      return deferred().promise;
    }).mockResolvedValue({ rows: [{ id: "newest" }], total: 1 });

    vi.useFakeTimers();
    try {
      await act(async () => {
        const first = remote.submitQuery({ status: "first" });
        remote.bindings.onSortChanged?.({ sortModel: [{ colId: "id", direction: "asc" }] } as SortChangedEvent<Row>);
        await vi.advanceTimersByTimeAsync(debounceMs);
        expect(await first).toBe(false);
        expect(await newest).toBe(true);
        expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["first", "newest"]);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps accepted state when the observer fails and detaches request input", async () => {
    const failure = new Error("notification failure");
    const reported = vi.spyOn(console, "error").mockImplementation(() => {});
    const input = { status: "before" };
    const onError = vi.fn();
    const fixture = await setup({
      query: input, initialPage: 1, onError, onSuccess: async () => { throw failure; },
      showTotal: false, showPageSizeSelector: false, showPageJump: true
    });
    const pendingPage = deferred();
    fixture.request.mockReturnValue(pendingPage.promise);
    await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["first"] }));
    await act(async () => {
      const pending = fixture.remote.reload();
      input.status = "after";
      expect(fixture.request.mock.lastCall?.[0].query.status).toBe("before");
      pendingPage.resolve({ rows: [{ id: "first" }], total: 10 });
      await pending;
    });

    expect(fixture.remote.error).toBeNull();
    expect(fixture.remote.rows).toEqual([{ id: "first" }]);
    expect(fixture.remote.selectedRows).toEqual(fixture.remote.rows);
    expect(fixture.remote.bindings.pagination).toMatchObject({ total: 10, showTotal: false, showPageSizeSelector: false, showPageJump: true });
    await act(async () => fixture.remote.bindings.onPaginationChanged?.({ page: 2, pageSize: 2, source: "options" } as PaginationChangedEvent<Row>));
    expect(fixture.remote.page).toBe(1);
    expect(fixture.request).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    expect(reported).toHaveBeenCalledWith(expect.stringContaining("onSuccess"), failure);
    reported.mockRestore();
  });

  it("infers the complete accepted response and preserves explicit row and query types", async () => {
    type Criteria = { plant: string };
    type ReportPage = MachTablePageResult<Row> & { columns: readonly string[]; variant: "detail" };
    expectTypeOf<UseMachTableQueryOptions<Row, Criteria, ReportPage>["onSuccess"]>()
      .toEqualTypeOf<((result: ReportPage) => void) | undefined>();
    const response: ReportPage = { rows: [], total: 0, columns: ["id"], variant: "detail" };
    const query: Criteria = { plant: "CC1" };
    const onSuccess = vi.fn<(result: ReportPage) => void>();
    let remote!: UseMachTableQueryReturn<Row>;
    function Harness({ showPageJump }: { showPageJump?: boolean }) {
      const legacy = useMachTableQuery<Row, Criteria>({
        query, rowKey: "id", immediate: false, request: async () => response,
        onSuccess: (result) => expectTypeOf(result).toEqualTypeOf<MachTablePageResult<Row>>()
      });
      expectTypeOf(legacy.rows).toEqualTypeOf<Row[]>();
      const inferred = useMachTableQuery({
        query, rowKey: "id", immediate: false, showPageJump,
        request: async (params) => {
          expectTypeOf(params.query).toEqualTypeOf<Criteria>();
          return response;
        },
        onSuccess: (result) => {
          expectTypeOf(result).toEqualTypeOf<ReportPage>();
          onSuccess(result);
        }
      });
      expectTypeOf(inferred.rows).toEqualTypeOf<Row[]>();
      remote = inferred;
      return null;
    }
    const root = createRoot(document.createElement("div"));
    disposers.push(async () => { await act(async () => root.unmount()); });
    await act(async () => root.render(createElement(Harness)));
    expect(remote.bindings.pagination).not.toHaveProperty("showPageJump", true);
    await act(async () => root.render(createElement(Harness, { showPageJump: true })));
    expect(remote.bindings.pagination).toHaveProperty("showPageJump", true);
    await act(async () => { await remote.reload(); });
    expect(remote.rows).toEqual(response.rows);
    expect(onSuccess.mock.calls[0]?.[0]).toBe(response);
  });

  it("reloads the last valid page once without publishing an empty page or pruning selection", async () => {
    const fixture = await setup({ selectionScope: "page" });
    const { request, onSuccess } = fixture;
    const existing = { id: "shared" };
    request.mockResolvedValueOnce({ rows: [existing], total: 5 });
    await act(async () => { await fixture.remote.reload(); });
    await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["shared"] }));
    const recovered = deferred();
    request.mockResolvedValueOnce({ rows: [], total: 4 }).mockReturnValueOnce(recovered.promise);
    let pending!: Promise<void>;
    await act(async () => { pending = fixture.remote.reload(); });
    expect(request).toHaveBeenCalledTimes(3);
    expect(fixture.remote.rows).toEqual([existing]);
    expect(fixture.remote.selectedKeys).toEqual(["shared"]);
    expect(fixture.remote.page).toBe(3);
    expect(fixture.remote.loading).toBe(true);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    const result = { rows: [{ id: "shared" }, { id: "last" }], total: 4 };
    await act(async () => { recovered.resolve(result); await pending; });
    expect(request.mock.calls.map(([params]) => params.page)).toEqual([3, 3, 2]);
    expect(fixture.remote.page).toBe(2);
    expect(fixture.remote.total).toBe(4);
    expect(fixture.remote.rows).toEqual(result.rows);
    expect(fixture.remote.selectedKeys).toEqual(["shared"]);
    expect(fixture.remote.selectedRows[0]).toBe(result.rows[0]);
    expect(onSuccess).toHaveBeenLastCalledWith(result);
    expect(onSuccess).toHaveBeenCalledTimes(2);
    expect(fixture.remote.loading).toBe(false);
  });

  it("jumps across multiple removed pages and normalizes a completely empty result without another request", async () => {
    const fixture = await setup({ initialPage: 9 });
    const { request } = fixture;
    request.mockResolvedValueOnce({ rows: [], total: 3 }).mockResolvedValueOnce({ rows: [{ id: "last" }], total: 3 });
    await act(async () => { await fixture.remote.reload(); });
    expect(request.mock.calls.map(([params]) => params.page)).toEqual([9, 2]);
    expect(fixture.remote.page).toBe(2);
    request.mockResolvedValueOnce({ rows: [], total: 0 });
    await act(async () => { await fixture.remote.reload(); });
    expect(request).toHaveBeenCalledTimes(3);
    expect(fixture.remote.page).toBe(1);
    expect(fixture.remote.rows).toEqual([]);
    expect(fixture.remote.total).toBe(0);
  });

  it("bounds recovery when totals keep shrinking and lets explicit retry recover", async () => {
    const fixture = await setup({ initialPage: 9 });
    const { request, onSuccess } = fixture;
    request.mockResolvedValueOnce({ rows: [{ id: "kept" }], total: 17 });
    await act(async () => { await fixture.remote.reload(); });
    await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["kept"] }));
    request.mockResolvedValueOnce({ rows: [], total: 10 }).mockResolvedValueOnce({ rows: [], total: 4 });
    await act(async () => { await fixture.remote.reload(); });
    expect(request.mock.calls.map(([params]) => params.page)).toEqual([9, 9, 5]);
    expect(fixture.remote.error).toBeInstanceOf(RangeError);
    expect(fixture.remote.rows).toEqual([{ id: "kept" }]);
    expect(fixture.remote.page).toBe(9);
    expect(fixture.remote.total).toBe(17);
    expect(fixture.remote.selectedKeys).toEqual(["kept"]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce({ rows: [], total: 4 }).mockResolvedValueOnce({ rows: [{ id: "fresh" }], total: 4 });
    await act(async () => { await fixture.remote.retry(); });
    expect(fixture.remote.error).toBeNull();
    expect(fixture.remote.page).toBe(2);
    expect(fixture.remote.rows).toEqual([{ id: "fresh" }]);
  });

  it("cancels recovery on a new query even when the backend ignores its signal", async () => {
    const fixture = await setup({ initialPage: 9 });
    const { request, onSuccess } = fixture;
    const recovered = deferred();
    request.mockResolvedValueOnce({ rows: [], total: 10 }).mockReturnValueOnce(recovered.promise)
      .mockResolvedValueOnce({ rows: [{ id: "new" }], total: 1 });
    let pending!: Promise<void>;
    await act(async () => { pending = fixture.remote.reload(); });
    expect(request).toHaveBeenCalledTimes(2);
    await fixture.changeQuery();
    await act(async () => { await pending; });
    await act(async () => { recovered.resolve({ rows: [{ id: "stale" }], total: 10 }); });
    expect(request.mock.calls.map(([params]) => params.page)).toEqual([9, 5, 1]);
    expect(fixture.remote.page).toBe(1);
    expect(fixture.remote.rows).toEqual([{ id: "new" }]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("does not start recovery for an obsolete response", async () => {
    const fixture = await setup({ initialPage: 9 });
    const { request, onSuccess } = fixture;
    const old = deferred();
    request.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ rows: [{ id: "new" }], total: 1 });
    let pending!: Promise<void>;
    await act(async () => { pending = fixture.remote.reload(); });
    await act(async () => { await fixture.remote.reload({ resetPage: true }); await pending; });
    await act(async () => { old.resolve({ rows: [], total: 10 }); });
    expect(request).toHaveBeenCalledTimes(2);
    expect(fixture.remote.rows).toEqual([{ id: "new" }]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it.each([
    { rows: [{ id: "duplicate" }, { id: "duplicate" }], total: 4 },
    { rows: [{ id: "impossible" }], total: 0 },
    { rows: [], total: -1 }
  ])("keeps the accepted state when recovery returns invalid rows or totals", async (invalid) => {
    const fixture = await setup({ selectionScope: "page" });
    const { request, onSuccess } = fixture;
    request.mockResolvedValueOnce({ rows: [{ id: "kept" }], total: 5 });
    await act(async () => { await fixture.remote.reload(); });
    await act(async () => fixture.remote.applySelectionState({ mode: "explicit", selectedKeys: ["kept"] }));
    request.mockResolvedValueOnce({ rows: [], total: 4 }).mockResolvedValueOnce(invalid);
    await act(async () => { await fixture.remote.reload(); });
    expect(fixture.remote.error).toBeInstanceOf(Error);
    expect(fixture.remote.page).toBe(3);
    expect(fixture.remote.total).toBe(5);
    expect(fixture.remote.rows).toEqual([{ id: "kept" }]);
    expect(fixture.remote.selectedKeys).toEqual(["kept"]);
    expect(request).toHaveBeenCalledTimes(3);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("aborts manual recovery without refetching and safely consumes a late backend rejection", async () => {
    const fixture = await setup({ mode: "manual" });
    const { request, onSuccess } = fixture;
    let reject!: (error: Error) => void;
    const recovered = new Promise<MachTablePageResult<Row>>((_, fail) => { reject = fail; });
    request.mockResolvedValueOnce({ rows: [], total: 4 }).mockReturnValueOnce(recovered);
    let pending!: Promise<void>;
    await act(async () => { pending = fixture.remote.reload(); });
    expect(request).toHaveBeenCalledTimes(2);
    await fixture.changeQuery();
    await act(async () => { await pending; reject(new Error("late server failure")); });
    expect(request.mock.calls[1][0].signal.aborted).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(fixture.remote.page).toBe(1);
    expect(fixture.remote.error).toBeNull();
    expect(fixture.remote.loading).toBe(false);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it.each(["query", "page", "sort", "filter", "quick"] as const)("invalidates manual %s changes without issuing another request", async (change) => {
    const fixture = await setup({ mode: "manual" });
    const { request, onSuccess } = fixture;
    const old = deferred();
    request.mockReturnValueOnce(old.promise);
    let pending!: Promise<void>;
    await act(async () => { pending = fixture.remote.reload(); });
    if (change === "query") await fixture.changeQuery();
    else await act(async () => {
      if (change === "quick") fixture.remote.setQuickFilterText("new");
      if (change === "page") fixture.remote.bindings.onPaginationChanged?.({ page: 2, pageSize: 2 } as PaginationChangedEvent<Row>);
      if (change === "sort") fixture.remote.bindings.onSortChanged?.({ sortModel: [{ colId: "id", direction: "asc" }] } as SortChangedEvent<Row>);
      if (change === "filter") fixture.remote.bindings.onFilterChanged?.({
        type: "filterChanged", advancedFilterModel: null,
        filterModel: { id: { type: "text", conditions: [{ match: "contains", value: "new" }] } },
        api: { filtering: { getQuickText: () => null }, selection: { clear: vi.fn() } } as unknown as GridApi<Row>
      });
    });
    expect(request.mock.calls[0][0].signal.aborted).toBe(true);
    await act(async () => { await pending; old.resolve({ rows: [{ id: "old" }], total: 10 }); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(fixture.remote.rows).toEqual([]);
    expect(fixture.remote.loading).toBe(false);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("keeps a fresh manual reload when the mounted grid echoes submitted criteria", async () => {
    const fixture = await setup({ mode: "manual" });
    const { request, onSuccess } = fixture;
    await act(async () => fixture.remote.setQuickFilterText("new"));
    const result = deferred();
    request.mockReturnValueOnce(result.promise);
    let pending!: Promise<void>;
    await act(async () => { pending = fixture.remote.reload(); });
    await act(async () => fixture.remote.bindings.onFilterChanged?.({
      type: "filterChanged", filterModel: {}, advancedFilterModel: null,
      api: { isDestroyed: () => false, filtering: { getQuickText: () => "new" }, selection: { clear: vi.fn(), setRows: vi.fn() } } as unknown as GridApi<Row>
    }));
    expect(request.mock.calls[0][0].signal.aborted).toBe(false);
    await act(async () => { result.resolve({ rows: [{ id: "new" }], total: 1 }); await pending; });
    expect(fixture.remote.rows).toEqual([{ id: "new" }]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});

it.each(["manual", "auto"] as const)("consumes same-render source changes on explicit %s reload", async (mode) => {
  const request = vi.fn<UseMachTableQueryOptions<Row, { status: string }>["request"]>(async ({ query }) =>
    ({ rows: [{ id: query.status }], total: 1 }));
  let remote!: UseMachTableQueryReturn<Row>;
  function Harness({ query }: { query: { status: string } }) {
    remote = useMachTableQuery({ query, rowKey: "id", immediate: false, mode, request });
    useLayoutEffect(() => {
      if (query.status === "new") void remote.reload();
    }, [query]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  disposers.push(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(createElement(Harness, { query: { status: "initial" } })));
  await act(async () => root.render(createElement(Harness, { query: { status: "new" } })));
  expect(remote.rows).toEqual([{ id: "new" }]);
  expect(request).toHaveBeenCalledOnce();
});
