import type { MachTable } from "./MachTable";
import type { MachTableRuntimeConfig } from "./configuration";

declare module "vue" {
  export interface GlobalComponents {
    MachTable: typeof MachTable;
  }
}

export type MachTablePluginOptions = MachTableRuntimeConfig;
