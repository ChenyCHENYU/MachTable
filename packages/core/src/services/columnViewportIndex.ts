import type { Column } from "./column";
import { clamp, nearestScrollOffset } from "../lib/dom";

function findBoundary(values: Float64Array, target: number, afterEqual = false): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < target || (afterEqual && values[middle] === target)) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Prefix-width index used by horizontal virtualization and layout. */
/** @internal The column window index stays in the rendering owner. */
export class ColumnViewportIndex {
  private columnStartOffsets = new Float64Array(1);

  update(columns: readonly Column[]): boolean {
    let changed = this.columnStartOffsets.length !== columns.length + 1;
    if (changed) this.columnStartOffsets = new Float64Array(columns.length + 1);
    // Width-only updates reuse storage and refresh changed prefixes in one pass.
    let total = 0;
    for (let index = 0; index < columns.length; index++) {
      total += columns[index].currentWidth;
      changed ||= total !== this.columnStartOffsets[index + 1];
      this.columnStartOffsets[index + 1] = total;
    }
    return changed;
  }

  totalWidth(): number {
    return this.columnStartOffsets[this.columnStartOffsets.length - 1] ?? 0;
  }

  offsetAt(index: number): number {
    const safe = clamp(Math.trunc(index), 0, this.columnStartOffsets.length - 1);
    return this.columnStartOffsets[safe] ?? 0;
  }

  indexAt(offset: number): number {
    const count = this.columnStartOffsets.length - 1;
    if (count === 0) return -1;
    return clamp(findBoundary(this.columnStartOffsets, Math.max(0, offset), true) - 1, 0, count - 1);
  }

  visibleRange(scrollLeft: number, viewportWidth: number, overscan = 2): { first: number; lastExcl: number } {
    const count = this.columnStartOffsets.length - 1;
    if (viewportWidth <= 0) return { first: 0, lastExcl: 0 };
    if (this.totalWidth() <= viewportWidth) {
      return { first: 0, lastExcl: count };
    }
    const left = Math.max(0, scrollLeft);
    const right = left + viewportWidth;
    const firstVisible = Math.max(0, findBoundary(this.columnStartOffsets, left, true) - 1);
    const lastVisible = Math.min(count, findBoundary(this.columnStartOffsets, right));
    return {
      first: Math.max(0, firstVisible - overscan),
      lastExcl: Math.min(count, lastVisible + overscan)
    };
  }

  scrollColumnIntoView(viewport: HTMLElement, index: number): void {
    if (index < 0 || index >= this.columnStartOffsets.length - 1) return;
    const left = this.offsetAt(index);
    const right = this.offsetAt(index + 1);
    const current = viewport.scrollLeft;
    const next = nearestScrollOffset(current, left, right, viewport.clientWidth);
    if (next !== current) viewport.scrollLeft = next;
  }
}
