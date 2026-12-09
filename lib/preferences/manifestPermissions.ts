const WARNING_ORIGINS = ['http://*/*', 'https://*/*'];

interface ManifestPermissions {
  manifest_version?: number;
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
}

/** WXT runtime content scripts can contribute required host permissions.
 * Restore the explicit opt-in policy on the final generated manifest.
 */
export function enforceOptionalWarningOrigins(manifest: ManifestPermissions): void {
  const isWarningOrigin = (value: string) => WARNING_ORIGINS.includes(value);

  const withoutWarningOrigins = (values: string[] = []) =>
    values.filter((value) => !isWarningOrigin(value));

  const withWarningOrigins = (values: string[] = []) => [
    ...new Set([...values, ...WARNING_ORIGINS]),
  ];

  manifest.permissions = withoutWarningOrigins(manifest.permissions);
  manifest.host_permissions = withoutWarningOrigins(manifest.host_permissions);

  if (manifest.manifest_version === 2) {
    manifest.permissions = [...new Set([...manifest.permissions, ...manifest.host_permissions])];

    manifest.optional_permissions = withWarningOrigins(manifest.optional_permissions);

    delete manifest.host_permissions;
    delete manifest.optional_host_permissions;
  } else if (manifest.manifest_version === 3) {
    manifest.optional_permissions = withoutWarningOrigins(manifest.optional_permissions);
    manifest.optional_host_permissions = withWarningOrigins(manifest.optional_host_permissions);
  }
}
