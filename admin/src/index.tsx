import { Sparkle } from '@strapi/icons';

import { AiChatIcon } from './components/AiChatIcon';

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
      // Shown only when the generator is enabled (its action is registered only then).
      permissions: [{ action: `plugin::${PLUGIN_ID}.generate`, subject: null }],
    });

    // AI chat (config.chat); shown only when the chat is enabled.
    app.addMenuLink({
      to: `/plugins/${PLUGIN_ID}/chat`,
      icon: AiChatIcon,
      intlLabel: {
        id: `${PLUGIN_ID}.chat.name`,
        defaultMessage: 'AI Chat',
      },
      Component: () => import('./pages/ChatApp'),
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
