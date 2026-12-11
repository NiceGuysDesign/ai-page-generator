# AI Page Generator — Strapi 5 plugin

Strapi 5 plugin that generates **draft** content entries for any Collection Type or Single Type (`api::*`) from a natural-language prompt, and translates existing entries into other locales.

Two AI providers:

- **OpenRouter** (default): any OpenAI-compatible model.
- **Anthropic**: the official Claude API (`@anthropic-ai/sdk`), default model `claude-opus-5-5`.

## Install

```bash
npm i @nice-guys-agency/ai-page-generator
```

> The plugin id stays `ai-page-generator`, so the host config key stays `'ai-page-generator'`.

## Setup

1. Set the API key in the Strapi app `.env`:
   - OpenRouter: `OPENROUTER_API_KEY` (shared with [AI Translator](https://www.npmjs.com/package/@nice-guys-agency/ai-translator) if you use both).
   - Anthropic: `ANTHROPIC_API_KEY`.
2. Enable the plugin in `config/plugins.ts` (examples below).
3. Restart Strapi (`npm run develop`; rebuild the admin after the first install).
4. Go to **Settings → Administration panel → Roles** and grant:
   - **Generate AI content** (`plugin::ai-page-generator.generate`);
   - **Create AI-generated content** (`plugin::ai-page-generator.create`).

## `config/plugins.ts` examples

### Anthropic (Claude)

```ts
export default ({ env }) => ({
  'ai-page-generator': {
    enabled: true,
    config: {
      provider: 'anthropic',
      // model: 'claude-opus-5-5',        // default
      // apiKeyEnvVar: 'ANTHROPIC_API_KEY', // default
      // effort: 'medium',                // low | medium | high | xhigh | max
    },
  },
});
```

### OpenRouter

```ts
export default ({ env }) => ({
  'ai-page-generator': {
    enabled: true,
    config: {
      provider: 'openrouter',
      apiKeyEnvVar: 'OPENROUTER_API_KEY',
      model: env('AI_PAGE_GENERATOR_MODEL', 'openai/gpt-4o-mini'),
      baseUrl: env('AI_PAGE_GENERATOR_BASE_URL', 'https://openrouter.ai/api/v1'),
    },
  },
});
```

### Common options

```ts
// siteContext: 'Dental clinic website. Write in a calm professional tone.',
// systemPrompt: '...', // full override of the generation prompt (translation keeps its own)
// allowedContentTypes: ['api::blog.blog', 'api::page.page'],
// defaultLocale: 'uk',
// seoTitleMax: 70,
// seoDescriptionMax: 160,
```

No `resolve` path is needed when the plugin is installed from npm.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | with `anthropic` | Claude API key (server only). Override the name via `config.apiKeyEnvVar`. |
| `OPENROUTER_API_KEY` | with `openrouter` | OpenRouter API key (server only). Override the name via `config.apiKeyEnvVar`. |
| `AI_PAGE_GENERATOR_PROVIDER` | no | `openrouter` or `anthropic`. Used when `config.provider` is not set. |
| `AI_PAGE_GENERATOR_MODEL` | no | Model id. Used when `config.model` is not set. |

With Anthropic, requests to `claude-opus-5-5` (and other Claude 5 models) use adaptive thinking and server-side refusal fallbacks (`fallbacks: 'default'`). `effort` controls depth and token spend.

## Admin usage

Sidebar → **AI Page Generator**.

### Generate new

1. Choose a content type and a locale (when the type is localized).
2. Optional: under **Also create in**, tick other locales.
3. Write a prompt and click **Generate Page**.
4. Review the preview. Each locale has its own tab. Nothing is saved yet.
5. Click **Create Page**. One document is created as a **draft** in every chosen locale (never auto-published).
6. Open each locale in Content Manager, attach media or relations if needed, then **Publish** manually.

### Translate existing

Shown when the site has more than one locale.

1. Choose a localized content type, an entry, the source locale (**From**) and the target locales (**Into**).
2. Click **Translate** and review the preview per locale.
3. Click **Save translations as drafts**. Existing drafts in those locales are overwritten. The source locale is never changed.

## Translation rules

- Only text fields (`string`, `text`, `richtext`, `blocks`) come from the model.
- These always come from the source entry, even if the model changes them:
  - structure (number and order of components and dynamic-zone blocks);
  - enums, numbers, booleans, `uid` (slug);
  - fields that are not localized (shared);
  - technical fields whose name matches `link|url|href|order|slug|email|phone`.
- Text the model left out or returned with a different structure stays as in the source. The API lists those fields in `untranslated`, and the admin shows a warning.
- Media and relations are not copied to new locales. Attach them in Content Manager.

## Admin API (for custom UIs)

All routes are under `/ai-page-generator` (admin auth).

| Method & path | Permission | Body / result |
| --- | --- | --- |
| `POST /generate` | generate | `{ uid, prompt, locale?, translateTo?: string[] }` → `{ data, translations?, untranslated? }` |
| `POST /create` | create | `{ uid, data, locale?, translations?: { [locale]: data } }` → created document + `translations` with admin links |
| `GET /content-types/:uid/entries` | generate | entries with available locales |
| `POST /translate` | generate | `{ uid, documentId, from, to: string[] }` → preview, nothing saved |
| `POST /translations/save` | create | `{ uid, documentId, from, translations }` → saved locales with admin links |

## Notes

- Media and relations are left out of the AI schema. Attach them in Content Manager.
- Entries are always saved as **drafts** when Draft & Publish is enabled.
- Payload normalization is schema-driven (Strapi Blocks, heading enums, incomplete media components).

## License

MIT
