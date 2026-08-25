import {
  DEFAULT_API_KEY_ENV_VAR,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
} from '../constants';

export default {
  default: {
    provider: 'openrouter',
    model: DEFAULT_MODEL,
    apiKeyEnvVar: DEFAULT_API_KEY_ENV_VAR,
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
  },
  validator() {},
};
