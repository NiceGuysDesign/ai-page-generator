import type { Core } from '@strapi/strapi';

import { CREATE_ACTION, GENERATE_ACTION, PLUGIN_ID } from './constants';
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
  try {
    const { provider, model } = getProviderSettings(strapi);
    strapi.log.info(`[${PLUGIN_ID}] Using ${provider === 'anthropic' ? 'Claude API' : 'OpenRouter'}, model ${model}`);
  } catch (error) {
    strapi.log.warn(
      `[${PLUGIN_ID}] ${error instanceof Error ? error.message : String(error)} Generation endpoints will return an error until configured.`
    );
  }

  await ensureSuperAdminPermissions(strapi);
};
