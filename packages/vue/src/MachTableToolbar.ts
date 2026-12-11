import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType, type VNodeChild, type DefineComponent } from "vue";
import { createMachTableCommands, type GridApi, type GridSize, type MachTableCommands } from "@agile-team/mach-table";
import { createSelectControl, type SelectControl } from "@agile-team/mach-table/adapter";

export interface MachTableToolbarFeatures {
  search?: boolean;
  refresh?: boolean;
  columns?: boolean;
  density?: boolean;
  export?: boolean;
  undoRedo?: boolean;
  fullscreen?: boolean;
}

/** 固定公开 props 契约，避免构建时 Vue 的内部泛型泄露到最低支持版本。 */
export interface MachTableToolbarProps {
  api?: GridApi<any> | null;
  commands?: MachTableCommands | null;
  modelValue?: string;
  loading?: boolean;
  selectedCount?: number;
  searchPlaceholder?: string;
  exportFilename?: string;
  features?: MachTableToolbarFeatures;
  "onUpdate:modelValue"?: (value: string) => void;
  onRefresh?: () => void;
  onClearSelection?: () => void;
}

const DEFAULT_FEATURES: Required<MachTableToolbarFeatures> = {
  search: true,
  refresh: true,
  columns: true,
  density: true,
  export: true,
  undoRedo: false,
  fullscreen: false
};

const MachTableDensitySelect = defineComponent({
  name: "MachTableDensitySelect",
  props: {
    value: { type: String as PropType<GridSize>, required: true },
    onSelectDensity: { type: Function as PropType<(value: GridSize) => void>, required: true }
  },
  setup(props) {
    const host = ref<HTMLElement | null>(null);
    let control: SelectControl | null = null;
    onMounted(() => {
      control = createSelectControl({
        ariaLabel: "表格密度",
        options: [
          { value: "compact", label: "紧凑" },
          { value: "normal", label: "标准" },
          { value: "large", label: "宽松" }
        ],
        value: props.value,
        classNames: {
          root: "mach-toolbar__select-control",
          native: "mach-toolbar__select"
        },
        onChange: (value) => props.onSelectDensity(value as GridSize)
      });
      host.value?.appendChild(control.el);
    });
    watch(() => props.value, (value) => control?.setValue(value));
    onBeforeUnmount(() => control?.destroy());
    return () => h("div", { ref: host, class: "mach-toolbar__select-host" });
  }
});

export const MachTableToolbar = defineComponent({
  name: "MachTableToolbar",
  props: {
    api: { type: Object as PropType<GridApi<any> | null>, default: null },
    commands: { type: Object as PropType<MachTableCommands | null>, default: null },
    modelValue: { type: String, default: "" },
    loading: { type: Boolean, default: false },
    selectedCount: { type: Number, default: 0 },
    searchPlaceholder: { type: String, default: "搜索当前结果" },
    exportFilename: { type: String, default: "mach-table.csv" },
    features: { type: Object as PropType<MachTableToolbarFeatures>, default: () => ({}) }
  },
  emits: ["update:modelValue", "refresh", "clearSelection"],
  setup(props, { emit, slots }) {
    const enabled = (key: keyof MachTableToolbarFeatures): boolean =>
      props.features[key] ?? DEFAULT_FEATURES[key];
    let apiCommands: MachTableCommands | undefined;
    const commands = () => props.commands ?? (apiCommands ??= createMachTableCommands({ getApi: () => props.api }));
    const command = (key: keyof MachTableCommands, ...args: unknown[]): unknown => {
      const target = commands();
      const callback: unknown = Reflect.get(target, key);
      if (typeof callback === "function") return Reflect.apply(callback, target, args);
    };
    const button = (
      label: string,
      icon: string,
      click: (event: MouseEvent) => void,
      disabled = false
    ) => h("button", {
      type: "button",
      class: "mach-toolbar__button",
      title: label,
      "aria-label": label,
      disabled,
      onClick: click
    }, icon);

    const renderMain = (): VNodeChild => {
      const children: VNodeChild[] = [...(slots.start?.() ?? [])];
      if (enabled("search")) {
        children.push(h("label", { class: "mach-toolbar__search" }, [
          h("span", { class: "mach-sr-only" }, props.searchPlaceholder),
          h("span", { "aria-hidden": "true" }, "⌕"),
          h("input", {
            value: props.modelValue,
            type: "search",
            placeholder: props.searchPlaceholder,
            onInput: (event: Event) => {
              const value = (event.target as HTMLInputElement).value;
              emit("update:modelValue", value);
              command("search", value || null);
            }
          })
        ]));
      }
      if (enabled("refresh")) {
        children.push(button("刷新", props.loading ? "…" : "↻", () => {
          emit("refresh");
          void command("refresh");
        }, props.loading));
      }
      if (enabled("columns")) {
        children.push(button("列设置", "☷", (event) => {
          const anchor = event.currentTarget;
          if (!(anchor instanceof HTMLElement)) return;
          command("openColumns", anchor);
        }));
      }
      if (enabled("density")) {
        children.push(h(MachTableDensitySelect, {
          value: props.api?.getOption("size") ?? "normal",
          onSelectDensity: (size: GridSize) => command("setDensity", size)
        }));
      }
      children.push(...(slots.default?.() ?? []));
      return h("div", { class: "mach-toolbar__main" }, children);
    };

    const renderAside = (): VNodeChild => {
      const children: VNodeChild[] = [];
      if (props.selectedCount > 0) {
        children.push(h("button", {
          type: "button",
          class: "mach-toolbar__selection",
          onClick: () => emit("clearSelection")
        }, `已选 ${props.selectedCount} 项 ×`));
      }
      if (enabled("undoRedo")) {
        children.push(button("撤销", "↶", () => {
          command("undo");
        }, !commands().canUndo()));
        children.push(button("重做", "↷", () => {
          command("redo");
        }, !commands().canRedo()));
      }
      if (enabled("export")) {
        children.push(button("导出 CSV", "⇩", () => {
          if (props.commands) command("exportCsv", props.exportFilename);
        }, !props.commands));
      }
      if (enabled("fullscreen")) {
        children.push(button("全屏", "⛶", () => {
          if (props.commands) void command("toggleFullscreen");
        }, !props.commands));
      }
      children.push(...(slots.end?.() ?? []));
      return h("div", { class: "mach-toolbar__aside" }, children);
    };

    return () => h("div", {
      class: "mach-toolbar",
      role: "toolbar",
      "aria-label": "表格工具栏"
    }, [renderMain(), renderAside()]);
  }
}) as unknown as DefineComponent<MachTableToolbarProps>;
