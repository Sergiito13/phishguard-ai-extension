export interface AnalysisContext {
  readonly tabId: number;
  readonly origin: string;
  readonly signal: AbortSignal;
}

/** Owns automatic analysis consumers, independently of popup consumers. */
export class AnalysisLifecycle {
  private readonly active = new Map<
    number,
    { context: AnalysisContext; controller: AbortController }
  >();

  begin(tabId: number, origin: string): AnalysisContext | undefined {
    const previous = this.active.get(tabId);
    if (previous?.context.origin === origin) return undefined;
    this.cancel(tabId);
    const controller = new AbortController();
    const context = { tabId, origin, signal: controller.signal };
    this.active.set(tabId, { context, controller });
    return context;
  }

  isCurrent(context: AnalysisContext): boolean {
    return !context.signal.aborted && this.active.get(context.tabId)?.context === context;
  }

  finish(context: AnalysisContext): void {
    if (this.isCurrent(context)) this.active.delete(context.tabId);
  }

  cancel(tabId: number): void {
    const entry = this.active.get(tabId);
    this.active.delete(tabId);
    entry?.controller.abort();
  }

  cancelAll(): void {
    for (const id of [...this.active.keys()]) this.cancel(id);
  }
}
