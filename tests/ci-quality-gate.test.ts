import { describe, expect, it } from 'vitest';

describe('CI quality gate validation', () => {
  it('intentionally fails to verify branch protection', () => {
    expect(true).toBe(false);
  });
});
