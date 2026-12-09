import { describe, expect, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY } from './analysisHistory';
import { AnalysisHistoryService } from './analysisHistoryService';

vi.mock('wxt/browser', () => ({ browser: {} }));

function setup(enabled = true) {
  const data: Record<string, unknown> = { [HISTORY_ENABLED_KEY]: enabled };
  const storage = {
    get: vi.fn(async () => ({ ...data })),
    set: vi.fn(async (values: Record<string, unknown>) => {
      Object.assign(data, values);
    }),
  };
  return { service: new AnalysisHistoryService(storage), storage, data };
}
function result(url = 'https://example.com/private?token=secret'): AnalysisResponse {
  return {
    url,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: true,
    model_version: 'v1',
    features_analyzed: 10,
  };
}

describe('history storage consistency', () => {
  it('requires consent before analysis', async () => {
    const { service, storage } = setup(false);
    const ticket = await service.begin();
    await service.setEnabled(true);
    await service.record(result(), ticket);
    expect(storage.set).toHaveBeenCalledTimes(1);
  });
  it('serializes concurrent writes without losing entries', async () => {
    const { service, data } = setup();
    const ticket = await service.begin();
    await Promise.all([
      service.record(result(), ticket),
      service.record(result('https://other.example/'), ticket),
    ]);
    expect(data[HISTORY_ENTRIES_KEY]).toHaveLength(2);
  });
  it('deduplicates concurrent equivalent classifications', async () => {
    const { service, data } = setup();
    const ticket = await service.begin();
    await Promise.all([service.record(result(), ticket), service.record(result(), ticket)]);
    expect(data[HISTORY_ENTRIES_KEY]).toHaveLength(1);
  });
  it('stores only origin and allowed history fields', async () => {
    const { service, data } = setup();
    await service.record(result(), await service.begin());
    expect(data[HISTORY_ENTRIES_KEY]).toEqual([
      expect.objectContaining({ origin: 'https://example.com', hostname: 'example.com' }),
    ]);
    expect(JSON.stringify(data[HISTORY_ENTRIES_KEY])).not.toContain('secret');
  });
  it('invalidates pending analyses on clear', async () => {
    const { service, data } = setup();
    const ticket = await service.begin();
    await service.clear();
    await service.record(result(), ticket);
    expect(data[HISTORY_ENTRIES_KEY]).toEqual([]);
  });
  it('permits new analyses after clear', async () => {
    const { service, data } = setup();
    await service.clear();
    await service.record(result(), await service.begin());
    expect(data[HISTORY_ENTRIES_KEY]).toHaveLength(1);
  });
  it('invalidates pending analyses on disable and reenable', async () => {
    const { service, data } = setup();
    const ticket = await service.begin();
    await service.setEnabled(false);
    await service.setEnabled(true);
    await service.record(result(), ticket);
    expect(data[HISTORY_ENTRIES_KEY]).toBeUndefined();
  });
  it('recovers the write queue after storage failure', async () => {
    const { service, storage, data } = setup();
    const ticket = await service.begin();
    storage.set.mockRejectedValueOnce(new Error('storage error'));
    await expect(service.record(result(), ticket)).rejects.toThrow('storage error');
    await service.record(result(), ticket);
    expect(data[HISTORY_ENTRIES_KEY]).toHaveLength(1);
  });
  it('fails closed when consent cannot be read', async () => {
    const { service, storage } = setup();
    storage.get.mockRejectedValueOnce(new Error('storage error'));
    expect(await service.begin()).toBeUndefined();
  });
  it('limits history to fifty entries', async () => {
    const { service, data } = setup();
    const ticket = await service.begin();
    for (let i = 0; i < 51; i++) await service.record(result(`https://host${i}.example/`), ticket);
    expect(data[HISTORY_ENTRIES_KEY]).toHaveLength(50);
  });
});

describe('history recording cancellation', () => {
  it('skips an already cancelled recording', async () => {
    const { service, storage } = setup();
    const generation = await service.begin();
    const controller = new AbortController();
    controller.abort();
    await service.record(result(), generation, controller.signal);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('skips recording when cancelled during a storage read', async () => {
    const { service, storage } = setup();
    const generation = await service.begin();
    const controller = new AbortController();
    storage.get.mockImplementationOnce(async () => {
      controller.abort();
      return { [HISTORY_ENABLED_KEY]: true };
    });
    await service.record(result(), generation, controller.signal);
    expect(storage.set).not.toHaveBeenCalled();
  });
});
