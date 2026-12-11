export const PLUGIN_ID = 'ai-page-generator';

export const GENERATE_ACTION = `plugin::${PLUGIN_ID}.generate`;
export const CREATE_ACTION = `plugin::${PLUGIN_ID}.create`;
export const CHAT_ACTION = `plugin::${PLUGIN_ID}.chat`;

/** `config.generator.enabled` (default true). */
export function isGeneratorEnabled(strapi: { config: { get: (k: string) => unknown } }): boolean {
  const g = (strapi.config.get(`plugin::${PLUGIN_ID}.generator`) ?? {}) as { enabled?: unknown };
  return g.enabled !== false;
}

/** Default OpenRouter model id (OpenAI-compatible API). */
export const DEFAULT_MODEL = 'openai/gpt-4o-mini';
export const DEFAULT_API_KEY_ENV_VAR = 'OPENROUTER_API_KEY';
export const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

/** provider: 'anthropic' — official Claude API (@anthropic-ai/sdk). */
export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';
export const DEFAULT_ANTHROPIC_API_KEY_ENV_VAR = 'ANTHROPIC_API_KEY';
export const DEFAULT_ANTHROPIC_EFFORT = 'medium';

export const MAX_PROMPT_LENGTH = 8_000;
export const OPENAI_TIMEOUT_MS = 120_000;

export const SEO_TITLE_MAX = 70;
export const SEO_DESCRIPTION_MAX = 160;

/** Built-in / system attributes the AI must never invent. */
export const SKIP_ATTRIBUTE_TYPES = new Set([
  'password',
  'private',
  'relation',
  'media',
]);

export const SKIP_ATTRIBUTE_NAMES = new Set([
  'id',
  'documentId',
  'createdAt',
  'updatedAt',
  'publishedAt',
  'createdBy',
  'updatedBy',
  'locale',
  'localizations',
  'strapi_stage',
  'strapi_assignee',
]);
