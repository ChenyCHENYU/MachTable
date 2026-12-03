import { customRef, nextTick, onScopeDispose, shallowReadonly, shallowRef, watch, type Ref } from "vue";
import type { GridApi } from "@agile-team/mach-table";
import type { MachTableVueExposed } from "./MachTable";

export interface UseMachTableOptions {
  /** Opt in to reactive local selection snapshots; bare calls create no selection listeners. */
  selection?: boolean;
}

export interface UseMachTableReturn<TData = any> {
  ref: Ref<MachTableVueExposed<TData> | null>;
  api: Ref<GridApi<TData> | null>;
  ready: Ref<boolean>;
}

export interface UseMachTableSelectionReturn<TData = any> extends UseMachTableReturn<TData> {
  /** Current selected records, including replacements under the same row IDs. Change selection through `api.selection`. */
  readonly selectedRows: Readonly<Ref<readonly TData[]>>;
}

export function useMachTable<TData = any>(options: UseMachTableOptions & { selection: true }): UseMachTableSelectionReturn<TData>;
export function useMachTable<TData = any>(options?: UseMachTableOptions & { selection?: false }): UseMachTableReturn<TData>;
export function useMachTable<TData = any>(options?: UseMachTableOptions): UseMachTableReturn<TData> | UseMachTableSelectionReturn<TData>;
export function useMachTable<TData = any>(options?: UseMachTableOptions): UseMachTableReturn<TData> | UseMachTableSelectionReturn<TData> {
  const componentRef = shallowRef<MachTableVueExposed<TData> | null>(null);
  const api = shallowRef<GridApi<TData> | null>(null);
  const ready = shallowRef(false);
  let generation = 0;

  watch(
    componentRef,
    (comp) => {
      const currentGeneration = ++generation;
      api.value = null;
      ready.value = false;
      if (comp && typeof comp.getApi === "function") {
        const bindApi = (): void => {
          if (generation !== currentGeneration || componentRef.value !== comp) return;
          const currentApi = comp.getApi();
          if (!currentApi || currentApi.isDestroyed()) return;
          api.value = currentApi;
          void currentApi.whenReady().then(() => {
            if (generation === currentGeneration && api.value === currentApi && !currentApi.isDestroyed()) {
              ready.value = true;
            }
          });
        };
        bindApi();
        // During a keyed replacement Vue can flush the ref watcher before the
        // new child's mounted hook creates its API. Retry after that flush.
        if (!api.value) void nextTick().then(bindApi);
      }
    },
    { flush: "post" }
  );

  onScopeDispose(() => {
    generation++;
    componentRef.value = null;
    api.value = null;
    ready.value = false;
  });

  const table: UseMachTableReturn<TData> & { selectedRows?: UseMachTableSelectionReturn<TData>["selectedRows"] } = {
    ref: componentRef, api, ready
  };
  if (options?.selection) table.selectedRows = shallowReadonly(useLocalSelection(api));
  return table;
}

/** @internal Local snapshots share one listener owner across the lean hook and controller. */
export function useLocalSelection<TData>(apiRef: Readonly<Ref<GridApi<TData> | null>>): Ref<TData[]> {
  let latestSelectedRows: TData[] = [];
  let notifySelection!: () => void;
  let pendingDataNotification = false;
  let selectedIds: Set<string>;
  const selectedRows = customRef<TData[]>((track, trigger) => {
    notifySelection = trigger;
    return {
      get() { track(); return latestSelectedRows; },
      set(rows) { latestSelectedRows = rows; trigger(); }
    };
  });
  watch(selectedRows, () => { pendingDataNotification = false; }, { flush: "post" });

  watch(apiRef, (api, _previous, onCleanup) => {
    selectedIds = new Set(api?.selection.getIds());
    pendingDataNotification = false;
    if (api && !api.isDestroyed()) {
      let active = true;
      const release = api.on("selectionChanged", ({ selectedNodes, selectedRows: rows, source }) => {
        if (!active || apiRef.value !== api) return;
        const sameMembership = source === "data" && selectedNodes.length === selectedIds.size &&
          selectedNodes.every(node => selectedIds.has(node.id));
        latestSelectedRows = rows;
        if (sameMembership) {
          if (pendingDataNotification) return;
          // Inline rowData can change reference during the follow-up render. Keep
          // that snapshot current without recursively scheduling the same render.
        } else selectedIds = new Set(selectedNodes.map(node => node.id));
        pendingDataNotification = sameMembership;
        notifySelection();
      });
      onCleanup(() => { active = false; release(); });
    }
    selectedRows.value = api?.selection.getRows() ?? [];
  }, { immediate: true });
  return selectedRows;
}
