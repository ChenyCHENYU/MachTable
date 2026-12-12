import { createApp, defineComponent, effectScope, h, nextTick, ref, watch } from "vue";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { GridApi, PaginationChangedEvent, SortChangedEvent } from "@agile-team/mach-table";
import { useMachTableQuery, type MachTablePageResult, type UseMachTableQueryOptions } from "../useMachTableQuery";
import { useMachTableController } from "../useMachTableController";
import { MachTable, provideMachTableConfig } from "../index";

type Row = { id: string };
const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

function deferred() {
  let resolve!: (result: MachTablePageResult<Row>) => void;
  const promise = new Promise<MachTablePageResult<Row>>((done) => { resolve = done; });
  return { promise, resolve };
}

function setup(options: Partial<UseMachTableQueryOptions<Row, { status: string }>> = {}) {
  const query = ref({ status: "old" });
  const quickFilterText = ref<string | null>(null);
  const request = vi.fn<UseMachTableQueryOptions<Row, { status: string }>["request"]>();
  const onSuccess = vi.fn();
  const scope = effectScope();
  const remote = scope.run(() => useMachTableQuery({
    query, quickFilterText, request, onSuccess, rowKey: "id", initialPage: 3,
    pageSize: 2, immediate: false, ...options
  }))!;
  disposers.push(() => scope.stop());
  return { remote, request, onSuccess, query, quickFilterText, dispose: () => scope.stop() };
}

describe("Vue explicit query submission", () => {
  it("submits an isolated snapshot once and keeps it for automatic pagination and retry", async () => {
    const { remote, request } = setup({ query: { status: "initial" } });
    expectTypeOf(remote.submitQuery).returns.toEqualTypeOf<Promise<boolean>>();
    expectTypeOf(remote.reload).returns.toEqualTypeOf<Promise<void>>();
    expectTypeOf(remote.retry).returns.toEqualTypeOf<Promise<void>>();
    expectTypeOf(remote.reset).returns.toEqualTypeOf<Promise<void>>();
    request.mockResolvedValueOnce({ rows: [{ id: "original" }], total: 8 });
    await remote.reload();
    remote.applySelectionState({ mode: "explicit", selectedKeys: ["original"] });

    const firstPage = deferred();
    request.mockReturnValueOnce(firstPage.promise);
    const criteria = { status: "submitted" };
    const complete = vi.fn();
    const submission = remote.submitQuery(criteria).then(complete);
    criteria.status = "unsubmitted edit";
    await nextTick();
    expect(complete).not.toHaveBeenCalled();
    expect(remote.page.value).toBe(1);
    expect(remote.selectedKeys.value).toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
    firstPage.resolve({ rows: [{ id: "first" }], total: 8 });
    await submission;
    expect(complete).toHaveBeenCalledExactlyOnceWith(true);
    expect(remote.rows.value).toEqual([{ id: "first" }]);

    request.mockResolvedValueOnce({ rows: [{ id: "second" }], total: 8 });
    remote.bindings.value.onPaginationChanged?.({ page: 2, pageSize: 2 } as PaginationChangedEvent<Row>);
    await vi.waitFor(() => expect(remote.rows.value).toEqual([{ id: "second" }]));
    request.mockResolvedValueOnce({ rows: [{ id: "retry" }], total: 8 });
    await remote.retry();
    expect(remote.rows.value).toEqual([{ id: "retry" }]);
    expect(request.mock.calls.map(([{ page, query }]) => [page, query.status])).toEqual([
      [3, "initial"], [1, "submitted"], [2, "submitted"], [2, "submitted"]
    ]);
  });

  it("returns false on failure, accepts an empty result, and can preserve selection", async () => {
    const { remote, request, onSuccess } = setup({ initialPage: 1, clearSelectionOnQueryChange: false });
    request.mockResolvedValueOnce({ rows: [{ id: "kept" }], total: 1 });
    await remote.reload();
    remote.applySelectionState({ mode: "explicit", selectedKeys: ["kept"] });

    const criteria = { status: "submitted" };
    request.mockRejectedValueOnce(new Error("page failed"));
    await expect(remote.submitQuery(criteria)).resolves.toBe(false);
    expect(remote.rows.value).toEqual([{ id: "kept" }]);
    expect(remote.error.value).toMatchObject({ message: "page failed" });

    const emptyPage = { rows: [], total: 0 };
    request.mockResolvedValueOnce(emptyPage);
    await expect(remote.submitQuery(criteria)).resolves.toBe(true);
    expect(remote.rows.value).toEqual([]);
    expect(remote.error.value).toBeNull();
    expect(remote.selectedKeys.value).toEqual(["kept"]);
    expect(onSuccess).toHaveBeenLastCalledWith(emptyPage);
    expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["old", "submitted", "submitted"]);
  });

  it("settles superseded, aborted and disposed submissions before uncancellable responses arrive", async () => {
    const { remote, request, onSuccess, dispose } = setup();
    const superseded = deferred();
    const aborted = deferred();
    const disposed = deferred();
    const accepted = { rows: [{ id: "accepted" }], total: 1 };
    request.mockReturnValueOnce(superseded.promise).mockResolvedValueOnce(accepted)
      .mockReturnValueOnce(aborted.promise).mockReturnValueOnce(disposed.promise);

    let cancelled: Promise<boolean> | undefined;
    const stop = watch(remote.loading, (loading) => {
      if (!loading && !cancelled && remote.rows.value[0]?.id === "accepted") {
        cancelled = remote.submitQuery({ status: "cancelled" });
      }
    }, { flush: "sync" });
    disposers.push(stop);
    const previous = remote.submitQuery({ status: "superseded" });
    await expect(remote.submitQuery({ status: "accepted" })).resolves.toBe(true);
    await expect(previous).resolves.toBe(false);
    expect(cancelled).toBeDefined();
    remote.abort();
    expect(request.mock.calls[2][0].signal.aborted).toBe(true);
    await expect(cancelled).resolves.toBe(false);
    const unmounted = remote.submitQuery({ status: "unmounted" });
    dispose();
    await expect(unmounted).resolves.toBe(false);
    await expect(remote.submitQuery({ status: "after disposal" })).resolves.toBe(false);

    for (const response of [superseded, aborted, disposed]) response.resolve({ rows: [{ id: "late" }], total: 1 });
    await nextTick();
    expect(request.mock.calls.map(([{ signal }]) => signal.aborted)).toEqual([true, false, true, true]);
    expect(remote.rows.value).toEqual(accepted.rows);
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith(accepted);
  });

  it.each(["auto", "manual"] as const)("orders deep source changes and explicit submissions within a tick in %s mode", async (mode) => {
    const { remote, request, query, dispose } = setup({ mode });
    request.mockImplementation(async ({ query }) => ({ rows: [{ id: query.status }], total: 1 }));

    query.value.status = "earlier";
    const submitter = effectScope();
    const submitted = submitter.run(() => remote.submitQuery({ status: "submitted" }));
    submitter.stop();
    await expect(submitted).resolves.toBe(true);
    expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["submitted"]);

    const pending = deferred();
    request.mockReturnValueOnce(pending.promise);
    const superseded = remote.submitQuery({ status: "pending" });
    query.value.status = "later";
    await nextTick();
    await expect(superseded).resolves.toBe(false);
    pending.resolve({ rows: [{ id: "stale" }], total: 1 });
    if (mode === "manual") await remote.retry();
    await vi.waitFor(() => expect(remote.rows.value).toEqual([{ id: "later" }]));
    expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["submitted", "pending", "later"]);

    dispose();
    query.value.status = "after disposal";
    await nextTick();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("returns to the reactive source after that source changes", async () => {
    const { remote, request, query } = setup();
    request.mockImplementation(async ({ query }) => ({ rows: [{ id: query.status }], total: 1 }));
    await expect(remote.submitQuery({ status: "submitted" })).resolves.toBe(true);
    expect(query.value).toEqual({ status: "old" });
    query.value = { status: "external" };
    await vi.waitFor(() => expect(remote.rows.value).toEqual([{ id: "external" }]));
    await remote.reload();
    expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["submitted", "external", "external"]);
  });
});

describe("Vue remote page recovery", () => {
  it("inherits the pager style, requests each user change once and restores classic without fetching", async () => {
    const variant = ref<"classic" | "numbered">("numbered");
    const request = vi.fn(async ({ page, pageSize }: { page: number; pageSize: number }) => ({
      rows: [{ id: `${page}-${pageSize}` }], total: 95
    }));
    const host = document.body.appendChild(document.createElement("div"));
    const app = createApp(defineComponent({ setup() {
      provideMachTableConfig(() => ({ defaults: { pagination: { variant: variant.value } } }));
      const remote = useMachTableQuery({ query: {}, request, rowKey: "id", initialPage: 3, pageSize: 10 });
      return () => h(MachTable, { ...remote.bindings.value, columnDefs: [{ field: "id" }] });
    } }));
    app.mount(host);
    disposers.push(() => { app.unmount(); host.remove(); });

    await vi.waitFor(() => expect(host.querySelector('[aria-current="page"]')?.textContent).toBe("3"));
    expect(request.mock.calls.map(([{ page, pageSize }]) => [page, pageSize])).toEqual([[3, 10]]);
    host.querySelector<HTMLButtonElement>(".mach-pagination-next")!.click();
    await vi.waitFor(() => expect(host.querySelector('[aria-current="page"]')?.textContent).toBe("4"));

    const size = host.querySelector<HTMLSelectElement>(".mach-pagination-size")!;
    size.value = "20";
    size.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(host.querySelector('[aria-current="page"]')?.textContent).toBe("1"));

    variant.value = "classic";
    await vi.waitFor(() => {
      const caption = host.querySelector<HTMLElement>(".mach-pagination-page");
      expect(caption?.hidden).toBe(false);
      expect(caption?.textContent).toContain("1 / 5");
    });
    expect(request.mock.calls.map(([{ page, pageSize }]) => [page, pageSize])).toEqual([[3, 10], [4, 10], [1, 20]]);
  });

  it("starts on the configured first page and preserves remote controller display and event settings", async () => {
    const scope = effectScope();
    disposers.push(() => scope.stop());
    const onGridReady = vi.fn();
    const onSelectionChanged = vi.fn();
    const response = { rows: [{ id: "first" }], total: 10, columns: ["id"] };
    const request = vi.fn(async () => response);
    const controller = scope.run(() => useMachTableController({
      config: { pagination: { pageSize: 8, pageSizeOptions: [8, 16], showTotal: false, showPageSizeSelector: false, showPageJump: true }, onGridReady, onSelectionChanged },
      query: {
        query: {}, rowKey: "id", initialPage: 3, pageSize: 2, request,
        onSuccess: (result) => expectTypeOf(result).toEqualTypeOf<typeof response>()
      }
    }))!;

    await vi.waitFor(() => expect(controller.query?.rows.value).toEqual(response.rows));
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ page: 3, pageSize: 2 }));
    expect(controller.bindings.value.pagination).toMatchObject({
      mode: "server", page: 3, pageSizeOptions: [2, 8, 16], showTotal: false, showPageSizeSelector: false, showPageJump: true
    });
    controller.bindings.value.onPaginationChanged?.({ page: 2, pageSize: 2, source: "options" } as PaginationChangedEvent<Row>);
    expect(controller.query?.page.value).toBe(3);
    expect(request).toHaveBeenCalledOnce();
    const setRows = vi.fn();
    const api = { isDestroyed: () => false, selection: { setRows, getMode: () => "none" } } as unknown as GridApi<Row>;
    controller.bindings.value.onGridReady?.({ api } as Parameters<NonNullable<typeof controller.bindings.value.onGridReady>>[0]);
    controller.bindings.value.onSelectionChanged?.({ api, selectedRows: response.rows } as Parameters<NonNullable<typeof controller.bindings.value.onSelectionChanged>>[0]);
    await nextTick();
    expect(onGridReady).toHaveBeenCalledOnce();
    expect(onSelectionChanged).toHaveBeenCalledOnce();
    expect(setRows).toHaveBeenCalledWith(response.rows, true);
  });

  it("uses the table page size if the remote controller omits it", () => {
    const scope = effectScope();
    disposers.push(() => scope.stop());
    const request = vi.fn(async () => ({ rows: [], total: 0 }));
    scope.run(() => useMachTableController({
      config: { pagination: { pageSize: 15, pageSizeOptions: [15, 45] } },
      query: { query: {}, rowKey: "id", request }
    }));
    expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ pageSize: 15 }));
  });

  it.each([0, 25])("keeps a newer request started during sort cancellation with debounce %i", async (debounceMs) => {
    const { remote, request } = setup({ debounceMs });
    let newest!: Promise<boolean>;
    request.mockImplementationOnce(({ signal }) => {
      signal.addEventListener("abort", () => { newest = remote.submitQuery({ status: "newest" }); }, { once: true });
      return deferred().promise;
    }).mockResolvedValue({ rows: [{ id: "newest" }], total: 1 });

    vi.useFakeTimers();
    try {
      const first = remote.submitQuery({ status: "first" });
      remote.bindings.value.onSortChanged?.({ sortModel: [{ colId: "id", direction: "asc" }] } as SortChangedEvent<Row>);
      await vi.advanceTimersByTimeAsync(debounceMs);
      expect(await first).toBe(false);
      expect(await newest).toBe(true);
      expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["first", "newest"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps accepted state when the observer fails and detaches request input", async () => {
    const failure = new Error("notification failure");
    const reported = vi.spyOn(console, "error").mockImplementation(() => {});
    const input = { status: "before" };
    const pendingPage = deferred();
    const onError = vi.fn();
    const { remote, request } = setup({ query: input, initialPage: 1, onError, onSuccess: () => { throw failure; } });
    request.mockReturnValue(pendingPage.promise);
    remote.applySelectionState({ mode: "explicit", selectedKeys: ["first"] });
    const observe = vi.fn();
    const stop = watch(remote.rows, (rows) => observe(rows, remote.total.value, remote.selectedRows.value), { flush: "sync" });
    disposers.push(stop);
    const pending = remote.reload();
    input.status = "after";
    expect(request.mock.lastCall?.[0].query.status).toBe("before");
    const accepted = { id: "first" };
    pendingPage.resolve({ rows: [accepted], total: 10 });
    await pending;

    expect(remote.error.value).toBeNull();
    expect(remote.rows.value).toEqual([accepted]);
    expect(remote.selectedRows.value).toEqual([accepted]);
    expect(remote.total.value).toBe(10);
    expect(observe).toHaveBeenCalledExactlyOnceWith([accepted], 10, [accepted]);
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
    const query = ref<Criteria>({ plant: "CC1" });
    const onSuccess = vi.fn<(result: ReportPage) => void>();
    const scope = effectScope();
    disposers.push(() => scope.stop());
    const remote = scope.run(() => {
      const legacy = useMachTableQuery<Row, Criteria>({
        query, rowKey: "id", immediate: false, request: async () => response,
        onSuccess: (result) => expectTypeOf(result).toEqualTypeOf<MachTablePageResult<Row>>()
      });
      expectTypeOf(legacy.rows.value).toEqualTypeOf<Row[]>();
      return useMachTableQuery({
        query, rowKey: "id", immediate: false,
        request: async (params) => {
          expectTypeOf(params.query).toEqualTypeOf<Criteria>();
          return response;
        },
        onSuccess: (result) => {
          expectTypeOf(result).toEqualTypeOf<ReportPage>();
          onSuccess(result);
        }
      });
    })!;
    expectTypeOf(remote.rows.value).toEqualTypeOf<Row[]>();
    await remote.reload();
    expect(remote.rows.value).toEqual(response.rows);
    expect(onSuccess.mock.calls[0]?.[0]).toBe(response);
  });

  it("passes through the page jump option without changing the default", () => {
    expect(setup().remote.bindings.value.pagination).not.toHaveProperty("showPageJump", true);
    expect(setup({ showPageJump: true }).remote.bindings.value.pagination).toHaveProperty("showPageJump", true);
  });

  it("does not start a request when the scope is disposed while reset flushes grid criteria", async () => {
    const scope = effectScope();
    const request = vi.fn<UseMachTableQueryOptions<Row>["request"]>()
      .mockResolvedValue({ rows: [{ id: "unexpected" }], total: 1 });
    const onSuccess = vi.fn();
    const remote = scope.run(() => useMachTableQuery({
      query: {}, rowKey: "id", immediate: false, request, onSuccess
    }))!;

    const pending = remote.reset();
    scope.stop();
    await pending;

    expect(request).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(remote.rows.value).toEqual([]);
    expect(remote.loading.value).toBe(false);
  });

  it("reloads the last valid page once without publishing an empty page or pruning selection", async () => {
    const { remote, request, onSuccess } = setup({ selectionScope: "page" });
    const existing = { id: "shared" };
    request.mockResolvedValueOnce({ rows: [existing], total: 5 });
    await remote.reload();
    remote.applySelectionState({ mode: "explicit", selectedKeys: ["shared"] });
    const recovered = deferred();
    request.mockResolvedValueOnce({ rows: [], total: 4 }).mockReturnValueOnce(recovered.promise);
    const pending = remote.reload();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(remote.rows.value).toEqual([existing]);
    expect(remote.selectedKeys.value).toEqual(["shared"]);
    expect(remote.page.value).toBe(3);
    expect(remote.loading.value).toBe(true);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    const result = { rows: [{ id: "shared" }, { id: "last" }], total: 4 };
    recovered.resolve(result);
    await pending;
    expect(request.mock.calls.map(([params]) => params.page)).toEqual([3, 3, 2]);
    expect(remote.page.value).toBe(2);
    expect(remote.total.value).toBe(4);
    expect(remote.rows.value).toEqual(result.rows);
    expect(remote.selectedKeys.value).toEqual(["shared"]);
    expect(remote.selectedRows.value[0]).toBe(result.rows[0]);
    expect(onSuccess).toHaveBeenLastCalledWith(result);
    expect(onSuccess).toHaveBeenCalledTimes(2);
    expect(remote.loading.value).toBe(false);
  });

  it("jumps across multiple removed pages and normalizes a completely empty result without another request", async () => {
    const { remote, request } = setup({ initialPage: 9 });
    request.mockResolvedValueOnce({ rows: [], total: 3 }).mockResolvedValueOnce({ rows: [{ id: "last" }], total: 3 });
    await remote.reload();
    expect(request.mock.calls.map(([params]) => params.page)).toEqual([9, 2]);
    expect(remote.page.value).toBe(2);
    request.mockResolvedValueOnce({ rows: [], total: 0 });
    await remote.reload();
    expect(request).toHaveBeenCalledTimes(3);
    expect(remote.page.value).toBe(1);
    expect(remote.rows.value).toEqual([]);
    expect(remote.total.value).toBe(0);
  });

  it("bounds recovery when totals keep shrinking and lets explicit retry recover", async () => {
    const { remote, request, onSuccess } = setup({ initialPage: 9 });
    request.mockResolvedValueOnce({ rows: [{ id: "kept" }], total: 17 });
    await remote.reload();
    remote.applySelectionState({ mode: "explicit", selectedKeys: ["kept"] });
    request.mockResolvedValueOnce({ rows: [], total: 10 }).mockResolvedValueOnce({ rows: [], total: 4 });
    await remote.reload();
    expect(request.mock.calls.map(([params]) => params.page)).toEqual([9, 9, 5]);
    expect(remote.error.value).toBeInstanceOf(RangeError);
    expect(remote.rows.value).toEqual([{ id: "kept" }]);
    expect(remote.page.value).toBe(9);
    expect(remote.total.value).toBe(17);
    expect(remote.selectedKeys.value).toEqual(["kept"]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce({ rows: [], total: 4 }).mockResolvedValueOnce({ rows: [{ id: "fresh" }], total: 4 });
    await remote.retry();
    expect(remote.error.value).toBeNull();
    expect(remote.page.value).toBe(2);
    expect(remote.rows.value).toEqual([{ id: "fresh" }]);
  });

  it("cancels recovery on a new query even when the backend ignores its signal", async () => {
    const { remote, request, query, onSuccess } = setup({ initialPage: 9 });
    const recovered = deferred();
    request.mockResolvedValueOnce({ rows: [], total: 10 }).mockReturnValueOnce(recovered.promise)
      .mockResolvedValueOnce({ rows: [{ id: "new" }], total: 1 });
    const pending = remote.reload();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    query.value = { status: "new" };
    await nextTick();
    await pending;
    await vi.waitFor(() => expect(remote.rows.value).toEqual([{ id: "new" }]));
    recovered.resolve({ rows: [{ id: "stale" }], total: 10 });
    await nextTick();
    expect(request.mock.calls.map(([params]) => params.page)).toEqual([9, 5, 1]);
    expect(remote.page.value).toBe(1);
    expect(remote.rows.value).toEqual([{ id: "new" }]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("does not start recovery for an obsolete response", async () => {
    const { remote, request, onSuccess } = setup({ initialPage: 9 });
    const old = deferred();
    request.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ rows: [{ id: "new" }], total: 1 });
    const pending = remote.reload();
    await remote.reload({ resetPage: true });
    await pending;
    old.resolve({ rows: [], total: 10 });
    await nextTick();
    expect(request).toHaveBeenCalledTimes(2);
    expect(remote.rows.value).toEqual([{ id: "new" }]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it.each([
    { rows: [{ id: "duplicate" }, { id: "duplicate" }], total: 4 },
    { rows: [{ id: "impossible" }], total: 0 },
    { rows: [], total: -1 }
  ])("keeps the accepted state when recovery returns invalid rows or totals", async (invalid) => {
    const { remote, request, onSuccess } = setup({ selectionScope: "page" });
    request.mockResolvedValueOnce({ rows: [{ id: "kept" }], total: 5 });
    await remote.reload();
    remote.applySelectionState({ mode: "explicit", selectedKeys: ["kept"] });
    request.mockResolvedValueOnce({ rows: [], total: 4 }).mockResolvedValueOnce(invalid);
    await remote.reload();
    expect(remote.error.value).toBeInstanceOf(Error);
    expect(remote.page.value).toBe(3);
    expect(remote.total.value).toBe(5);
    expect(remote.rows.value).toEqual([{ id: "kept" }]);
    expect(remote.selectedKeys.value).toEqual(["kept"]);
    expect(request).toHaveBeenCalledTimes(3);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("aborts manual recovery without refetching and safely consumes a late backend rejection", async () => {
    const { remote, request, query, onSuccess } = setup({ mode: "manual" });
    let reject!: (error: Error) => void;
    const recovered = new Promise<MachTablePageResult<Row>>((_, fail) => { reject = fail; });
    request.mockResolvedValueOnce({ rows: [], total: 4 }).mockReturnValueOnce(recovered);
    const pending = remote.reload();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    query.value = { status: "new" };
    await nextTick();
    await pending;
    reject(new Error("late server failure"));
    await nextTick();
    expect(request.mock.calls[1][0].signal.aborted).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(remote.page.value).toBe(1);
    expect(remote.error.value).toBeNull();
    expect(remote.loading.value).toBe(false);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it.each(["query", "page", "sort", "filter", "quick"] as const)("invalidates manual %s changes without issuing another request", async (change) => {
    const { remote, request, query, quickFilterText, onSuccess } = setup({ mode: "manual" });
    const old = deferred();
    request.mockReturnValueOnce(old.promise);
    const pending = remote.reload();
    if (change === "query") query.value = { status: "new" };
    if (change === "quick") quickFilterText.value = "new";
    if (change === "page") remote.bindings.value.onPaginationChanged?.({ page: 2, pageSize: 2 } as PaginationChangedEvent<Row>);
    if (change === "sort") remote.bindings.value.onSortChanged?.({ sortModel: [{ colId: "id", direction: "asc" }] } as SortChangedEvent<Row>);
    if (change === "filter") remote.bindings.value.onFilterChanged?.({
      type: "filterChanged", advancedFilterModel: null,
      filterModel: { id: { type: "text", conditions: [{ match: "contains", value: "new" }] } },
      api: { filtering: { getQuickText: () => null } } as unknown as GridApi<Row>
    });
    await nextTick();
    expect(request.mock.calls[0][0].signal.aborted).toBe(true);
    await pending;
    old.resolve({ rows: [{ id: "old" }], total: 10 });
    await nextTick();
    expect(request).toHaveBeenCalledTimes(1);
    expect(remote.rows.value).toEqual([]);
    expect(remote.loading.value).toBe(false);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("keeps a fresh manual reload when the mounted grid echoes submitted criteria", async () => {
    const { remote, request, quickFilterText, onSuccess } = setup({ mode: "manual" });
    quickFilterText.value = "new";
    const result = deferred();
    request.mockReturnValueOnce(result.promise);
    const pending = remote.reload();
    remote.bindings.value.onFilterChanged?.({
      type: "filterChanged", filterModel: {}, advancedFilterModel: null,
      api: { filtering: { getQuickText: () => "new" } } as unknown as GridApi<Row>
    });
    expect(request.mock.calls[0][0].signal.aborted).toBe(false);
    result.resolve({ rows: [{ id: "new" }], total: 1 });
    await pending;
    expect(remote.rows.value).toEqual([{ id: "new" }]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});

describe("Vue immediate reload after a source change", () => {
  it.each(["manual", "auto"] as const)("consumes pending criteria once in %s mode", async (mode) => {
    const { remote, request, query } = setup({ mode });
    request.mockImplementation(async ({ query }) => ({ rows: [{ id: query.status }], total: 1 }));
    query.value.status = "new";
    await remote.reload({ resetPage: true });
    expect(remote.rows.value).toEqual([{ id: "new" }]);
    expect(request).toHaveBeenCalledOnce();

    await remote.submitQuery({ status: "submitted" });
    remote.applySelectionState({ mode: "explicit", selectedKeys: ["submitted"] });
    query.value.status = "changed";
    query.value.status = "external";
    await remote.retry();
    expect(remote.rows.value).toEqual([{ id: "external" }]);
    expect(remote.selectedKeys.value).toEqual([]);
    expect(request.mock.calls.map(([{ query }]) => query.status)).toEqual(["new", "submitted", "external"]);
  });

  it("keeps cancellation for a later change in the same tick", async () => {
    const { remote, request, query } = setup({ mode: "manual" });
    request.mockReturnValueOnce(deferred().promise);
    query.value.status = "new";
    const pending = remote.reload();
    query.value.status = "later";
    await nextTick();
    await pending;
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0].signal.aborted).toBe(true);
    expect(remote.loading.value).toBe(false);
  });
});

it("batches a burst of deep form mutations before an immediate reload", async () => {
  const form = ref({ status: "old" });
  const source = vi.fn(() => form.value);
  const { request, remote } = setup({ query: source });
  request.mockImplementation(async ({ query }) => ({ rows: [{ id: query.status }], total: 1 }));
  source.mockClear();
  for (let i = 0; i < 100; i++) form.value.status = String(i);
  await remote.reload();
  expect(request).toHaveBeenCalledOnce();
  expect(remote.rows.value).toEqual([{ id: "99" }]);
  expect(source.mock.calls.length).toBeLessThan(5);
});
