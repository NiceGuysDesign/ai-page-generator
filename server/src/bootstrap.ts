import type { Core } from '@strapi/strapi';

import { CHAT_ACTION, CREATE_ACTION, GENERATE_ACTION, PLUGIN_ID, isGeneratorEnabled } from './constants';
import { getConfig as getChatConfig, hasChatApiKey } from './chat/util';
import { getProviderSettings } from './services/provider';

async function ensureSuperAdminPermissions(strapi: Core.Strapi) {
  try {
    const roleService = strapi.admin.services.role;
    const roles = await roleService.find();
    const superAdmin = (roles || []).find(
      (role: { code?: string }) => role.code === 'strapi-super-admin'
    );
    if (!superAdmin?.id) return;

    const permissionService = strapi.admin.services.permission;
    const existing = await permissionService.findMany({
      where: { role: superAdmin.id },
    });
    const have = new Set(
      (existing || []).map((p: { action?: string }) => p.action)
    );

    const enabled = [
      ...(isGeneratorEnabled(strapi) ? [GENERATE_ACTION, CREATE_ACTION] : []),
      ...(getChatConfig(strapi).enabled ? [CHAT_ACTION] : []),
    ];
    const toAdd = enabled.filter(
      (action) => !have.has(action)
    );
    if (toAdd.length === 0) return;

    await permissionService.createMany(
      toAdd.map((action) => ({
        action,
        role: superAdmin.id,
        subject: null,
        properties: {},
        conditions: [],
      }))
    );
    strapi.log.info(
      `[${PLUGIN_ID}] Granted Super Admin permissions: ${toAdd.join(', ')}`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    strapi.log.warn(
      `[${PLUGIN_ID}] Could not auto-grant Super Admin permissions: ${message}`
    );
  }
}

export default async ({ strapi }: { strapi: Core.Strapi }) => {
  if (isGeneratorEnabled(strapi)) {
    try {
      const { provider, model } = getProviderSettings(strapi);
      strapi.log.info(`[${PLUGIN_ID}] Using ${provider === 'anthropic' ? 'Claude API' : 'OpenRouter'}, model ${model}`);
    } catch (error) {
      strapi.log.warn(
        `[${PLUGIN_ID}] ${error instanceof Error ? error.message : String(error)} Generation endpoints will return an error until configured.`
      );
    }
  }

  const chat = getChatConfig(strapi);
  if (chat.enabled) {
    if (!hasChatApiKey(strapi)) {
      strapi.log.warn(`[${PLUGIN_ID}] chat: ${chat.apiKeyEnvVar} is not set. The chat will fail until it is configured.`);
    }
    if (chat.allowedContentTypes.length === 0) {
      strapi.log.warn(`[${PLUGIN_ID}] chat: allowedContentTypes is empty — the chat cannot touch any content.`);
    }
    strapi.log.info(
      `[${PLUGIN_ID}] chat: model ${chat.model}, allowed ${chat.allowedContentTypes.join(', ') || '—'}`
    );
  }

  await ensureSuperAdminPermissions(strapi);
};
