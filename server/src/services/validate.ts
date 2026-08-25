import type { Core } from '@strapi/strapi';

import {
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
  SKIP_ATTRIBUTE_NAMES,
  SKIP_ATTRIBUTE_TYPES,
} from '../constants';
import { AppError } from './content-type-schema';

type Attr = {
  type?: string;
  required?: boolean;
  private?: boolean;
  enum?: string[];
  component?: string;
  repeatable?: boolean;
  components?: string[];
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function pathJoin(base: string, next: string): string {
  return base ? `${base}.${next}` : next;
}

function pushError(errors: string[], path: string, message: string) {
  errors.push(path ? `${path}: ${message}` : message);
}

function validateAgainstAttributes(
  strapi: Core.Strapi,
  attributes: Record<string, Attr>,
  data: unknown,
  path: string,
  errors: string[],
  options: { stripUnknown: boolean }
): unknown {
  if (!isPlainObject(data)) {
    pushError(errors, path, 'Expected an object');
    return {};
  }

  const cleaned: Record<string, unknown> = {};

  for (const [name, attr] of Object.entries(attributes)) {
    if (SKIP_ATTRIBUTE_NAMES.has(name) || attr.private) continue;
    if (!attr.type || SKIP_ATTRIBUTE_TYPES.has(attr.type)) {
      // Drop media/relations if AI included them
      continue;
    }

    const value = data[name];
    const fieldPath = pathJoin(path, name);

    if (value === undefined || value === null) {
      if (attr.required) {
        pushError(errors, fieldPath, 'Required field is missing');
      }
      continue;
    }

    cleaned[name] = validateValue(strapi, attr, value, fieldPath, errors, options);
  }

  // Soft SEO length checks for known SEO component fields
  if (path.endsWith('seo') || path === 'seo') {
    if (typeof cleaned.title === 'string' && cleaned.title.length > SEO_TITLE_MAX) {
      pushError(
        errors,
        pathJoin(path, 'title'),
        `SEO title is too long (${cleaned.title.length} > ${SEO_TITLE_MAX})`
      );
    }
    if (
      typeof cleaned.description === 'string' &&
      cleaned.description.length > SEO_DESCRIPTION_MAX
    ) {
      pushError(
        errors,
        pathJoin(path, 'description'),
        `SEO description is too long (${cleaned.description.length} > ${SEO_DESCRIPTION_MAX})`
      );
    }
  }

  return cleaned;
}

function validateValue(
  strapi: Core.Strapi,
  attr: Attr,
  value: unknown,
  path: string,
  errors: string[],
  options: { stripUnknown: boolean }
): unknown {
  switch (attr.type) {
    case 'string':
    case 'text':
    case 'email':
    case 'uid':
    case 'richtext':
    case 'password': {
      if (typeof value !== 'string') {
        pushError(errors, path, `Expected string, got ${typeof value}`);
        return '';
      }
      if (attr.type === 'uid' && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
        pushError(errors, path, 'Slug must be lowercase latin with hyphens only');
      }
      if (attr.enum && !attr.enum.includes(value)) {
        pushError(errors, path, `Invalid enum value "${value}"`);
      }
      return value;
    }
    case 'enumeration': {
      // Coerce common AI mistakes: level 2 / "2" / "H2" → "h2"
      if (typeof value === 'number' && attr.enum) {
        const asH = `h${value}`;
        if (attr.enum.includes(asH)) return asH;
      }
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (attr.enum?.includes(normalized)) return normalized;
        if (/^[1-6]$/.test(normalized) && attr.enum?.includes(`h${normalized}`)) {
          return `h${normalized}`;
        }
      }
      if (typeof value !== 'string') {
        pushError(errors, path, 'Expected string enum');
        return attr.enum?.[0] ?? '';
      }
      if (attr.enum && !attr.enum.includes(value)) {
        pushError(errors, path, `Invalid enum value "${value}"`);
      }
      return value;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') {
        pushError(errors, path, 'Expected boolean');
        return Boolean(value);
      }
      return value;
    }
    case 'integer':
    case 'biginteger': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        pushError(errors, path, 'Expected number');
        return 0;
      }
      return Math.trunc(value);
    }
    case 'decimal':
    case 'float': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        pushError(errors, path, 'Expected number');
        return 0;
      }
      return value;
    }
    case 'json': {
      return value;
    }
    case 'blocks': {
      // Re-normalize at validate time so Create works even if the admin
      // preview still holds an older, invalid AI shape.
      const normalize = strapi.plugin('ai-page-generator').service('normalize');
      if (typeof normalize?.normalizeBlocks === 'function') {
        return normalize.normalizeBlocks(value);
      }
      return value;
    }
    case 'date':
    case 'datetime':
    case 'time': {
      if (typeof value !== 'string') {
        pushError(errors, path, 'Expected date/time string');
        return value;
      }
      return value;
    }
    case 'component': {
      if (!attr.component) {
        pushError(errors, path, 'Component UID missing in schema');
        return null;
      }
      const component = strapi.components[attr.component];
      if (!component) {
        pushError(errors, path, `Unknown component ${attr.component}`);
        return null;
      }
      if (attr.repeatable) {
        if (!Array.isArray(value)) {
          pushError(errors, path, 'Expected array of components');
          return [];
        }
        return value.map((item, index) =>
          validateAgainstAttributes(
            strapi,
            component.attributes as Record<string, Attr>,
            item,
            `${path}[${index}]`,
            errors,
            options
          )
        );
      }
      return validateAgainstAttributes(
        strapi,
        component.attributes as Record<string, Attr>,
        value,
        path,
        errors,
        options
      );
    }
    case 'dynamiczone': {
      if (!Array.isArray(value)) {
        pushError(errors, path, 'Expected dynamic zone array');
        return [];
      }
      const allowed = new Set(attr.components || []);
      return value.map((item, index) => {
        const itemPath = `${path}[${index}]`;
        if (!isPlainObject(item)) {
          pushError(errors, itemPath, 'Expected object');
          return { __component: attr.components?.[0] };
        }
        const componentUid = item.__component;
        if (typeof componentUid !== 'string' || !allowed.has(componentUid)) {
          pushError(
            errors,
            itemPath,
            `Invalid or missing __component. Allowed: ${(attr.components || []).join(', ')}`
          );
          return { __component: attr.components?.[0] };
        }
        const component = strapi.components[componentUid];
        if (!component) {
          pushError(errors, itemPath, `Unknown component ${componentUid}`);
          return { __component: componentUid };
        }
        const nested = validateAgainstAttributes(
          strapi,
          component.attributes as Record<string, Attr>,
          item,
          itemPath,
          errors,
          options
        ) as Record<string, unknown>;
        return { ...nested, __component: componentUid };
      });
    }
    default:
      // Unknown type — keep as-is if stripUnknown is false
      return value;
  }
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  validatePayload(uid: string, data: unknown): Record<string, unknown> {
    const model = strapi.contentTypes[uid];
    if (!model) {
      throw new AppError(`Unknown content type: ${uid}`, 400);
    }
    if (!isPlainObject(data)) {
      throw new AppError('Generated data must be a JSON object', 400);
    }

    const errors: string[] = [];
    const cleaned = validateAgainstAttributes(
      strapi,
      (model.attributes || {}) as Record<string, Attr>,
      data,
      '',
      errors,
      { stripUnknown: true }
    ) as Record<string, unknown>;

    if (errors.length > 0) {
      throw new AppError(
        `Schema validation failed:\n- ${errors.slice(0, 20).join('\n- ')}`,
        400
      );
    }

    return cleaned;
  },
});
