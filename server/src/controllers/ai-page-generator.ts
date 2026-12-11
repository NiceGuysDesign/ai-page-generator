import type { Core } from '@strapi/strapi';

import { MAX_PROMPT_LENGTH } from '../constants';
import { AppError } from '../services/content-type-schema';
import { assertCanCreate, assertCanGenerate } from '../services/permissions';

type KoaContext = {
  state: { user?: { id: number | string } };
  request: { body?: Record<string, unknown> };
  params: Record<string, string>;
  req?: { on?: (event: string, cb: () => void) => void; off?: (event: string, cb: () => void) => void };
  status: number;
  body: unknown;
  unauthorized: (message: string) => unknown;
  forbidden: (message: string) => unknown;
};

function sendError(strapi: Core.Strapi, ctx: KoaContext, error: unknown) {
  const maybe = error as { name?: string; status?: number; message?: string };
  const isAppError =
    error instanceof AppError ||
    maybe?.name === 'AppError' ||
    typeof maybe?.status === 'number';

  if (isAppError) {
    const status =
      error instanceof AppError
        ? error.status
        : typeof maybe.status === 'number'
          ? maybe.status
          : 400;
    ctx.status = status;
    ctx.body = {
      success: false,
      error: {
        message: maybe.message || 'Request failed',
        status,
      },
    };
    return;
  }

  const message = error instanceof Error ? error.message : 'Unexpected error';
  strapi.log.error(`[ai-page-generator] ${message}`);
  ctx.status = 500;
  ctx.body = {
    success: false,
    error: {
      message: 'Unexpected server error',
      status: 500,
    },
  };
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async listContentTypes(ctx: KoaContext) {
    const ok = await assertCanGenerate(strapi, ctx.state.user, ctx);
    if (!ok) return;

    try {
      const data = strapi
        .plugin('ai-page-generator')
        .service('ai-page-generator')
        .listContentTypes();
      ctx.body = { success: true, data };
    } catch (error) {
      sendError(strapi, ctx, error);
    }
  },

  async getSchema(ctx: KoaContext) {
    const ok = await assertCanGenerate(strapi, ctx.state.user, ctx);
    if (!ok) return;

    try {
      const uid = ctx.params.uid;
      if (!uid) {
        throw new AppError('uid is required', 400);
      }
      const data = strapi
        .plugin('ai-page-generator')
        .service('ai-page-generator')
        .getSchema(decodeURIComponent(uid));
      ctx.body = { success: true, data };
    } catch (error) {
      sendError(strapi, ctx, error);
    }
  },

  async generate(ctx: KoaContext) {
    const ok = await assertCanGenerate(strapi, ctx.state.user, ctx);
    if (!ok) return;

    const ac = new AbortController();
    const onClose = () => ac.abort();
    ctx.req?.on?.('close', onClose);

    try {
      const body = ctx.request.body ?? {};
      const uid = body.uid;
      const prompt = body.prompt;
      const locale = body.locale;
      const mode = body.mode;
      const currentData = body.currentData;
      const translateTo = Array.isArray(body.translateTo)
        ? body.translateTo.filter((code): code is string => typeof code === 'string')
        : undefined;

      if (!uid || typeof uid !== 'string') {
        throw new AppError('uid is required', 400);
      }
      if (!prompt || typeof prompt !== 'string') {
        throw new AppError('prompt is required', 400);
      }
      if (prompt.length > MAX_PROMPT_LENGTH) {
        throw new AppError(
          `Prompt is too long (max ${MAX_PROMPT_LENGTH} characters)`,
          400
        );
      }
      if (mode !== undefined && mode !== 'create' && mode !== 'edit') {
        throw new AppError('mode must be "create" or "edit"', 400);
      }
      if (
        mode === 'edit' &&
        currentData !== undefined &&
        (typeof currentData !== 'object' || currentData === null || Array.isArray(currentData))
      ) {
        throw new AppError('currentData must be an object when mode is edit', 400);
      }

      const result = await strapi
        .plugin('ai-page-generator')
        .service('ai-page-generator')
        .generate({
          uid,
          prompt,
          locale: typeof locale === 'string' ? locale : undefined,
          mode: mode === 'edit' ? 'edit' : 'create',
          currentData:
            currentData && typeof currentData === 'object' && !Array.isArray(currentData)
              ? (currentData as Record<string, unknown>)
              : undefined,
          translateTo,
          signal: ac.signal,
        });

      ctx.body = { success: true, data: result };
    } catch (error) {
      sendError(strapi, ctx, error);
    } finally {
      ctx.req?.off?.('close', onClose);
    }
  },

  async create(ctx: KoaContext) {
    const ok = await assertCanCreate(strapi, ctx.state.user, ctx);
    if (!ok) return;

    try {
      const body = ctx.request.body ?? {};
      const uid = body.uid;
      const data = body.data;
      const locale = body.locale;
      const translations = body.translations;

      if (!uid || typeof uid !== 'string') {
        throw new AppError('uid is required', 400);
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new AppError('data object is required', 400);
      }
      if (translations !== undefined && (typeof translations !== 'object' || translations === null || Array.isArray(translations))) {
        throw new AppError('translations must be an object keyed by locale', 400);
      }

      const result = await strapi
        .plugin('ai-page-generator')
        .service('ai-page-generator')
        .create({
          uid,
          data: data as Record<string, unknown>,
          locale: typeof locale === 'string' ? locale : undefined,
          translations: translations as Record<string, unknown> | undefined,
        });

      ctx.body = { success: true, data: result };
    } catch (error) {
      sendError(strapi, ctx, error);
    }
  },

  async listEntries(ctx: KoaContext) {
    const ok = await assertCanGenerate(strapi, ctx.state.user, ctx);
    if (!ok) return;
    try {
      const uid = decodeURIComponent(ctx.params.uid || '');
      if (!uid) throw new AppError('uid is required', 400);
      const data = await strapi.plugin('ai-page-generator').service('translate').listEntries(uid);
      ctx.body = { success: true, data };
    } catch (error) {
      sendError(strapi, ctx, error);
    }
  },

  /** Translate an existing entry into other locales. Writes nothing (preview). */
  async translate(ctx: KoaContext) {
    const ok = await assertCanGenerate(strapi, ctx.state.user, ctx);
    if (!ok) return;
    const ac = new AbortController();
    const onClose = () => ac.abort();
    ctx.req?.on?.('close', onClose);
    try {
      const body = ctx.request.body ?? {};
      if (typeof body.uid !== 'string' || !body.uid) throw new AppError('uid is required', 400);
      if (!Array.isArray(body.to)) throw new AppError('to must be an array of locale codes', 400);
      const data = await strapi.plugin('ai-page-generator').service('translate').translateEntry({
        uid: body.uid,
        documentId: typeof body.documentId === 'string' ? body.documentId : undefined,
        from: String(body.from ?? ''),
        to: body.to.filter((code): code is string => typeof code === 'string'),
        signal: ac.signal,
      });
      ctx.body = { success: true, data };
    } catch (error) {
      sendError(strapi, ctx, error);
    } finally {
      ctx.req?.off?.('close', onClose);
    }
  },

  /** Save reviewed translations as drafts (texts only; everything else is taken from the source entry). */
  async saveTranslations(ctx: KoaContext) {
    const ok = await assertCanCreate(strapi, ctx.state.user, ctx);
    if (!ok) return;
    try {
      const body = ctx.request.body ?? {};
      if (typeof body.uid !== 'string' || !body.uid) throw new AppError('uid is required', 400);
      const translations = body.translations;
      if (!translations || typeof translations !== 'object' || Array.isArray(translations)) {
        throw new AppError('translations must be an object keyed by locale', 400);
      }
      const data = await strapi.plugin('ai-page-generator').service('translate').saveTranslations({
        uid: body.uid,
        documentId: typeof body.documentId === 'string' ? body.documentId : undefined,
        from: String(body.from ?? ''),
        translations: translations as Record<string, unknown>,
      });
      ctx.body = { success: true, data };
    } catch (error) {
      sendError(strapi, ctx, error);
    }
  },
});
