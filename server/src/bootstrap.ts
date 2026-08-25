import type { Core } from '@strapi/strapi';

import {
  CREATE_ACTION,
  DEFAULT_API_KEY_ENV_VAR,
  DEFAULT_MODEL,
  GENERATE_ACTION,
  PLUGIN_ID,
} from './constants';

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

    const toAdd = [GENERATE_ACTION, CREATE_ACTION].filter(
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
  const envVar =
    (strapi.config.get(`plugin::${PLUGIN_ID}.apiKeyEnvVar`) as string) ||
    DEFAULT_API_KEY_ENV_VAR;
  const apiKey = process.env[envVar];
  if (!apiKey || !apiKey.trim()) {
    strapi.log.warn(
      `[${PLUGIN_ID}] ${envVar} is not set. Generation endpoints will return an error until configured.`
    );
  }

  const model =
    (strapi.config.get(`plugin::${PLUGIN_ID}.model`) as string | undefined) ||
    process.env.AI_PAGE_GENERATOR_MODEL ||
    DEFAULT_MODEL;

  strapi.log.info(`[${PLUGIN_ID}] Using model via OpenRouter: ${model}`);

  await ensureSuperAdminPermissions(strapi);
};
