import type { AnalysisResponse } from '../../types/analysis';
import { analyzeUrl, AnalysisApiError } from '../api/analysis';
import { AnalysisCache } from './analysisCache';
import { normalizeOrigin } from './normalizeOrigin';

export type AnalysisSource = 'cache' | 'network' | 'shared';
export interface CoordinatedAnalysis {
  result: AnalysisResponse;
  source: AnalysisSource;
}
export interface AnalysisOptions {
  forceRefresh?: boolean;
  signal?: AbortSignal;
}
type Analyzer = (url: string, signal: AbortSignal) => Promise<AnalysisResponse>;
interface Flight {
  controller: AbortController;
  promise: Promise<AnalysisResponse>;
  consumers: number;
}

function abortError(): DOMException {
  return new DOMException('Analysis cancelled', 'AbortError');
}

/** One network request per origin; cancellation is scoped to each consumer. */
export class AnalysisCoordinator {
  private readonly flights = new Map<string, Flight>();

  constructor(
    private readonly cache = new AnalysisCache(),
    private readonly analyzer: Analyzer = analyzeUrl,
  ) {}

  async analyze(url: string, options: AnalysisOptions = {}): Promise<CoordinatedAnalysis> {
    if (options.signal?.aborted) throw abortError();
    const normalized = normalizeOrigin(url);
    if (!normalized.ok) {
      throw new AnalysisApiError(
        normalized.reason === 'invalid_url' ? 'errors.invalidUrl' : 'errors.unsupportedUrl',
      );
    }
    const { origin, requestUrl } = normalized;
    const existing = this.flights.get(origin);
    if (existing) return this.subscribe(origin, existing, 'shared', options.signal);
    if (!options.forceRefresh) {
      const cached = this.cache.get(origin);
      if (cached) return { result: cached, source: 'cache' };
    } else {
      this.cache.invalidate(origin);
    }

    const controller = new AbortController();
    const promise = Promise.resolve()
      .then(() => {
        if (controller.signal.aborted) throw abortError();
        return this.analyzer(requestUrl, controller.signal);
      })
      .then((result) => {
        if (controller.signal.aborted) throw abortError();
        if (!result || !this.cache.set(origin, result)) {
          throw new AnalysisApiError('errors.invalidResponse');
        }
        return { ...result, url: requestUrl };
      })
      .finally(() => {
        if (this.flights.get(origin)?.controller === controller) this.flights.delete(origin);
      });
    const flight: Flight = { controller, promise, consumers: 0 };
    this.flights.set(origin, flight);
    return this.subscribe(origin, flight, 'network', options.signal);
  }

  private subscribe(
    origin: string,
    flight: Flight,
    source: AnalysisSource,
    signal?: AbortSignal,
  ): Promise<CoordinatedAnalysis> {
    flight.consumers++;
    return new Promise((resolve, reject) => {
      let finished = false;
      const cleanup = () => {
        if (finished) return false;
        finished = true;
        signal?.removeEventListener('abort', cancel);
        flight.controller.signal.removeEventListener('abort', cancel);
        flight.consumers--;
        return true;
      };
      const cancel = () => {
        if (!cleanup()) return;
        if (flight.consumers === 0 && this.flights.get(origin) === flight) {
          this.flights.delete(origin);
          flight.controller.abort();
        }
        reject(abortError());
      };
      flight.promise.then(
        (result) => {
          if (cleanup()) resolve({ result: { ...result }, source });
        },
        (error: unknown) => {
          if (cleanup()) reject(error);
        },
      );
      signal?.addEventListener('abort', cancel, { once: true });
      flight.controller.signal.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted || flight.controller.signal.aborted) cancel();
    });
  }

  /** Cancel every consumer of this origin and invalidate any cached classification. */
  invalidate(url: string): void {
    const normalized = normalizeOrigin(url);
    if (!normalized.ok) return;
    const flight = this.flights.get(normalized.origin);
    this.flights.delete(normalized.origin);
    this.cache.invalidate(normalized.origin);
    flight?.controller.abort();
  }

  clear(): void {
    const flights = [...this.flights.values()];
    this.flights.clear();
    this.cache.clear();
    for (const flight of flights) flight.controller.abort();
  }

  get pendingCount(): number {
    return this.flights.size;
  }
}
