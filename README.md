# AI Page Generator — Strapi 5 plugin

Strapi 5 plugin that generates **draft** content entries for any Collection Type or Single Type (`api::*`) from a natural-language prompt via [OpenRouter](https://openrouter.ai/).

## Install

```bash
npm i @nice-guys-agency/ai-page-generator
```

> Plugin id stays `ai-page-generator`, so the host config key remains `'ai-page-generator'`.

## Setup

1. Set `OPENROUTER_API_KEY` in the Strapi app `.env` (shared with [AI Translator](https://www.npmjs.com/package/@nice-guys-agency/ai-translator) if you use both).
2. Enable the plugin in `config/plugins.ts` (example below).
3. Restart Strapi (`npm run develop` / rebuild admin after first install).
4. **Settings → Administration panel → Roles** → grant **Generate AI content** and **Create AI-generated content** (`plugin::ai-page-generator.generate` / `.create`).

## `config/plugins.ts` example

```ts
export default ({ env }: { env: (key: string, defaultValue?: string) => string }) => ({
  'ai-page-generator': {
    enabled: true,
    config: {
      provider: 'openrouter',
      apiKeyEnvVar: 'OPENROUTER_API_KEY',
      model: env('AI_PAGE_GENERATOR_MODEL', 'openai/gpt-4o-mini'),
      baseUrl: env('AI_PAGE_GENERATOR_BASE_URL', 'https://openrouter.ai/api/v1'),
      // Optional: tone / industry hints for the model
      // siteContext: 'Dental clinic website. Write in a calm professional tone.',
      // systemPrompt: '...', // full override of the default system prompt
      // allowedContentTypes: ['api::blog.blog', 'api::page.page'],
      // defaultLocale: 'en',
      // seoTitleMax: 70,
      // seoDescriptionMax: 160,
    },
  },
});
```

No `resolve` path is needed when installed from npm.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | **yes** | OpenRouter API key (server only). Override name via `config.apiKeyEnvVar`. |
| `AI_PAGE_GENERATOR_MODEL` | no | OpenRouter model id. Prefer JSON-friendly models (e.g. `openai/gpt-4o-mini`). |

## Admin usage

Sidebar → **AI Page Generator**:

1. Choose a content type and locale (when localized).
2. Write a prompt → **Generate Page**.
3. Review the structured preview (nothing is saved yet).
4. **Create Page** → a **draft** document is created (never auto-published).
5. Open in Content Manager, attach media/relations if needed, then **Publish** manually.

## Notes

- Media and relations are omitted from the AI schema; attach them in Content Manager.
- Entries are always saved as **draft** when Draft & Publish is enabled.
- Payload normalization is schema-driven (Strapi Blocks, heading enums, incomplete media components).

## License

MIT
