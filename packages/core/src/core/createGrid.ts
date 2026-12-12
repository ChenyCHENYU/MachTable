import { GridCore } from "./gridCore";
import type { GridApi, GridOptions } from "../types";

export function createGrid<TData = any>(container: HTMLElement, options: GridOptions<TData> = {}): GridApi<TData> {
  if (!container) {
    throw new Error("[mach-table] createGrid requires a container");
  }
  if (typeof document === "undefined") {
    throw new Error("[mach-table] createGrid requires a browser");
  }
  const core = new GridCore<TData>(container, options);
  return core.api;
}
