import { createApp, defineComponent, h, nextTick, ref, shallowRef } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MachTable, type MachTableVueExposed } from "../MachTable";
import { MACH_TABLE_CONFIG_KEY, useMachTableConfig } from "../defaults";
import { normalizeMachTableConfig } from "../configuration";

const disposers: (() => void)[] = [];
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.restoreAllMocks();
});

describe("Vue configuration diagnostics", () => {
  it("keeps the enhanced snapshot, explanation and event observer current together", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const table = ref<MachTableVueExposed | null>(null);
    const firstObserver = vi.fn(), secondObserver = vi.fn();
    const config = shallowRef(normalizeMachTableConfig({ defaults: { size: "compact", onCellClicked: firstObserver } }));
    const columns = shallowRef([{ field: "id" }]);
    const slotted = ref(true);
    const app = createApp(defineComponent({ setup() {
      expect(useMachTableConfig()).toBe(config);
      return () => h(MachTable, { ref: table, columnDefs: columns.value, rowData: [{ id: "first", name: "next" }], pagination: false },
        slotted.value ? { "cell-id": () => h("span", { class: "configuration-slot" }, "slotted") } : {});
    } }));
    app.provide(MACH_TABLE_CONFIG_KEY, config);
    app.mount(host);
    disposers.push(() => { app.unmount(); host.remove(); });
    await nextTick();

    const first = table.value!.getResolvedConfig();
    const firstExplanation = table.value!.explainOption("columnDefs");
    expect(firstExplanation).toMatchObject({ key: "columnDefs", source: "Vue slots", value: first.columnDefs });
    expect(firstExplanation.layers[firstExplanation.layers.length - 1]).toEqual({ name: "Vue slots", value: first.columnDefs });
    expect(host.querySelector(".configuration-slot")).not.toBeNull();
    host.querySelector<HTMLElement>('.mach-cell[data-col-id="id"]')!.click();
    expect(firstObserver).toHaveBeenCalledOnce();

    config.value = normalizeMachTableConfig({ defaults: { size: "large", onCellClicked: secondObserver } });
    slotted.value = false;
    columns.value = [{ field: "name" }];
    await nextTick();

    const current = table.value!.getResolvedConfig();
    const explanation = table.value!.explainOption("columnDefs");
    expect(current.size).toBe("large");
    expect(current.columnDefs).not.toBe(first.columnDefs);
    expect(explanation.value).toBe(current.columnDefs);
    expect(explanation.layers[explanation.layers.length - 1]).toEqual({ name: "Vue slots", value: current.columnDefs });
    expect(table.value!.explainOption("size")).toMatchObject({ value: "large", source: "application defaults" });
    expect(first.size).toBe("compact");
    expect(firstExplanation.value).toBe(first.columnDefs);
    expect(host.querySelector(".configuration-slot")).toBeNull();
    host.querySelector<HTMLElement>('.mach-cell[data-col-id="name"]')!.click();
    expect(secondObserver).toHaveBeenCalledOnce();
    expect(firstObserver).toHaveBeenCalledOnce();
  });

  it("returns independent local fallback refs without missing-injection warnings", () => {
    const host = document.body.appendChild(document.createElement("div"));
    const references: ReturnType<typeof useMachTableConfig>[] = [];
    const warn = vi.fn();
    const app = createApp(defineComponent({ setup() {
      references.push(useMachTableConfig(), useMachTableConfig());
      return () => h("div");
    } }));
    app.config.warnHandler = warn;
    app.mount(host);
    disposers.push(() => { app.unmount(); host.remove(); });
    expect(references[0]).not.toBe(references[1]);
    expect(references[0].value).toBe(references[1].value);
    expect(references[0].value.defaultPreset).toBe("list");
    expect(warn).not.toHaveBeenCalled();
  });
});
