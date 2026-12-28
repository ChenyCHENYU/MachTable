import { abortable, isPromise } from "./abortable";
import { finiteAtLeast } from "./optionValues";
import type { GridOptions, PaginationConfig } from "../types/options";

/** Query workflows always supply a complete controlled server pager. */
export type MachTableQueryBindings<TData> = Omit<GridOptions<TData>, "pagination"> & {
  pagination: PaginationConfig & { mode: "server"; page: number; pageSize: number; total: number };
};

export function remotePageSizes(options: readonly number[] | undefined, current: number): number[] {
  const sizes = [...(options ?? [10, 20, 50, 100]), current];
  return [...new Set(sizes.map((size) => finiteAtLeast(size, 0, 1, true)).filter(Boolean))].sort((a, b) => a - b);
}

interface RemotePage<T> {
  rows: readonly T[];
  total: number;
}

interface RemotePageRequest {
  page: number;
  pageSize: number;
  signal: AbortSignal;
}

function validatePageTotal(result: RemotePage<unknown>, { page, pageSize }: RemotePageRequest): number {
  if (!Array.isArray(result?.rows) || !Number.isSafeInteger(result.total) || result.total < 0) {
    throw new TypeError("[MachTable] Expected rows[] and a nonnegative integer total.");
  }
  const total = result.total;
  const remaining = total - (page - 1) * pageSize;
  // An out-of-range request may carry a clamped page, which is reloaded below.
  if (result.rows.length > Math.min(remaining > 0 ? remaining : total, pageSize)) {
    throw new RangeError("[MachTable] Remote rows exceed pagination capacity.");
  }
  return total;
}

export interface StagedRemotePage<T, TResult> {
  result: TResult;
  page: number;
  rows: T[];
  pageRows: ReadonlyMap<string, T>;
  total: number;
}

/** Validate the final page before any of it reaches framework state. */
export async function fetchRemotePage<T, TRequest extends RemotePageRequest, TResult extends RemotePage<T>>(
  request: (params: TRequest) => Promise<TResult>,
  params: TRequest,
  rowId: (row: T) => string,
  accept: (page: StagedRemotePage<T, TResult>) => void | Promise<void>
): Promise<void> {
  for (let attempt = 0; !params.signal.aborted; attempt++) {
    const result = await abortable(request(params), params.signal);
    if (params.signal.aborted) return;
    const total = validatePageTotal(result, params);
    const lastPage = Math.ceil(total / params.pageSize) || 1;
    if (params.page <= lastPage || total === 0) {
      const rows = [...result.rows];
      const pageRows = new Map<string, T>();
      for (const row of rows) {
        const id = rowId(row);
        if (pageRows.has(id)) throw new Error("[MachTable] Duplicate remote row keys.");
        pageRows.set(id, row);
      }
      if (!params.signal.aborted) return accept({ result, page: Math.min(params.page, lastPage), rows, pageRows, total });
      return;
    }
    // A deletion can invalidate this page. Retry once without publishing it.
    if (attempt) throw new RangeError("[MachTable] Page changed during recovery; retry.");
    params = { ...params, page: lastPage };
  }
}

/** Detach plain data without serializing dates, dropping undefined or invoking toJSON. */
export function snapshotQueryValue<T>(value: T, seen = new WeakMap<object, object>()): T {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  const existing = seen.get(value);
  if (existing) return existing as T;
  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    const result = new Array(value.length);
    seen.set(value, result);
    value.forEach((entry, index) => { result[index] = snapshotQueryValue(entry, seen); });
    return result as T;
  }
  // Custom class, Map, and transport values keep their instance semantics.
  if (prototype !== Object.prototype && prototype !== null) return value;
  const result = Object.create(prototype) as object;
  seen.set(value, result);
  for (const key of Object.keys(value)) {
    Object.defineProperty(result, key, {
      value: snapshotQueryValue(Reflect.get(value, key), seen), writable: true, configurable: true, enumerable: true
    });
  }
  return result as T;
}

export function isRemoteQueryAbort(error: unknown): boolean {
  return error != null && typeof error === "object" && (error as { name?: unknown }).name === "AbortError";
}

/** Callback failure is diagnostic and cannot change a request's outcome. */
export function notifyRemoteQuery<T, Name extends "onSuccess" | "onError">(
  options: Partial<Record<Name, (value: T) => unknown>>, name: Name, value: T
): void {
  if (!options[name]) return;
  const report = (error: unknown): void => console.error(`[MachTable] Remote query ${name} callback failed.`, error);
  try {
    const completion = options[name](value);
    if (isPromise(completion)) void Promise.resolve(completion).catch(report);
  } catch (error) {
    report(error);
  }
}

/** Reconcile already-validated rows without copying the cross-page selection cache. */
export function reconcileRemotePageSelection<T>(
  pageRows: ReadonlyMap<string, T>,
  checkedIds: Set<string>,
  checkedRows: Map<string, T>,
  allMatching: boolean,
  pageOnly: boolean,
  selected: (id: string) => boolean
): void {
  if (allMatching) {
    checkedRows.clear();
  } else if (pageOnly) {
    for (const id of checkedIds) {
      if (pageRows.has(id)) continue;
      checkedIds.delete(id);
      checkedRows.delete(id);
    }
  }
  for (const [id, row] of pageRows) {
    if (selected(id)) checkedRows.set(id, row);
    else checkedRows.delete(id);
  }
}
