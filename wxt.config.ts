import { defineConfig } from 'wxt';
import { enforceOptionalWarningOrigins } from './lib/preferences/manifestPermissions';

export default defineConfig({
  modules: ['@wxt-dev/module-react', '@wxt-dev/auto-icons'],

  autoIcons: {
    baseIconPath: 'assets/brand-source/phishguard-app-icon.svg',
    sizes: [16, 32, 48, 96, 128],
    developmentIndicator: false,
  },

  manifest: ({ browser }) => ({
    name: 'PhishGuard AI',

    description:
      'Extensión para detectar posibles señales de phishing mediante inteligencia artificial.',

    permissions: ['activeTab', 'storage'],

    optional_permissions: ['tabs', 'notifications', 'scripting'],

    host_permissions: ['http://127.0.0.1:8000/*'],

    optional_host_permissions: ['http://*/*', 'https://*/*'],

    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'phishguard-ai@sergiito13',
              strict_min_version: '140.0',
              data_collection_permissions: {
                required: ['browsingActivity'],
              },
            },
          },
        }
      : {}),
  }),

  hooks: {
    'build:manifestGenerated': (wxt, manifest) => {
      void wxt;
      enforceOptionalWarningOrigins(manifest);
    },
  },
});
