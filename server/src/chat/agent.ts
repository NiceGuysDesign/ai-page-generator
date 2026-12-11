import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { Core } from "@strapi/strapi";

import { PLUGIN_ID } from "../constants";
import type { Proposal } from "./proposals";
import { AppError, getConfig, getLocales, isPlainObject } from "./util";

/** What the editor picked in the admin. The server only allows proposals for this target. */
export type Target = {
  uid: string;
  documentId?: string;
  create?: boolean;
  title?: string;
  locale?: string;
};

type Conversation = {
  userId: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  updatedAt: number;
};

const SERVER_FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5)/;
const CONVERSATION_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_MESSAGE_LENGTH = 4000;

const BASE_SYSTEM_PROMPT = `You are the content assistant inside the Strapi admin panel of a website.
Editors describe content changes in plain words; you find the right entry and propose the change.

How to work:
1. Use list_content_types, get_schema, find_entries and get_entry to locate the exact entry and field paths. Read the current content before proposing.
2. Propose with propose_change (edit an existing entry) or propose_new_entry (create a new page in a collection). One call per entry, with everything the editor asked for, and a short summary in the editor's language.
3. These tools write nothing. The editor sees a diff, saves it as a draft with a button, checks the preview and publishes manually. Never say that content was saved or published; say the proposal is ready for review.

Pages built from blocks (dynamic zone "blocks"):
- Pages are assembled from a fixed library of ready-made, designed blocks (see get_schema → blocks, each with its purpose). You can add, remove, reorder and fill blocks, and create new pages from them.
- Pick blocks by their purpose. A typical service page: hero → stats or features → steps → pricing/testimonials → faq → cta. Don't repeat the same block type next to itself.
- The "services-list" block shows services from the Services collection (never type services into it). It only controls display: columns, layout, showIcons/showExcerpt, limit, and order (service slugs, one per line, shown first; the rest follow). To reorder services on a page, edit its "order" field.
- Fill every block completely with natural, specific text in the site's tone; respect maxLength. Choose icons and variants from their enum values.
- You cannot create a NEW kind of block, change the design, or add images. If the editor asks for that, say it needs a developer and offer the closest existing block instead.

Rules:
- Change only what the editor asked for. Keep existing texts unless asked.
- If the request is ambiguous (which page, which block), ask one short clarifying question instead of guessing.
- Do not invent facts such as prices, addresses, phone numbers, guarantees, medical claims or statistics; ask for them. When creating a page, leave out blocks that would need facts you don't have, and mention what you need.
- Reply in the editor's language (Ukrainian by default). Be brief.

Languages (the site is multilingual):
- Each page has a version per language. Every read/write tool takes "locale"; by default use the language the editor is viewing (given with each message).
- Fields marked sharedAcrossLanguages (e.g. slug, icon, sortOrder) are the same in every language; changing them changes all languages.
- To translate an existing page: get_entry in the source language, then propose_translation with the SAME structure (same blocks, same order, same list items) and only the texts translated. Non-text values (enums, numbers, booleans, slugs) are copied from the source automatically; you may omit them. Keep links ("#contact", "/services"), slugs and the services-list "order" unchanged. Translate naturally for a native reader, respecting maxLength and the client's tone, not word by word.
- To create a page in several languages at once: propose_new_entry with "data" in the main language and "translations": { "<locale>": { same shape, translated texts } }.
- If a tool reports untranslated texts, translate them too and propose again.`;

const OPERATION_SCHEMA = {
  type: "object",
  properties: {
    op: {
      type: "string",
      enum: ["set", "add_item", "remove_item", "move_item"],
    },
    path: {
      type: "string",
      description:
        'set: a field ("hero.heading", "blocks.2.heading", "blocks.1.items.0.title"). add_item: the list ("blocks", "blocks.1.items"). remove_item/move_item: the item ("blocks.3").',
    },
    value: {
      description:
        "set: the new value (string, number, boolean, or null to clear an optional field).",
    },
    item: {
      type: "object",
      description:
        'add_item: the full new block (with "__component") or list item, with all its fields filled.',
    },
    index: {
      type: "integer",
      description:
        "add_item: position to insert at (0 = first); omit to append.",
    },
    to: {
      type: "integer",
      description: "move_item: new position (0 = first).",
    },
  },
  required: ["op", "path"],
  additionalProperties: false,
};

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "list_content_types",
    description:
      "List the content types (pages and collections) the chat may read and change.",
    input_schema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_schema",
    description:
      'Get the fields of a content type: field types, limits, enums, and for "blocks" the whole block library with each block’s purpose and fields. Call before proposing.',
    input_schema: {
      type: "object",
      properties: {
        uid: {
          type: "string",
          description: "Content type UID, e.g. api::service.service",
        },
      },
      required: ["uid"],
      additionalProperties: false,
    },
  },
  {
    name: "find_entries",
    description:
      "List entries (DRAFT versions). Collections: short summaries — documentId, title, slug, block list. Single types: the full entry. Optional text search.",
    input_schema: {
      type: "object",
      properties: {
        uid: { type: "string" },
        search: {
          type: "string",
          description:
            "Optional text to look for in the entries (collections only).",
        },
        locale: {
          type: "string",
          description:
            'Language code, e.g. "uk" or "en". Default: the language the editor is viewing.',
        },
      },
      required: ["uid"],
      additionalProperties: false,
    },
  },
  {
    name: "get_entry",
    description:
      "Read the full current DRAFT content of one entry, including all blocks with their indexes.",
    input_schema: {
      type: "object",
      properties: {
        uid: { type: "string" },
        documentId: {
          type: "string",
          description: "Required for collection types; omit for single types.",
        },
        locale: {
          type: "string",
          description:
            "Language code. Default: the language the editor is viewing.",
        },
      },
      required: ["uid"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_change",
    description:
      "Propose changes to ONE existing entry as a list of operations applied in order (indexes refer to the state after the previous operation). Validates everything and returns a diff for the editor. Writes nothing.",
    input_schema: {
      type: "object",
      properties: {
        uid: { type: "string" },
        documentId: {
          type: "string",
          description: "Required for collection types; omit for single types.",
        },
        summary: {
          type: "string",
          description:
            "One short sentence describing the change, in the editor’s language.",
        },
        locale: {
          type: "string",
          description:
            "Language version to change. Default: the language the editor is viewing.",
        },
        operations: { type: "array", minItems: 1, items: OPERATION_SCHEMA },
      },
      required: ["uid", "summary", "operations"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_new_entry",
    description:
      "Propose a NEW entry (e.g. a new service page) in a collection type, with all its fields and blocks. Validates and returns a diff for the editor. Writes nothing; it becomes a draft only if the editor saves it.",
    input_schema: {
      type: "object",
      properties: {
        uid: { type: "string" },
        summary: {
          type: "string",
          description: "One short sentence, in the editor’s language.",
        },
        data: {
          type: "object",
          description:
            'The entry in its main language: top-level fields (e.g. title, slug, excerpt, icon) and "blocks": [ {"__component": "blocks.hero", ...}, ... ].',
        },
        locale: {
          type: "string",
          description:
            'Main language of "data". Default: the language the editor is viewing.',
        },
        translations: {
          type: "object",
          description:
            'Optional: the same entry in other languages, keyed by locale code: { "en": { title, excerpt, blocks: [...] } }. Same shape and blocks as "data", texts translated.',
        },
      },
      required: ["uid", "summary", "data"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_translation",
    description:
      "Propose the version of an EXISTING entry in another language (creates it, or replaces the existing translation). Send the same structure as the source with texts translated; structure and non-text values are copied from the source. Writes nothing.",
    input_schema: {
      type: "object",
      properties: {
        uid: { type: "string" },
        documentId: {
          type: "string",
          description: "Required for collection types; omit for single types.",
        },
        from_locale: {
          type: "string",
          description: 'Source language, e.g. "uk".',
        },
        to_locale: {
          type: "string",
          description: 'Target language, e.g. "en".',
        },
        summary: {
          type: "string",
          description: "One short sentence, in the editor’s language.",
        },
        data: {
          type: "object",
          description:
            "The translated entry: same fields and blocks (same order and count) as the source.",
        },
      },
      required: ["uid", "from_locale", "to_locale", "summary", "data"],
      additionalProperties: false,
    },
  },
];

/** Base prompt + client rules (siteContext and the Markdown rules file, re-read on every request). */
function buildSystemPrompt(strapi: Core.Strapi): string {
  const config = getConfig(strapi);
  const parts = [BASE_SYSTEM_PROMPT];
  if (config.siteContext)
    parts.push(`About this website:\n${config.siteContext}`);
  if (config.siteRulesFile) {
    try {
      const rules = readFileSync(
        path.resolve(strapi.dirs.app.root, config.siteRulesFile),
        "utf8",
      ).trim();
      if (rules)
        parts.push(
          `Client rules (follow them; they take precedence over the general guidance above):\n${rules}`,
        );
    } catch (error) {
      strapi.log.warn(
        `[${PLUGIN_ID}] chat: cannot read siteRulesFile ${config.siteRulesFile}: ${String(error)}`,
      );
    }
  }
  return parts.join("\n\n");
}

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const conversations = new Map<string, Conversation>();
  let client: Anthropic | null = null;
  // The configured env var (default ANTHROPIC_API_KEY); without it the SDK falls back to its own
  // credential chain (ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile locally).
  const getClient = () => {
    if (!client) {
      const apiKey = process.env[getConfig(strapi).apiKeyEnvVar];
      client = apiKey ? new Anthropic({ apiKey }) : new Anthropic();
    }
    return client;
  };

  const content = () => strapi.plugin(PLUGIN_ID).service("chat-content");
  const proposalsService = () => strapi.plugin(PLUGIN_ID).service("chat-proposals");

  function prune() {
    const cutoff = Date.now() - CONVERSATION_TTL_MS;
    for (const [id, c] of conversations)
      if (c.updatedAt < cutoff) conversations.delete(id);
  }

  async function runTool(
    name: string,
    input: unknown,
    userId: string,
    created: Proposal[],
    target?: Target,
  ): Promise<unknown> {
    const args = isPlainObject(input) ? input : {};
    // Hard limit: when the editor picked an entry (or "new"), proposals for anything else are refused.
    if (target && name === "propose_change") {
      if (target.create)
        throw new AppError(
          `The editor chose to CREATE a new entry in ${target.uid}; use propose_new_entry.`,
        );
      if (
        args.uid !== target.uid ||
        (target.documentId &&
          args.documentId &&
          args.documentId !== target.documentId)
      ) {
        throw new AppError(
          `The editor selected ${target.uid}${target.documentId ? ` / ${target.documentId}` : ""}; you may only change that entry. Ask the editor to pick another page if needed.`,
        );
      }
      if (target.documentId) args.documentId = target.documentId;
      // Edits go to the language the editor is looking at; other languages are changed via propose_translation.
      if (target.locale) args.locale = target.locale;
    }
    if (target && name === "propose_translation") {
      if (
        target.create ||
        args.uid !== target.uid ||
        (target.documentId &&
          args.documentId &&
          args.documentId !== target.documentId)
      ) {
        throw new AppError(
          `You may only translate the entry the editor selected (${target.uid}${target.documentId ? ` / ${target.documentId}` : ""}).`,
        );
      }
      if (target.documentId) args.documentId = target.documentId;
    }
    if (
      target &&
      name === "propose_new_entry" &&
      (!target.create || args.uid !== target.uid)
    ) {
      throw new AppError(
        `The editor selected an existing entry (${target.uid}${target.documentId ? ` / ${target.documentId}` : ""}); creating new entries is only allowed when "new page" is selected.`,
      );
    }
    const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    const locale = str(args.locale) ?? target?.locale;
    switch (name) {
      case "list_content_types":
        return content().listContentTypes();
      case "get_schema":
        return content().getSchema(String(args.uid ?? ""));
      case "find_entries":
        return content().findEntries(
          String(args.uid ?? ""),
          str(args.search),
          locale,
        );
      case "get_entry":
        return content().loadDraft(
          String(args.uid ?? ""),
          str(args.documentId),
          locale,
        );
      case "propose_change":
      case "propose_new_entry":
      case "propose_translation": {
        const base = {
          userId,
          uid: String(args.uid ?? ""),
          summary: str(args.summary) ?? "",
        };
        const proposal: Proposal & { untranslated?: string[] } =
          name === "propose_change"
            ? await proposalsService().propose({
                ...base,
                documentId: str(args.documentId),
                locale,
                operations: Array.isArray(args.operations)
                  ? args.operations
                  : [],
              })
            : name === "propose_new_entry"
              ? await proposalsService().proposeCreate({
                  ...base,
                  data: args.data,
                  locale,
                  translations: args.translations,
                })
              : await proposalsService().proposeTranslation({
                  ...base,
                  documentId: str(args.documentId),
                  from: str(args.from_locale),
                  to: String(args.to_locale ?? ""),
                  data: args.data,
                });
        created.push(proposal);
        return {
          proposalId: proposal.id,
          status: "shown to the editor for review (not saved)",
          diff: proposal.diff,
          ...(proposal.untranslated?.length
            ? {
                untranslated: proposal.untranslated,
                note: "These texts were kept in the source language. If they are words, translate them and propose again.",
              }
            : {}),
        };
      }
      default:
        throw new AppError(`Unknown tool ${name}`);
    }
  }

  return {
    async chat(args: {
      userId: string;
      conversationId?: string;
      message: string;
      target?: Target;
    }) {
      prune();
      const message = args.message.trim();
      if (!message) throw new AppError("Message is empty");
      if (message.length > MAX_MESSAGE_LENGTH)
        throw new AppError(`Message is too long (max ${MAX_MESSAGE_LENGTH})`);

      const config = getConfig(strapi);
      let conversationId = args.conversationId;
      let conversation = conversationId
        ? conversations.get(conversationId)
        : undefined;
      if (!conversation || conversation.userId !== args.userId) {
        conversationId = randomUUID();
        conversation = {
          userId: args.userId,
          messages: [],
          updatedAt: Date.now(),
        };
        conversations.set(conversationId, conversation);
      }
      const { messages } = conversation;
      const t = args.target;
      const locales = await getLocales(strapi);
      const languages = locales.length
        ? ` Site languages: ${locales.map((l) => `${l.code} (${l.name}${l.isDefault ? ", default" : ""})`).join(", ")}. Editor is viewing: ${t?.locale ?? locales[0].code}.`
        : "";
      const context = t
        ? t.create
          ? `[Editor selected: CREATE a new entry in ${t.uid}. Use propose_new_entry.${languages}]`
          : `[Editor selected: ${t.uid}${t.documentId ? `, documentId=${t.documentId}` : ""}${t.title ? ` («${t.title}»)` : ""}. Work only on this entry; read it with get_entry first.${languages}]`
        : languages
          ? `[${languages.trim()}]`
          : "";
      messages.push({
        role: "user",
        content: context ? `${context}\n\n${message}` : message,
      });

      const system = buildSystemPrompt(strapi);

      const created: Proposal[] = [];
      let reply = "";

      for (let round = 0; round < config.maxToolRounds; round += 1) {
        const response = await getClient().beta.messages.create({
          model: config.model,
          max_tokens: 16000,
          system,
          tools: TOOLS,
          messages,
          thinking: { type: "adaptive" },
          output_config: { effort: config.effort },
          // Caches the stable prefix (system + tools + earlier turns) between rounds.
          cache_control: { type: "ephemeral" },
          // If a safety classifier declines, the API retries on a fallback model in the same call.
          // Server-side fallbacks exist for Opus/Sonnet/Fable only (not Haiku).
          ...(SERVER_FALLBACK_MODELS.test(config.model)
            ? {
                betas: ["server-side-fallback-2026-07-01"],
                fallbacks: "default" as const,
              }
            : {}),
        });

        messages.push({
          role: "assistant",
          content: response.content as Anthropic.Beta.BetaContentBlockParam[],
        });
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        if (text) reply = text;

        if (response.stop_reason === "refusal") {
          reply =
            "Модель відмовилась виконувати цей запит. Спробуйте сформулювати інакше.";
          break;
        }
        if (response.stop_reason === "max_tokens") {
          reply ||=
            "Відповідь вийшла задовгою й обірвалась. Спробуйте розбити запит на менші.";
          break;
        }
        if (response.stop_reason === "pause_turn") continue;
        if (response.stop_reason !== "tool_use") break;

        const toolResults: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const block of response.content) {
          if (block.type !== "tool_use") continue;
          try {
            const result = await runTool(
              block.name,
              block.input,
              args.userId,
              created,
              args.target,
            );
            toolResults.push({
              type: "tool_result",
              tool_use_id: block.id,
              content: JSON.stringify(result),
            });
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            toolResults.push({
              type: "tool_result",
              tool_use_id: block.id,
              content: msg,
              is_error: true,
            });
          }
        }
        messages.push({ role: "user", content: toolResults });

        if (round === config.maxToolRounds - 1) {
          reply ||=
            "Не вдалося завершити запит за відведену кількість кроків. Уточніть, будь ласка, що змінити.";
        }
      }

      // Keep the history valid: it must not end on unanswered tool results.
      const last = messages[messages.length - 1];
      if (last?.role === "user" && Array.isArray(last.content)) {
        messages.push({ role: "assistant", content: reply || "…" });
      }
      conversation.updatedAt = Date.now();

      return {
        conversationId,
        reply,
        proposals: created.map((p) => proposalsService().publicView(p)),
      };
    },

    reset(conversationId: string, userId: string) {
      const c = conversations.get(conversationId);
      if (c && c.userId === userId) conversations.delete(conversationId);
    },
  };
};
