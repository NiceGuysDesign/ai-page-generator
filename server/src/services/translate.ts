import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from '../constants';
import { AppError } from './content-type-schema';

type Attr = {
  type?: string;
  required?: boolean;
  private?: boolean;
  component?: string;
  components?: string[];
  repeatable?: boolean;
  maxLength?: number;
  pluginOptions?: { i18n?: { localized?: boolean } };
};
type Attributes = Record<string, Attr>;
type Data = Record<string, unknown>;
type Model = {
  kind?: string;
  attributes?: Attributes;
  options?: { draftAndPublish?: boolean };
  pluginOptions?: { i18n?: { localized?: boolean } };
};

const SYSTEM_FIELDS = new Set([
  'id', 'documentId', 'createdAt', 'updatedAt', 'publishedAt', 'createdBy', 'updatedBy',
  'locale', 'localizations', 'strapi_stage', 'strapi_assignee',
]);
const TEXT_TYPES = new Set(['string', 'text', 'richtext', 'email']);
/** Text fields that are not language (links, slug lists, contacts): copied from the source, never translated. */
const TECHNICAL_NAME = /link|url|href|slug|email|phone|order/i;

const isPlainObject = (v: unknown): v is Data => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLocalizedModel = (m: Model) => Boolean(m.pluginOptions?.i18n?.localized);

export type TranslationResult = { data: Data; untranslated: string[] };

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const svc = (name: string) => strapi.plugin(PLUGIN_ID).service(name);
  const componentAttrs = (uid: string): Attributes =>
    ((strapi.components as unknown as Record<string, { attributes?: Attributes }>)[uid]?.attributes ?? {});

  function getLocalizedModel(uid: string): Model {
    const model = svc('content-type-schema').getContentTypeOrThrow(uid) as Model;
    if (!isLocalizedModel(model)) throw new AppError(`${uid} is not localized (enable Internationalization on it)`, 400);
    return model;
  }

  async function assertLocale(code: unknown): Promise<string> {
    if (typeof code !== 'string' || !code) throw new AppError('locale is required', 400);
    const locales = (await strapi.plugin('i18n').service('locales').find()) as Array<{ code: string }>;
    if (!locales.some((l) => l.code === code)) {
      throw new AppError(`Unknown locale "${code}". Available: ${locales.map((l) => l.code).join(', ')}`, 400);
    }
    return code;
  }

  /**
   * The translated version of `source`: only text values are taken from `translated`. Structure (dynamic zone
   * blocks, their order and types, repeatable items), enums, numbers, booleans, uids, media, links and fields
   * shared by all languages always come from the source, so a translation cannot break the entry.
   */
  function merge(attributes: Attributes, source: Data, translated: unknown, path: string, untranslated: string[], model?: Model): Data {
    const t = isPlainObject(translated) ? translated : {};
    const out: Data = {};
    if (typeof source.__component === 'string') out.__component = source.__component;
    for (const [name, attr] of Object.entries(attributes)) {
      if (SYSTEM_FIELDS.has(name) || attr.type === 'relation') continue;
      if (!(name in source)) continue;
      const fieldPath = path ? `${path}.${name}` : name;
      const src = source[name];
      const tv = t[name];
      const shared = model && attr.pluginOptions?.i18n?.localized === false;

      if (shared || TECHNICAL_NAME.test(name)) {
        out[name] = src ?? null;
      } else if (TEXT_TYPES.has(attr.type ?? '')) {
        if (typeof tv === 'string' && tv.trim()) {
          out[name] = attr.maxLength && tv.length > attr.maxLength ? tv.slice(0, attr.maxLength) : tv;
        } else {
          out[name] = src ?? null;
          if (typeof src === 'string' && src.trim()) untranslated.push(fieldPath);
        }
      } else if (attr.type === 'blocks') {
        // Strapi Blocks rich text: take the translated node tree (normalized), or keep the source.
        if (Array.isArray(tv) && tv.length) out[name] = svc('normalize').normalizeBlocks(tv);
        else {
          out[name] = src ?? null;
          if (Array.isArray(src) && src.length) untranslated.push(fieldPath);
        }
      } else if (attr.type === 'dynamiczone' || (attr.type === 'component' && attr.repeatable)) {
        const list = Array.isArray(src) ? (src as Data[]) : [];
        const tl = Array.isArray(tv) ? tv : [];
        if (tl.length !== list.length && list.length) untranslated.push(`${fieldPath} (item count differs, texts kept where missing)`);
        out[name] = list.map((item, i) => {
          const comp = attr.type === 'dynamiczone' ? String(item.__component) : String(attr.component);
          const ti = tl[i];
          // A translated block of another type is ignored: the source block stays (untranslated).
          const sameType = attr.type !== 'dynamiczone' || !isPlainObject(ti) || ti.__component === undefined || ti.__component === comp;
          return merge(componentAttrs(comp), item, sameType ? ti : undefined, `${fieldPath}.${i}`, untranslated);
        });
      } else if (attr.type === 'component' && attr.component) {
        out[name] = isPlainObject(src) ? merge(componentAttrs(attr.component), src, tv, fieldPath, untranslated) : null;
      } else {
        out[name] = src === undefined ? null : src; // enum, number, boolean, uid, media, json
      }
    }
    return out;
  }

  // ---------- reading an existing entry ----------

  function buildPopulate(attributes: Attributes, depth = 0): Record<string, unknown> | '*' {
    if (depth > 5) return '*';
    const populate: Record<string, unknown> = {};
    for (const [name, attr] of Object.entries(attributes)) {
      if (attr.type === 'component' && attr.component) {
        const nested = buildPopulate(componentAttrs(attr.component), depth + 1);
        populate[name] = nested === '*' ? { populate: '*' } : { populate: nested };
      } else if (attr.type === 'dynamiczone' && attr.components) {
        populate[name] = {
          on: Object.fromEntries(
            attr.components.map((c) => {
              const nested = buildPopulate(componentAttrs(c), depth + 1);
              return [c, nested === '*' ? { populate: '*' } : { populate: nested }];
            })
          ),
        };
      } else if (attr.type === 'media') {
        populate[name] = true;
      }
    }
    return Object.keys(populate).length ? populate : '*';
  }

  /** Entry → writable data: no system fields, media as ids, relations left out (they are kept per locale by Strapi). */
  function toWritable(value: unknown, attributes: Attributes): Data {
    if (!isPlainObject(value)) return {};
    const out: Data = {};
    for (const [name, attr] of Object.entries(attributes)) {
      if (SYSTEM_FIELDS.has(name) || attr.type === 'relation' || !(name in value)) continue;
      const v = value[name];
      if (attr.type === 'component' && attr.component) {
        const attrs = componentAttrs(attr.component);
        out[name] = attr.repeatable
          ? (Array.isArray(v) ? v : []).map((item) => toWritable(item, attrs))
          : v == null ? null : toWritable(v, attrs);
      } else if (attr.type === 'dynamiczone') {
        out[name] = (Array.isArray(v) ? v : []).map((item) => {
          const comp = isPlainObject(item) ? String(item.__component) : '';
          return { __component: comp, ...toWritable(item, componentAttrs(comp)) };
        });
      } else if (attr.type === 'media') {
        out[name] = Array.isArray(v) ? v.map((m) => (isPlainObject(m) ? m.id : m)) : isPlainObject(v) ? v.id : (v ?? null);
      } else {
        out[name] = v;
      }
    }
    return out;
  }

  async function findDraft(uid: string, model: Model, documentId: string | undefined, locale: string) {
    const docs = strapi.documents(uid as never);
    const status = model.options?.draftAndPublish ? { status: 'draft' } : {};
    const populate = buildPopulate(model.attributes ?? {});
    const entry =
      model.kind === 'singleType'
        ? await docs.findFirst({ locale, populate, ...status } as never)
        : documentId
          ? await docs.findOne({ documentId, locale, populate, ...status } as never)
          : null;
    return entry as Data | null;
  }

  return {
    merge: (uid: string, source: Data, translated: unknown): TranslationResult => {
      const model = getLocalizedModel(uid);
      const untranslated: string[] = [];
      const data = merge(model.attributes ?? {}, source, translated, '', untranslated, model);
      return { data, untranslated };
    },

    /** Entries of a localized type with the locales each one exists in (for the "translate existing" picker). */
    async listEntries(uid: string) {
      const model = getLocalizedModel(uid);
      const locales = (await strapi.plugin('i18n').service('locales').find()) as Array<{ code: string; isDefault?: boolean }>;
      const docs = strapi.documents(uid as never);
      const status = model.options?.draftAndPublish ? { status: 'draft' } : {};
      const byId = new Map<string, { documentId: string; title: string; locales: string[] }>();
      for (const { code } of locales) {
        const rows = (model.kind === 'singleType'
          ? [await docs.findFirst({ locale: code, ...status } as never)].filter(Boolean)
          : await docs.findMany({ locale: code, limit: 200, ...status } as never)) as Data[];
        for (const row of rows) {
          const id = String(row.documentId);
          const title = String(row.title ?? row.name ?? row.heading ?? row.slug ?? id);
          const entry = byId.get(id) ?? { documentId: id, title, locales: [] };
          entry.locales.push(code);
          byId.set(id, entry);
        }
      }
      return [...byId.values()].sort((a, b) => a.title.localeCompare(b.title));
    },

    /** Translate an existing entry into one or more locales. Writes nothing. */
    async translateEntry(params: { uid: string; documentId?: string; from: string; to: string[]; signal?: AbortSignal }) {
      const model = getLocalizedModel(params.uid);
      const from = await assertLocale(params.from);
      const targets = [...new Set(params.to)];
      if (targets.length === 0) throw new AppError('Choose at least one target locale', 400);
      for (const code of targets) {
        await assertLocale(code);
        if (code === from) throw new AppError('Target locale must differ from the source locale', 400);
      }
      const entry = await findDraft(params.uid, model, params.documentId, from);
      if (!entry) throw new AppError(`Entry not found in locale "${from}"`, 404);
      const source = toWritable(entry, model.attributes ?? {});
      const schema = svc('content-type-schema').buildAiSchema(params.uid);

      const translations: Record<string, Data> = {};
      const untranslated: Record<string, string[]> = {};
      const existing: Record<string, boolean> = {};
      for (const to of targets) {
        const raw = await svc('openai').translateStructuredContent({ schema, data: source, from, to, signal: params.signal });
        const result = merge(model.attributes ?? {}, source, raw, '', (untranslated[to] = []), model);
        translations[to] = result;
        existing[to] = Boolean(await findDraft(params.uid, model, String(entry.documentId), to));
      }
      return { documentId: String(entry.documentId), from, source, translations, untranslated, existing };
    },

    /**
     * Save translations as drafts. The source is read again and only texts are taken from the client payload,
     * so non-text values always match the source entry.
     */
    async saveTranslations(params: { uid: string; documentId?: string; from: string; translations: Record<string, unknown> }) {
      const model = getLocalizedModel(params.uid);
      const from = await assertLocale(params.from);
      const entry = await findDraft(params.uid, model, params.documentId, from);
      if (!entry) throw new AppError(`Entry not found in locale "${from}"`, 404);
      const documentId = String(entry.documentId);
      const source = toWritable(entry, model.attributes ?? {});
      return this.writeLocales(params.uid, documentId, source, params.translations);
    },

    /** Writes each locale version (draft) of one document. `source` is the main-locale data. */
    async writeLocales(uid: string, documentId: string, source: Data, translations: Record<string, unknown>) {
      const model = getLocalizedModel(uid);
      const docs = strapi.documents(uid as never);
      const status = model.options?.draftAndPublish ? { status: 'draft' } : {};
      const kind = model.kind === 'singleType' ? 'single-types' : 'collection-types';
      const saved: Array<{ locale: string; adminPath: string }> = [];
      for (const [code, translated] of Object.entries(translations ?? {})) {
        const locale = await assertLocale(code);
        const data = merge(model.attributes ?? {}, source, translated, '', [], model);
        // Strapi does not copy a shared uid (slug) into a new locale version: merge() keeps it from the source.
        await docs.update({ documentId, locale, data, ...status } as never);
        saved.push({
          locale,
          adminPath: `/content-manager/${kind}/${uid}${kind === 'collection-types' ? `/${documentId}` : ''}?plugins[i18n][locale]=${encodeURIComponent(locale)}`,
        });
      }
      return { documentId, saved };
    },
  };
};
