import type { Core } from '@strapi/strapi';

import { CREATE_ACTION, GENERATE_ACTION, isGeneratorEnabled } from '../constants';

export async function userHasAction(
  strapi: Core.Strapi,
  user: { id: number | string },
  action: string
): Promise<boolean> {
  try {
    if (typeof strapi.admin.services.role.hasSuperAdminRole === 'function') {
      const isSuper = await strapi.admin.services.role.hasSuperAdminRole(user);
      if (isSuper) return true;
    }
  } catch {
    // continue
  }

  try {
    const ability = await strapi.admin.services.permission.engine.generateUserAbility(
      user
    );
    if (typeof ability?.can === 'function' && ability.can(action)) {
      return true;
    }
  } catch {
    // continue
  }

  try {
    const permissions = await strapi.admin.services.permission.findUserPermissions(
      user
    );
    return (permissions || []).some(
      (p: { action?: string }) => p.action === action
    );
  } catch {
    return false;
  }
}

export async function assertCanGenerate(
  strapi: Core.Strapi,
  user: { id: number | string } | undefined,
  ctx: { unauthorized: (m: string) => unknown; forbidden: (m: string) => unknown }
): Promise<boolean> {
  if (!user) {
    ctx.unauthorized('Authentication required');
    return false;
  }
  if (!isGeneratorEnabled(strapi)) {
    ctx.forbidden('AI page generator is disabled (config.generator.enabled: false)');
    return false;
  }
  const allowed = await userHasAction(strapi, user, GENERATE_ACTION);
  if (!allowed) {
    ctx.forbidden(`Missing permission: ${GENERATE_ACTION}`);
    return false;
  }
  return true;
}

export async function assertCanCreate(
  strapi: Core.Strapi,
  user: { id: number | string } | undefined,
  ctx: { unauthorized: (m: string) => unknown; forbidden: (m: string) => unknown }
): Promise<boolean> {
  if (!user) {
    ctx.unauthorized('Authentication required');
    return false;
  }
  if (!isGeneratorEnabled(strapi)) {
    ctx.forbidden('AI page generator is disabled (config.generator.enabled: false)');
    return false;
  }
  const allowed = await userHasAction(strapi, user, CREATE_ACTION);
  if (!allowed) {
    ctx.forbidden(`Missing permission: ${CREATE_ACTION}`);
    return false;
  }
  return true;
}
