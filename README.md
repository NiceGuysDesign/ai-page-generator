# AI Page Generator — Strapi 5 plugin

Strapi 5 plugin with three AI tools in the admin:

- **Generate**: a new **draft** entry for any Collection Type or Single Type (`api::*`) from a prompt, in one or several locales.
- **Translate**: an existing entry into other locales.
- **AI Chat** (optional, Claude only): a sidebar where the editor picks a page and describes a change. The chat shows a before/after diff and a live preview, then saves the change as a draft after approval. It keeps a history with rollback.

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
   - **Create AI-generated content** (`plugin::ai-page-generator.create`);
   - **Use AI chat** (`plugin::ai-page-generator.chat`).

   Super Admin gets all three automatically. A disabled feature registers no permission, so its menu item is hidden.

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
// generator: { enabled: false }, // hide "AI Page Generator" (e.g. a project that only uses the chat)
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
- Media and relations are not copied to new locales. Attach them in Content Manager, or use the AI chat, which reuses the same files in every language.

## AI chat

Sidebar → **AI Chat** (✨). The chat is off by default and only works with Claude (`ANTHROPIC_API_KEY`), whatever `provider` the generator uses.

### Config

```ts
'ai-page-generator': {
  enabled: true,
  config: {
    provider: 'anthropic',
    chat: {
      enabled: true,
      // HARD LIMIT, checked on the server: the chat can read and change only these types.
      allowedContentTypes: ['api::home-page.home-page', 'api::service.service'],
      // Client rules in Markdown: tone, what may not be changed, when to ask. Re-read on every message.
      siteRulesFile: 'config/ai-chat/site-rules.md',
      // siteContext: 'Dental clinic in Kyiv. Calm, friendly tone.',
      // Preview of the real site (optional):
      previewUrl: env('CLIENT_URL', 'http://localhost:3000'),
      previewSecret: env('PREVIEW_SECRET'),
      previewPaths: {
        'api::home-page.home-page': '/',
        'api::service.service': '/services/{slug}', // {field} is taken from the entry
      },
      // model: 'claude-opus-5-5', effort: 'medium', apiKeyEnvVar: 'ANTHROPIC_API_KEY', maxToolRounds: 8,
      // maxConversations: 50, // saved chats kept per admin user; the oldest are deleted
      // previewDefaultLocale: 'uk', // locale without a URL prefix on the front; default: Strapi default locale
    },
  },
},
```

### What the editor does

1. Pick a page from the list, or **new page** for a collection type. For a localized type, also pick the language.
2. Describe the change: text, block order, a new block, number of columns, a translation into another language.
   To use photos or files, click **📎 Медіа**, pick them in the Media Library and write next to each where it goes ("hero", "cover").
3. Review the diff. Nothing is saved yet.
4. Click **Save as draft**, check the draft preview, then **Publish** in Content Manager.
5. **History** shows every saved change. **Roll back** restores the previous draft. A new entry or translation is deleted if it was never published.

### Earlier conversations

- Every chat is saved after each answer. **Чати** in the chat header lists them, newest first. Open one to continue it: messages, files, proposals, page and language come back.
- **Нова розмова** starts a new chat and keeps the old one. **✕** in the list deletes a chat. Content already saved from it stays.
- Chats are kept in the database (table `ai_page_generator_chats`, created on the next start), so they survive a restart. The content type is hidden from the Content Manager and the Content-Type Builder.
- Each admin user sees only their own chats. The newest `maxConversations` (50 by default) are kept.
- A proposal that was not saved can still be saved later. If the page changed in the meantime, saving is refused and the editor asks again.
- The stored history has no image data and no Claude thinking blocks. When a chat is continued, image previews are read from the Media Library again, and Claude is told which proposals were saved or discarded.
- A continued chat sends its whole history to Claude, so long chats cost more per message. Start a new one for an unrelated task.

### Media

- The editor attaches files from the Strapi Media Library to a message. Each file can have a note on where it goes.
- Claude gets the list of files (id, name, type, size, alt, note) and small previews of the images, so it sees what each photo shows.
- It puts a file into the media field the note names. Without a note, it decides from the preview, and asks if the place is unclear.
- The server accepts in media fields only:
  - files attached in this conversation;
  - files the entry already uses.
  A file not attached in this conversation is refused, even if it is in the library. The type must match the field's `allowedTypes`.
- The diff shows thumbnails with file names, so the editor sees which photo goes where.
- Other language versions reuse the same files.
- Previews come from the `small` / `thumbnail` format: read from `public/uploads` with the local provider, or downloaded by URL with S3 / Cloudinary.

### Safety rules (enforced on the server, not in the prompt)

- Only `allowedContentTypes` can be read or changed.
- When a page is selected, the chat can change only that page. It can create entries only when **new page** is selected.
- Every value is validated against the schema: enums, max length, required fields, unique slug, allowed block types, and the type of each media file.
- Media fields accept only files the editor attached in this conversation, or files the entry already uses.
- Changes are always saved as drafts and never published. Saving is refused if the draft changed after the proposal was made.
- Translations follow the same rules as **Translate** above.

### Front-end preview route

The preview iframe opens `{previewUrl}{/locale}/preview/{draft|published}{path}?secret={previewSecret}`. The locale prefix is left out for the default locale. The front must have such a route: it checks the secret and renders the page from Strapi with `status: 'draft'` or `'published'`. Without `previewUrl` the chat works, but shows no preview.

## Admin API (for custom UIs)

All routes are under `/ai-page-generator` (admin auth).

| Method & path | Permission | Body / result |
| --- | --- | --- |
| `POST /generate` | generate | `{ uid, prompt, locale?, translateTo?: string[] }` → `{ data, translations?, untranslated? }` |
| `POST /create` | create | `{ uid, data, locale?, translations?: { [locale]: data } }` → created document + `translations` with admin links |
| `GET /content-types/:uid/entries` | generate | entries with available locales |
| `POST /translate` | generate | `{ uid, documentId, from, to: string[] }` → preview, nothing saved |
| `POST /translations/save` | create | `{ uid, documentId, from, translations }` → saved locales with admin links |
| `GET /chat/config` | chat | chat settings for the UI (`enabled`, locales, preview) |
| `GET /chat/targets` | chat | pages the chat can work on, with locales and preview paths |
| `POST /chat/message` | chat | `{ message, conversationId?, target: { uid, documentId?, create?, locale? }, media?: [{ id, note? }] }` → `{ reply, proposals }` |
| `GET /chat/conversations` | chat | the user's saved chats: `[{ id, title, target, lastMessageAt }]` |
| `GET /chat/conversations/:id` | chat | one chat: `{ id, title, target, messages }` with proposals and their status |
| `DELETE /chat/conversations/:id` | chat | delete a saved chat |
| `POST /chat/proposals/:id/apply` · `/discard` | chat | save a proposal as a draft, or drop it |
| `GET /chat/history` · `POST /chat/history/:id/rollback` | chat | saved changes and rollback |

## Notes

- Generator: media and relations are left out of the AI schema; attach them in Content Manager. The AI chat can place Media Library files (see **AI chat → Media**).
- Entries are always saved as **drafts** when Draft & Publish is enabled.
- Payload normalization is schema-driven (Strapi Blocks, heading enums, incomplete media components).

## License

MIT
