import type { Core } from '@strapi/strapi';

import { CHAT_ACTION, CREATE_ACTION, GENERATE_ACTION, PLUGIN_ID, isGeneratorEnabled } from './constants';
import { getConfig as getChatConfig } from './chat/util';

// An action is registered only for an enabled feature. The admin menu shows a link only to users who hold
// its action, so a disabled feature disappears from the menu (Strapi drops stale permissions on boot).
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const generator = isGeneratorEnabled(strapi);
  const chat = getChatConfig(strapi).enabled;
  const actions = [
    {
      section: 'plugins',
      displayName: 'Generate AI content',
      uid: 'generate',
      pluginName: PLUGIN_ID,
    },
    {
      section: 'plugins',
      displayName: 'Create AI-generated content',
      uid: 'create',
      pluginName: PLUGIN_ID,
    },
    {
      section: 'plugins',
      displayName: 'Use AI chat (propose changes, save drafts)',
      uid: 'chat',
      pluginName: PLUGIN_ID,
    },
  ].filter((a) => (a.uid === 'chat' ? chat : generator));
  strapi.admin.services.permission.actionProvider.registerMany(actions);

  strapi.log.info(
    `[${PLUGIN_ID}] Permission actions registered: ${
      [generator && GENERATE_ACTION, generator && CREATE_ACTION, chat && CHAT_ACTION].filter(Boolean).join(', ') || 'none'
    }`
  );
};
