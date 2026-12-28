import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, expectTypeOf, it } from "vitest";
import { useMachTableQuery, type MachTableQueryBindings, type UseMachTableQueryReturn } from "../useMachTableQuery";

it("exposes a controlled server pager without narrowing legacy constructed returns", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  type Row = { id: string };
  const query = {};
  const request = async () => ({ rows: [{ id: "first" }], total: 8 });
  let remote!: UseMachTableQueryReturn<Row, MachTableQueryBindings<Row>>;
  function Harness() {
    const value = useMachTableQuery({ query, rowKey: "id", initialPage: 2, pageSize: 4, immediate: false, request });
    expectTypeOf(value.bindings.pagination.mode).toEqualTypeOf<"server">();
    expectTypeOf(value.bindings.pagination.page).toEqualTypeOf<number>();
    expectTypeOf(value.bindings.pagination.pageSize).toEqualTypeOf<number>();
    expectTypeOf(value.bindings.pagination.total).toEqualTypeOf<number>();
    const legacy: UseMachTableQueryReturn<Row> = { ...value, bindings: { pagination: false } };
    expect(legacy.bindings.pagination).toBe(false);
    remote = value;
    return null;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(Harness)));
    await act(async () => remote.reload());
    const bindings = { ...remote.bindings, pagination: { ...remote.bindings.pagination, variant: "classic" as const } };
    expect(bindings.pagination).toMatchObject({ mode: "server", page: 2, pageSize: 4, total: 8, variant: "classic" });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
