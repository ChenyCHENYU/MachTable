import { MachTable } from "./MachTable";
import { MachTablePlugin } from "./plugin";
import type { VueColumnHelper } from "./columns";

export { MachTable };
export type { MachTableVueComponent, MachTableVueExposed, MachTableVueProps } from "./MachTable";
export { defineVueColumns } from "./columns";
export { defineVueTableConfig } from "./configuration";
export type { VueCellRender, VueColDef, VueColDefGroup, VueColumnDefinition, VueColumnHelper } from "./columns";
export { useMachTable } from "./useMachTable";
export type { UseMachTableOptions, UseMachTableReturn, UseMachTableSelectionReturn } from "./useMachTable";
export { MachTablePlugin } from "./plugin";
export type { MachTablePluginOptions } from "./plugin";
export {
  MACH_TABLE_CONFIG_KEY,
  provideMachTableConfig,
  useMachTableConfig
} from "./defaults";
export type { MachTableConfigSource } from "./defaults";
/** Type view of Core's unchanged star export; a runtime alias would conflict with its CJS getter. */
export declare const createColumnHelper: <TData>() => VueColumnHelper<TData>;
export * from "@agile-team/mach-table";

export default MachTablePlugin;
