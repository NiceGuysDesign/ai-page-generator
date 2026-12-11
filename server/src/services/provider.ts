import type { Core } from '@strapi/strapi';

import {
  DEFAULT_ANTHROPIC_API_KEY_ENV_VAR,
  DEFAULT_ANTHROPIC_EFFORT,
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_API_KEY_ENV_VAR,
  DEFAULT_MODEL,
  PLUGIN_ID,
} from '../constants';
import { AppError } from './content-type-schema';

export type Provider = 'openrouter' | 'anthropic';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

const EFFORTS = new Set<Effort>(['low', 'medium', 'high', 'xhigh', 'max']);

const cfg = <T>(strapi: Core.Strapi, key: string) => strapi.config.get(`plugin::${PLUGIN_ID}.${key}`) as T | null | undefined;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export function getProvider(strapi: Core.Strapi): Provider {
  const p = str(cfg<string>(strapi, 'provider')) ?? str(process.env.AI_PAGE_GENERATOR_PROVIDER) ?? 'openrouter';
  if (p !== 'openrouter' && p !== 'anthropic') {
    throw new AppError(`Unknown provider "${p}". Use "openrouter" or "anthropic".`, 500);
  }
  return p;
}

/** Model, API key and effort for the configured provider. Defaults depend on the provider. */
export function getProviderSettings(strapi: Core.Strapi) {
  const provider = getProvider(strapi);
  const anthropic = provider === 'anthropic';
  const model =
    str(cfg<string>(strapi, 'model')) ??
    str(process.env.AI_PAGE_GENERATOR_MODEL) ??
    (anthropic ? DEFAULT_ANTHROPIC_MODEL : DEFAULT_MODEL);
  const envVar =
    str(cfg<string>(strapi, 'apiKeyEnvVar')) ?? (anthropic ? DEFAULT_ANTHROPIC_API_KEY_ENV_VAR : DEFAULT_API_KEY_ENV_VAR);
  const apiKey = str(process.env[envVar]);
  if (!apiKey) {
    throw new AppError(`AI API key is not configured. Set ${envVar} in the server environment.`, 500);
  }
  const effortRaw = str(cfg<string>(strapi, 'effort')) ?? DEFAULT_ANTHROPIC_EFFORT;
  const effort = (EFFORTS.has(effortRaw as Effort) ? effortRaw : DEFAULT_ANTHROPIC_EFFORT) as Effort;
  return { provider, model, apiKey, envVar, effort };
}
