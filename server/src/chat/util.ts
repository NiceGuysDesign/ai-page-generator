import type { Core } from '@strapi/strapi';

import { DEFAULT_ANTHROPIC_API_KEY_ENV_VAR, DEFAULT_ANTHROPIC_MODEL, PLUGIN_ID } from '../constants';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** `config.chat` of the plugin: the AI chat sidebar (Claude only). */
export type ChatConfig = {
  /** Off by default: the chat only works when enabled and given allowedContentTypes. */
  enabled: boolean;
  /** Claude model id. */
  model: string;
  /** Thinking depth / token spend. Default: the plugin's top-level effort. */
  effort: Effort;
  /** Env var with the Claude API key. Default: ANTHROPIC_API_KEY. */
  apiKeyEnvVar: string;
  /** HARD LIMIT (enforced on the server): content types the chat may read and change. Empty = nothing. */
  allowedContentTypes: string[];
  /** Brand tone / industry notes appended to the system prompt. */
  siteContext: string;
  /** Markdown file with client rules, relative to the Strapi app root. Re-read on every request. */
  siteRulesFile: string | null;
  /** Front-end path per content type for previews; {field} comes from the entry, e.g. "/services/{slug}". */
  previewPaths: Record<string, string>;
  /** Front-end origin for previews, e.g. http://localhost:3000. Null = no preview. */
  previewUrl: string | null;
  /** Shared secret of the front /preview route. */
  previewSecret: string | null;
  /** Locale served without a URL prefix on the front (next-intl `as-needed`). Default: Strapi's default locale. */
  previewDefaultLocale: string | null;
  /** Safety cap on model ↔ tool round trips per editor message. */
  maxToolRounds: number;
  /** Saved conversations kept per admin user; the oldest are deleted. */
  maxConversations: number;
};

const EFFORTS = new Set<Effort>(['low', 'medium', 'high', 'xhigh', 'max']);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

export function getConfig(strapi: Core.Strapi): ChatConfig {
  const root = (strapi.config.get(`plugin::${PLUGIN_ID}`) ?? {}) as Record<string, unknown>;
  const c = (isPlainObject(root.chat) ? root.chat : {}) as Record<string, unknown>;
  const effort = (str(c.effort) ?? str(root.effort) ?? 'medium') as Effort;
  const rounds = Number(c.maxToolRounds);
  const kept = Math.floor(Number(c.maxConversations));
  return {
    enabled: c.enabled === true,
    model: str(c.model) ?? DEFAULT_ANTHROPIC_MODEL,
    effort: EFFORTS.has(effort) ? effort : 'medium',
    apiKeyEnvVar: str(c.apiKeyEnvVar) ?? DEFAULT_ANTHROPIC_API_KEY_ENV_VAR,
    allowedContentTypes: Array.isArray(c.allowedContentTypes)
      ? c.allowedContentTypes.filter((u): u is string => typeof u === 'string')
      : [],
    siteContext: str(c.siteContext) ?? '',
    siteRulesFile: str(c.siteRulesFile),
    previewPaths: isPlainObject(c.previewPaths) ? (c.previewPaths as Record<string, string>) : {},
    previewUrl: str(c.previewUrl),
    previewSecret: str(c.previewSecret),
    previewDefaultLocale: str(c.previewDefaultLocale),
    maxToolRounds: Number.isFinite(rounds) && rounds > 0 ? Math.min(rounds, 20) : 8,
    maxConversations: Number.isFinite(kept) && kept > 0 ? Math.min(kept, 500) : 50,
  };
}

/** Throws when the chat is turned off in config. */
export function assertChatEnabled(strapi: Core.Strapi) {
  if (!getConfig(strapi).enabled) {
    throw new AppError('AI chat is disabled. Set chat.enabled: true in config/plugins (ai-page-generator).', 404);
  }
}

/** True when a Claude key is available (configured env var, ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN). */
export function hasChatApiKey(strapi: Core.Strapi): boolean {
  const { apiKeyEnvVar } = getConfig(strapi);
  return Boolean(process.env[apiKeyEnvVar] || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type LocaleInfo = { code: string; name: string; isDefault: boolean };

/** Content languages from the i18n plugin, default first. Empty when i18n is not used. */
export async function getLocales(strapi: Core.Strapi): Promise<LocaleInfo[]> {
  const i18n = strapi.plugin('i18n');
  if (!i18n) return [];
  const service = i18n.service('locales');
  const [list, def] = await Promise.all([service.find(), service.getDefaultLocale()]);
  return (list as Array<{ code: string; name: string }>)
    .map((l) => ({ code: l.code, name: l.name, isDefault: l.code === def }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

/** Validates a locale code against the configured languages; undefined → default locale. */
export async function resolveLocale(strapi: Core.Strapi, locale: unknown): Promise<string | undefined> {
  const locales = await getLocales(strapi);
  if (locales.length === 0) return undefined;
  if (locale === undefined || locale === null || locale === '') return locales[0].code;
  const code = String(locale);
  if (!locales.some((l) => l.code === code)) {
    throw new AppError(`Unknown language "${code}". Available: ${locales.map((l) => l.code).join(', ')}`);
  }
  return code;
}
