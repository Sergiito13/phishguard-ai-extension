import { afterEach, expect, it, vi } from 'vitest';
import { runProtectionLab } from './protectionLab';

afterEach(() => vi.restoreAllMocks());
it('runs five bounded synthetic scenarios through the existing local guards without fetch', async () => {
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Unexpected real network'));
  const result = await runProtectionLab(new AbortController().signal);
  expect(result).toEqual({
    permission: true,
    exclusion: true,
    private: true,
    link: true,
    service: true,
  });
  expect(network).not.toHaveBeenCalled();
  expect(JSON.stringify(result)).not.toMatch(/https?:|example|https|token|origin/);
});
it('cancels without returning successful checks and without any real network', async () => {
  const network = vi.spyOn(globalThis, 'fetch');
  const controller = new AbortController();
  controller.abort();
  await expect(runProtectionLab(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(network).not.toHaveBeenCalled();
});
it('aborting in flight does not publish an apparent pass', async () => {
  const controller = new AbortController();
  const running = runProtectionLab(controller.signal);
  controller.abort();
  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
});
