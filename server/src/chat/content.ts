import type { Core } from '@strapi/strapi';

import { AppError, getConfig, isPlainObject, resolveLocale } from './util';

type Attr = {
  type?: string;
  required?: boolean;
  private?: boolean;
  enum?: string[];
  default?: unknown;
  component?: string;
  components?: string[];
  repeatable?: boolean;
  targetField?: string;
  maxLength?: number;
  min?: number;
  max?: number;
  pluginOptions?: { i18n?: { localized?: boolean } };
};
type Attributes = Record<string, Attr>;
type Data = Record<string, unknown>;

/** Field types the agent may write. Media, relations, rich-text blocks and JSON stay read-only for it. */
const WRITABLE_TYPES = new Set([
  'string',
  'text',
  'richtext',
  'email',
  'uid',
  'integer',
  'biginteger',
  'float',
  'decimal',
  'boolean',
  'enumeration',
]);
const SYSTEM_FIELDS = new Set([
  'id',
  'documentId',
  'createdAt',
  'updatedAt',
  'publishedAt',
  'createdBy',
  'updatedBy',
  'locale',
  'localizations',
]);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type Operation =
  | { op: 'set'; path: string; value: unknown }
  | { op: 'add_item'; path: string; index?: number; item: Data }
  | { op: 'remove_item'; path: string }
  | { op: 'move_item'; path: string; to: number };

export type DiffRow = {
  op: 'set' | 'add' | 'remove' | 'move' | 'create' | 'translate';
  path: string;
  before: unknown;
  after: unknown;
};

type Model = {
  uid: string;
  kind: string;
  info?: { displayName?: string; description?: string };
  attributes: Attributes;
  options?: { draftAndPublish?: boolean };
  pluginOptions?: { i18n?: { localized?: boolean } };
};

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const components = () => strapi.components as unknown as Record<string, { attributes?: Attributes; info?: { displayName?: string; description?: string } }>;
  const componentAttrs = (uid: string): Attributes => components()[uid]?.attributes ?? {};
  const componentName = (uid: string) => components()[uid]?.info?.displayName ?? uid;

  /** Throws unless the uid is listed in allowedContentTypes (hard server-side limit). */
  function getModel(uid: string): Model {
    const allowed = getConfig(strapi).allowedContentTypes;
    if (!allowed.includes(uid)) {
      throw new AppError(`Content type "${uid}" is not available to the AI chat. Allowed: ${allowed.join(', ') || 'none'}`);
    }
    const model = (strapi.contentTypes as unknown as Record<string, Model>)[uid];
    if (!model) throw new AppError(`Unknown content type "${uid}"`);
    return model;
  }

  const isLocalized = (model: Model) => Boolean(model.pluginOptions?.i18n?.localized);
  /** In a localized type, a field is per-language unless it says localized: false (then it is shared by all languages). */
  const isShared = (model: Model, attr: Attr) => isLocalized(model) && attr.pluginOptions?.i18n?.localized === false;
  const TEXT_TYPES = new Set(['string', 'text', 'richtext', 'email']);

  // ---------- schema description for the model ----------

  function describeAttributes(attributes: Attributes, depth = 0): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [name, attr] of Object.entries(attributes)) {
      if (SYSTEM_FIELDS.has(name) || attr.private || !attr.type) continue;
      const field: Record<string, unknown> = { type: attr.type };
      if (attr.required) field.required = true;
      if (attr.enum) field.enum = attr.enum;
      if (attr.default !== undefined) field.default = attr.default;
      if (attr.maxLength) field.maxLength = attr.maxLength;
      if (attr.min !== undefined) field.min = attr.min;
      if (attr.max !== undefined) field.max = attr.max;
      if (attr.type === 'uid') field.format = 'lowercase latin slug, e.g. "teeth-whitening"';
      if (attr.pluginOptions?.i18n?.localized === false) field.sharedAcrossLanguages = true;
      if (attr.type === 'component' && attr.component && depth < 5) {
        field.repeatable = Boolean(attr.repeatable);
        field.fields = describeAttributes(componentAttrs(attr.component), depth + 1);
      } else if (attr.type === 'dynamiczone' && attr.components && depth < 5) {
        field.description = 'Ordered list of blocks. Each block is an object with "__component" plus that block’s fields.';
        field.blocks = Object.fromEntries(
          attr.components.map((c) => [
            c,
            {
              name: componentName(c),
              purpose: components()[c]?.info?.description ?? '',
              fields: describeAttributes(componentAttrs(c), depth + 1),
            },
          ])
        );
      } else if (!WRITABLE_TYPES.has(attr.type)) {
        field.writable = false;
      }
      out[name] = field;
    }
    return out;
  }

  // ---------- reading ----------

  function buildPopulate(attributes: Attributes, depth = 0): Record<string, unknown> | true {
    const populate: Record<string, unknown> = {};
    if (depth > 5) return true;
    for (const [name, attr] of Object.entries(attributes)) {
      if (attr.type === 'component' && attr.component) {
        const nested = buildPopulate(componentAttrs(attr.component), depth + 1);
        populate[name] = nested === true ? true : { populate: nested };
      } else if (attr.type === 'dynamiczone' && attr.components) {
        populate[name] = {
          on: Object.fromEntries(
            attr.components.map((c) => {
              const nested = buildPopulate(componentAttrs(c), depth + 1);
              return [c, nested === true ? { populate: '*' } : { populate: nested }];
            })
          ),
        };
      } else if (attr.type === 'media') {
        populate[name] = true;
      }
    }
    return Object.keys(populate).length ? populate : true;
  }

  /** Strip system fields and turn populated media into ids, so the result can be written back. */
  function toWritable(value: unknown, attributes: Attributes): Data {
    if (!isPlainObject(value)) return {};
    const out: Data = {};
    for (const [name, attr] of Object.entries(attributes)) {
      if (SYSTEM_FIELDS.has(name) || !(name in value)) continue;
      const v = value[name];
      if (attr.type === 'component' && attr.component) {
        const attrs = componentAttrs(attr.component);
        out[name] = attr.repeatable
          ? (Array.isArray(v) ? v : []).map((item) => toWritable(item, attrs))
          : v == null
            ? null
            : toWritable(v, attrs);
      } else if (attr.type === 'dynamiczone') {
        out[name] = (Array.isArray(v) ? v : []).map((item) => {
          const comp = isPlainObject(item) ? String(item.__component) : '';
          return { __component: comp, ...toWritable(item, componentAttrs(comp)) };
        });
      } else if (attr.type === 'media') {
        out[name] = Array.isArray(v)
          ? v.map((m) => (isPlainObject(m) ? m.id : m))
          : isPlainObject(v)
            ? v.id
            : (v ?? null);
      } else if (attr.type === 'relation') {
        continue; // relations are left untouched (not part of the update payload)
      } else {
        out[name] = v;
      }
    }
    return out;
  }

  /** The draft of one entry in one language, or null when it has no version in that language yet. */
  async function findDraft(uid: string, documentId: string | undefined, localeArg?: string) {
    const model = getModel(uid);
    const locale = isLocalized(model) ? await resolveLocale(strapi, localeArg) : undefined;
    const populate = buildPopulate(model.attributes) as never;
    const docs = strapi.documents(uid as never);
    let entry: unknown;
    if (model.kind === 'singleType') {
      entry = await docs.findFirst({ status: 'draft', locale, populate } as never);
    } else {
      if (!documentId) throw new AppError(`documentId is required for collection type ${uid}`);
      entry = await docs.findOne({ documentId, status: 'draft', locale, populate } as never);
    }
    if (!entry) return { locale, entry: null };
    return {
      locale,
      entry: {
        documentId: String((entry as { documentId: string }).documentId),
        locale,
        data: toWritable(entry, model.attributes),
      },
    };
  }

  async function loadDraft(uid: string, documentId?: string, localeArg?: string) {
    const { locale, entry } = await findDraft(uid, documentId, localeArg);
    if (!entry) {
      throw new AppError(
        `Entry not found (${uid}${documentId ? ` / ${documentId}` : ''}${locale ? `, language "${locale}"` : ''}). ` +
          (locale ? 'It may not be translated into this language yet: use propose_translation.' : ''),
        404
      );
    }
    return entry;
  }

  /** For a single type, the documentId shared by all its languages (if any language exists). */
  async function singleTypeDocumentId(uid: string): Promise<string | undefined> {
    const any = (await strapi.documents(uid as never).findFirst({ status: 'draft', locale: '*' } as never)) as {
      documentId?: string;
    } | null;
    return any?.documentId;
  }

  // ---------- validation ----------

  function coerce(path: string, attr: Attr, value: unknown): unknown {
    if (value === null || value === undefined) {
      if (attr.required) throw new AppError(`"${path}" is required and cannot be emptied`);
      return null;
    }
    switch (attr.type) {
      case 'boolean':
        if (typeof value !== 'boolean') throw new AppError(`"${path}" must be true/false`);
        return value;
      case 'integer':
      case 'biginteger':
      case 'float':
      case 'decimal': {
        const n = typeof value === 'number' ? value : Number(value);
        if (!Number.isFinite(n)) throw new AppError(`"${path}" must be a number`);
        if (attr.type === 'integer' && !Number.isInteger(n)) throw new AppError(`"${path}" must be an integer`);
        if (attr.min !== undefined && n < attr.min) throw new AppError(`"${path}" must be ≥ ${attr.min}`);
        if (attr.max !== undefined && n > attr.max) throw new AppError(`"${path}" must be ≤ ${attr.max}`);
        return n;
      }
      case 'enumeration':
        if (!attr.enum?.includes(String(value))) {
          throw new AppError(`"${path}" must be one of: ${attr.enum?.join(', ')}`);
        }
        return String(value);
      case 'uid':
        if (typeof value !== 'string' || !SLUG_RE.test(value)) {
          throw new AppError(`"${path}" must be a lowercase latin slug like "teeth-whitening"`);
        }
        return value;
      default: {
        if (typeof value !== 'string') throw new AppError(`"${path}" must be a string`);
        if (attr.required && value.trim() === '') throw new AppError(`"${path}" is required and cannot be empty`);
        if (attr.maxLength && value.length > attr.maxLength) {
          throw new AppError(`"${path}" is too long: ${value.length} > ${attr.maxLength} characters`);
        }
        return value;
      }
    }
  }

  /** Validate a whole new object (block, list item or entry) against its attributes. Returns a clean copy. */
  function validateObject(attributes: Attributes, value: unknown, path: string): Data {
    if (!isPlainObject(value)) throw new AppError(`"${path}" must be an object`);
    const out: Data = {};
    for (const key of Object.keys(value)) {
      if (key === '__component') continue;
      if (!attributes[key] || SYSTEM_FIELDS.has(key)) throw new AppError(`Unknown field "${key}" in "${path}"`);
    }
    for (const [name, attr] of Object.entries(attributes)) {
      if (SYSTEM_FIELDS.has(name)) continue;
      const fieldPath = path ? `${path}.${name}` : name;
      const v = value[name];
      if (v === undefined) {
        if (attr.required && WRITABLE_TYPES.has(attr.type ?? '')) throw new AppError(`"${fieldPath}" is required`);
        continue;
      }
      if (WRITABLE_TYPES.has(attr.type ?? '')) {
        out[name] = coerce(fieldPath, attr, v);
      } else if (attr.type === 'component' && attr.component) {
        const attrs = componentAttrs(attr.component);
        if (attr.repeatable) {
          if (!Array.isArray(v)) throw new AppError(`"${fieldPath}" must be an array`);
          out[name] = v.map((item, i) => validateObject(attrs, item, `${fieldPath}.${i}`));
        } else {
          out[name] = v === null ? null : validateObject(attrs, v, fieldPath);
        }
      } else if (attr.type === 'dynamiczone') {
        if (!Array.isArray(v)) throw new AppError(`"${fieldPath}" must be an array of blocks`);
        out[name] = v.map((block, i) => validateBlock(attr, block, `${fieldPath}.${i}`));
      } else {
        throw new AppError(`"${fieldPath}" (${attr.type}) cannot be set by the AI chat yet — leave it out`);
      }
    }
    return out;
  }

  function validateBlock(zoneAttr: Attr, block: unknown, path: string): Data {
    const comp = isPlainObject(block) ? block.__component : undefined;
    if (typeof comp !== 'string' || !zoneAttr.components?.includes(comp)) {
      throw new AppError(`"${path}" needs "__component", one of: ${zoneAttr.components?.join(', ')}`);
    }
    return { __component: comp, ...validateObject(componentAttrs(comp), block, path) };
  }

  // ---------- path navigation ----------

  type Target =
    | { kind: 'field'; parent: Data; key: string; attr: Attr }
    | { kind: 'item'; list: unknown[]; index: number; listAttr: Attr };

  /** Resolve "hero.heading", "blocks", "blocks.2", "blocks.2.items.0.title" against schema + data. */
  function navigate(attributes: Attributes, data: Data, path: string): Target {
    const segments = path.split('.').filter(Boolean);
    if (segments.length === 0) throw new AppError('Empty path');
    let attrs = attributes;
    let container: Data = data;
    for (let i = 0; i < segments.length; i += 1) {
      const name = segments[i];
      const attr = attrs[name];
      if (!attr || SYSTEM_FIELDS.has(name)) throw new AppError(`Unknown field "${name}" in path "${path}"`);
      if (i === segments.length - 1) return { kind: 'field', parent: container, key: name, attr };

      const isList = attr.type === 'dynamiczone' || (attr.type === 'component' && attr.repeatable);
      if (attr.type === 'component' && !attr.repeatable && attr.component) {
        if (!isPlainObject(container[name])) container[name] = {};
        container = container[name] as Data;
        attrs = componentAttrs(attr.component);
        continue;
      }
      if (!isList) throw new AppError(`"${name}" in "${path}" is not a component, list or dynamic zone`);

      const list = Array.isArray(container[name]) ? (container[name] as unknown[]) : [];
      container[name] = list;
      const index = Number(segments[i + 1]);
      if (!Number.isInteger(index) || index < 0 || index >= list.length || !isPlainObject(list[index])) {
        throw new AppError(`"${path}": item ${segments[i + 1]} does not exist (the list has ${list.length} items)`);
      }
      i += 1;
      if (i === segments.length - 1) return { kind: 'item', list, index, listAttr: attr };
      container = list[index] as Data;
      attrs =
        attr.type === 'dynamiczone'
          ? componentAttrs(String(container.__component))
          : componentAttrs(attr.component as string);
    }
    throw new AppError(`Invalid path "${path}"`);
  }

  /** Short human label for a block / list item, shown in the diff. */
  function label(item: unknown): string {
    if (!isPlainObject(item)) return String(item);
    const name = typeof item.__component === 'string' ? componentName(item.__component) : '';
    const title = ['heading', 'title', 'name', 'question', 'value', 'author'].map((k) => item[k]).find((v) => typeof v === 'string');
    const lists = Object.values(item).filter(Array.isArray) as unknown[][];
    const count = lists.length ? ` (${lists.reduce((s, l) => s + l.length, 0)} пункт.)` : '';
    return [name, title ? `«${title}»` : ''].filter(Boolean).join(': ') + count || JSON.stringify(item).slice(0, 80);
  }

  /** Count list items (repeatables + blocks) recursively, to prove no content is lost silently. */
  function countItems(value: unknown): number {
    if (Array.isArray(value)) return value.length + value.reduce<number>((s, v) => s + countItems(v), 0);
    if (isPlainObject(value)) return Object.values(value).reduce<number>((s, v) => s + countItems(v), 0);
    return 0;
  }

  async function assertSlugFree(uid: string, attributes: Attributes, data: Data, exceptDocumentId?: string, locale?: string) {
    for (const [name, attr] of Object.entries(attributes)) {
      if (attr.type !== 'uid' || typeof data[name] !== 'string') continue;
      const clash = await strapi.documents(uid as never).findFirst({
        status: 'draft',
        locale,
        filters: { [name]: data[name] } as never,
      } as never);
      if (clash && (clash as { documentId: string }).documentId !== exceptDocumentId) {
        throw new AppError(`"${name}" = "${data[name]}" is already used by another entry; pick another`);
      }
    }
  }

  // ---------- translation ----------

  /** Text fields that are not language: links, slug lists, contacts. Copied from the source, never translated. */
  const TECHNICAL_NAME = /link|url|href|order|slug|email|phone/i;
  const looksTechnical = (name: string, v: string) => TECHNICAL_NAME.test(name) || /^(#|\/|https?:|mailto:|tel:)/.test(v.trim());

  /**
   * Build the version of an entry in another language: the model sends the same shape with translated texts.
   * Only text fields are taken from it. Structure (blocks, their order and types, list items), enums, numbers,
   * booleans, slugs, links, media and shared fields always come from the source, so a translation cannot break the page.
   */
  function mergeTranslation(
    attributes: Attributes,
    source: Data,
    translated: unknown,
    path: string,
    rows: DiffRow[],
    untranslated: string[],
    model?: Model
  ): Data {
    const t = translated === undefined || translated === null ? {} : translated;
    if (!isPlainObject(t)) throw new AppError(`"${path || 'data'}" must be an object`);
    for (const key of Object.keys(t)) {
      if (key === '__component') continue;
      if (!attributes[key] || SYSTEM_FIELDS.has(key)) throw new AppError(`Unknown field "${key}" in "${path || 'data'}"`);
    }
    const out: Data = {};
    if (typeof source.__component === 'string') out.__component = source.__component;
    for (const [name, attr] of Object.entries(attributes)) {
      if (SYSTEM_FIELDS.has(name) || attr.type === 'relation') continue;
      if (!(name in source) && !(name in t)) continue;
      const fieldPath = path ? `${path}.${name}` : name;
      const src = source[name];
      const tv = t[name];
      if ((model && isShared(model, attr)) || TECHNICAL_NAME.test(name)) {
        // Same in every language (slug, icon, …) or not language at all (links, "order"): always the source value.
        out[name] = src ?? null;
        continue;
      }
      if (TEXT_TYPES.has(attr.type ?? '')) {
        if (tv === undefined || tv === null) {
          out[name] = src ?? null;
          if (typeof src === 'string' && src.trim() && !looksTechnical(name, src)) untranslated.push(fieldPath);
          continue;
        }
        const v = coerce(fieldPath, attr, tv);
        out[name] = v;
        if (v !== src) rows.push({ op: 'translate', path: fieldPath, before: src ?? null, after: v });
        continue;
      }
      const isZone = attr.type === 'dynamiczone';
      if (isZone || (attr.type === 'component' && attr.repeatable)) {
        const list = Array.isArray(src) ? (src as Data[]) : [];
        if (tv === undefined) {
          out[name] = structuredClone(list);
          if (countItems(list) > 0) untranslated.push(`${fieldPath} (whole list)`);
          continue;
        }
        if (!Array.isArray(tv) || tv.length !== list.length) {
          throw new AppError(`"${fieldPath}" must have the same ${list.length} items as the original, in the same order (translate texts only)`);
        }
        out[name] = list.map((item, i) => {
          const comp = isZone ? String(item.__component) : String(attr.component);
          const ti = tv[i];
          if (isZone && isPlainObject(ti) && ti.__component !== undefined && ti.__component !== comp) {
            throw new AppError(`"${fieldPath}.${i}" must stay "${comp}" (the translation keeps the same blocks)`);
          }
          return mergeTranslation(componentAttrs(comp), item, ti, `${fieldPath}.${i}`, rows, untranslated);
        });
        continue;
      }
      if (attr.type === 'component' && attr.component) {
        out[name] = isPlainObject(src)
          ? mergeTranslation(componentAttrs(attr.component), src, tv, fieldPath, rows, untranslated)
          : null;
        continue;
      }
      out[name] = src === undefined ? null : structuredClone(src); // enums, numbers, booleans, uid, media
    }
    return out;
  }

  return {
    listContentTypes() {
      return getConfig(strapi).allowedContentTypes.map((uid) => {
        const model = getModel(uid);
        return {
          uid,
          kind: model.kind,
          displayName: model.info?.displayName ?? uid,
          description: model.info?.description ?? '',
          draftAndPublish: Boolean(model.options?.draftAndPublish),
          translatable: isLocalized(model),
        };
      });
    },

    getSchema(uid: string) {
      const model = getModel(uid);
      return {
        uid,
        kind: model.kind,
        displayName: model.info?.displayName ?? uid,
        fields: describeAttributes(model.attributes),
        paths:
          'Paths use dots. Component field: "hero.heading". Lists (dynamic zone blocks, repeatable items) use the index: "blocks.2", "blocks.2.items.0.title".',
      };
    },

    /** Collections: short summaries (no full content). Single types: the full draft. */
    async findEntries(uid: string, search?: string, localeArg?: string) {
      const model = getModel(uid);
      if (model.kind === 'singleType') return [await loadDraft(uid, undefined, localeArg)];
      const locale = isLocalized(model) ? await resolveLocale(strapi, localeArg) : undefined;
      const all = (await strapi.documents(uid as never).findMany({
        status: 'draft',
        locale,
        populate: buildPopulate(model.attributes) as never,
        limit: 100,
      } as never)) as Data[];
      const needle = search?.toLowerCase().trim();
      return all
        .filter((e) => !needle || JSON.stringify(e).toLowerCase().includes(needle))
        .slice(0, 20)
        .map((e) => ({
          documentId: String(e.documentId),
          title: e.title ?? e.name ?? null,
          slug: e.slug ?? null,
          published: Boolean(e.publishedAt) || undefined,
          blocks: Array.isArray(e.blocks) ? (e.blocks as unknown[]).map(label) : undefined,
        }));
    },

    loadDraft,
    findDraft,
    singleTypeDocumentId,
    isLocalizedType: (uid: string) => isLocalized(getModel(uid)),

    /** Apply operations to a copy of the current draft (in one language). Writes nothing. */
    async computeChange(uid: string, documentId: string | undefined, operations: Operation[], localeArg?: string) {
      const model = getModel(uid);
      if (!Array.isArray(operations) || operations.length === 0) throw new AppError('operations must be a non-empty array');
      const current = await loadDraft(uid, documentId, localeArg);
      const after = structuredClone(current.data);
      const diff: DiffRow[] = [];
      const touched = new Set<string>();
      let expectedDelta = 0;

      operations.forEach((operation, n) => {
        const where = `operations[${n}]`;
        if (!isPlainObject(operation) || typeof operation.path !== 'string') throw new AppError(`${where}: "op" and "path" are required`);
        const target = navigate(model.attributes, after, operation.path);
        touched.add(operation.path.split('.')[0]);

        switch (operation.op) {
          case 'set': {
            if (target.kind !== 'field' || !WRITABLE_TYPES.has(target.attr.type ?? '')) {
              throw new AppError(`${where}: "${operation.path}" is not a text/number/boolean/enum field; use add_item/remove_item/move_item for lists`);
            }
            const before = target.parent[target.key] ?? null;
            const value = coerce(operation.path, target.attr, operation.value);
            target.parent[target.key] = value;
            if (before !== value) diff.push({ op: 'set', path: operation.path, before, after: value });
            break;
          }
          case 'add_item': {
            const attr = target.kind === 'field' ? target.attr : null;
            const isList = attr && (attr.type === 'dynamiczone' || (attr.type === 'component' && attr.repeatable));
            if (target.kind !== 'field' || !attr || !isList) throw new AppError(`${where}: "${operation.path}" is not a list`);
            const list = Array.isArray(target.parent[target.key]) ? (target.parent[target.key] as unknown[]) : [];
            target.parent[target.key] = list;
            const item =
              attr.type === 'dynamiczone'
                ? validateBlock(attr, operation.item, `${operation.path}.new`)
                : validateObject(componentAttrs(attr.component as string), operation.item, `${operation.path}.new`);
            const index = operation.index === undefined ? list.length : Number(operation.index);
            if (!Number.isInteger(index) || index < 0 || index > list.length) {
              throw new AppError(`${where}: index must be between 0 and ${list.length}`);
            }
            list.splice(index, 0, item);
            expectedDelta += 1 + countItems(item);
            diff.push({ op: 'add', path: `${operation.path}.${index}`, before: null, after: label(item) });
            break;
          }
          case 'remove_item': {
            if (target.kind !== 'item') throw new AppError(`${where}: path must point to a list item, e.g. "blocks.2"`);
            const [removed] = target.list.splice(target.index, 1);
            expectedDelta -= 1 + countItems(removed);
            diff.push({ op: 'remove', path: operation.path, before: label(removed), after: null });
            break;
          }
          case 'move_item': {
            if (target.kind !== 'item') throw new AppError(`${where}: path must point to a list item, e.g. "blocks.2"`);
            const to = Number(operation.to);
            if (!Number.isInteger(to) || to < 0 || to >= target.list.length) {
              throw new AppError(`${where}: "to" must be between 0 and ${target.list.length - 1}`);
            }
            const [item] = target.list.splice(target.index, 1);
            target.list.splice(to, 0, item);
            diff.push({ op: 'move', path: operation.path, before: `позиція ${target.index + 1}`, after: `позиція ${to + 1}: ${label(item)}` });
            break;
          }
          default:
            throw new AppError(`${where}: unknown op "${String((operation as { op?: unknown }).op)}" (set | add_item | remove_item | move_item)`);
        }
      });

      // Gotcha from the KB: writing a dynamic zone replaces the whole array. We always send the full
      // array, and refuse if anything disappeared that the operations did not explicitly remove.
      if (countItems(after) !== countItems(current.data) + expectedDelta) {
        throw new AppError('Safety check failed: the change would lose blocks or items that were not explicitly removed');
      }
      await assertSlugFree(uid, model.attributes, after, current.documentId, current.locale);

      const payload = Object.fromEntries([...touched].map((k) => [k, after[k]]));
      return { documentId: current.documentId, locale: current.locale, before: current.data, after, diff, payload };
    },

    /** Version of an existing entry in another language (new or replacing the current one). Writes nothing. */
    async computeTranslation(uid: string, documentIdArg: string | undefined, fromArg: unknown, toArg: unknown, data: unknown) {
      const model = getModel(uid);
      if (!isLocalized(model)) throw new AppError(`${uid} is not translatable (i18n is off for it)`);
      const from = await resolveLocale(strapi, fromArg);
      const to = await resolveLocale(strapi, toArg);
      if (!toArg || from === to) throw new AppError('to_locale is required and must differ from from_locale');
      const documentId = model.kind === 'singleType' ? await singleTypeDocumentId(uid) : documentIdArg;
      const source = await loadDraft(uid, documentId, from);
      const existing = (await findDraft(uid, source.documentId, to)).entry;
      const rows: DiffRow[] = [];
      const untranslated: string[] = [];
      const after = mergeTranslation(model.attributes, source.data, data, '', rows, untranslated, model);
      if (rows.length === 0) throw new AppError('Nothing was translated: send the texts in the target language');
      await assertSlugFree(uid, model.attributes, after, source.documentId, to);
      return { documentId: source.documentId, from, to, existing: existing?.data ?? null, after, diff: rows, untranslated };
    },

    /** Validate a brand-new entry for a collection type. Writes nothing. */
    async computeCreate(uid: string, data: unknown, localeArg?: string, translations?: unknown) {
      const model = getModel(uid);
      if (model.kind !== 'collectionType') throw new AppError(`${uid} is a single type; edit it with propose_change`);
      const locale = isLocalized(model) ? await resolveLocale(strapi, localeArg) : undefined;
      const clean = validateObject(model.attributes, data, '');
      await assertSlugFree(uid, model.attributes, clean, undefined, locale);
      const diff: DiffRow[] = [
        { op: 'create', path: model.info?.displayName ?? uid, before: null, after: String(clean.title ?? clean.name ?? '') },
        ...Object.entries(clean)
          .filter(([, v]) => Array.isArray(v))
          .flatMap(([k, v]) => (v as unknown[]).map((item, i) => ({ op: 'add' as const, path: `${k}.${i}`, before: null, after: label(item) }))),
      ];

      // Same page in other languages at once: translated texts on top of the main version.
      const extra: Record<string, Data> = {};
      const untranslated: string[] = [];
      if (translations !== undefined && translations !== null) {
        if (!isLocalized(model)) throw new AppError(`${uid} is not translatable`);
        if (!isPlainObject(translations)) throw new AppError('translations must be an object: { "en": { ...same fields, translated } }');
        for (const [code, t] of Object.entries(translations)) {
          const to = await resolveLocale(strapi, code);
          if (to === locale) throw new AppError(`translations.${code}: this is the main language of the entry`);
          const rows: DiffRow[] = [];
          const missing: string[] = [];
          extra[code] = mergeTranslation(model.attributes, clean, t, '', rows, missing, model);
          await assertSlugFree(uid, model.attributes, extra[code], undefined, code);
          untranslated.push(...missing.map((m) => `${code}: ${m}`));
          diff.push(...rows.map((r) => ({ ...r, path: `[${code}] ${r.path}` })));
        }
      }
      return { data: clean, locale, translations: extra, diff, untranslated };
    },
  };
};
