import type { ColDef } from "../types/colDef";
import type { GridDataProcessor, GridOptions } from "../types/options";
import { builtinTablePreset } from "./builtinPresets";
import { hasOwnOption } from "./optionValues";

function mergeDefined<T extends object>(base?: T, next?: Partial<T>): T {
  const merged = { ...base, ...next } as T;
  for (const key in merged) {
    if (merged[key] !== undefined) continue;
    if (base && hasOwnOption(base, key)) merged[key] = base[key];
  }
  return merged;
}

function mergeSwitchableObject<T extends object>(
  base: boolean | T | undefined,
  next: boolean | T | undefined
): boolean | T | undefined {
  if (next === undefined) return base;
  if (!next || typeof next !== "object") return next;
  return mergeDefined(typeof base === "object" ? base : undefined, next);
}

function composeHandlers(base: unknown, next: unknown): unknown {
  if (typeof base !== "function") return next;
  if (typeof next !== "function") return base;
  return (...args: unknown[]) => {
    let firstError: unknown;
    try {
      base(...args);
    } catch (error) {
      firstError = error;
    }
    try {
      next(...args);
    } catch (error) {
      firstError ??= error;
    }
    if (firstError !== undefined) throw firstError;
  };
}

function mergeComponents<TData>(base: GridOptions<TData>, next: Partial<GridOptions<TData>>): GridOptions<TData>["components"] {
  if (!base.components && !next.components) return undefined;
  return {
    cellRenderers: mergeDefined(base.components?.cellRenderers, next.components?.cellRenderers),
    cellEditors: mergeDefined(base.components?.cellEditors, next.components?.cellEditors)
  };
}

function mergeColumnTypes<TData>(base: GridOptions<TData>, next: Partial<GridOptions<TData>>): GridOptions<TData>["columnTypes"] {
  if (!base.columnTypes && !next.columnTypes) return undefined;
  const columnTypes: Record<string, Partial<ColDef<TData>>> = Object.create(null);
  const names = new Set([...Object.keys(base.columnTypes ?? {}), ...Object.keys(next.columnTypes ?? {})]);
  for (const name of names) {
    columnTypes[name] = mergeDefined(base.columnTypes?.[name], next.columnTypes?.[name]);
  }
  return columnTypes;
}

function composeOptionHandlers<TData>(
  merged: GridOptions<TData>,
  base: GridOptions<TData>,
  next: Partial<GridOptions<TData>>
): void {
  for (const key of Object.keys(next)) {
    if (!/^on[A-Z]/.test(key)) continue;
    const previousHandler = (base as Record<string, unknown>)[key];
    const nextHandler = (next as Record<string, unknown>)[key];
    if (typeof previousHandler !== "function" || typeof nextHandler !== "function") continue;
    (merged as Record<string, unknown>)[key] = composeHandlers(previousHandler, nextHandler);
  }
}

function mergeOptions<TData>(base: GridOptions<TData>, next: Partial<GridOptions<TData>>): GridOptions<TData> {
  const merged = mergeDefined(base, next);
  if (next.features == null) merged.features = base.features;
  if (base.defaultColDef || next.defaultColDef) {
    merged.defaultColDef = mergeDefined(base.defaultColDef, next.defaultColDef);
  }
  if (base.locale || next.locale) {
    merged.locale = mergeDefined(base.locale, next.locale);
  }
  const components = mergeComponents(base, next);
  if (components) merged.components = components;
  const columnTypes = mergeColumnTypes(base, next);
  if (columnTypes) merged.columnTypes = columnTypes;
  if (base.aggFuncs || next.aggFuncs) {
    merged.aggFuncs = mergeDefined(base.aggFuncs, next.aggFuncs);
  }
  merged.pagination = mergeSwitchableObject(base.pagination, next.pagination);
  merged.statusBar = mergeSwitchableObject(base.statusBar, next.statusBar);
  merged.watermark = mergeSwitchableObject(base.watermark, next.watermark);
  composeOptionHandlers(merged, base, next);
  return merged;
}

/** Compose named built-in scenes or existing option objects, left to right. */
export function createMachTablePreset<TData = any>(
  scene: "list" | "detail",
  ...sources: readonly (FactoryPreset<TData> | "list" | "detail")[]
): FactoryPreset<TData>;
export function createMachTablePreset<TData>(
  ...sources: readonly (Partial<GridOptions<TData>> | "list" | "detail")[]
): GridOptions<TData>;
export function createMachTablePreset<TData>(
  ...sources: readonly (Partial<GridOptions<TData>> | "list" | "detail")[]
): GridOptions<TData> {
  return sources.reduce<GridOptions<TData>>((merged, source) => {
    if (typeof source !== "string") return mergeOptions(merged, source);
    const preset = builtinTablePreset(source);
    if (!preset) throw new TypeError(`[MachTable] Unknown built-in preset "${source}". Use "list" or "detail".`);
    return mergeOptions(merged, preset);
  }, {});
}

/** Recommended defaults for editable enterprise back-office screens. */
export function createEnterprisePreset<TData>(
  overrides: Partial<GridOptions<TData>> = {}
): GridOptions<TData> {
  return createMachTablePreset<TData>({
    defaultColDef: { sortable: true, resizable: true, movable: true, filter: true },
    enableColumnResize: true,
    rowSelection: "multiple",
    columnMenu: true,
    contextMenu: true,
    enableRangeSelection: true,
    fillHandle: true,
    statusBar: true,
    stripedRows: true
  }, overrides);
}

/** Compile-time helper for a reusable partial preset. */
type FactoryPreset<TData> = Omit<Partial<GridOptions<TData>>, "dataProcessor"> & {
  dataProcessor?: () => GridDataProcessor<TData>;
};
// Keep factory-only defaults assignable to the application configuration while
// retaining the existing per-table overload for an explicitly owned instance.
export function defineMachTablePreset<TData>(preset: FactoryPreset<TData>): FactoryPreset<TData>;
export function defineMachTablePreset<TData>(preset: Partial<GridOptions<TData>>): Partial<GridOptions<TData>>;
export function defineMachTablePreset<TData>(
  preset: Partial<GridOptions<TData>>
): Partial<GridOptions<TData>> {
  return preset;
}

/** Compile-time helper for reusable, typed grid option objects. */
export function defineGridOptions<TData>(options: GridOptions<TData>): GridOptions<TData> {
  return options;
}
