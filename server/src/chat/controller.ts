import Anthropic from "@anthropic-ai/sdk";
import type { Core } from "@strapi/strapi";

import { CHAT_ACTION, PLUGIN_ID } from "../constants";
import { userHasAction } from "../services/permissions";
import {
  AppError,
  assertChatEnabled,
  getConfig,
  getLocales,
  hasChatApiKey,
  resolveLocale,
} from "./util";

type Ctx = {
  state: { user?: { id: number | string } };
  request: { body?: Record<string, unknown> };
  params: Record<string, string>;
  status: number;
  body: unknown;
  unauthorized: (m: string) => unknown;
  forbidden: (m: string) => unknown;
};

function sendError(strapi: Core.Strapi, ctx: Ctx, error: unknown) {
  let status = 500;
  let message = "Unexpected server error";
  if (error instanceof AppError) {
    status = error.status;
    message = error.message;
  } else if (error instanceof Anthropic.AuthenticationError) {
    status = 503;
    message = `Claude API key is missing or invalid (${getConfig(strapi).apiKeyEnvVar}).`;
  } else if (error instanceof Anthropic.RateLimitError) {
    status = 429;
    message = "Claude API rate limit reached. Try again in a minute.";
  } else if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) {
    status = 402;
    message = "Claude API credit balance is too low (Plans & Billing in the Claude Console).";
  } else if (error instanceof Anthropic.APIError) {
    status = 502;
    message = `Claude API error: ${error.message}`;
  } else if (
    error instanceof Error &&
    /api key|credentials|auth/i.test(error.message)
  ) {
    status = 503;
    message = `Claude credentials are not configured (${getConfig(strapi).apiKeyEnvVar}).`;
  }
  if (status >= 500)
    strapi.log.error(
      `[${PLUGIN_ID}] ${error instanceof Error ? error.stack : String(error)}`,
    );
  ctx.status = status;
  ctx.body = { error: { message, status } };
}

async function assertCanChat(strapi: Core.Strapi, ctx: Ctx): Promise<boolean> {
  const user = ctx.state.user;
  if (!user) {
    ctx.unauthorized("Authentication required");
    return false;
  }
  if (!(await userHasAction(strapi, user, CHAT_ACTION))) {
    ctx.forbidden(`Missing permission: ${CHAT_ACTION}`);
    return false;
  }
  return true;
}

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const svc = (name: string) => strapi.plugin(PLUGIN_ID).service(`chat-${name}`);
  const guard =
    (fn: (ctx: Ctx, userId: string) => Promise<unknown>, { requireEnabled = true } = {}) =>
    async (ctx: Ctx) => {
      if (!(await assertCanChat(strapi, ctx))) return;
      try {
        if (requireEnabled) assertChatEnabled(strapi);
        ctx.body = { data: await fn(ctx, String(ctx.state.user!.id)) };
      } catch (error) {
        sendError(strapi, ctx, error);
      }
    };

  return {
    config: guard(async () => {
      const c = getConfig(strapi);
      return {
        enabled: c.enabled,
        model: c.model,
        allowedContentTypes: c.allowedContentTypes,
        previewUrl: c.previewUrl,
        previewSecret: c.previewSecret,
        previewDefaultLocale: c.previewDefaultLocale,
        locales: await getLocales(strapi),
        hasApiKey: hasChatApiKey(strapi),
        apiKeyEnvVar: c.apiKeyEnvVar,
      };
    }, { requireEnabled: false }),

    chat: guard(async (ctx, userId) => {
      const { message, conversationId, target, media } = ctx.request.body ?? {};
      let cleanMedia: { id: number; note?: string }[] | undefined;
      if (media !== undefined && media !== null) {
        if (!Array.isArray(media)) throw new AppError("media must be an array of { id, note }");
        cleanMedia = media.map((m) => {
          const item = (m ?? {}) as Record<string, unknown>;
          const id = Number(item.id);
          if (!Number.isInteger(id) || id <= 0) throw new AppError("media[].id must be a file id");
          return { id, note: typeof item.note === "string" ? item.note : undefined };
        });
      }
      if (typeof message !== "string")
        throw new AppError("message is required");
      let cleanTarget:
        | {
            uid: string;
            documentId?: string;
            create?: boolean;
            title?: string;
            locale?: string;
          }
        | undefined;
      if (target && typeof target === "object") {
        const t = target as Record<string, unknown>;
        if (
          typeof t.uid !== "string" ||
          !getConfig(strapi).allowedContentTypes.includes(t.uid)
        ) {
          throw new AppError("target.uid is not allowed");
        }
        cleanTarget = {
          uid: t.uid,
          documentId:
            typeof t.documentId === "string" && t.documentId
              ? t.documentId
              : undefined,
          create: t.create === true,
          title:
            typeof t.title === "string" ? t.title.slice(0, 120) : undefined,
          locale: await resolveLocale(strapi, t.locale),
        };
      }
      return svc("agent").chat({
        userId,
        message,
        target: cleanTarget,
        media: cleanMedia,
        conversationId:
          typeof conversationId === "string" ? conversationId : undefined,
      });
    }),

    conversations: guard(async (_ctx, userId) => svc("conversations").list(userId)),

    conversation: guard(async (ctx, userId) =>
      svc("conversations").open(ctx.params.conversationId, userId),
    ),

    removeConversation: guard(async (ctx, userId) => {
      await svc("conversations").remove(ctx.params.conversationId, userId);
      return { ok: true };
    }),

    apply: guard(async (ctx, userId) =>
      svc("proposals").apply(ctx.params.id, userId),
    ),

    discard: guard(async (ctx, userId) =>
      svc("proposals").publicView(
        await svc("proposals").discard(ctx.params.id, userId),
      ),
    ),

    history: guard(async () => svc("proposals").listHistory()),

    targets: guard(async () => svc("proposals").listTargets()),

    rollback: guard(async (ctx, userId) =>
      svc("proposals").rollback(ctx.params.id, userId),
    ),
  };
};
