import { defineComponent, getCurrentInstance, h, onActivated, onBeforeUnmount, onBeforeUpdate, onDeactivated, onMounted, ref, shallowReactive, watch, type DefineComponent } from "vue";
import {
  createGrid,
  EVENT_TYPES
} from "@agile-team/mach-table";
import { GRID_OPTION_KEYS, GRID_OPTION_META, equivalentGridOption, resumeGrid, suspendGrid } from "@agile-team/mach-table/adapter";
import type { GridApi, GridOptions } from "@agile-team/mach-table";
import { useMachTableConfig } from "./defaults";
import {
  resolveMachTableGridOptions,
  type MachTableOptionExplanation,
  type MachTablePresetSelection,
  type ResolvedMachTableGridOptions
} from "./configuration";
import { createVueSlotEnhancer } from "./slots";
import type { VueColumnDefinition } from "./columns";

type AdapterOnlyGridOption = "columnDefs" | "className" | "ariaLabel" | "ariaLabelledBy" | "ariaDescribedBy";

export type MachTableVueProps<TData = any> = Omit<GridOptions<TData>, AdapterOnlyGridOption> & {
  /** Vue columns retain typed row-first renderers, including nested column groups. */
  columnDefs?: VueColumnDefinition<TData>[] | null;
  /** Named application preset(s). Explicit table props still win. */
  preset?: MachTablePresetSelection;
  /** CSS class applied to the Vue host element. */
  className?: string;
  /** CSS class forwarded to MachTable's inner grid root. */
  gridClassName?: string;
  /** Accessible name forwarded to MachTable's inner role=grid element. */
  gridAriaLabel?: string;
  gridAriaLabelledBy?: string;
  gridAriaDescribedBy?: string;
};

export interface MachTableVueExposed<TData = any> {
  getApi(): GridApi<TData> | null;
  getResolvedConfig(): GridOptions<TData>;
  explainOption(key: keyof GridOptions<TData> | string): MachTableOptionExplanation;
}

export interface MachTableVueComponent extends DefineComponent<MachTableVueProps<any>> {
  new <TData = any>(): {
    $props: MachTableVueProps<TData>;
    $exposed: MachTableVueExposed<TData>;
  };
}

const HOST_PROPS = {
  className: "gridClassName", ariaLabel: "gridAriaLabel",
  ariaLabelledBy: "gridAriaLabelledBy", ariaDescribedBy: "gridAriaDescribedBy"
} as const;
// Resolve host aliases once; prop declarations and option updates share this mapping.
const OPTION_PROPS = GRID_OPTION_KEYS.map(key => [key, HOST_PROPS[key as keyof typeof HOST_PROPS] ?? key] as const);

const PROP_TYPES: Readonly<Record<string, unknown>> = {
  boolean: Boolean, number: Number, array: Array, function: Function,
  "boolean-object": [Boolean, Object], "object-function": [Object, Function], object: Object, string: String
};
const runtimeProps: Record<string, { type?: any; default: undefined }> = {};
for (const [key, prop] of OPTION_PROPS) {
  runtimeProps[prop] = { type: PROP_TYPES[GRID_OPTION_META[key].kind], default: undefined };
}
runtimeProps.className = { type: String, default: undefined };
runtimeProps.preset = { type: [String, Array, Boolean], default: undefined };

const MachTableImpl = defineComponent({
  name: "MachTable",
  inheritAttrs: false,
  props: runtimeProps,
  emits: [...EVENT_TYPES],
  setup(rawProps, { expose, attrs, emit, slots }) {
    const props = rawProps as Readonly<Record<string, any>>;
    const host = ref<HTMLDivElement | null>(null);
    let api: GridApi | null = null;
    const config = useMachTableConfig();
    const currentSlots = shallowReactive({ ...slots });
    const enhanceVueSlots = createVueSlotEnhancer<any>(currentSlots, getCurrentInstance()?.appContext);
    // Vue updates slots before this hook; stable proxies update slot roots without rebuilding columns.
    onBeforeUpdate(() => {
      for (const key in currentSlots) if (!(key in slots)) delete currentSlots[key];
      Object.assign(currentSlots, slots);
    });
    let lastResolution: ResolvedMachTableGridOptions<any> | null = null;
    let lastOptions: GridOptions<any> | null = null;
    const reportedWarnings = new Set<string>();

    const collectOptions = (): GridOptions<any> => {
      const explicit: Record<string, unknown> = {};
      for (const [key, prop] of OPTION_PROPS) {
        const value = props[prop];
        if (value !== undefined) explicit[key] = value;
      }
      const resolution = resolveMachTableGridOptions(
        config.value,
        props.preset as MachTablePresetSelection | undefined,
        explicit as Partial<GridOptions<any>>,
        (warning) => {
          const key = `${warning.code}:${warning.preset ?? ""}`;
          if (reportedWarnings.has(key)) return;
          reportedWarnings.add(key);
          if (config.value.onConfigWarning) config.value.onConfigWarning(warning);
          else console.warn(warning.message);
        }
      );
      lastResolution = resolution;
      lastOptions = enhanceVueSlots(resolution.options);
      return lastOptions;
    };

    onMounted(() => {
      if (!host.value) return;
      // Keep the resolved configuration immutable: event bridges consult the
      // latest resolution while the core receives one stable mount snapshot.
      const options = { ...collectOptions() } as Record<string, unknown>;
      for (const type of EVENT_TYPES) {
        const handlerName = "on" + type.charAt(0).toUpperCase() + type.slice(1);
        options[handlerName] = (event: unknown) => {
          const defaultHandler = (lastOptions as Record<string, unknown> | null)?.[handlerName];
          try {
            if (typeof defaultHandler === "function") {
              (defaultHandler as (value: unknown) => void)(event);
            }
          } finally {
            emit(type, event);
          }
        };
      }
      api = createGrid(host.value, options as GridOptions<any>);
    });

    onBeforeUnmount(() => {
      api?.destroy();
      api = null;
    });

    // KeepAlive retains the model and API. Only transient interaction is
    // suspended; activation measures the restored host instead of remounting.
    onDeactivated(() => { if (api) suspendGrid(api); });
    onActivated(() => { if (api) resumeGrid(api); });

    watch(
      () => {
        const options = collectOptions() as Record<string, unknown>;
        return GRID_OPTION_KEYS.map((key) => options[key]);
      },
      (values, previous) => {
        if (!api) return;
        const changed: Record<string, unknown> = {};
        values.forEach((value, index) => {
          const key = GRID_OPTION_KEYS[index];
          if (equivalentGridOption(key, value, previous[index])) return;
          changed[key] = value;
        });
        if (Object.keys(changed).length > 0) api.updateOptions(changed as Partial<GridOptions<any>>);
      }
    );

    expose({
      getApi: (): GridApi | null => api,
      getResolvedConfig: (): GridOptions<any> => lastOptions ?? collectOptions(),
      explainOption: (key: keyof GridOptions<any> | string): MachTableOptionExplanation => {
        // Diagnostics are requested explicitly; collecting reactive options needs
        // no additional wrapper object or explanation closure on each update.
        const explanation = (lastResolution ?? resolveMachTableGridOptions(config.value, props.preset, {})).explain(key);
        if (key === "columnDefs" && lastOptions && lastOptions.columnDefs !== lastResolution?.options.columnDefs) {
          return {
            key,
            value: lastOptions.columnDefs,
            source: "Vue slots",
            layers: [...explanation.layers, { name: "Vue slots", value: lastOptions.columnDefs }]
          };
        }
        return explanation;
      }
    });

    return () => h("div", {
      ...attrs,
      ref: host,
      class: ["mach-vue-host", props.className, attrs.class]
    });
  }
});

export const MachTable = MachTableImpl as unknown as MachTableVueComponent;
