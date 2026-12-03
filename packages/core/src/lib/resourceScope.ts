/** Grid-local ownership: release once, in reverse order, even if one cleanup fails. */
/** @internal The feature context exposes managed cleanup closures rather than resource scopes. */
export class ResourceScope {
  private cleanups = new Set<() => void>();
  private disposed = false;

  constructor(private onError: (error: unknown) => void) {}

  add(cleanup: () => void): () => void {
    const release = () => {
      if (!this.cleanups.delete(release)) return;
      try { cleanup(); } catch (error) {
        try { this.onError(error); } catch { /* error observers cannot block remaining owners */ }
      }
    };
    this.cleanups.add(release);
    if (this.disposed) release();
    return release;
  }

  own<T extends { destroy(): void }>(resource: T): T {
    this.add(() => resource.destroy());
    return resource;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // Each release removes itself before running consumer code, including reentrant releases.
    for (const cleanup of [...this.cleanups].reverse()) cleanup();
  }
}
