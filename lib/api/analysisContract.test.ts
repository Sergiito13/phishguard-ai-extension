import { describe, expect, it } from 'vitest';
import { API_BASE_URL, AnalysisApiError } from './analysisContract';
import { API_BASE_URL as ClientBaseUrl, AnalysisApiError as ClientError } from './analysis';

describe('analysis client contract', () => {
  it('preserves the API address and the exported error class identity', () => {
    expect(API_BASE_URL).toBe('http://127.0.0.1:8000/api/v1');
    expect(ClientBaseUrl).toBe(API_BASE_URL);
    expect(ClientError).toBe(AnalysisApiError);
    expect(new ClientError('errors.connection')).toBeInstanceOf(AnalysisApiError);
  });

  it('preserves error names, translation metadata and causes', () => {
    const cause = new Error('Network failed');
    const error = new AnalysisApiError('errors.http', { status: 503 }, { cause });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AnalysisApiError');
    expect(error.message).toBe('errors.http');
    expect(error.translationKey).toBe('errors.http');
    expect(error.interpolation).toEqual({ status: 503 });
    expect(error.cause).toBe(cause);
  });
});
