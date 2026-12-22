import type { AnalysisResponse } from '../../types/analysis';
import { analyzeUrl, AnalysisApiError } from '../api/analysis';
import { logDiagnostic } from '../diagnostics/privacyLogger';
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

/** Optional observer for regular-window network flights only. */
export interface AnalysisHistoryRecorder {
  begin(): Promise<number | undefined>;
  record(result: AnalysisResponse, generation: number, signal: AbortSignal): Promise<void>;
}
interface FlightConsumer {
  complete(result: AnalysisResponse): void;
  fail(error: unknown): void;
  cancel(): void;
}
interface Flight {
  controller: AbortController;
  consumers: Set<FlightConsumer>;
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
    private readonly history?: AnalysisHistoryRecorder,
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
    const history = this.history;
    // Capture consent and generation once, at flight creation, not per subscriber.
    const generation = history ? this.captureHistoryGeneration(history) : undefined;
    const start = () => {
      if (controller.signal.aborted) throw abortError();
      return this.analyzer(requestUrl, controller.signal);
    };
    const flight: Flight = { controller, consumers: new Set() };
    this.flights.set(origin, flight);
    // One settlement handler per flight, not one retained promise reaction per consumer.
    void Promise.resolve()
      .then(() => (generation ? generation.then(start) : start()))
      .then((result) => {
        if (controller.signal.aborted) throw abortError();
        if (!result || !this.cache.set(origin, result)) {
          throw new AnalysisApiError('errors.invalidResponse');
        }
        const classification = { ...result, url: requestUrl };
        if (!history || !generation) return classification;
        // The flight owns recording, so a surviving shared consumer is sufficient.
        return generation.then(async (ticket) => {
          if (controller.signal.aborted) throw abortError();
          if (ticket !== undefined) {
            try {
              await history.record({ ...classification }, ticket, controller.signal);
            } catch {
              logDiagnostic('history.write-failed');
            }
          }
          if (controller.signal.aborted) throw abortError();
          return classification;
        });
      })
      .then(
        (result) => {
          this.finishFlight(origin, flight);
          for (const consumer of flight.consumers) consumer.complete(result);
        },
        (error: unknown) => {
          this.finishFlight(origin, flight);
          for (const consumer of flight.consumers) consumer.fail(error);
        },
      );
    return this.subscribe(origin, flight, 'network', options.signal);
  }

  private async captureHistoryGeneration(
    history: AnalysisHistoryRecorder,
  ): Promise<number | undefined> {
    try {
      return await history.begin();
    } catch {
      logDiagnostic('history.consent-read-failed');
      return undefined;
    }
  }

  private subscribe(
    origin: string,
    flight: Flight,
    source: AnalysisSource,
    signal?: AbortSignal,
  ): Promise<CoordinatedAnalysis> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        if (!flight.consumers.delete(consumer)) return false;
        signal?.removeEventListener('abort', consumer.cancel);
        return true;
      };
      const consumer: FlightConsumer = {
        complete(result) {
          if (cleanup()) resolve({ result: { ...result }, source });
        },
        fail(error) {
          if (cleanup()) reject(error);
        },
        cancel: () => {
          if (!cleanup()) return;
          if (flight.consumers.size === 0 && this.flights.get(origin) === flight) {
            this.flights.delete(origin);
            flight.controller.abort();
          }
          reject(abortError());
        },
      };
      flight.consumers.add(consumer);
      signal?.addEventListener('abort', consumer.cancel, { once: true });
      if (signal?.aborted || flight.controller.signal.aborted) consumer.cancel();
    });
  }

  private finishFlight(origin: string, flight: Flight): void {
    if (this.flights.get(origin) === flight) this.flights.delete(origin);
  }

  /** The caller removes the flight from the map before aborting its consumers. */
  private abortFlight(flight: Flight): void {
    // No per-consumer listener is attached to the shared network signal.
    for (const consumer of flight.consumers) consumer.cancel();
    flight.controller.abort();
  }

  /** Cancel every consumer of this origin and invalidate any cached classification. */
  invalidate(url: string): void {
    const normalized = normalizeOrigin(url);
    if (!normalized.ok) return;
    const flight = this.flights.get(normalized.origin);
    this.flights.delete(normalized.origin);
    this.cache.invalidate(normalized.origin);
    if (flight) this.abortFlight(flight);
  }

  clear(): void {
    this.cache.clear();
    this.cancelAll();
  }

  /** Cancel consumers without changing the cache; explicit deletion owns persistence. */
  cancelAll(): void {
    const flights = [...this.flights.values()];
    this.flights.clear();
    for (const flight of flights) this.abortFlight(flight);
  }

  get pendingCount(): number {
    return this.flights.size;
  }

  /** In-flight subscriber count, excluding detached and cancelled consumers. */
  get pendingConsumerCount(): number {
    let count = 0;
    for (const flight of this.flights.values()) count += flight.consumers.size;
    return count;
  }
}

/** A private request gets its own ephemeral result cache and no history recorder.
 * The private-only in-memory API client still applies its resilience limits.
 */
export function analyzePrivateOrigin(origin: string, signal: AbortSignal): Promise<CoordinatedAnalysis> {
  return new AnalysisCoordinator().analyze(origin, { forceRefresh: true, signal });
}
