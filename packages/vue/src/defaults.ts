import { computed, inject, provide, shallowRef, unref, type App, type Component, type InjectionKey, type Ref } from "vue";
import {
  mergeMachTableConfig,
  normalizeMachTableConfig,
  type MachTableRuntimeConfig,
  type ResolvedMachTableConfig
} from "./configuration";

export const MACH_TABLE_CONFIG_KEY: InjectionKey<Readonly<Ref<ResolvedMachTableConfig>>> = Symbol("mach-table-config");

export type MachTableConfigSource =
  | MachTableRuntimeConfig
  | Readonly<Ref<MachTableRuntimeConfig>>
  | (() => MachTableRuntimeConfig);

const EMPTY_CONFIG = normalizeMachTableConfig();

/** Registration and scoped defaults share the same configuration owner. */
export function registerGlobalMachTable(
  app: App,
  component: Component,
  options?: MachTableRuntimeConfig
): void {
  const existing = app.component("MachTable");
  if (existing && existing !== component) {
    throw new Error('[MachTable] "MachTable" already in use.');
  }
  // A rejected registration must leave the host application's config intact.
  app.provide(MACH_TABLE_CONFIG_KEY, shallowRef(normalizeMachTableConfig(options)));
  if (!existing) app.component("MachTable", component);
}

/** Provides route/layout-scoped defaults, presets and diagnostics reactively. */
export function provideMachTableConfig(source: MachTableConfigSource): Readonly<Ref<ResolvedMachTableConfig>> {
  const parent = useMachTableConfig();
  const resolved = computed(() => mergeMachTableConfig(parent.value, typeof source === "function" ? source() : unref(source)));
  provide(MACH_TABLE_CONFIG_KEY, resolved);
  return resolved;
}

export function useMachTableConfig(): Readonly<Ref<ResolvedMachTableConfig>> {
  return inject(MACH_TABLE_CONFIG_KEY, undefined) ?? shallowRef(EMPTY_CONFIG);
}
