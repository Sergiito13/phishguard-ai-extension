import { describe, expect, it } from 'vitest';
import { AnalysisLifecycle } from './analysisLifecycle';

const a = 'https://a.example';
const b = 'https://b.example';

describe('automatic analysis lifecycle', () => {
  it('deduplicates a pending analysis in the same tab', () => {
    const lifecycle = new AnalysisLifecycle();
    const first = lifecycle.begin(1, a)!;
    expect(lifecycle.begin(1, a)).toBeUndefined();
    expect(lifecycle.isCurrent(first)).toBe(true);
  });
  it('replaces an obsolete origin', () => {
    const lifecycle = new AnalysisLifecycle();
    const first = lifecycle.begin(1, a)!;
    const next = lifecycle.begin(1, b)!;
    expect(first.signal.aborted).toBe(true);
    expect(lifecycle.isCurrent(next)).toBe(true);
  });
  it('does not let old cleanup remove a newer request', () => {
    const lifecycle = new AnalysisLifecycle();
    const first = lifecycle.begin(1, a)!;
    const next = lifecycle.begin(1, b)!;
    lifecycle.finish(first);
    expect(lifecycle.isCurrent(next)).toBe(true);
  });
  it('keeps consumers in separate tabs independent', () => {
    const lifecycle = new AnalysisLifecycle();
    const first = lifecycle.begin(1, a)!;
    const next = lifecycle.begin(2, a)!;
    lifecycle.cancel(1);
    expect(first.signal.aborted).toBe(true);
    expect(next.signal.aborted).toBe(false);
  });
  it('allows another request after completion', () => {
    const lifecycle = new AnalysisLifecycle();
    const first = lifecycle.begin(1, a)!;
    lifecycle.finish(first);
    expect(lifecycle.isCurrent(first)).toBe(false);
    expect(lifecycle.begin(1, a)).toBeDefined();
  });
  it('invalidates an A-B-A navigation sequence', () => {
    const lifecycle = new AnalysisLifecycle();
    const first = lifecycle.begin(1, a)!;
    const second = lifecycle.begin(1, b)!;
    const third = lifecycle.begin(1, a)!;
    expect(lifecycle.isCurrent(first)).toBe(false);
    expect(lifecycle.isCurrent(second)).toBe(false);
    expect(lifecycle.isCurrent(third)).toBe(true);
  });
  it('cancels every automatic consumer without preventing future requests', () => {
    const lifecycle = new AnalysisLifecycle();
    const first = lifecycle.begin(1, a)!;
    const second = lifecycle.begin(2, b)!;
    lifecycle.cancelAll();
    expect(first.signal.aborted && second.signal.aborted).toBe(true);
    expect(lifecycle.begin(1, a)).toBeDefined();
  });
  it('tolerates repeated cancellation of a closed tab', () => {
    const lifecycle = new AnalysisLifecycle();
    const first = lifecycle.begin(1, a)!;
    lifecycle.cancel(1);
    lifecycle.cancel(1);
    expect(lifecycle.isCurrent(first)).toBe(false);
  });
});
