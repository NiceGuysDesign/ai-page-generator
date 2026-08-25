import type { Core } from '@strapi/strapi';

import { AppError } from './content-type-schema';

export type CreateResult = {
  uid: string;
  documentId: string;
  id?: number | string;
  slug?: string;
  title?: string;
  locale?: string;
  status: 'draft';
  adminPath: string;
};

function buildAdminPath(
  uid: string,
  kind: string,
  documentId: string,
  locale?: string
): string {
  const collectionType =
    kind === 'singleType' ? 'single-types' : 'collection-types';
  const base = `/content-manager/${collectionType}/${uid}/${documentId}`;
  if (locale) {
    return `${base}?plugins[i18n][locale]=${encodeURIComponent(locale)}`;
  }
  return base;
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async createDraft(params: {
    uid: string;
    data: Record<string, unknown>;
    locale?: string;
  }): Promise<CreateResult> {
    const { uid, data, locale } = params;
    const model = strapi.contentTypes[uid];
    if (!model) {
      throw new AppError(`Unknown content type: ${uid}`, 400);
    }

    const kind = model.kind === 'singleType' ? 'singleType' : 'collectionType';
    const draftAndPublish = Boolean(model.options?.draftAndPublish);

    try {
      if (kind === 'singleType') {
        // Single types: update existing draft if present, otherwise create.
        let existing: Record<string, unknown> | null = null;
        try {
          existing = (await strapi.documents(uid as never).findFirst({
            ...(locale ? { locale } : {}),
            ...(draftAndPublish ? { status: 'draft' } : {}),
          } as never)) as Record<string, unknown> | null;
        } catch {
          existing = null;
        }

        if (existing?.documentId) {
          const updated = (await strapi.documents(uid as never).update({
            documentId: existing.documentId as string,
            data,
            ...(locale ? { locale } : {}),
            ...(draftAndPublish ? { status: 'draft' } : {}),
          } as never)) as Record<string, unknown>;

          return {
            uid,
            documentId: String(updated.documentId || existing.documentId),
            id: updated.id as number | string | undefined,
            slug: typeof updated.slug === 'string' ? updated.slug : undefined,
            title:
              typeof updated.title === 'string'
                ? updated.title
                : typeof updated.name === 'string'
                  ? updated.name
                  : undefined,
            locale: typeof updated.locale === 'string' ? updated.locale : locale,
            status: 'draft',
            adminPath: buildAdminPath(
              uid,
              kind,
              String(updated.documentId || existing.documentId),
              locale
            ),
          };
        }
      }

      const created = (await strapi.documents(uid as never).create({
        data,
        ...(locale ? { locale } : {}),
        ...(draftAndPublish ? { status: 'draft' } : {}),
      } as never)) as Record<string, unknown>;

      const documentId = String(created.documentId || '');
      if (!documentId) {
        throw new AppError('Strapi did not return a documentId', 500);
      }

      return {
        uid,
        documentId,
        id: created.id as number | string | undefined,
        slug: typeof created.slug === 'string' ? created.slug : undefined,
        title:
          typeof created.title === 'string'
            ? created.title
            : typeof created.name === 'string'
              ? created.name
              : undefined,
        locale: typeof created.locale === 'string' ? created.locale : locale,
        status: 'draft',
        adminPath: buildAdminPath(uid, kind, documentId, locale),
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      const normalize = strapi.plugin('ai-page-generator').service('normalize');
      const detailed = normalize.formatError(error);
      if (/unique|already exists|duplicate/i.test(detailed)) {
        throw new AppError(
          'Could not create entry: a unique field (often slug) already exists.',
          409
        );
      }
      strapi.log.error(`[ai-page-generator] create failed: ${detailed}`);
      try {
        const rawDetails = (error as { details?: unknown })?.details;
        if (rawDetails) {
          strapi.log.error(
            `[ai-page-generator] create details: ${JSON.stringify(rawDetails).slice(0, 2000)}`
          );
        }
      } catch {
        // ignore
      }
      throw new AppError(
        detailed.length > 800
          ? 'Failed to create draft entry in Strapi (validation error). Try Regenerate.'
          : detailed,
        400
      );
    }
  },
});
