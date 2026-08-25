import type { Core } from '@strapi/strapi';

import { PLUGIN_ID, SKIP_ATTRIBUTE_NAMES, SKIP_ATTRIBUTE_TYPES } from '../constants';

export type ContentTypeKind = 'collectionType' | 'singleType';

export type ContentTypeSummary = {
  uid: string;
  kind: ContentTypeKind;
  displayName: string;
  singularName: string;
  pluralName: string;
  draftAndPublish: boolean;
  localized: boolean;
};

export type SchemaFieldDescription = {
  name: string;
  type: string;
  required?: boolean;
  enum?: string[];
  targetField?: string;
  component?: string;
  repeatable?: boolean;
  components?: string[];
  multiple?: boolean;
  min?: number;
  max?: number;
  description?: string;
  attributes?: Record<string, SchemaFieldDescription>;
};

export type ContentTypeAiSchema = {
  uid: string;
  kind: ContentTypeKind;
  displayName: string;
  draftAndPublish: boolean;
  localized: boolean;
  fields: Record<string, SchemaFieldDescription>;
  /** Human-readable schema notes for the model. */
  notes: string[];
};

type Attr = Record<string, unknown> & {
  type?: string;
  required?: boolean;
  private?: boolean;
  enum?: string[];
  targetField?: string;
  component?: string;
  repeatable?: boolean;
  components?: string[];
  multiple?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
};

const HEADING_LEVELS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function isLocalized(model: { pluginOptions?: Record<string, unknown> }): boolean {
  const i18n = model.pluginOptions?.i18n as { localized?: boolean } | undefined;
  return Boolean(i18n?.localized);
}

function getAllowedContentTypes(strapi: Core.Strapi): Set<string> | null {
  const raw = strapi.config.get(`plugin::${PLUGIN_ID}.allowedContentTypes`) as
    | string[]
    | null
    | undefined;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  return new Set(raw.filter((uid) => typeof uid === 'string' && uid.startsWith('api::')));
}

function describeComponent(
  strapi: Core.Strapi,
  componentUid: string,
  depth: number
): SchemaFieldDescription['attributes'] {
  if (depth > 6) {
    return {};
  }
  const component = strapi.components[componentUid];
  if (!component?.attributes) {
    return {};
  }
  return describeAttributes(strapi, component.attributes as Record<string, Attr>, depth + 1);
}

function describeAttributes(
  strapi: Core.Strapi,
  attributes: Record<string, Attr>,
  depth: number
): Record<string, SchemaFieldDescription> {
  const out: Record<string, SchemaFieldDescription> = {};

  for (const [name, attr] of Object.entries(attributes)) {
    if (SKIP_ATTRIBUTE_NAMES.has(name)) continue;
    if (attr.private) continue;
    if (!attr.type || SKIP_ATTRIBUTE_TYPES.has(attr.type)) continue;

    const base: SchemaFieldDescription = {
      name,
      type: attr.type,
      required: Boolean(attr.required),
    };

    if (attr.enum) base.enum = attr.enum;
    if (attr.targetField) base.targetField = attr.targetField;
    if (typeof attr.min === 'number') base.min = attr.min;
    if (typeof attr.max === 'number') base.max = attr.max;
    if (typeof attr.minLength === 'number') base.min = attr.minLength;
    if (typeof attr.maxLength === 'number') base.max = attr.maxLength;

    if (attr.type === 'component' && typeof attr.component === 'string') {
      base.component = attr.component;
      base.repeatable = Boolean(attr.repeatable);
      base.attributes = describeComponent(strapi, attr.component, depth);
    } else if (attr.type === 'dynamiczone' && Array.isArray(attr.components)) {
      base.components = attr.components as string[];
      base.description =
        'Array of objects. Each object MUST include "__component" equal to one of the allowed component UIDs, plus that component\'s fields.';
      const nested: Record<string, SchemaFieldDescription> = {};
      for (const compUid of attr.components as string[]) {
        nested[compUid] = {
          name: compUid,
          type: 'component',
          component: compUid,
          attributes: describeComponent(strapi, compUid, depth),
        };
      }
      base.attributes = nested;
    } else if (attr.type === 'uid') {
      base.description =
        'URL slug: lowercase latin, digits, hyphens only. Must be unique for this content type.';
    } else if (attr.type === 'blocks') {
      base.description =
        'Strapi Blocks JSON array. Use only: paragraph, heading (level: number 1-6, NOT "h2"), list (format: "ordered"|"unordered", children as list-item nodes), quote. Every inline node needs type:"text" and text:string. Links need type:"link", valid url, and children that are ONLY text nodes. Never include image nodes or media. Do not use markdown strings.';
    }

    out[name] = base;
  }

  return out;
}

function fieldHasMedia(
  field: SchemaFieldDescription | undefined
): boolean {
  if (!field?.attributes) return false;
  return Object.values(field.attributes).some((attr) => attr.type === 'media');
}

function collectSchemaFlags(fields: Record<string, SchemaFieldDescription>) {
  let hasBlocks = false;
  let hasHeadingEnum = false;
  const mediaHeavyComponents = new Set<string>();

  const walk = (attrs?: Record<string, SchemaFieldDescription>) => {
    if (!attrs) return;
    for (const field of Object.values(attrs)) {
      if (field.type === 'blocks') hasBlocks = true;
      if (
        Array.isArray(field.enum) &&
        field.enum.length > 0 &&
        field.enum.every((value) => HEADING_LEVELS.has(value))
      ) {
        hasHeadingEnum = true;
      }

      if (field.type === 'dynamiczone' && field.attributes) {
        for (const [compUid, compField] of Object.entries(field.attributes)) {
          if (fieldHasMedia(compField)) {
            mediaHeavyComponents.add(compUid);
          }
          walk(compField.attributes);
        }
      } else if (field.attributes) {
        walk(field.attributes);
      }
    }
  };

  walk(fields);
  return { hasBlocks, hasHeadingEnum, mediaHeavyComponents };
}

function buildNotes(
  model: { options?: { draftAndPublish?: boolean } },
  fields: Record<string, SchemaFieldDescription>
): string[] {
  const notes = [
    'Omit media and relation fields; they are not part of this schema.',
    'Do not invent IDs, URLs, prices, addresses, guarantees, or statistics.',
    'Dynamic zone entries require "__component".',
  ];

  if (model.options?.draftAndPublish) {
    notes.push('The entry will be saved as a draft; do not assume it is published.');
  }

  const { hasBlocks, hasHeadingEnum, mediaHeavyComponents } =
    collectSchemaFlags(fields);

  if (hasBlocks) {
    notes.push(
      'For blocks fields: heading.level must be a number 1–6; every text leaf needs type:"text"; omit image nodes.'
    );
  }
  if (hasHeadingEnum) {
    notes.push(
      'For heading level enumerations use only: "h1","h2","h3","h4","h5","h6" (strings, not numbers).'
    );
  }
  if (mediaHeavyComponents.size > 0) {
    notes.push(
      `Do NOT include these media-heavy components unless you have real media IDs (you do not): ${[
        ...mediaHeavyComponents,
      ].join(', ')}. Prefer text / heading / list style components.`
    );
  }

  return notes;
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  listContentTypes(): ContentTypeSummary[] {
    const allowed = getAllowedContentTypes(strapi);
    const types = Object.values(strapi.contentTypes) as Array<{
      uid: string;
      kind?: string;
      info?: { displayName?: string; singularName?: string; pluralName?: string };
      options?: { draftAndPublish?: boolean };
      pluginOptions?: Record<string, unknown>;
    }>;

    return types
      .filter((ct) => typeof ct.uid === 'string' && ct.uid.startsWith('api::'))
      .filter((ct) => (allowed ? allowed.has(ct.uid) : true))
      .map((ct) => ({
        uid: ct.uid,
        kind: (ct.kind === 'singleType' ? 'singleType' : 'collectionType') as ContentTypeKind,
        displayName: ct.info?.displayName || ct.uid,
        singularName: ct.info?.singularName || ct.uid,
        pluralName: ct.info?.pluralName || ct.uid,
        draftAndPublish: Boolean(ct.options?.draftAndPublish),
        localized: isLocalized(ct),
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'en'));
  },

  getContentTypeOrThrow(uid: string) {
    const model = strapi.contentTypes[uid];
    if (!model || !uid.startsWith('api::')) {
      throw new AppError(`Unknown or unsupported content type: ${uid}`, 400);
    }
    const allowed = getAllowedContentTypes(strapi);
    if (allowed && !allowed.has(uid)) {
      throw new AppError(`Content type is not allowed: ${uid}`, 400);
    }
    return model;
  },

  buildAiSchema(uid: string): ContentTypeAiSchema {
    const model = this.getContentTypeOrThrow(uid);
    const fields = describeAttributes(
      strapi,
      (model.attributes || {}) as Record<string, Attr>,
      0
    );

    return {
      uid,
      kind: model.kind === 'singleType' ? 'singleType' : 'collectionType',
      displayName: model.info?.displayName || uid,
      draftAndPublish: Boolean(model.options?.draftAndPublish),
      localized: isLocalized(model),
      fields,
      notes: buildNotes(model, fields),
    };
  },
});

export class AppError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}
