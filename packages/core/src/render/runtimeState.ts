/** Runtime-only DOM state kept out of public elements and their string keys. */
export interface CellRuntimeState {
  flashTimer?: number;
  styleKeys?: string[];
}

interface CellRendererOwner {
  destroy?: () => void;
  refresh?: (params: import("../types/params").CellRendererParams) => boolean | void;
  definition: unknown;
  rowId: string;
  colId: string;
}

const cellStates = new WeakMap<HTMLElement, CellRuntimeState>();
const rendererOwners = new WeakMap<HTMLElement, CellRendererOwner | (() => void)>();

export function getCellRuntimeState(element: HTMLElement): CellRuntimeState {
  let state = cellStates.get(element);
  if (!state) {
    state = {};
    cellStates.set(element, state);
  }
  return state;
}

export function peekCellRuntimeState(element: HTMLElement): CellRuntimeState | undefined {
  return cellStates.get(element);
}

export function readCellRendererOwner(element: HTMLElement): CellRendererOwner | undefined {
  const owner = rendererOwners.get(element);
  return typeof owner === "object" ? owner : undefined;
}

export function setCellRendererOwner(element: HTMLElement, owner: CellRendererOwner): void {
  rendererOwners.set(element, owner);
}

/** Detail rows, header components and data cells own disjoint DOM elements. */
export function setRendererDestroyer(element: HTMLElement, destroy: (() => void) | undefined): void {
  if (destroy) rendererOwners.set(element, destroy);
  else rendererOwners.delete(element);
}

export function takeRendererDestroyer(element: HTMLElement): (() => void) | undefined {
  const owner = rendererOwners.get(element);
  rendererOwners.delete(element);
  return typeof owner === "function" ? owner : owner?.destroy;
}
