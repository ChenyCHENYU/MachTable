import type { RemoteBlockCacheSnapshot } from "../types/api";
import { abortable, createAbortError } from "../lib/abortable";

export interface RemoteBlockResult<TData> {
  rows: readonly TData[];
  lastRow?: number;
}

type BlockLoader<TData> = (signal: AbortSignal) => Promise<RemoteBlockResult<TData>>;

interface InflightBlock<TData> {
  controller: AbortController;
  promise: Promise<RemoteBlockResult<TData>>;
  consumers: number;
  loader: BlockLoader<TData>;
  priority: number;
  started: boolean;
  resolve: (result: RemoteBlockResult<TData>) => void;
  reject: (reason: unknown) => void;
}

function abortError(signal: AbortSignal): Error {
  return createAbortError(signal.reason, "Block request aborted");
}

function normalizeBlockLimit(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : 1;
}

/** Request-deduplicating LRU cache used by the random-access datasource row model. */
/** @internal Grid and server stores own their cache instances; public snapshots are plain records. */
export class RemoteBlockCache<TData> {
  private blocks = new Map<number, RemoteBlockResult<TData>>();
  private inflight = new Map<number, InflightBlock<TData>>();
  private cacheHits = 0;
  private cacheMisses = 0;
  private totalEvictions = 0;
  private activeRequests = 0;
  private retainedBlocks = new Set<number>();

  constructor(
    private maxBlocks: number,
    private readonly onEvict?: (blockIndex: number, block: RemoteBlockResult<TData>) => void,
    private maxConcurrentRequests = 4
  ) {
    this.maxBlocks = normalizeBlockLimit(maxBlocks);
    this.maxConcurrentRequests = normalizeBlockLimit(maxConcurrentRequests);
  }

  configure(maxBlocks: number, maxConcurrentRequests = this.maxConcurrentRequests): void {
    this.maxBlocks = normalizeBlockLimit(maxBlocks);
    this.maxConcurrentRequests = normalizeBlockLimit(maxConcurrentRequests);
    this.evictOverflow();
    this.drainQueue();
  }

  /**
   * The row model supplies only its bounded render/focus/edit window. Keep one
   * demand slot beyond that window so a programmatic load can still make progress.
   */
  retain(blocks: Set<number>): void {
    this.retainedBlocks = blocks;
    this.evictOverflow();
  }

  peek(blockIndex: number): RemoteBlockResult<TData> | undefined {
    const entry = this.blocks.get(blockIndex);
    if (!entry) return undefined;
    // Map order doubles as the LRU list.
    this.blocks.delete(blockIndex);
    this.blocks.set(blockIndex, entry);
    return entry;
  }

  has(blockIndex: number): boolean {
    return this.blocks.has(blockIndex);
  }

  get hasPending(): boolean {
    return this.inflight.size > 0;
  }

  promote(blockIndex: number, priority: number): void {
    const entry = this.inflight.get(blockIndex);
    if (entry) entry.priority = Math.max(entry.priority, priority);
  }

  /** Invalidate one route block without discarding unrelated sibling stores. */
  invalidate(blockIndex: number): void {
    const pending = this.inflight.get(blockIndex);
    if (pending) {
      this.inflight.delete(blockIndex);
      this.abortEntry(pending);
    }
    const block = this.blocks.get(blockIndex);
    if (block) {
      this.blocks.delete(blockIndex);
      this.onEvict?.(blockIndex, block);
    }
  }

  load(
    blockIndex: number,
    loader: BlockLoader<TData>,
    signal?: AbortSignal,
    priority = 0
  ): Promise<RemoteBlockResult<TData>> {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    const existing = this.peek(blockIndex);
    if (existing) {
      this.cacheHits++;
      return Promise.resolve(existing);
    }
    const pending = this.inflight.get(blockIndex);
    if (pending) {
      this.cacheHits++;
      pending.priority = Math.max(pending.priority, priority);
      this.drainQueue();
      return this.attachConsumer(blockIndex, pending, signal);
    }
    this.cacheMisses++;
    const controller = new AbortController();
    let resolveRequest!: (result: RemoteBlockResult<TData>) => void;
    let rejectRequest!: (reason: unknown) => void;
    const promise = new Promise<RemoteBlockResult<TData>>((resolve, reject) => {
      resolveRequest = resolve;
      rejectRequest = reject;
    });
    const entry: InflightBlock<TData> = {
      controller,
      promise,
      consumers: 0,
      loader,
      priority,
      started: false,
      resolve: resolveRequest,
      reject: rejectRequest
    };
    this.inflight.set(blockIndex, entry);
    const consumer = this.attachConsumer(blockIndex, entry, signal);
    this.drainQueue();
    return consumer;
  }

  purge(): void {
    this.retainedBlocks.clear();
    const inflight = this.inflight;
    const blocks = this.blocks;
    this.inflight = new Map();
    this.blocks = new Map();
    for (const request of inflight.values()) this.abortEntry(request);
    for (const [index, block] of blocks) this.onEvict?.(index, block);
  }

  snapshot(): RemoteBlockCacheSnapshot {
    let cachedRowCount = 0;
    let activeRequestCount = 0;
    for (const block of this.blocks.values()) cachedRowCount += block.rows.length;
    for (const request of this.inflight.values()) {
      if (request.started) activeRequestCount++;
    }
    return {
      cachedBlockCount: this.blocks.size,
      loadingBlockCount: this.inflight.size,
      activeRequestCount,
      queuedRequestCount: Math.max(0, this.inflight.size - activeRequestCount),
      cachedRowCount,
      hitCount: this.cacheHits,
      missCount: this.cacheMisses,
      evictionCount: this.totalEvictions
    };
  }

  private drainQueue(): void {
    while (this.activeRequests < this.maxConcurrentRequests) {
      let selectedIndex: number | undefined;
      let selected: InflightBlock<TData> | undefined;
      for (const [blockIndex, entry] of this.inflight) {
        if (entry.started || entry.controller.signal.aborted) continue;
        if (!selected || entry.priority > selected.priority) {
          selectedIndex = blockIndex;
          selected = entry;
        }
      }
      if (selectedIndex == null || !selected) return;
      this.startEntry(selectedIndex, selected);
    }
  }

  private startEntry(blockIndex: number, entry: InflightBlock<TData>): void {
    entry.started = true;
    this.activeRequests++;
    void this.runLoader(entry).then((result) => {
      if (this.inflight.get(blockIndex) === entry && !entry.controller.signal.aborted) {
        this.blocks.set(blockIndex, { rows: result.rows, lastRow: result.lastRow });
        this.evictOverflow();
      }
      entry.resolve(result);
    }, entry.reject).finally(() => {
      this.activeRequests = Math.max(0, this.activeRequests - 1);
      if (this.inflight.get(blockIndex) === entry) this.inflight.delete(blockIndex);
      this.drainQueue();
    });
  }

  private runLoader(entry: InflightBlock<TData>): Promise<RemoteBlockResult<TData>> {
    const { signal } = entry.controller;
    return abortable(Promise.resolve().then(() => {
      if (signal.aborted) throw abortError(signal);
      return entry.loader(signal);
    }), signal, () => abortError(signal));
  }

  private attachConsumer(
    blockIndex: number,
    entry: InflightBlock<TData>,
    signal?: AbortSignal
  ): Promise<RemoteBlockResult<TData>> {
    entry.consumers++;
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = () => {
        if (settled) return false;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        entry.consumers--;
        return true;
      };
      const onAbort = () => {
        if (!finish()) return;
        if (entry.consumers === 0 && this.inflight.get(blockIndex) === entry) {
          this.inflight.delete(blockIndex);
          this.abortEntry(entry, signal?.reason);
        }
        reject(abortError(signal!));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      void entry.promise.then(
        (result) => { if (finish()) resolve(result); },
        (reason) => {
          if (finish()) reject(reason instanceof Error ? reason : new Error(String(reason ?? "Block request failed")));
        }
      );
    });
  }

  private abortEntry(entry: InflightBlock<TData>, reason?: unknown): void {
    entry.controller.abort(reason);
    if (!entry.started) entry.reject(abortError(entry.controller.signal));
  }

  private evictOverflow(): void {
    const limit = Math.max(this.maxBlocks, this.retainedBlocks.size + 1);
    while (this.blocks.size > limit) {
      let oldestIndex = -1;
      for (const index of this.blocks.keys()) {
        if (this.retainedBlocks.has(index)) continue;
        oldestIndex = index;
        break;
      }
      if (oldestIndex < 0) return;
      const evicted = this.blocks.get(oldestIndex);
      this.blocks.delete(oldestIndex);
      this.totalEvictions++;
      if (evicted) this.onEvict?.(oldestIndex, evicted);
    }
  }
}
