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

    return {
      uid: params.uid,
      schema,
      data: finalData,
    };
  },

  async create(params: {
    uid: string;
    data: Record<string, unknown>;
    locale?: string;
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

    return strapi.plugin('ai-page-generator').service('create').createDraft({
      uid: params.uid,
      data: finalData,
      locale: params.locale,
    });
  },
});
