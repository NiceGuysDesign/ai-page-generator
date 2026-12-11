import {
  DEFAULT_BASE_URL,
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
} from '../constants';

export default {
  default: {
    /** 'openrouter' (OpenAI-compatible API) or 'anthropic' (official Claude API). Default: env AI_PAGE_GENERATOR_PROVIDER, else 'openrouter'. */
    provider: null as string | null,
    /** Model id. Default: openai/gpt-4o-mini (openrouter) or claude-opus-5-5 (anthropic). */
    model: null as string | null,
    /** Env var with the API key. Default: OPENROUTER_API_KEY (openrouter) or ANTHROPIC_API_KEY (anthropic). */
    apiKeyEnvVar: null as string | null,
    /** anthropic only: thinking depth / token spend — low | medium | high | xhigh | max. */
    effort: 'medium',
    baseUrl: DEFAULT_BASE_URL,
    /** Full override of the default system prompt (optional). */
    systemPrompt: null as string | null,
    /** Extra site/industry context appended to the system prompt (optional). */
    siteContext: null as string | null,
    /** Preferred default locale code when Admin does not pick one (optional). */
    defaultLocale: null as string | null,
    /** Whitelist of content-type UIDs; null/empty = all api::* types. */
    allowedContentTypes: null as string[] | null,
    seoTitleMax: SEO_TITLE_MAX,
    seoDescriptionMax: SEO_DESCRIPTION_MAX,
    /** Page generator + "Translate existing" page (menu item "AI Page Generator"). Set false to hide it. */
    generator: { enabled: true } as Record<string, unknown>,
    /**
     * AI chat sidebar (Claude only): edit existing entries by chatting, before/after diff, preview, history.
     * Off by default. See README → "AI chat" for every option.
     */
    chat: { enabled: false } as Record<string, unknown>,
  },
  validator(config: { provider?: unknown; chat?: { allowedContentTypes?: unknown } }) {
    if (config?.chat?.allowedContentTypes !== undefined && !Array.isArray(config.chat.allowedContentTypes)) {
      throw new Error('ai-page-generator: chat.allowedContentTypes must be an array of content-type UIDs');
    }
    if (config?.provider != null && config.provider !== 'openrouter' && config.provider !== 'anthropic') {
      throw new Error('ai-page-generator: provider must be "openrouter" or "anthropic"');
    }
  },
};
