import type { Core } from '@strapi/strapi';

import { MAX_PROMPT_LENGTH } from '../constants';
import { AppError } from './content-type-schema';
import type { GenerateMode } from './openai';

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  listContentTypes() {
    return strapi.plugin('ai-page-generator').service('content-type-schema').listContentTypes();
  },

  getSchema(uid: string) {
    return strapi.plugin('ai-page-generator').service('content-type-schema').buildAiSchema(uid);
  },

  async generate(params: {
    uid: string;
    prompt: string;
    locale?: string;
    mode?: GenerateMode;
    currentData?: Record<string, unknown>;
    /** Also generate these locales (same entry, texts translated). Localized types only. */
    translateTo?: string[];
    signal?: AbortSignal;
  }) {
    const prompt = typeof params.prompt === 'string' ? params.prompt.trim() : '';
    if (!prompt) {
      throw new AppError('Prompt is required', 400);
    }
    if (prompt.length > MAX_PROMPT_LENGTH) {
      throw new AppError(
        `Prompt is too long (max ${MAX_PROMPT_LENGTH} characters)`,
        400
      );
    }

    const schemaService = strapi.plugin('ai-page-generator').service('content-type-schema');
    const schema = schemaService.buildAiSchema(params.uid);

    const raw = await strapi
      .plugin('ai-page-generator')
      .service('openai')
      .generateStructuredContent({
        schema,
        prompt,
        locale: params.locale,
        mode: params.mode || 'create',
        currentData: params.currentData,
        signal: params.signal,
      });

    const validate = strapi.plugin('ai-page-generator').service('validate');
    const normalize = strapi.plugin('ai-page-generator').service('normalize');
    const cleaned = validate.validatePayload(
      params.uid,
      normalize.normalize(raw as Record<string, unknown>, params.uid)
    );

    const slugService = strapi.plugin('ai-page-generator').service('slug');
    await slugService.uniquifyUidFields(params.uid, cleaned, params.locale);

    // Re-validate after slug mutations
    const finalData = validate.validatePayload(
      params.uid,
      normalize.normalize(cleaned, params.uid)
    );

    // Same page in other languages: translate the generated texts, keep everything else from the main version.
    const translations: Record<string, Record<string, unknown>> = {};
    const untranslated: Record<string, string[]> = {};
    const targets = [...new Set(params.translateTo ?? [])].filter((code) => code && code !== params.locale);
    if (targets.length) {
      if (!schema.localized) throw new AppError('This content type is not localized', 400);
      const translate = strapi.plugin('ai-page-generator').service('translate');
      for (const to of targets) {
        const raw = await strapi
          .plugin('ai-page-generator')
          .service('openai')
          .translateStructuredContent({ schema, data: finalData, from: params.locale, to, signal: params.signal });
        const merged = translate.merge(params.uid, finalData, raw);
        translations[to] = merged.data;
        untranslated[to] = merged.untranslated;
      }
    }

    return {
      uid: params.uid,
      schema,
      data: finalData,
      translations,
      untranslated,
    };
  },

  async create(params: {
    uid: string;
    data: Record<string, unknown>;
    locale?: string;
    /** Other locale versions to create on the same document: { en: {...} } (texts only are used). */
    translations?: Record<string, unknown>;
  }) {
    const validate = strapi.plugin('ai-page-generator').service('validate');
    const normalize = strapi.plugin('ai-page-generator').service('normalize');
    const cleaned = validate.validatePayload(
      params.uid,
      normalize.normalize(params.data, params.uid)
    );

    const slugService = strapi.plugin('ai-page-generator').service('slug');
    await slugService.uniquifyUidFields(params.uid, cleaned, params.locale);

    const finalData = validate.validatePayload(
      params.uid,
      normalize.normalize(cleaned, params.uid)
    );

    const created = await strapi.plugin('ai-page-generator').service('create').createDraft({
      uid: params.uid,
      data: finalData,
      locale: params.locale,
    });

    const codes = Object.keys(params.translations ?? {}).filter((code) => code !== params.locale);
    if (codes.length === 0) return created;
    const extra = await strapi
      .plugin('ai-page-generator')
      .service('translate')
      .writeLocales(params.uid, created.documentId, finalData, Object.fromEntries(codes.map((c) => [c, params.translations![c]])));
    return { ...created, translations: extra.saved };
  },
});
