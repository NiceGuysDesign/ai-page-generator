import type { Core } from '@strapi/strapi';

import {
  PLUGIN_ID,
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
} from '../constants';

type Attr = {
  type?: string;
  required?: boolean;
  private?: boolean;
  enum?: string[];
  component?: string;
  repeatable?: boolean;
  components?: string[];
};

type NormalizeOptions = {
  seoTitleMax: number;
  seoDescriptionMax: number;
};

const HEADING_LEVELS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getNormalizeOptions(strapi: Core.Strapi): NormalizeOptions {
  const titleMax = strapi.config.get(`plugin::${PLUGIN_ID}.seoTitleMax`);
  const descMax = strapi.config.get(`plugin::${PLUGIN_ID}.seoDescriptionMax`);
  return {
    seoTitleMax:
      typeof titleMax === 'number' && titleMax > 0 ? titleMax : SEO_TITLE_MAX,
    seoDescriptionMax:
      typeof descMax === 'number' && descMax > 0 ? descMax : SEO_DESCRIPTION_MAX,
  };
}

function normalizeComponentHeadingLevel(value: unknown): string {
  if (typeof value === 'number' && value >= 1 && value <= 6) {
    return `h${value}`;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (HEADING_LEVELS.has(trimmed)) return trimmed;
    if (/^[1-6]$/.test(trimmed)) return `h${trimmed}`;
  }
  return 'h2';
}

function normalizeBlocksHeadingLevel(value: unknown): number {
  if (typeof value === 'number' && value >= 1 && value <= 6) {
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (/^[1-6]$/.test(trimmed)) return Number(trimmed);
    const match = trimmed.match(/^h([1-6])$/);
    if (match) return Number(match[1]);
  }
  return 2;
}

function isHeadingEnum(enumValues?: string[]): boolean {
  if (!enumValues || enumValues.length === 0) return false;
  return enumValues.every((value) => HEADING_LEVELS.has(value));
}

function isValidLinkUrl(url: string): boolean {
  try {
    // eslint-disable-next-line no-new
    new URL(url.startsWith('/') ? `https://example.com${url}` : url);
    return true;
  } catch {
    return false;
  }
}

function flattenInlineText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!isPlainObject(node)) return '';
  if (typeof node.text === 'string') return node.text;
  if (Array.isArray(node.children)) {
    return node.children.map(flattenInlineText).join('');
  }
  return '';
}

/** Strapi link children may only be text nodes (no nested links). */
function normalizeLinkTextChildren(value: unknown): Record<string, unknown>[] {
  if (typeof value === 'string') {
    return [{ type: 'text', text: value }];
  }
  if (!Array.isArray(value) || value.length === 0) {
    return [{ type: 'text', text: '' }];
  }

  const children = value
    .map((child) => {
      if (typeof child === 'string') {
        return { type: 'text', text: child };
      }
      if (!isPlainObject(child)) return null;

      if (child.type === 'link' || typeof child.url === 'string') {
        const text = flattenInlineText(child);
        return text ? { type: 'text', text } : null;
      }

      const text =
        typeof child.text === 'string' ? child.text : flattenInlineText(child);
      const next: Record<string, unknown> = { type: 'text', text };
      if (typeof child.bold === 'boolean') next.bold = child.bold;
      if (typeof child.italic === 'boolean') next.italic = child.italic;
      if (typeof child.underline === 'boolean') next.underline = child.underline;
      if (typeof child.strikethrough === 'boolean') {
        next.strikethrough = child.strikethrough;
      }
      if (typeof child.code === 'boolean') next.code = child.code;
      return next;
    })
    .filter(Boolean) as Record<string, unknown>[];

  return children.length > 0 ? children : [{ type: 'text', text: '' }];
}

function normalizeInlineNode(child: unknown): Record<string, unknown> | null {
  if (typeof child === 'string') {
    return { type: 'text', text: child };
  }
  if (!isPlainObject(child)) return null;

  if (child.type === 'link' || typeof child.url === 'string') {
    const url = typeof child.url === 'string' ? child.url.trim() : '';
    const linkChildren = normalizeLinkTextChildren(child.children ?? child.text);
    const fallbackText =
      flattenInlineText({ children: linkChildren }) ||
      (typeof child.text === 'string' ? child.text : '') ||
      url;

    if (!url || !isValidLinkUrl(url)) {
      return { type: 'text', text: fallbackText };
    }

    return {
      type: 'link',
      url,
      children:
        linkChildren.length > 0
          ? linkChildren
          : [{ type: 'text', text: fallbackText }],
    };
  }

  const text = typeof child.text === 'string' ? child.text : '';
  const next: Record<string, unknown> = {
    type: 'text',
    text,
  };
  if (typeof child.bold === 'boolean') next.bold = child.bold;
  if (typeof child.italic === 'boolean') next.italic = child.italic;
  if (typeof child.underline === 'boolean') next.underline = child.underline;
  if (typeof child.strikethrough === 'boolean') {
    next.strikethrough = child.strikethrough;
  }
  if (typeof child.code === 'boolean') next.code = child.code;
  return next;
}

function ensureInlineChildren(value: unknown): Record<string, unknown>[] {
  if (typeof value === 'string') {
    return [{ type: 'text', text: value }];
  }
  if (!Array.isArray(value) || value.length === 0) {
    return [{ type: 'text', text: '' }];
  }
  const children = value.map(normalizeInlineNode).filter(Boolean) as Record<
    string,
    unknown
  >[];
  return children.length > 0 ? children : [{ type: 'text', text: '' }];
}

function normalizeListChildren(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length === 0) {
    return [
      {
        type: 'list-item',
        children: [{ type: 'text', text: '' }],
      },
    ];
  }

  const items = value
    .map((item) => {
      if (typeof item === 'string') {
        return {
          type: 'list-item',
          children: [{ type: 'text', text: item }],
        };
      }
      if (!isPlainObject(item)) return null;

      if (item.type === 'list') {
        return normalizeBlocksNode(item);
      }

      if (typeof item.text === 'string' && !item.children) {
        return {
          type: 'list-item',
          children: [{ type: 'text', text: item.text }],
        };
      }

      return {
        type: 'list-item',
        children: ensureInlineChildren(item.children ?? item.text),
      };
    })
    .filter(Boolean) as Record<string, unknown>[];

  return items.length > 0
    ? items
    : [
        {
          type: 'list-item',
          children: [{ type: 'text', text: '' }],
        },
      ];
}

function normalizeBlocksNode(
  node: unknown
): Record<string, unknown> | null {
  if (!isPlainObject(node)) return null;

  const type = typeof node.type === 'string' ? node.type : 'paragraph';

  // Incomplete AI image nodes always fail Strapi's strict media schema.
  if (type === 'image') {
    return null;
  }

  if (type === 'heading') {
    return {
      type: 'heading',
      level: normalizeBlocksHeadingLevel(node.level),
      children: ensureInlineChildren(node.children ?? node.text),
    };
  }

  if (type === 'list') {
    const format =
      node.format === 'ordered' || node.format === 'unordered'
        ? node.format
        : 'unordered';
    return {
      type: 'list',
      format,
      children: normalizeListChildren(node.children ?? node.items),
    };
  }

  if (type === 'quote' || type === 'code') {
    return {
      type: type === 'code' ? 'code' : 'quote',
      ...(type === 'code'
        ? { syntax: typeof node.syntax === 'string' ? node.syntax : null }
        : {}),
      children:
        type === 'code'
          ? ensureInlineChildren(node.children ?? node.text).map((c) => ({
              type: 'text',
              text: typeof c.text === 'string' ? c.text : '',
            }))
          : ensureInlineChildren(node.children ?? node.text),
    };
  }

  if (type === 'list-item') {
    return {
      type: 'list',
      format: 'unordered',
      children: [
        {
          type: 'list-item',
          children: ensureInlineChildren(node.children ?? node.text),
        },
      ],
    };
  }

  return {
    type: 'paragraph',
    children: ensureInlineChildren(node.children ?? node.text),
  };
}

export function normalizeBlocksContent(value: unknown): unknown[] {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return [{ type: 'paragraph', children: [{ type: 'text', text: '' }] }];
    }
    if (trimmed.startsWith('[')) {
      try {
        return normalizeBlocksContent(JSON.parse(trimmed));
      } catch {
        return [
          {
            type: 'paragraph',
            children: [{ type: 'text', text: trimmed }],
          },
        ];
      }
    }
    return [
      {
        type: 'paragraph',
        children: [{ type: 'text', text: trimmed }],
      },
    ];
  }

  if (!Array.isArray(value)) {
    return [{ type: 'paragraph', children: [{ type: 'text', text: '' }] }];
  }

  const nodes = value
    .map((node) => normalizeBlocksNode(node))
    .filter(Boolean) as Record<string, unknown>[];

  return nodes.length > 0
    ? nodes
    : [{ type: 'paragraph', children: [{ type: 'text', text: '' }] }];
}

function hasUsableMedia(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === 'number' || typeof value === 'string') {
    return Boolean(value);
  }
  if (isPlainObject(value)) {
    return Boolean(value.id || value.documentId || value.url);
  }
  return false;
}

function truncateSeoLikeFields(
  data: Record<string, unknown>,
  options: NormalizeOptions
) {
  if (typeof data.title === 'string' && data.title.length > options.seoTitleMax) {
    data.title = data.title.slice(0, options.seoTitleMax);
  }
  if (
    typeof data.description === 'string' &&
    data.description.length > options.seoDescriptionMax
  ) {
    data.description = data.description.slice(0, options.seoDescriptionMax);
  }
}

function hasUrlLikeFallback(
  attributes: Record<string, Attr>,
  data: Record<string, unknown>
): boolean {
  return Object.entries(attributes).some(([name, attr]) => {
    if (attr.type !== 'string' && attr.type !== 'text') return false;
    if (!/url/i.test(name)) return false;
    return typeof data[name] === 'string' && Boolean((data[name] as string).trim());
  });
}

/**
 * Drop DZ / nested components that only make sense with real media when AI
 * could not supply usable media (or a URL fallback).
 */
function shouldDropMediaHeavyComponent(
  attributes: Record<string, Attr>,
  data: Record<string, unknown>
): boolean {
  const mediaAttrs = Object.entries(attributes).filter(
    ([, attr]) => attr.type === 'media'
  );
  if (mediaAttrs.length === 0) return false;

  const requiredMediaMissing = mediaAttrs.some(
    ([name, attr]) => attr.required && !hasUsableMedia(data[name])
  );
  if (requiredMediaMissing) return true;

  const hasAnyMedia = mediaAttrs.some(([name]) => hasUsableMedia(data[name]));
  if (hasAnyMedia || hasUrlLikeFallback(attributes, data)) return false;

  const meaningful = Object.entries(attributes).filter(([name, attr]) => {
    if (attr.type === 'media') return false;
    if (name === 'caption') return false;
    return true;
  });

  const hasMeaningfulContent = meaningful.some(([name, attr]) => {
    const value = data[name];
    if (attr.type === 'blocks') {
      return Array.isArray(value) && value.length > 0;
    }
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    return value != null;
  });

  return !hasMeaningfulContent;
}

function coerceRepeatableItem(
  item: unknown,
  attributes: Record<string, Attr>
): Record<string, unknown> | null {
  if (typeof item === 'string') {
    if (attributes.text) return { text: item };
    if (attributes.value) return { value: item };
    return null;
  }
  if (!isPlainObject(item)) return null;
  return item;
}

function normalizeByAttributes(
  strapi: Core.Strapi,
  attributes: Record<string, Attr>,
  data: unknown,
  options: NormalizeOptions
): Record<string, unknown> | null {
  if (!isPlainObject(data)) return null;

  const next: Record<string, unknown> = { ...data };

  for (const [name, attr] of Object.entries(attributes)) {
    if (!attr?.type || attr.private) continue;
    const value = next[name];
    if (value === undefined || value === null) continue;

    switch (attr.type) {
      case 'media': {
        if (!hasUsableMedia(value)) {
          delete next[name];
        }
        break;
      }
      case 'blocks': {
        next[name] = normalizeBlocksContent(value);
        break;
      }
      case 'enumeration': {
        if (isHeadingEnum(attr.enum)) {
          next[name] = normalizeComponentHeadingLevel(value);
        }
        break;
      }
      case 'component': {
        if (!attr.component) break;
        const component = strapi.components[attr.component];
        if (!component?.attributes) break;
        const compAttrs = component.attributes as Record<string, Attr>;

        if (attr.repeatable) {
          if (!Array.isArray(value)) {
            next[name] = [];
            break;
          }
          next[name] = value
            .map((item) => {
              const coerced = coerceRepeatableItem(item, compAttrs);
              if (!coerced) return null;
              const normalized = normalizeByAttributes(
                strapi,
                compAttrs,
                coerced,
                options
              );
              if (!normalized) return null;
              if (shouldDropMediaHeavyComponent(compAttrs, normalized)) {
                return null;
              }
              return normalized;
            })
            .filter(Boolean);
        } else {
          const normalized = normalizeByAttributes(
            strapi,
            compAttrs,
            value,
            options
          );
          if (!normalized || shouldDropMediaHeavyComponent(compAttrs, normalized)) {
            delete next[name];
          } else {
            truncateSeoLikeFields(normalized, options);
            next[name] = normalized;
          }
        }
        break;
      }
      case 'dynamiczone': {
        if (!Array.isArray(value)) {
          next[name] = [];
          break;
        }
        next[name] = value
          .map((item) => {
            if (!isPlainObject(item)) return null;
            const componentUid = item.__component;
            if (typeof componentUid !== 'string') return null;
            const component = strapi.components[componentUid];
            if (!component?.attributes) return null;
            const compAttrs = component.attributes as Record<string, Attr>;
            const normalized = normalizeByAttributes(
              strapi,
              compAttrs,
              item,
              options
            );
            if (!normalized) return null;
            if (shouldDropMediaHeavyComponent(compAttrs, normalized)) {
              return null;
            }
            truncateSeoLikeFields(normalized, options);
            return { ...normalized, __component: componentUid };
          })
          .filter(Boolean);
        break;
      }
      default:
        break;
    }
  }

  truncateSeoLikeFields(next, options);
  return next;
}

/** Heuristic fallback when uid is not available. */
function normalizeHeuristic(
  strapi: Core.Strapi,
  data: Record<string, unknown>,
  options: NormalizeOptions
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...data };

  for (const [key, value] of Object.entries(next)) {
    if (
      Array.isArray(value) &&
      value.some(
        (item) => isPlainObject(item) && typeof item.__component === 'string'
      )
    ) {
      next[key] = value
        .map((item) => {
          if (!isPlainObject(item) || typeof item.__component !== 'string') {
            return null;
          }
          const component = strapi.components[item.__component];
          if (!component?.attributes) {
            return item;
          }
          const normalized = normalizeByAttributes(
            strapi,
            component.attributes as Record<string, Attr>,
            item,
            options
          );
          if (!normalized) return null;
          if (
            shouldDropMediaHeavyComponent(
              component.attributes as Record<string, Attr>,
              normalized
            )
          ) {
            return null;
          }
          return { ...normalized, __component: item.__component };
        })
        .filter(Boolean);
    } else if (isPlainObject(value)) {
      truncateSeoLikeFields(value, options);
      for (const [nestedKey, nestedValue] of Object.entries(value)) {
        if (
          nestedKey.toLowerCase().includes('image') ||
          nestedKey.toLowerCase().includes('media')
        ) {
          if (!hasUsableMedia(nestedValue)) {
            delete value[nestedKey];
          }
        }
      }
      next[key] = value;
    } else if (key === 'image' && !hasUsableMedia(value)) {
      delete next[key];
    }
  }

  return next;
}

export function normalizeAiPayload(
  strapi: Core.Strapi,
  data: Record<string, unknown>,
  uid?: string
): Record<string, unknown> {
  const options = getNormalizeOptions(strapi);

  if (uid && strapi.contentTypes[uid]?.attributes) {
    const normalized = normalizeByAttributes(
      strapi,
      strapi.contentTypes[uid].attributes as Record<string, Attr>,
      data,
      options
    );
    return normalized || {};
  }

  return normalizeHeuristic(strapi, data, options);
}

function formatErrorItem(item: {
  path?: Array<string | number> | string;
  message?: string;
}): string {
  const path = Array.isArray(item.path)
    ? item.path.join('.')
    : typeof item.path === 'string'
      ? item.path
      : '';
  const msg = item.message || 'invalid';
  return path ? `${path}: ${msg}` : msg;
}

export function formatStrapiError(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return error instanceof Error ? error.message : 'Unknown error';
  }

  const err = error as {
    message?: string;
    name?: string;
    details?: unknown;
    inner?: Array<{ path?: string; message?: string }>;
    errors?: string[];
  };

  const parts: string[] = [];
  if (err.message) parts.push(err.message);

  const details = err.details as
    | {
        errors?: Array<{
          path?: Array<string | number> | string;
          message?: string;
        }>;
      }
    | undefined;

  const detailsErrors = details?.errors;
  if (Array.isArray(detailsErrors) && detailsErrors.length > 0) {
    for (const item of detailsErrors.slice(0, 15)) {
      parts.push(formatErrorItem(item));
    }
    if (detailsErrors.length > 15) {
      parts.push(`…and ${detailsErrors.length - 15} more`);
    }
  } else if (Array.isArray(err.inner) && err.inner.length > 0) {
    for (const item of err.inner.slice(0, 15)) {
      parts.push(formatErrorItem(item));
    }
  } else if (Array.isArray(err.errors) && err.errors.length > 0) {
    parts.push(...err.errors.slice(0, 15));
  } else if (err.details && typeof err.details === 'object') {
    try {
      parts.push(JSON.stringify(err.details).slice(0, 800));
    } catch {
      // ignore
    }
  }

  return parts.join(' | ') || 'Failed to create draft entry in Strapi';
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  normalize(data: Record<string, unknown>, uid?: string) {
    return normalizeAiPayload(strapi, data, uid);
  },
  normalizeBlocks(value: unknown) {
    return normalizeBlocksContent(value);
  },
  formatError: formatStrapiError,
});
