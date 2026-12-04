import { effectScope, nextTick, ref } from "vue";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { useMachTableController, type UseMachTableControllerOptions } from "../useMachTableController";
import type { MachTablePageResult, UseMachTableQueryReturn } from "../useMachTableQuery";

type Row = { id: string };
const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe("Vue controller composition", () => {
  it.each(["ref", "getter"] as const)("keeps remote loading visible with an external %s", async (source) => {
    const pending = deferred<MachTablePageResult<Row>>();
    const loading = ref(false);
    const request = vi.fn(() => pending.promise);
    const scope = effectScope();
    disposers.push(() => scope.stop());
    const controller = scope.run(() => useMachTableController({
      loading: source === "ref" ? loading : () => loading.value,
      query: { query: {}, rowKey: "id", request }
    }))!;

    expect(controller.query.loading.value).toBe(true);
    expect(controller.busy.value).toBe(true);
    expect(controller.bindings.value.loading).toBe(true);
    loading.value = true;
    expect(controller.bindings.value.loading).toBe(true);
    loading.value = false;
    expect(controller.bindings.value.loading).toBe(true);

    pending.resolve({ rows: [{ id: "accepted" }], total: 1 });
    await vi.waitFor(() => expect(controller.query.loading.value).toBe(false));
    expect(controller.bindings.value.loading).toBe(false);
    expect(controller.busy.value).toBe(false);
    loading.value = true;
    expect(controller.bindings.value.loading).toBe(true);
    expect(controller.busy.value).toBe(true);
    loading.value = false;
    expect(controller.bindings.value.loading).toBe(false);
    expect(request).toHaveBeenCalledOnce();
  });

  it("retains external loading across a remote cancellation and failure", async () => {
    const first = deferred<MachTablePageResult<Row>>();
    const second = deferred<MachTablePageResult<Row>>();
    const loading = ref(true);
    const request = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const scope = effectScope();
    disposers.push(() => scope.stop());
    const controller = scope.run(() => useMachTableController<Row>({
      loading,
      query: { query: {}, rowKey: "id", request, immediate: false }
    }))!;
    const cancelled = controller.reload();
    controller.query.abort();
    await cancelled;
    expect(controller.query.loading.value).toBe(false);
    expect(controller.bindings.value.loading).toBe(true);
    expect(controller.busy.value).toBe(true);

    const failed = controller.reload();
    const failure = new Error("request failed");
    second.reject(failure);
    await failed;
    expect(controller.query.loading.value).toBe(false);
    expect(controller.bindings.value.loading).toBe(true);
    expect(controller.error.value).toBe(failure);
    loading.value = false;
    expect(controller.bindings.value.loading).toBe(false);
    expect(controller.busy.value).toBe(false);
    first.resolve({ rows: [{ id: "late" }], total: 1 });
    await nextTick();
    expect(controller.query.rows.value).toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("preserves local loading overrides and the optional-query return contract", () => {
    const loading = ref(false);
    const scope = effectScope();
    disposers.push(() => scope.stop());
    const controller = scope.run(() => useMachTableController<Row>({ config: { loading: true }, loading }))!;
    expectTypeOf(controller.query).toEqualTypeOf<UseMachTableQueryReturn<Row> | null>();
    expect(controller.query).toBeNull();
    expect(controller.bindings.value.loading).toBe(false);
    loading.value = true;
    expect(controller.bindings.value.loading).toBe(true);
    const optional: UseMachTableControllerOptions<Row> = { loading };
    const uncertain = scope.run(() => useMachTableController(optional))!;
    expectTypeOf(uncertain.query).toEqualTypeOf<UseMachTableQueryReturn<Row> | null>();
  });

  it("infers a definite remote query and its accepted metadata without extra type assertions", async () => {
    type Criteria = { plant: string };
    type Page = MachTablePageResult<Row> & { columns: readonly string[] };
    const response: Page = { rows: [{ id: "first" }], total: 1, columns: ["id"] };
    const onSuccess = vi.fn<(result: Page) => void>();
    const scope = effectScope();
    disposers.push(() => scope.stop());
    const controller = scope.run(() => useMachTableController({
      query: {
        query: ref<Criteria>({ plant: "CC1" }), rowKey: "id", immediate: false,
        request: async (params) => {
          expectTypeOf(params.query).toEqualTypeOf<Criteria>();
          return response;
        },
        onSuccess: (result) => {
          expectTypeOf(result).toEqualTypeOf<Page>();
          onSuccess(result);
        }
      }
    }))!;
    expectTypeOf(controller.query).toMatchTypeOf<UseMachTableQueryReturn<Row>>();
    expectTypeOf(controller.bindings.value.pagination.mode).toEqualTypeOf<"server">();
    const explicit = scope.run(() => useMachTableController<Row, Criteria, Page>({
      query: { query: { plant: "CC2" }, rowKey: "id", immediate: false, request: async () => response }
    }))!;
    expectTypeOf(explicit.query).toMatchTypeOf<UseMachTableQueryReturn<Row>>();
    await controller.reload();
    expect(controller.query.rows.value).toEqual(response.rows);
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith(response);
  });
});
