import { vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
export const URL = 'https://example.com/';
export const OTHER = 'https://other.example/';
export function response(url = URL) {
  const result: AnalysisResponse = {
    url,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: true,
    model_version: 'integration-v1',
    features_analyzed: 20,
  };
  return new Response(JSON.stringify(result), { status: 200 });
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
export function pendingFetch() {
  const work = deferred<Response>();
  const started = deferred<AbortSignal>();
  const fetcher = vi.fn((_input: unknown, init?: RequestInit) => {
    started.resolve(init?.signal as AbortSignal);
    return work.promise;
  });
  vi.stubGlobal('fetch', fetcher);
  return { work, started, fetcher };
}
