import {
  createApp,
  defineComponent,
  h,
  nextTick,
  onUnmounted,
  ref,
  shallowRef,
  type GlobalComponents,
} from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ColumnFilter } from "@agile-team/mach-table";
import { createColumnHelper as coreCreateColumnHelper } from "@agile-team/mach-table";
import { vueCellRenderer } from "../adapters";
import { createElementPlusEditors, vueCellEditor } from "../editors";
import DefaultPlugin, {
  createGrid,
  createColumnHelper,
  DEFAULT_LOCALE,
  defineVueColumns,
  defineVueTableConfig,
  MachTable,
  MachTablePlugin,
  type ColDef,
  type GridApi,
  type MachTableCommands,
  type MachTableVueProps,
} from "../index";
import { MachTableToolbar, MachTableUiPlugin } from "../ui";
import {
  AsyncMachTable,
  AsyncMachTablePlugin,
  preloadMachTable,
} from "../async";
import { useMachTable, type UseMachTableReturn } from "../useMachTable";
import {
  useMachTableEditing,
  type UseMachTableEditingReturn,
} from "../useMachTableEditing";
import {
  useMachTableQuery,
  type UseMachTableQueryReturn,
} from "../useMachTableQuery";
import {
  useMachTableController,
  type UseMachTableControllerReturn,
} from "../useMachTableController";
import { defineMachTableConfig, provideMachTableConfig } from "../index";
import {
  mergeMachTableConfig,
  normalizeMachTableConfig,
  resolveMachTableGridOptions,
} from "../configuration";

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(0), 0),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) =>
    window.clearTimeout(id),
  );
});

it("reactively replaces and clears row appearance rules through public props", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const tone = ref<"warning" | "success" | null>("warning");
  const app = createApp({ render: () => h(MachTable, {
    pagination: false, rowData: [{ id: 1 }], columnDefs: [{ field: "id" }],
    rowStyleRules: tone.value ? [{ when: () => true, tone: tone.value }] : []
  }) });
  app.mount(host);
  expect(host.querySelector<HTMLElement>(".mach-row")?.dataset.rowTone).toBe("warning");
  tone.value = "success";
  await nextTick();
  expect(host.querySelector<HTMLElement>(".mach-row")?.dataset.rowTone).toBe("success");
  tone.value = null;
  await nextTick();
  expect(host.querySelector(".mach-row--styled")).toBeNull();
  app.unmount();
});

afterEach(() => {
  document.body.textContent = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Vue configuration helpers", () => {
  it("keeps page props intact while contextually typing row events", () => {
    const config = defineVueTableConfig<{ id: number }>({
      rowKey: "id",
      stripedRows: true,
      onRowClicked: (event) => event.rowNode.data?.id,
    });

    expect(config.rowKey).toBe("id");
    expect(config.stripedRows).toBe(true);
  });
});

describe("Vue adapter", () => {
  it("forwards only changed options when config layers recreate equivalent objects", async () => {
    const host = document.createElement("div"); document.body.append(host);
    const table = ref<any>(null), striped = ref(false);
    const columns = [{ field: "id" }], rows = [{ id: 1 }];
    const app = createApp({ render: () => h(MachTable, {
      ref: table, columnDefs: columns, rowData: rows, stripedRows: striped.value
    }) });
    app.use(MachTablePlugin, {
      defaults: { pagination: false, defaultColDef: { sortable: true } },
      columnTypes: { amount: { type: "rightAligned" } }
    });
    app.mount(host); await nextTick();
    const grid = table.value.getApi() as GridApi;
    const defaults = grid.getOption("defaultColDef"), types = grid.getOption("columnTypes");
    striped.value = true; await nextTick();
    expect(grid.getOption("stripedRows")).toBe(true);
    expect(grid.getOption("defaultColDef")).toBe(defaults);
    expect(grid.getOption("columnTypes")).toBe(types);
    app.unmount();
  });

  it("re-exports the complete core API and types from its public entry", () => {
    const column: ColDef<{ id: number }> = { field: "id" };
    expect(column.field).toBe("id");
    expect(createGrid).toBeTypeOf("function");
    expect(DEFAULT_LOCALE.loading).toBeTruthy();
  });

  it("adapts v-model components into lifecycle-safe cell editors", async () => {
    const Input = defineComponent({
      props: { modelValue: String },
      emits: ["update:modelValue"],
      setup(props, { emit }) {
        return () =>
          h("input", {
            class: "vue-model-editor",
            value: props.modelValue,
            onInput: (event: Event) =>
              emit(
                "update:modelValue",
                (event.target as HTMLInputElement).value,
              ),
          });
      },
    });
    const factory = vueCellEditor(Input, {
      className: "business-editor",
      props: { style: "color: rgb(255, 0, 0)" },
    });
    const editor = factory({ value: "before" } as any);
    document.body.appendChild(editor.el);
    await nextTick();
    const input = editor.el.querySelector<HTMLInputElement>("input")!;
    input.value = "after";
    input.dispatchEvent(new Event("input"));
    await nextTick();
    expect(editor.getValue()).toBe("after");
    expect(editor.el.classList.contains("business-editor")).toBe(true);
    expect(input.style.width).toBe("100%");
    expect(input.style.color).toBe("rgb(255, 0, 0)");
    editor.focus?.();
    expect(document.activeElement).toBe(input);
    editor.destroy?.();
  });

  it("creates optional Element Plus editor presets without importing Element Plus", () => {
    const Control = defineComponent({ render: () => h("input") });
    const editors = createElementPlusEditors({
      input: Control,
      inputNumber: Control,
      select: Control,
      datePicker: Control,
    });
    expect(editors.input).toBeTypeOf("function");
    expect(editors.number).toBeTypeOf("function");
    expect(editors.select).toBeTypeOf("function");
    expect(editors.date).toBeTypeOf("function");
  });

  it("registers typed global components through app.use", () => {
    const app = createApp({ render: () => null });
    app.use(MachTablePlugin);
    app.use(MachTableUiPlugin);
    const globallyTyped: GlobalComponents["MachTable"] = MachTable;

    expect(DefaultPlugin).toBe(MachTablePlugin);
    expect(globallyTyped).toBe(MachTable);
    expect(app.component("MachTable")).toBe(MachTable);
    expect(app.component("MachTableToolbar")).toBe(MachTableToolbar);
  });

  it("applies plugin defaults and lets component props override them", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(MachTable, {
          theme: "light",
          columnDefs: [{ field: "id" }],
          rowData: [{ id: 1 }],
        }),
    });
    app.use(MachTablePlugin, {
      defaults: {
        theme: "dark",
        pagination: false,
        defaultColDef: { sortable: false },
      },
    });
    app.mount(host);
    await nextTick();
    expect(
      host.querySelector(".mach-root")?.classList.contains("mach-theme-dark"),
    ).toBe(false);
    expect(
      (host.querySelector(".mach-pagination") as HTMLElement).style.display,
    ).toBe("none");
    app.unmount();
  });

  it("emits each explicit grid event once without replacing the adapter bridge", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const onCellClicked = vi.fn();
    const app = createApp({
      render: () =>
        h(MachTable, {
          columnDefs: [{ field: "name" }],
          rowData: [{ name: "Ada" }],
          pagination: false,
          onCellClicked,
        }),
    });
    app.mount(host);
    await nextTick();
    host.querySelector<HTMLElement>('.mach-cell[data-col-id="name"]')!.click();
    expect(onCellClicked).toHaveBeenCalledOnce();
    app.unmount();
  });

  it("runs application event observers and page listeners exactly once", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const applicationObserver = vi.fn();
    const pageListener = vi.fn();
    const app = createApp({
      render: () =>
        h(MachTable, {
          columnDefs: [{ field: "name" }],
          rowData: [{ name: "Ada" }],
          pagination: false,
          onCellClicked: pageListener,
        }),
    });
    app.use(MachTablePlugin, {
      defaults: { onCellClicked: applicationObserver },
    });
    app.mount(host);
    await nextTick();

    host.querySelector<HTMLElement>('.mach-cell[data-col-id="name"]')!.click();
    expect(applicationObserver).toHaveBeenCalledOnce();
    expect(pageListener).toHaveBeenCalledOnce();
    app.unmount();
  });

  it("loads a dedicated config with named presets and exposes option provenance", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const table = ref<any>(null);
    const config = defineMachTableConfig({
      defaults: {
        size: "compact",
        pagination: { pageSize: 20, pageSizeOptions: [20, 50] },
        defaultColDef: { sortable: false },
      },
      defaultPreset: "list",
      presets: {
        list: { stripedRows: true, pagination: { pageSize: 50 } },
        editable: { editType: "fullRow", defaultColDef: { editable: true } },
      },
    });
    const app = createApp({
      render: () =>
        h(MachTable, {
          ref: table,
          preset: ["list", "editable"],
          columnDefs: [{ field: "id" }],
          rowData: [{ id: 1 }],
          size: "large",
        }),
    });
    app.use(MachTablePlugin, config);
    app.mount(host);
    await nextTick();

    const resolved = table.value.getResolvedConfig();
    expect(resolved.size).toBe("large");
    expect(resolved.stripedRows).toBe(true);
    expect(resolved.pagination).toEqual({
      pageSize: 50,
      pageSizeOptions: [20, 50],
    });
    expect(resolved.defaultColDef).toEqual({ sortable: false, editable: true });
    expect(table.value.explainOption("size")).toEqual(
      expect.objectContaining({ source: "table props", value: "large" }),
    );
    expect(table.value.explainOption("editType")).toEqual(
      expect.objectContaining({ source: "preset:editable" }),
    );
    app.unmount();
  });

  it("merges scoped config, reports invalid presets and explains built-in values", () => {
    const inheritedWarning = vi.fn();
    const parent = normalizeMachTableConfig({
      defaults: { theme: "light", defaultColDef: { sortable: false } },
      presets: {
        list: { stripedRows: true, defaultColDef: { resizable: false } },
      },
      defaultPreset: "list",
      onConfigWarning: inheritedWarning,
    });
    const merged = mergeMachTableConfig(parent, {
      defaults: { size: "compact" },
      presets: {
        list: { defaultColDef: { editable: false } },
        editable: { editType: "fullRow" },
      },
    });
    const resolved = resolveMachTableGridOptions(
      merged,
      ["", "missing", "list", "editable"],
      { size: "large" },
    );

    expect(inheritedWarning).toHaveBeenCalledWith(
      expect.objectContaining({ code: "UNKNOWN_PRESET", preset: "missing" }),
    );
    expect(resolved.options.defaultColDef).toEqual({
      sortable: false,
      resizable: false,
      editable: false,
    });
    expect(resolved.options.editType).toBe("fullRow");
    expect(resolved.explain("size")).toEqual(
      expect.objectContaining({ source: "table props", value: "large" }),
    );
    expect(resolved.explain("rowHeight")).toEqual(
      expect.objectContaining({ source: "MachTable built-in" }),
    );

    const reportWarning = vi.fn();
    resolveMachTableGridOptions(merged, "unknown", {}, reportWarning);
    expect(reportWarning).toHaveBeenCalledOnce();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    resolveMachTableGridOptions(normalizeMachTableConfig(), "unknown", {});
    expect(warn).toHaveBeenCalledOnce();
  });

  it("reacts to route-scoped configuration sources", async () => {
    const theme = ref<"light" | "dark">("light");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const Child = defineComponent({
      setup: () => () =>
        h(MachTable, {
          columnDefs: [{ field: "id" }],
          rowData: [{ id: 1 }],
          pagination: false,
        }),
    });
    const Route = defineComponent({
      setup() {
        provideMachTableConfig(() => ({ defaults: { theme: theme.value } }));
        return () => h(Child);
      },
    });
    const app = createApp(Route);
    app.use(MachTablePlugin);
    app.mount(host);
    await nextTick();
    expect(
      host.querySelector(".mach-root")?.classList.contains("mach-theme-dark"),
    ).toBe(false);
    theme.value = "dark";
    await nextTick();
    expect(
      host.querySelector(".mach-root")?.classList.contains("mach-theme-dark"),
    ).toBe(true);
    app.unmount();
  });

  it("supports async global registration and explicit preloading", async () => {
    const app = createApp({ render: () => null });
    app.use(AsyncMachTablePlugin);

    expect(app.component("MachTable")).toBe(AsyncMachTable);
    await expect(preloadMachTable()).resolves.toBe(MachTable);
  });

  it("does not silently overwrite an existing global component", () => {
    const app = createApp({ render: () => null });
    const provide = vi.spyOn(app, "provide");
    app.component("MachTable", defineComponent({ render: () => null }));
    expect(() => app.use(MachTablePlugin)).toThrow(/already in use/);
    expect(provide).not.toHaveBeenCalled();
  });

  it("accepts datasource and forwards ordinary host attributes", async () => {
    const getRows = vi.fn((params: any) => params.onSuccess([{ id: 1 }], 1));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        render: () =>
          h(MachTable, {
            id: "orders-grid",
            "aria-label": "orders",
            columnDefs: [{ field: "id" }],
            datasource: { getRows },
            pagination: false,
          }),
      }),
    );
    app.mount(host);
    await nextTick();
    expect(getRows).toHaveBeenCalledOnce();
    expect(getRows.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    expect(host.querySelector("#orders-grid")?.getAttribute("aria-label")).toBe(
      "orders",
    );
    app.unmount();
  });

  it("reactively updates theme and row data", async () => {
    const rows = ref([{ id: 1 }]);
    const theme = ref<"light" | "dark">("light");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(MachTable, {
            columnDefs: [{ field: "id" }],
            rowData: rows.value,
            theme: theme.value,
            pagination: false,
          }),
      }),
    );
    app.mount(host);
    rows.value = [{ id: 2 }, { id: 3 }];
    theme.value = "dark";
    await nextTick();
    expect(
      host.querySelector(".mach-root")?.classList.contains("mach-theme-dark"),
    ).toBe(true);
    expect(
      host.querySelectorAll(".mach-row[data-index]").length,
    ).toBeGreaterThanOrEqual(2);
    app.unmount();
  });

  it("unmounts Vue cell components when the grid is destroyed", async () => {
    const mounted = vi.fn();
    const cleanup = vi.fn();
    const Cell = defineComponent({
      setup() {
        mounted();
        onUnmounted(cleanup);
        return () => h("span", "cell");
      },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(MachTable, {
          columnDefs: [{ field: "id", cellRenderer: vueCellRenderer(Cell) }],
          rowData: [{ id: 1 }],
          pagination: false,
        }),
    });
    app.mount(host);
    await nextTick();
    app.unmount();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(mounted).toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(mounted.mock.calls.length);
  });

  it("refreshes Vue cell components in place when cell params change", async () => {
    const mounted = vi.fn();
    const cleanup = vi.fn();
    const Cell = defineComponent({
      props: { value: String },
      setup(props) {
        mounted();
        onUnmounted(cleanup);
        return () => h("span", { class: "refreshable-cell" }, props.value);
      },
    });
    const renderer = vueCellRenderer(Cell);
    const initial = { value: "before" } as any;
    const result = renderer(initial) as any;
    document.body.appendChild(result.el);
    await nextTick();
    expect(result.el.textContent).toBe("before");

    expect(result.refresh({ ...initial, value: "after" })).toBe(true);
    await nextTick();
    expect(result.el.textContent).toBe("after");
    expect(mounted).toHaveBeenCalledOnce();

    result.destroy();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("renders typed row-first Vue column functions and refreshes their VNodes", async () => {
    interface Row {
      id: number;
      status: "pending" | "done";
    }
    const rows = ref<Row[]>([{ id: 1, status: "pending" }]);
    const column = createColumnHelper<Row>();
    expect(createColumnHelper).toBe(coreCreateColumnHelper);
    const columns = defineVueColumns<Row>([
      column.group({
        headerName: "State",
        children: [column.accessor("status", {
          render: (row, index, params) =>
            h(
              "span",
              { class: `render-status render-status--${row.status}` },
              `${index}:${params.value}`,
            ),
        })],
      }),
    ]);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(MachTable, {
            columnDefs: columns,
            rowData: rows.value,
            pagination: false,
          }),
      }),
    );
    app.mount(host);
    await nextTick();
    expect(host.querySelector(".render-status")?.textContent).toBe("0:pending");

    rows.value = [{ id: 1, status: "done" }];
    await nextTick();
    expect(host.querySelector(".render-status--done")?.textContent).toBe(
      "0:done",
    );
    app.unmount();
  });

  it("maps native Vue cell, header, editor and overlay slots without renderer factories", async () => {
    const rows = ref([{ id: 1, name: "before" }]);
    const loading = ref(true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(
            MachTable,
            {
              columnDefs: [{ field: "name", editable: true }],
              rowData: rows.value,
              loading: loading.value,
              pagination: false,
            },
            {
              "cell-name": (props: any) =>
                h("strong", { class: "slot-cell" }, props.value),
              "header-name": () =>
                h("span", { class: "slot-header" }, "业务名称"),
              "editor-name": (props: any) =>
                h("input", {
                  class: "slot-editor",
                  value: props.value,
                  onInput: (event: Event) =>
                    props.setValue((event.target as HTMLInputElement).value),
                }),
              loading: () => h("span", { class: "slot-loading" }, "正在读取"),
            },
          ),
      }),
    );
    app.use(MachTablePlugin);
    app.mount(host);
    await nextTick();
    expect(host.querySelector(".slot-header")?.textContent).toBe("业务名称");
    expect(host.querySelector(".slot-loading")?.textContent).toBe("正在读取");

    loading.value = false;
    await nextTick();
    const cell = host.querySelector<HTMLElement>(
      ".mach-cell[data-col-id='name']",
    )!;
    expect(cell.querySelector(".slot-cell")?.textContent).toBe("before");
    cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const input = cell.querySelector<HTMLInputElement>(".slot-editor")!;
    input.value = "after";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(rows.value[0].name).toBe("after");
    app.unmount();
  });

  it("unmounts Vue overlay slots when an overlay is replaced", async () => {
    const cleanup = vi.fn();
    const loading = ref(true);
    const Overlay = defineComponent({
      setup() {
        onUnmounted(cleanup);
        return () => h("span", "loading");
      },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(
            MachTable,
            {
              columnDefs: [{ field: "id" }],
              rowData: [{ id: 1 }],
              loading: loading.value,
              pagination: false,
            },
            { loading: () => h(Overlay) },
          ),
      }),
    );
    app.use(MachTablePlugin);
    app.mount(host);
    await nextTick();
    loading.value = false;
    await nextTick();
    expect(cleanup).toHaveBeenCalledOnce();
    app.unmount();
  });

  it("updates conditional cell and empty slots without replacing rows, columns or the grid", async () => {
    const columnDefs = [{ field: "name" }];
    const rows = shallowRef([{ name: "Original" }]);
    const withSlots = ref(false);
    const host = document.createElement("div");
    let table!: UseMachTableReturn;
    const app = createApp(defineComponent({
      setup() {
        table = useMachTable();
        return () => h(MachTable, {
          ref: table.ref, columnDefs, rowData: rows.value, pagination: false,
        }, withSlots.value ? {
          "cell-name": ({ value }: { value: string }) => h("b", { class: "conditional-cell" }, value),
          empty: () => h("b", { class: "conditional-empty" }, "No records yet"),
        } : {});
      },
    }));
    app.mount(host);
    await nextTick();
    const api = table.api.value;
    const cell = () => host.querySelector(".mach-cell[data-col-id='name']");
    expect(cell()?.textContent).toBe("Original");
    withSlots.value = true;
    await nextTick();
    expect(cell()?.querySelector(".conditional-cell")?.textContent).toBe("Original");
    withSlots.value = false;
    await nextTick();
    expect(cell()?.textContent).toBe("Original");
    expect(cell()?.querySelector(".conditional-cell")).toBeNull();

    rows.value = [];
    await nextTick();
    expect(host.querySelector(".mach-empty")).not.toBeNull();
    withSlots.value = true;
    await nextTick();
    expect(host.querySelector(".conditional-empty")?.textContent).toBe("No records yet");
    withSlots.value = false;
    await nextTick();
    expect(host.querySelector(".conditional-empty")).toBeNull();
    expect(host.querySelector(".mach-empty")).not.toBeNull();
    expect(table.api.value).toBe(api);
    app.unmount();
  });

  it("updates same-name cell, header and overlay slots without rebuilding the columns or grid", async () => {
    const columnDefs = [{ field: "name" }];
    const rows = shallowRef([{ name: "Ada" }]);
    const alternate = ref(false), loading = ref(false);
    let table!: UseMachTableReturn;
    const host = document.createElement("div");
    const original = () => h("b", { class: "same-slot" }, "Original");
    const updated = () => h("b", { class: "same-slot" }, "Updated");
    const app = createApp(defineComponent({
      setup() {
        table = useMachTable();
        return () => h(MachTable, {
          ref: table.ref, columnDefs, rowData: rows.value, loading: loading.value, pagination: false
        }, {
          "cell-name": alternate.value ? updated : original,
          "header-name": alternate.value ? updated : original,
          empty: alternate.value ? updated : original,
          loading: alternate.value ? updated : original
        });
      }
    }));
    app.mount(host);
    await nextTick();
    const api = table.api.value!;
    const resolvedColumns = api.getOption("columnDefs");
    const text = (selector: string) => host.querySelector(`${selector} .same-slot`)?.textContent;
    expect(text(".mach-cell[data-col-id='name']")).toBe("Original");
    alternate.value = true;
    await nextTick();
    expect(text(".mach-cell[data-col-id='name']")).toBe("Updated");
    expect(text(".mach-header-cell[data-col-id='name']")).toBe("Updated");
    expect(api.getOption("columnDefs")).toBe(resolvedColumns);
    rows.value = [];
    await nextTick();
    alternate.value = false;
    await nextTick();
    expect(text(".mach-overlay")).toBe("Original");
    loading.value = true;
    await nextTick();
    alternate.value = true;
    await nextTick();
    expect(text(".mach-overlay")).toBe("Updated");
    expect(api.getOption("columnDefs")).toBe(resolvedColumns);
    expect(table.api.value).toBe(api);
    app.unmount();
  });

  it("updates stable reactive slots without remounting an active editor on host updates", async () => {
    const mounted = vi.fn(), unmounted = vi.fn();
    const Editor = defineComponent({
      props: { modelValue: String },
      emits: ["update:modelValue"],
      setup(props, { emit }) {
        mounted();
        onUnmounted(unmounted);
        return () => h("input", {
          class: "stable-editor", value: props.modelValue,
          onInput: (event: Event) => emit("update:modelValue", (event.target as HTMLInputElement).value)
        });
      }
    });
    const label = ref("Original"), gridClassName = ref("before");
    const columnDefs = [{ field: "name", editable: true }];
    const rowData = [{ name: "Ada" }, { name: "Bob" }];
    const slots = {
      "cell-name": ({ value }: { value: string }) => h("b", { class: "stable-cell" }, `${value}: ${label.value}`),
      "editor-name": ({ value, setValue }: { value: string; setValue(value: string): void }) =>
        h(Editor, { modelValue: value, "onUpdate:modelValue": setValue })
    };
    const host = document.createElement("div");
    const app = createApp(defineComponent({
      setup: () => () => h(MachTable, { columnDefs, rowData, gridClassName: gridClassName.value, pagination: false }, slots)
    }));
    app.mount(host);
    await nextTick();
    host.querySelector(".mach-cell[data-col-id='name']")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const input = host.querySelector<HTMLInputElement>(".stable-editor")!;
    input.value = "draft";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    label.value = "Updated";
    gridClassName.value = "after";
    await nextTick();
    expect(host.querySelector(".stable-cell")?.textContent).toBe("Bob: Updated");
    expect(host.querySelector(".stable-editor")).toBe(input);
    expect(input.value).toBe("draft");
    expect(mounted).toHaveBeenCalledOnce();
    expect(unmounted).not.toHaveBeenCalled();
    app.unmount();
    expect(unmounted).toHaveBeenCalledOnce();
  });

  it("disposes active slots before their removal and handles same-tick restoration without Vue errors", async () => {
    const included = ref(true), label = ref("first");
    const unmounted = vi.fn(), errors = vi.fn(), warnings = vi.fn();
    let table!: UseMachTableReturn;
    const rowData = [{ name: "Ada" }];
    const columnDefs = [{ field: "name", editable: true }];
    const Editor = defineComponent({
      setup() {
        onUnmounted(unmounted);
        return () => h("input", { class: "removable-editor", value: "draft" });
      }
    });
    const app = createApp(defineComponent({
      setup() {
        table = useMachTable();
        return () => h(MachTable, { ref: table.ref, rowData, columnDefs, pagination: false }, included.value ? {
          "cell-name": () => h("b", { class: "removable-cell" }, label.value),
          "editor-name": () => h(Editor)
        } : {});
      }
    }));
    app.config.errorHandler = errors;
    app.config.warnHandler = warnings;
    const host = document.createElement("div");
    app.mount(host);
    await nextTick();
    table.api.value!.editing.startCell({ rowIndex: 0, colId: "name" });
    await nextTick();
    expect(host.querySelector(".removable-editor")).not.toBeNull();
    included.value = false;
    await nextTick();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(unmounted).toHaveBeenCalledOnce();
    expect(host.querySelector(".removable-editor")).toBeNull();
    expect(host.querySelector(".removable-cell")).toBeNull();
    included.value = true;
    await nextTick();
    included.value = false;
    included.value = true;
    label.value = "latest";
    await nextTick();
    expect(host.querySelector(".removable-cell")?.textContent).toBe("latest");
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    app.unmount();
  });

  it("reactively forwards structural options, datasource and inner grid class", async () => {
    const datasource = ref<any>(undefined);
    const gridClassName = ref("before");
    const treeData = ref(false);
    const getRows = vi.fn((params: any) => params.onSuccess([{ id: 2 }], 1));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(MachTable, {
            columnDefs: [{ field: "id" }],
            rowData: [{ id: 1 }],
            pagination: false,
            gridClassName: gridClassName.value,
            datasource: datasource.value,
            treeData: treeData.value,
            childrenKey: "items",
          }),
      }),
    );
    app.mount(host);
    await nextTick();
    const gridRoot = host.querySelector(".mach-root")!;
    expect(gridRoot.classList.contains("before")).toBe(true);

    datasource.value = { getRows };
    gridClassName.value = "after";
    treeData.value = true;
    await nextTick();
    expect(getRows).toHaveBeenCalledOnce();
    expect(gridRoot.classList.contains("before")).toBe(false);
    expect(gridRoot.classList.contains("after")).toBe(true);
    app.unmount();
  });

  it("keeps host attributes separate while grid aliases update and restore application defaults", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const aliases = shallowRef<Pick<MachTableVueProps,
      "gridClassName" | "gridAriaLabel" | "gridAriaLabelledBy" | "gridAriaDescribedBy"
    >>({
      gridClassName: "inner-override",
      gridAriaLabel: "Override label",
      gridAriaLabelledBy: "",
      gridAriaDescribedBy: "override-description"
    });
    const app = createApp({ render: () => h(MachTable, {
      className: "route-host", "aria-label": "Host label",
      columnDefs: [{ field: "id" }], rowData: [{ id: 1 }], pagination: false,
      ...aliases.value
    }) });
    app.use(MachTablePlugin, { defaults: {
      className: "inner-default", ariaLabel: "Default label",
      ariaLabelledBy: "default-title", ariaDescribedBy: "default-description"
    } });
    app.mount(host);
    await nextTick();
    const wrapper = host.querySelector<HTMLElement>(".mach-vue-host")!;
    const grid = host.querySelector<HTMLElement>('[role="grid"]')!;
    expect(wrapper.classList.contains("route-host")).toBe(true);
    expect(wrapper.getAttribute("aria-label")).toBe("Host label");
    expect(grid.classList.contains("route-host")).toBe(false);
    expect(grid.classList.contains("inner-override")).toBe(true);
    expect(grid.getAttribute("aria-label")).toBe("Override label");
    expect(grid.getAttribute("aria-labelledby")).toBeNull();
    expect(grid.getAttribute("aria-describedby")).toBe("override-description");

    aliases.value = { ...aliases.value, gridAriaLabelledBy: "override-title" };
    await nextTick();
    expect(grid.getAttribute("aria-label")).toBeNull();
    expect(grid.getAttribute("aria-labelledby")).toBe("override-title");

    aliases.value = {};
    await nextTick();
    expect(host.querySelector('[role="grid"]')).toBe(grid);
    expect(grid.classList.contains("inner-override")).toBe(false);
    expect(grid.classList.contains("inner-default")).toBe(true);
    expect(grid.getAttribute("aria-label")).toBeNull();
    expect(grid.getAttribute("aria-labelledby")).toBe("default-title");
    expect(grid.getAttribute("aria-describedby")).toBe("default-description");
    expect(wrapper.getAttribute("aria-label")).toBe("Host label");
    app.unmount();
  });

  it("exposes reactive API and readiness through useMachTable", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let grid: UseMachTableReturn<{ id: number }> | null = null;
    const app = createApp(
      defineComponent({
        setup() {
          grid = useMachTable<{ id: number }>();
          return () =>
            h(MachTable, {
              ref: grid!.ref,
              columnDefs: [{ field: "id" }],
              rowData: [{ id: 1 }],
              pagination: false,
            });
        },
      }),
    );
    app.mount(host);
    await nextTick();
    await nextTick();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(grid!.ready.value).toBe(true);
    expect(grid!.api.value?.rows.getCount()).toBe(1);
    app.unmount();
    await nextTick();
    expect(grid!.ready.value).toBe(false);
  });

  it("rebinds API and readiness after a keyed table is replaced", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const scenario = ref(0);
    let grid!: UseMachTableReturn<{ id: number }>;
    const app = createApp(defineComponent({
      setup() {
        grid = useMachTable<{ id: number }>();
        return () => h(MachTable, {
          key: scenario.value,
          ref: grid.ref,
          columnDefs: [{ field: "id" }],
          rowData: [{ id: scenario.value }],
          pagination: false,
        });
      },
    }));
    app.mount(host);
    await vi.waitFor(() => expect(grid.ready.value).toBe(true));
    const initialApi = grid.api.value!;
    expect(grid.ref.value?.getApi()).toBe(initialApi);
    expect(grid.ref.value?.getResolvedConfig().rowData).toEqual([{ id: 0 }]);
    expect(grid.ref.value?.explainOption("rowData").value).toEqual([{ id: 0 }]);
    scenario.value++;
    await vi.waitFor(() => {
      expect(initialApi.isDestroyed()).toBe(true);
      expect(grid.ready.value).toBe(true);
      expect(grid.api.value).not.toBe(initialApi);
      expect(grid.api.value?.rows.getAt(0)?.data?.id).toBe(1);
    });
    expect(grid.ref.value?.getApi()).toBe(grid.api.value);
    expect(grid.ref.value?.getResolvedConfig().rowData).toEqual([{ id: 1 }]);
    expect(grid.ref.value?.explainOption("rowData").value).toEqual([{ id: 1 }]);
    app.unmount();
    await nextTick();
    expect(grid.api.value).toBeNull();
    expect(grid.ready.value).toBe(false);
  });

  it("provides a reactive save, partial-success and rollback workflow", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let grid: UseMachTableReturn<{ id: string; name: string }> | null = null;
    let editing: UseMachTableEditingReturn<{
      id: string;
      name: string;
    }> | null = null;
    const app = createApp(
      defineComponent({
        setup() {
          grid = useMachTable();
          editing = useMachTableEditing(grid, { guardBeforeUnload: true });
          return () =>
            h(MachTable, {
              ref: grid!.ref,
              columnDefs: [{ field: "name", editable: true }],
              rowData: [
                { id: "1", name: "one" },
                { id: "2", name: "two" },
              ],
              rowKey: (row: any) => row.id,
              pagination: false,
            });
        },
      }),
    );
    app.mount(host);
    await nextTick();
    await nextTick();
    for (let rowIndex = 0; rowIndex < 2; rowIndex++) {
      grid!.api.value!.editing.startCell({ rowIndex, colId: "name" });
      (host.querySelector(".mach-editor-input") as HTMLInputElement).value =
        `changed-${rowIndex}`;
      await grid!.api.value!.editing.stop();
    }
    expect(editing!.dirty.value).toBe(true);
    expect(editing!.dirtyRowIds.value).toEqual(["1", "2"]);
    const saved = await editing!.save(async () => ({ savedRowIds: ["1"] }));
    expect(saved.map((change) => change.rowId)).toEqual(["1"]);
    expect(editing!.dirtyRowIds.value).toEqual(["2"]);
    expect(editing!.reveal("2", "name")).toBe(true);
    expect(editing!.rollback()).toBe(true);
    expect(editing!.dirty.value).toBe(false);
    app.unmount();
  });

  it("guards editing failures, concurrent saves and before-unload cleanup", async () => {
    let resolveSave!: (value: any) => void;
    const saveChanges = vi.fn();
    const saveRequest = vi.fn(
      () =>
        new Promise<any>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const removeDirtyListener = vi.fn();
    const api = {
      isDestroyed: () => false,
      on: vi.fn(() => removeDirtyListener),
      editing: {
        getDirtyRowIds: () => ["1"],
        getChanges: () => [
          { rowId: "1", colId: "name", oldValue: "before", newValue: "after" },
        ],
        save: saveRequest,
        rollback: vi.fn(() => true),
        markSaved: vi.fn(),
        startCell: vi.fn(),
      },
      rows: { getById: vi.fn(() => null) },
      pagination: { getPage: () => 1 },
      view: { scrollToRow: vi.fn() },
    };
    const table = { api: shallowRef<any>(api) } as UseMachTableReturn<any>;
    const onSaveError = vi.fn();
    let editing: UseMachTableEditingReturn<any> | null = null;
    const host = document.createElement("div");
    const app = createApp(
      defineComponent({
        setup() {
          editing = useMachTableEditing(table, {
            guardBeforeUnload: true,
            beforeUnloadMessage: "请先保存",
            onSaveError,
          });
          return () => h("div");
        },
      }),
    );
    app.mount(host);

    const unload = new Event("beforeunload", {
      cancelable: true,
    }) as BeforeUnloadEvent;
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    const pendingSave = editing!.save(saveChanges as any);
    await expect(editing!.save(saveChanges as any)).rejects.toThrow(
      /already in progress/,
    );
    resolveSave({ submitted: [], saved: [], failures: [], conflicts: [] });
    await expect(pendingSave).resolves.toEqual([]);
    expect(editing!.reveal("missing", "name", true)).toBe(false);
    expect(editing!.rollback(["1"])).toBe(true);
    editing!.markSaved(["1"]);
    expect(api.editing.markSaved).toHaveBeenCalledWith(["1"]);

    api.editing.save = vi.fn().mockRejectedValue(new Error("save failed"));
    await expect(editing!.save(saveChanges as any)).rejects.toThrow(
      "save failed",
    );
    expect(onSaveError).toHaveBeenCalledOnce();
    expect(editing!.saveError.value).toBeInstanceOf(Error);
    table.api.value = null;
    await nextTick();
    await expect(editing!.save(saveChanges as any)).rejects.toThrow(
      /grid is ready/,
    );
    app.unmount();
    expect(removeDirtyListener).toHaveBeenCalled();
  });

  it("cancels stale remote queries and ignores late responses", async () => {
    const query = ref({ keyword: "first" });
    const pending: Array<{
      signal: AbortSignal;
      resolve: (value: { rows: { id: string }[]; total: number }) => void;
    }> = [];
    const request = vi.fn(
      (params: any) =>
        new Promise<{ rows: { id: string }[]; total: number }>((resolve) => {
          pending.push({ signal: params.signal, resolve });
        }),
    );
    let remote: UseMachTableQueryReturn<{ id: string }> | null = null;
    const host = document.createElement("div");
    const app = createApp(
      defineComponent({
        setup() {
          remote = useMachTableQuery({ request, query, rowKey: "id" });
          return () => h("div");
        },
      }),
    );
    app.mount(host);
    expect(request).toHaveBeenCalledOnce();
    query.value = { keyword: "second" };
    await nextTick();
    expect(request).toHaveBeenCalledTimes(2);
    expect(pending[0].signal.aborted).toBe(true);

    pending[1].resolve({ rows: [{ id: "new" }], total: 1 });
    await Promise.resolve();
    await nextTick();
    expect(remote!.rows.value).toEqual([{ id: "new" }]);
    pending[0].resolve({ rows: [{ id: "stale" }], total: 1 });
    await Promise.resolve();
    expect(remote!.rows.value).toEqual([{ id: "new" }]);
    app.unmount();
  });

  it.each([[0.5, 20], [1.5, 1]])("normalizes fractional initial paging %s to valid page and size", async (input, expectedSize) => {
    let query!: UseMachTableQueryReturn<{ id: string }>;
    const request = vi.fn(async (params: unknown) => { void params; return { rows: [] as { id: string }[], total: 0 }; });
    const app = createApp(defineComponent({ setup() {
      query = useMachTableQuery({
        query: {}, rowKey: "id", request, mode: "manual", initialPage: input, pageSize: input,
        pageSizeOptions: [0.5, 1.5, 2.9, Number.NaN, Infinity, -1, true as unknown as number]
      });
      return () => h("div");
    } }));
    app.mount(document.createElement("div"));
    try {
      expect(query.page.value).toBe(1);
      expect(query.pageSize.value).toBe(expectedSize);
      expect(query.bindings.value.pagination).toEqual(expect.objectContaining({
        page: 1, pageSize: expectedSize, pageSizeOptions: expectedSize === 20 ? [1, 2, 20] : [1, 2]
      }));
      await query.reload();
      expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ page: 1, pageSize: expectedSize }));
    } finally { app.unmount(); }
  });

  it.each(["path", "function"] as const)("normalizes %s row keys consistently while preserving empty-key errors", (kind) => {
    type Row = { meta: { key: unknown } };
    const rowKey = kind === "path" ? "meta.key" : (row: Row) => row.meta.key as string | number;
    let query!: UseMachTableQueryReturn<Row>;
    const app = createApp(defineComponent({ setup() {
      query = useMachTableQuery({ query: {}, rowKey, mode: "manual", request: async () => ({ rows: [], total: 0 }) });
      return () => h("div");
    } }));
    app.mount(document.createElement("div"));
    try {
      const identify = query.bindings.value.rowKey;
      if (typeof identify !== "function") throw new Error("Expected the normalized row-key binding");
      for (const key of [0, false, "001", "0", "1"]) expect(identify({ meta: { key } })).toBe(String(key));
      for (const key of [null, undefined, ""]) {
        expect(() => identify({ meta: { key } })).toThrow(`[MachTable] Empty rowKey "${String(rowKey)}".`);
      }
    } finally { app.unmount(); }
  });

  it.each(["abort", "dispose", "supersede"] as const)("settles a non-cooperative request on %s and observes its late rejection", async (action) => {
    type Result = { rows: { id: string }[]; total: number };
    const pending: Array<{ signal: AbortSignal; resolve(result: Result): void; reject(error: Error): void }> = [];
    const request = ({ signal }: { signal: AbortSignal }) => new Promise<Result>((resolve, reject) => pending.push({ signal, resolve, reject }));
    let remote!: UseMachTableQueryReturn<{ id: string }>;
    const app = createApp(defineComponent({ setup() {
      remote = useMachTableQuery({ query: {}, rowKey: "id", request, mode: "manual" });
      return () => h("div");
    } }));
    app.mount(document.createElement("div"));
    const old = remote.reload();
    let mounted = true;
    try {
      if (action === "dispose") { app.unmount(); mounted = false; }
      else if (action === "abort") remote.abort();
      else {
        const latest = remote.reload();
        pending[1].resolve({ rows: [{ id: "latest" }], total: 1 });
        await latest;
      }
      expect(pending[0].signal.aborted).toBe(true);
      expect(await Promise.race([old.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 30))])).toBe(true);
      pending[0].reject(new Error("late transport failure"));
      await old;
      expect(remote.loading.value).toBe(false);
      expect(remote.error.value).toBeNull();
      expect(remote.rows.value).toEqual(action === "supersede" ? [{ id: "latest" }] : []);
    } finally {
      pending[0].reject(new Error("transport cleanup"));
      await old;
      if (mounted) app.unmount();
    }
  });

  it.each(["page", "preserve", "query"] as const)("rejects duplicate remote keys before changing %s data or selection", async (selectionScope) => {
    type Row = { id: string | number; name: string };
    const accepted: Row = { id: "1", name: "accepted" };
    let result = { rows: [accepted], total: 40 };
    const onSuccess = vi.fn(), onError = vi.fn();
    let remote!: UseMachTableQueryReturn<Row>;
    const table = shallowRef<{ getApi(): GridApi<Row> | null } | null>(null);
    const columnDefs: ColDef<Row>[] = [{ field: "name" }];
    const host = document.createElement("div"); document.body.append(host);
    const app = createApp(defineComponent({ setup() {
      remote = useMachTableQuery({ query: {}, rowKey: "id", request: async () => result, mode: "manual", selectionScope, onSuccess, onError });
      return () => h(MachTable, { ...remote.bindings.value, columnDefs, rowSelection: "multiple", ref: table });
    } }));
    app.mount(host);
    try {
      const api = table.value!.getApi()!;
      await api.whenReady();
      await remote.reload();
      if (selectionScope === "preserve") remote.selectAllMatching();
      else remote.applySelectionState({ mode: "explicit", selectedKeys: ["1"] });
      const selection = remote.selectionState.value;
      result = { rows: [{ id: 1, name: "first" }, { id: "1", name: "second" }], total: 60 };
      await remote.reload();
      expect(remote.error.value).toEqual(expect.objectContaining({ message: expect.stringMatching(/duplicate.*key/i) }));
      expect(remote.rows.value).toEqual([accepted]);
      expect(remote.total.value).toBe(40);
      expect(remote.selectionState.value).toEqual(selection);
      expect(remote.selectedRows.value).toEqual([accepted]);
      expect(api.rows.getAt(0)?.data).toEqual(accepted);
      expect(api.selection.getRows()).toEqual([accepted]);
      expect(onSuccess).toHaveBeenCalledOnce();
      expect(onError).toHaveBeenCalledOnce();
      const recovered = { id: "1", name: "recovered" };
      result = { rows: [recovered], total: 41 };
      await remote.retry();
      expect(remote.error.value).toBeNull();
      expect(remote.rows.value).toEqual([recovered]);
      expect(remote.selectedRows.value).toEqual([recovered]);
      expect(api.selection.getRows()).toEqual([recovered]);
    } finally { app.unmount(); }
  });

  it("drives server pagination and preserves selected rows across pages", async () => {
    const requests: Array<{ page: number; resolve: (value: any) => void }> = [];
    let remote: UseMachTableQueryReturn<{ id: string; name: string }> | null =
      null;
    const host = document.createElement("div");
    const app = createApp(
      defineComponent({
        setup() {
          remote = useMachTableQuery({
            query: {},
            rowKey: "id",
            selectionScope: "preserve",
            request: (params) =>
              new Promise((resolve) =>
                requests.push({ page: params.page, resolve }),
              ),
          });
          return () => h("div");
        },
      }),
    );
    app.mount(host);
    requests[0].resolve({ rows: [{ id: "1", name: "one" }], total: 21 });
    await Promise.resolve();
    await nextTick();
    remote!.bindings.value.onSelectionChanged?.({
      selectedRows: remote!.rows.value,
    } as any);
    expect(remote!.selectedKeys.value).toEqual(["1"]);

    remote!.bindings.value.onPaginationChanged?.({
      page: 2,
      pageSize: 20,
    } as any);
    expect(requests[1].page).toBe(2);
    requests[1].resolve({ rows: [{ id: "2", name: "two" }], total: 21 });
    await Promise.resolve();
    await nextTick();
    remote!.bindings.value.onSelectionChanged?.({
      selectedRows: remote!.rows.value,
    } as any);
    expect(remote!.selectedKeys.value).toEqual(["1", "2"]);
    expect(remote!.selectedRows.value.map((row) => row.name)).toEqual([
      "one",
      "two",
    ]);
    app.unmount();
  });

  it.each(["page", "preserve", "query"] as const)("keeps mounted %s selection consistent with accepted pages", async (selectionScope) => {
    type Row = { id: string; name: string };
    const query = {};
    let revision = 0;
    const request = vi.fn(async ({ page }: { page: number }) => ({
      rows: [{ id: String(page), name: `page-${page}-${++revision}` }, { id: "shared", name: "shared" }], total: 40,
    }));
    let remote!: UseMachTableQueryReturn<Row>;
    const table = shallowRef<{ getApi(): GridApi<Row> | null } | null>(null);
    const columnDefs: ColDef<Row>[] = [{ field: "name", checkboxSelection: true }];
    const host = document.createElement("div");
    document.body.append(host);
    const app = createApp(defineComponent({ setup() {
      remote = useMachTableQuery({ query, request, rowKey: "id", selectionScope });
      return () => h(MachTable, { ...remote.bindings.value, columnDefs, rowSelection: "multiple", ref: table });
    } }));
    app.mount(host);
    await vi.waitFor(() => expect(remote.rows.value).toHaveLength(2));
    const api = table.value!.getApi()!;
    await api.whenReady();
    api.selection.setById("1");
    api.selection.setById("shared", true, false);
    expect(remote.selectedKeys.value).toEqual(["1", "shared"]);

    await remote.reload();
    await nextTick();
    expect(remote.selectedRows.value).toEqual(remote.rows.value);
    expect(api.selection.getIds()).toEqual(["1", "shared"]);

    api.pagination.setPage(2);
    await vi.waitFor(() => expect(remote.rows.value[0]?.id).toBe("2"));
    await nextTick();
    expect(api.selection.getIds()).toEqual(["shared"]);
    expect(remote.selectedKeys.value).toEqual(selectionScope === "page" ? ["shared"] : ["1", "shared"]);
    expect(remote.selectedRows.value.map(row => row.id)).toEqual(selectionScope === "page" ? ["shared"] : ["1", "shared"]);
    api.selection.setById("2");
    expect(remote.selectedKeys.value).toEqual(selectionScope === "page" ? ["2"] : ["1", "2"]);
    app.unmount();
  });

  it("does not discard page selection for failed or stale responses", async () => {
    type Row = { id: string };
    const pending: Array<{ resolve(result: { rows: Row[]; total: number }): void; reject(error: Error): void }> = [];
    const request = () => new Promise<{ rows: Row[]; total: number }>((resolve, reject) => pending.push({ resolve, reject }));
    let remote!: UseMachTableQueryReturn<Row>;
    const table = shallowRef<{ getApi(): GridApi<Row> | null } | null>(null);
    const host = document.createElement("div");
    document.body.append(host);
    const app = createApp(defineComponent({ setup() {
      remote = useMachTableQuery({ query: {}, request, rowKey: "id", selectionScope: "page", mode: "manual" });
      return () => h(MachTable, { ...remote.bindings.value, columnDefs: [{ field: "id" }], rowSelection: "multiple", ref: table });
    } }));
    app.mount(host);
    const api = table.value!.getApi()!;
    await api.whenReady();
    const initial = remote.reload();
    pending.shift()!.resolve({ rows: [{ id: "1" }], total: 40 });
    await initial;
    api.selection.setById("1");

    api.pagination.setPage(2);
    const failed = remote.reload();
    pending.shift()!.reject(new Error("offline"));
    await failed;
    expect(remote.selectedKeys.value).toEqual(["1"]);
    expect(api.selection.getIds()).toEqual(["1"]);

    const invalid = remote.reload();
    pending.shift()!.resolve({ rows: [{} as Row], total: 40 });
    await invalid;
    expect(remote.error.value).toBeInstanceOf(Error);
    expect(remote.selectedKeys.value).toEqual(["1"]);

    const stale = remote.reload();
    const old = pending.shift()!;
    api.pagination.setPage(3);
    const latest = remote.reload();
    pending.shift()!.resolve({ rows: [{ id: "3" }], total: 60 });
    await latest;
    expect(remote.selectedKeys.value).toEqual([]);
    api.selection.setById("3");
    old.resolve({ rows: [{ id: "2" }], total: 40 });
    await stale;
    expect(remote.rows.value).toEqual([{ id: "3" }]);
    expect(remote.selectedKeys.value).toEqual(["3"]);
    expect(remote.selectedRows.value).toEqual([{ id: "3" }]);
    expect(api.selection.getIds()).toEqual(["3"]);
    const aborted = remote.reload();
    const cancelled = pending.shift()!;
    remote.abort();
    cancelled.resolve({ rows: [{ id: "4" }], total: 40 });
    await aborted;
    expect(remote.rows.value).toEqual([{ id: "3" }]);
    expect(remote.selectedKeys.value).toEqual(["3"]);
    app.unmount();
  });

  it("represents select-all matching as compact server rules", async () => {
    const requests: Array<{ page: number; resolve: (value: any) => void }> = [];
    let remote: UseMachTableQueryReturn<{ id: string }> | null = null;
    const host = document.createElement("div");
    const app = createApp(
      defineComponent({
        setup() {
          remote = useMachTableQuery({
            query: {},
            rowKey: "id",
            selectionScope: "query",
            request: (params) =>
              new Promise((resolve) =>
                requests.push({ page: params.page, resolve }),
              ),
          });
          return () => h("div");
        },
      }),
    );
    app.mount(host);
    requests[0].resolve({ rows: [{ id: "1" }, { id: "2" }], total: 1_000_000 });
    await Promise.resolve();
    await nextTick();
    remote!.selectAllMatching();
    expect(remote!.selectionState.value).toEqual({
      mode: "allMatching",
      excludedKeys: [],
    });
    expect(remote!.selectedKeys.value).toEqual([]);

    remote!.bindings.value.onSelectionChanged?.({
      selectedRows: [{ id: "2" }],
    } as any);
    expect(remote!.selectionState.value).toEqual({
      mode: "allMatching",
      excludedKeys: ["1"],
    });
    expect(remote!.selectedRows.value).toEqual([{ id: "2" }]);
    const excluded = remote!.selectionState.value;
    remote!.bindings.value.onSelectionChanged?.({ selectedRows: [] } as any);
    expect(remote!.selectionState.value).toEqual({ mode: "allMatching", excludedKeys: ["1", "2"] });
    remote!.bindings.value.onSelectionChanged?.({ selectedRows: [{ id: "1" }, { id: "2" }] } as any);
    expect(remote!.selectionState.value).toEqual({ mode: "allMatching", excludedKeys: [] });
    expect(excluded).toEqual({ mode: "allMatching", excludedKeys: ["1"] });

    remote!.applySelectionState({ mode: "explicit", selectedKeys: ["1"] });
    expect(remote!.selectionState.value).toEqual({
      mode: "explicit",
      selectedKeys: ["1"],
    });
    expect(remote!.selectedKeys.value).toEqual(["1"]);
    if (remote!.selectionState.value.mode === "explicit") {
      expect(remote!.selectionState.value.selectedKeys).not.toBe(remote!.selectedKeys.value);
    }
    const compatibleKeys = [1, false, "001"];
    remote!.applySelectionState({ mode: "explicit", selectedKeys: compatibleKeys as unknown as string[] });
    expect(remote!.selectionState.value).toEqual({ mode: "explicit", selectedKeys: ["1", "false", "001"] });
    expect(compatibleKeys).toEqual([1, false, "001"]);
    remote!.applySelectionState({ mode: "allMatching", excludedKeys: compatibleKeys as unknown as string[] });
    expect(remote!.selectionState.value).toEqual({ mode: "allMatching", excludedKeys: ["1", "false", "001"] });
    app.unmount();
  });

  it("surfaces remote validation failures and supports explicit retry and abort", async () => {
    const onError = vi.fn();
    const requests = [
      () => Promise.reject(new Error("offline")),
      () => Promise.resolve({ rows: null, total: -1 }),
      () => Promise.resolve({ rows: [{ id: "1" }], total: 1 }),
      ({ signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    ];
    const request = vi.fn(
      (params: any): Promise<{ rows: { id: string }[]; total: number }> =>
        requests.shift()!(params) as Promise<{
          rows: { id: string }[];
          total: number;
        }>,
    );
    let remote: UseMachTableQueryReturn<{ id: string }> | null = null;
    const host = document.createElement("div");
    const app = createApp(
      defineComponent({
        setup() {
          remote = useMachTableQuery({
            query: () => ({ keyword: "x" }),
            rowKey: (row) => row.id,
            request,
            immediate: false,
            initialPage: 0,
            pageSize: Number.NaN,
            pageSizeOptions: [0, 20, 20],
            keepPreviousData: false,
            onError,
          });
          return () => h("div");
        },
      }),
    );
    app.mount(host);
    expect(request).not.toHaveBeenCalled();
    expect(remote!.page.value).toBe(1);
    expect(remote!.pageSize.value).toBe(20);

    await remote!.reload();
    expect(remote!.error.value).toEqual(
      expect.objectContaining({ message: "offline" }),
    );
    const errorOverlay = remote!.bindings.value
      .overlayErrorTemplate as () => string;
    expect(errorOverlay()).toBe("Request failed. Retry.");
    await remote!.retry();
    expect(remote!.error.value).toBeInstanceOf(TypeError);
    await remote!.reload({ resetPage: true });
    expect(remote!.rows.value).toEqual([{ id: "1" }]);
    expect(onError).toHaveBeenCalledTimes(2);

    const pending = remote!.reload();
    expect(remote!.rows.value).toEqual([]);
    expect(remote!.loading.value).toBe(true);
    remote!.abort();
    await pending;
    expect(remote!.loading.value).toBe(false);
    expect(remote!.error.value).toBeNull();
    app.unmount();
  });

  it("handles server sort, filter, page selection and controlled selected keys", async () => {
    const query = ref({ status: "all" });
    const quickFilterText = ref<string | null>(null);
    const request = vi.fn(async ({ page }: { page: number }) => ({
      rows: [{ id: String(page), name: `row-${page}` }],
      total: 40,
    }));
    let remote: UseMachTableQueryReturn<{ id: string; name: string }> | null =
      null;
    const host = document.createElement("div");
    const app = createApp(
      defineComponent({
        setup() {
          remote = useMachTableQuery({
            query,
            quickFilterText,
            rowKey: "id",
            request,
            selectionScope: "page",
            clearSelectionOnQueryChange: false,
            debounceMs: -1,
          });
          return () => h("div");
        },
      }),
    );
    app.mount(host);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(remote!.rows.value).toHaveLength(1));
    remote!.bindings.value.onPaginationChanged?.({
      page: 1,
      pageSize: 20,
    } as any);
    expect(request).toHaveBeenCalledTimes(1);

    remote!.bindings.value.onSelectionChanged?.({
      selectedRows: remote!.rows.value,
    } as any);
    expect(remote!.selectedKeys.value).toEqual(["1"]);
    remote!.selectedKeys.value = [];
    expect(remote!.selectedRows.value).toEqual([]);

    remote!.bindings.value.onSortChanged?.({
      sortModel: [{ colId: "name", sort: "asc" }],
    } as any);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    remote!.bindings.value.onFilterChanged?.({
      filterModel: { name: { type: "contains", filter: "x" } },
      api: { filtering: { getQuickText: () => "from-grid" } },
    } as any);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(quickFilterText.value).toBe("from-grid");
    expect(request.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ quickFilterText: "from-grid" }),
    );
    quickFilterText.value = "fast";
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(4));
    query.value = { status: "enabled" };
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(5));
    await remote!.reset();
    expect(remote!.sortModel.value).toEqual([]);
    expect(remote!.filterModel.value).toEqual({});
    expect(quickFilterText.value).toBeNull();
    expect(request).toHaveBeenCalledTimes(6);
    expect(request.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ quickFilterText: null }),
    );
    app.unmount();
  });

  it("supports manual query mode without hidden network requests", async () => {
    const query = ref({ keyword: "before" });
    const request = vi.fn(
      async ({ query: criteria }: { query: { keyword: string } }) => ({
        rows: [{ id: criteria.keyword }],
        total: 1,
      }),
    );
    let remote: UseMachTableQueryReturn<{ id: string }> | null = null;
    const host = document.createElement("div");
    const app = createApp(
      defineComponent({
        setup() {
          remote = useMachTableQuery({
            query,
            request,
            rowKey: "id",
            mode: "manual",
          });
          return () => h("div");
        },
      }),
    );
    app.mount(host);
    expect(request).not.toHaveBeenCalled();
    query.value = { keyword: "after" };
    await nextTick();
    remote!.bindings.value.onSortChanged?.({
      sortModel: [{ colId: "id", sort: "asc" }],
    } as any);
    remote!.bindings.value.onFilterChanged?.({
      filterModel: {},
      api: { filtering: { getQuickText: () => null } },
      advancedFilterModel: {
        version: 1,
        root: {
          kind: "condition",
          colId: "id",
          filter: {
            type: "text",
            conditions: [{ match: "equals", value: "after" }],
          },
        },
      },
    } as any);
    await nextTick();
    expect(request).not.toHaveBeenCalled();
    await remote!.reload();
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        advancedFilterModel: expect.objectContaining({ version: 1 }),
      }),
    );
    expect(remote!.rows.value).toEqual([{ id: "after" }]);
    app.unmount();
  });

  it("wires the optional toolbar to commands, API fallbacks, events and slots", async () => {
    const commands = {
      search: vi.fn(),
      refresh: vi.fn(async () => undefined),
      openColumns: vi.fn(),
      setDensity: vi.fn(),
      selectAll: vi.fn(),
      clearSelection: vi.fn(),
      resetColumns: vi.fn(),
      resetView: vi.fn(),
      undo: vi.fn(() => true),
      redo: vi.fn(() => true),
      canUndo: vi.fn(() => true),
      canRedo: vi.fn(() => true),
      exportCsv: vi.fn(() => true),
      toggleFullscreen: vi.fn(async () => true),
    } satisfies MachTableCommands;
    const model = ref("");
    const clear = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(
            MachTableToolbar,
            {
              commands,
              modelValue: model.value,
              selectedCount: 3,
              features: { undoRedo: true, fullscreen: true },
              "onUpdate:modelValue": (value: string) => {
                model.value = value;
              },
              onClearSelection: clear,
            },
            {
              start: () => h("span", { id: "start" }, "start"),
              default: () => h("span", { id: "middle" }, "middle"),
              end: () => h("span", { id: "end" }, "end"),
            },
          ),
      }),
    );
    app.mount(host);
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = "orders";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const density = host.querySelector<HTMLSelectElement>("select")!;
    const densityTrigger = host.querySelector<HTMLButtonElement>(
      '.mach-toolbar__select-control [role="combobox"]',
    )!;
    expect(density.hidden).toBe(true);
    densityTrigger.click();
    expect(
      document.body.querySelector('.mach-select-listbox[role="listbox"]'),
    ).toBeTruthy();
    densityTrigger.click();
    density.value = "compact";
    density.dispatchEvent(new Event("change", { bubbles: true }));
    for (const button of host.querySelectorAll<HTMLButtonElement>("button"))
      button.click();
    await nextTick();
    expect(commands.search).toHaveBeenCalledWith("orders");
    expect(commands.refresh).toHaveBeenCalledOnce();
    expect(commands.openColumns).toHaveBeenCalledOnce();
    expect(commands.setDensity).toHaveBeenCalledWith("compact");
    expect(commands.undo).toHaveBeenCalledOnce();
    expect(commands.redo).toHaveBeenCalledOnce();
    expect(commands.exportCsv).toHaveBeenCalledOnce();
    expect(commands.toggleFullscreen).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledOnce();
    expect(model.value).toBe("orders");
    expect(host.querySelector("#start")).toBeTruthy();
    expect(host.querySelector("#middle")).toBeTruthy();
    expect(host.querySelector("#end")).toBeTruthy();
    app.unmount();

    const api = {
      isDestroyed: vi.fn(() => false),
      getOption: vi.fn(() => "normal"),
      updateOptions: vi.fn(),
      filtering: { setQuickText: vi.fn() },
      rows: { isRemote: vi.fn(() => false), reload: vi.fn() },
      view: { refreshCells: vi.fn() },
      columns: { openWorkbench: vi.fn() },
      editing: {
        canUndo: vi.fn(() => true),
        canRedo: vi.fn(() => true),
        undo: vi.fn(() => true),
        redo: vi.fn(() => true),
      },
    } as unknown as GridApi;
    const fallbackHost = document.createElement("div");
    document.body.appendChild(fallbackHost);
    const fallbackApp = createApp({
      render: () =>
        h(MachTableToolbar, {
          api,
          modelValue: "",
          selectedCount: 1,
          features: { undoRedo: true, fullscreen: true },
        }),
    });
    fallbackApp.mount(fallbackHost);
    const fallbackInput = fallbackHost.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!;
    fallbackInput.value = "local";
    fallbackInput.dispatchEvent(new Event("input", { bubbles: true }));
    const fallbackDensity =
      fallbackHost.querySelector<HTMLSelectElement>("select")!;
    fallbackDensity.value = "large";
    fallbackDensity.dispatchEvent(new Event("change", { bubbles: true }));
    for (const button of fallbackHost.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    ))
      button.click();
    expect(api.filtering.setQuickText).toHaveBeenCalledWith("local");
    expect(api.view.refreshCells).toHaveBeenCalledOnce();
    expect(api.columns.openWorkbench).toHaveBeenCalledOnce();
    expect(api.updateOptions).toHaveBeenCalledWith({ size: "large" });
    expect(api.editing.undo).toHaveBeenCalledOnce();
    expect(api.editing.redo).toHaveBeenCalledOnce();
    vi.mocked(api.isDestroyed).mockReturnValue(true);
    fallbackHost.querySelector<HTMLButtonElement>('button[title="刷新"]')!.click();
    expect(api.view.refreshCells).toHaveBeenCalledOnce();
    fallbackApp.unmount();
  });

  it("composes local and remote Vue controllers with one command surface", async () => {
    let local: UseMachTableControllerReturn<{
      id: string;
      name: string;
    }> | null = null;
    const externalLoading = ref(false);
    const theme = ref<"light" | "dark">("light");
    const editMode = ref<"none" | "cell" | "row">("none");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup() {
          local = useMachTableController({
            config: defineVueTableConfig({
              columnDefs: [{ field: "name" }],
              rowData: [{ id: "1", name: "Ada" }],
              rowKey: "id",
              rowSelection: "multiple",
              pagination: false,
            }),
            loading: externalLoading,
            theme,
            editMode,
          });
          return () =>
            h(MachTable, {
              ref: local!.table.ref,
              ...local!.bindings.value,
            });
        },
      }),
    );
    app.mount(host);
    await nextTick();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    local!.search.value = "Ada";
    await nextTick();
    expect(local!.table.api.value?.getOption("quickFilterText")).toBe("Ada");
    theme.value = "dark";
    editMode.value = "cell";
    externalLoading.value = true;
    await nextTick();
    expect(local!.table.api.value?.getOption("theme")).toBe("dark");
    expect(local!.table.api.value?.getOption("editType")).toBe("cell");
    expect(local!.table.api.value?.getOption("editableIndicator")).toBe("hover");
    expect(local!.table.api.value?.getOption("loading")).toBe(true);
    externalLoading.value = false;
    local!.table.api.value?.selection.selectAll();
    await nextTick();
    expect(local!.selectedCount.value).toBe(1);
    await local!.reload();
    local!.commands.setDensity("compact");
    expect(local!.table.api.value?.getOption("size")).toBe("compact");
    expect(local!.busy.value).toBe(false);
    expect(local!.error.value).toBeNull();
    app.unmount();

    const request = vi.fn<(params: { page: number; quickFilterText: string | null }) => Promise<{
      rows: { id: string }[];
      total: number;
    }>>(async () => ({ rows: [{ id: "2" }], total: 50 }));
    let remote: UseMachTableControllerReturn<{ id: string }> | null = null;
    const remoteHost = document.createElement("div");
    document.body.appendChild(remoteHost);
    const remoteApp = createApp(
      defineComponent({
        setup() {
          remote = useMachTableController({
            query: { query: {}, rowKey: "id", request, mode: "manual", initialPage: 2 },
          });
          return () =>
            h(MachTable, {
              ref: remote!.table.ref,
              columnDefs: [{ field: "id" }],
              ...remote!.bindings.value,
            });
        },
      }),
    );
    remoteApp.mount(remoteHost);
    expect(request).not.toHaveBeenCalled();
    remote!.search.value = "manual search";
    await remote!.commands.refresh();
    await nextTick();
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.lastCall?.[0]).toMatchObject({ page: 1, quickFilterText: "manual search" });
    expect(remote!.query?.rows.value).toEqual([{ id: "2" }]);
    remote!.query?.selectAllMatching();
    await nextTick();
    expect(remote!.selectedCount.value).toBe(50);
    remoteApp.unmount();
  });

  it.each([false, true])("keeps remote search and reset in sync with an external ref: %s", async (controlled) => {
    const request = vi.fn(async ({ quickFilterText }: { quickFilterText: string | null }) => ({
      rows: [{ id: quickFilterText ?? "1" }], total: 50,
    }));
    const quickFilterText = ref<string | null>("seed");
    const columnDefs = [{ field: "id", filter: "text" as const }];
    const host = document.createElement("div");
    let controller!: UseMachTableControllerReturn<{ id: string }>;
    const app = createApp(defineComponent({
      setup() {
        controller = useMachTableController({
          initialSearch: "seed",
          query: {
            query: {}, rowKey: "id", request, initialPage: 2,
            ...(controlled ? { quickFilterText } : {}),
          },
        });
        const { table, bindings, search } = controller;
        return () => h("div", [
          h("input", {
            value: search.value,
            onInput: (event: Event) => { search.value = (event.target as HTMLInputElement).value; },
          }),
          h(MachTable, { ref: table.ref, columnDefs, ...bindings.value }),
        ]);
      },
    }));
    app.mount(host);
    const input = host.querySelector("input")!;
    const assertSearch = (text: string | null): void => {
      expect(input.value).toBe(text ?? "");
      expect(controller.table.api.value?.filtering.getQuickText()).toBe(text);
      if (controlled) expect(quickFilterText.value).toBe(text);
    };

    await nextTick();
    assertSearch("seed");
    input.value = "typed";
    input.dispatchEvent(new Event("input"));
    await nextTick();
    assertSearch("typed");
    controller.commands.search("command");
    await nextTick();
    assertSearch("command");
    controller.table.api.value?.filtering.setQuickText("api");
    await nextTick();
    assertSearch("api");

    const filtering = controller.table.api.value!.filtering;
    const condition: ColumnFilter = { type: "text", conditions: [{ match: "equals", value: "matching" }] };
    filtering.setModel({ id: condition });
    filtering.setAdvancedModel({ version: 1, root: { kind: "condition", colId: "id", filter: condition } });
    await nextTick();
    expect(controller.query?.advancedFilterModel.value).not.toBeNull();
    const beforeClear = request.mock.calls.length;
    filtering.clear();
    filtering.clear();
    await nextTick();
    assertSearch(null);
    expect(controller.query?.filterModel.value).toEqual({});
    expect(controller.query?.advancedFilterModel.value).toBeNull();
    expect(request.mock.calls.slice(beforeClear)).toEqual([[expect.objectContaining({
      filterModel: {}, advancedFilterModel: null, quickFilterText: null
    })]]);

    filtering.setQuickText("reset");
    await nextTick();
    await controller.query?.reset();
    await nextTick();
    assertSearch(null);
    expect(request.mock.calls.map(([params]) => params.quickFilterText)).toEqual([
      "seed", "typed", "command", "api", "api", "api", null, "reset", null,
    ]);
    app.unmount();
  });
});
