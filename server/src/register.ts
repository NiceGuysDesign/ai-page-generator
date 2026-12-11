import type { Core } from '@strapi/strapi';

import { CHAT_ACTION, CREATE_ACTION, GENERATE_ACTION, PLUGIN_ID } from './constants';

export default ({ strapi }: { strapi: Core.Strapi }) => {
  strapi.admin.services.permission.actionProvider.registerMany([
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
  ]);

  strapi.log.info(
    `[${PLUGIN_ID}] Permission actions registered: ${GENERATE_ACTION}, ${CREATE_ACTION}, ${CHAT_ACTION}`
  );
};
