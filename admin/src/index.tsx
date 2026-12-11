import { Message, Sparkle } from '@strapi/icons';

import { PLUGIN_ID } from './pluginId';
import { Initializer } from './components/Initializer';

export default {
  register(app: {
    addMenuLink: (link: Record<string, unknown>) => void;
    registerPlugin: (plugin: Record<string, unknown>) => void;
  }) {
    app.addMenuLink({
      to: `/plugins/${PLUGIN_ID}`,
      icon: Sparkle,
      intlLabel: {
        id: `${PLUGIN_ID}.plugin.name`,
        defaultMessage: 'AI Page Generator',
      },
      Component: () => import('./pages/App'),
      // Visible to all authenticated admins; API still enforces RBAC.
      permissions: [],
    });

    // AI chat (config.chat); the page explains how to enable it when it is off.
    app.addMenuLink({
      to: `/plugins/${PLUGIN_ID}/chat`,
      icon: Message,
      intlLabel: {
        id: `${PLUGIN_ID}.chat.name`,
        defaultMessage: 'AI Chat',
      },
      Component: () => import('./pages/App'),
      permissions: [{ action: `plugin::${PLUGIN_ID}.chat`, subject: null }],
    });

    app.registerPlugin({
      id: PLUGIN_ID,
      initializer: Initializer,
      isReady: false,
      name: PLUGIN_ID,
    });
  },

  bootstrap() {},

  async registerTrads({ locales }: { locales: string[] }) {
    return Promise.all(
      locales.map(async (locale) => {
        try {
          const { default: data } = await import(`./translations/${locale}.json`);
          return { data, locale };
        } catch {
          return { data: {}, locale };
        }
      })
    );
  },
};
