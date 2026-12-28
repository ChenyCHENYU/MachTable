import { computed, effectScope } from "vue";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { GridOptions } from "@agile-team/mach-table";
import { useMachTableController } from "../useMachTableController";
import { useMachTableQuery, type UseMachTableQueryReturn } from "../useMachTableQuery";

type Row = { id: string };

describe("Vue remote binding precision", () => {
  it("exposes the controlled pager directly and keeps legacy return objects assignable", async () => {
    const scope = effectScope();
    const query = scope.run(() => useMachTableQuery({
      query: {}, rowKey: "id", initialPage: 2, pageSize: 4, immediate: false,
      request: async () => ({ rows: [{ id: "first" }], total: 8 })
    }))!;
    try {
      expectTypeOf(query.bindings.value.pagination.mode).toEqualTypeOf<"server">();
      expectTypeOf(query.bindings.value.pagination.page).toEqualTypeOf<number>();
      expectTypeOf(query.bindings.value.pagination.pageSize).toEqualTypeOf<number>();
      expectTypeOf(query.bindings.value.pagination.total).toEqualTypeOf<number>();
      const legacy: UseMachTableQueryReturn<Row> = { ...query, bindings: computed<GridOptions<Row>>(() => ({ pagination: false })) };
      expect(legacy.bindings.value.pagination).toBe(false);
      await query.reload();
      const bindings = { ...query.bindings.value, pagination: { ...query.bindings.value.pagination, variant: "classic" as const } };
      expect(bindings.pagination).toMatchObject({ mode: "server", page: 2, pageSize: 4, total: 8, variant: "classic" });
    } finally { scope.stop(); }
  });

  it.each([false, { variant: "classic" as const }])("retains remote ownership over controller pagination: %j", (pagination) => {
    const scope = effectScope();
    const controller = scope.run(() => useMachTableController({
      config: { pagination },
      query: { query: {}, rowKey: "id", initialPage: 3, pageSize: 6, immediate: false, request: async () => ({ rows: [{ id: "first" }], total: 18 }) }
    }))!;
    try {
      expectTypeOf(controller.bindings.value.pagination.mode).toEqualTypeOf<"server">();
      expectTypeOf(controller.query.bindings.value.pagination.total).toEqualTypeOf<number>();
      const pager = { ...controller.bindings.value.pagination, variant: "numbered" as const };
      expect(pager).toMatchObject({ mode: "server", page: 3, pageSize: 6, total: 0, variant: "numbered" });
      if (pagination) expect(controller.bindings.value.pagination.variant).toBe("classic");
    } finally { scope.stop(); }
  });
});
