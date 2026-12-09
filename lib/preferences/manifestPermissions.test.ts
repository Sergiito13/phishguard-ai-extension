import { describe, expect, it } from 'vitest';
import { enforceOptionalWarningOrigins } from './manifestPermissions';

const api = 'http://127.0.0.1:8000/*';
const origins = ['http://*/*', 'https://*/*'];
const optional = ['tabs', 'notifications', 'scripting'];

describe('generated manifest permission policy', () => {
  it('moves broad MV2 hosts out of mandatory permissions', () => {
    const manifest = {
      manifest_version: 2,
      permissions: ['activeTab', 'storage', api, ...origins],
      optional_permissions: [...optional],
    };
    enforceOptionalWarningOrigins(manifest);
    expect(manifest.permissions).toEqual(['activeTab', 'storage', api]);
    expect(manifest.optional_permissions).toEqual([...optional, ...origins]);
  });

  it('keeps broad MV3 hosts exclusively optional', () => {
    const manifest = {
      manifest_version: 3,
      permissions: ['activeTab', 'storage'],
      optional_permissions: [...optional],
      host_permissions: [api, ...origins],
      optional_host_permissions: [...origins],
    };
    enforceOptionalWarningOrigins(manifest);
    expect(manifest.host_permissions).toEqual([api]);
    expect(manifest.optional_host_permissions).toEqual(origins);
    expect(manifest.optional_permissions).toEqual(optional);
  });

  it('preserves unrelated permissions and is idempotent', () => {
    const manifest = {
      manifest_version: 3,
      permissions: ['storage'],
      optional_permissions: ['tabs'],
      host_permissions: [api, ...origins],
      optional_host_permissions: ['https://example.com/*'],
    };
    enforceOptionalWarningOrigins(manifest);
    const first = structuredClone(manifest);
    enforceOptionalWarningOrigins(manifest);
    expect(manifest).toEqual(first);
    expect(manifest.optional_host_permissions).toEqual(['https://example.com/*', ...origins]);
  });
});

describe('Firefox MV2 host permission conversion', () => {
  it('removes broad required origins before MV2 permission conversion', () => {
    const manifest = {
      manifest_version: 2,
      permissions: ['activeTab', 'storage'],
      host_permissions: ['http://127.0.0.1:8000/*', 'http://*/*', 'https://*/*'],
      optional_permissions: ['tabs', 'notifications', 'scripting'],
      optional_host_permissions: ['http://*/*', 'https://*/*'],
    };

    enforceOptionalWarningOrigins(manifest);

    expect(manifest.permissions).toEqual(['activeTab', 'storage', 'http://127.0.0.1:8000/*']);

    expect(manifest.optional_permissions).toEqual([
      'tabs',
      'notifications',
      'scripting',
      'http://*/*',
      'https://*/*',
    ]);

    expect(manifest).not.toHaveProperty('host_permissions');
    expect(manifest).not.toHaveProperty('optional_host_permissions');
  });
});
