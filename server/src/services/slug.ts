import type { Core } from '@strapi/strapi';

import { AppError } from './content-type-schema';

const CYRILLIC_MAP: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'h',
  ґ: 'g',
  д: 'd',
  е: 'e',
  є: 'ye',
  ж: 'zh',
  з: 'z',
  и: 'y',
  і: 'i',
  ї: 'yi',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ь: '',
  ю: 'yu',
  я: 'ya',
  ы: 'y',
  э: 'e',
  ё: 'yo',
  ъ: '',
};

export function slugify(input: string): string {
  const lower = input.trim().toLowerCase();
  let out = '';
  for (const ch of lower) {
    if (CYRILLIC_MAP[ch] !== undefined) {
      out += CYRILLIC_MAP[ch];
    } else if (/[a-z0-9]/.test(ch)) {
      out += ch;
    } else if (/[\s._/\\]+/.test(ch) || ch === '-') {
      out += '-';
    }
  }
  return out
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 200);
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  slugify,

  async isSlugTaken(
    uid: string,
    field: string,
    slug: string,
    locale?: string
  ): Promise<boolean> {
    const filters: Record<string, unknown> = { [field]: { $eq: slug } };
    const params: Record<string, unknown> = {
      filters,
      fields: [field],
      limit: 1,
      status: 'draft',
    };
    if (locale) {
      params.locale = locale;
    }

    try {
      const results = await strapi.documents(uid as never).findMany(params as never);
      if (Array.isArray(results) && results.length > 0) return true;
    } catch {
      // Some CTs may not support draft status the same way; retry without status.
      try {
        const { status: _s, ...rest } = params;
        const results = await strapi.documents(uid as never).findMany(rest as never);
        if (Array.isArray(results) && results.length > 0) return true;
      } catch {
        return false;
      }
    }
    return false;
  },

  async ensureUniqueSlug(
    uid: string,
    field: string,
    desired: string,
    locale?: string
  ): Promise<string> {
    const base = slugify(desired) || `entry-${Date.now()}`;
    let candidate = base;
    let i = 2;
    while (await this.isSlugTaken(uid, field, candidate, locale)) {
      candidate = `${base}-${i}`;
      i += 1;
      if (i > 100) {
        throw new AppError('Could not generate a unique slug', 409);
      }
    }
    return candidate;
  },

  /**
   * Ensure every uid attribute on the payload is unique; mutate data in place.
   */
  async uniquifyUidFields(
    uid: string,
    data: Record<string, unknown>,
    locale?: string
  ): Promise<void> {
    const model = strapi.contentTypes[uid];
    if (!model?.attributes) return;

    for (const [name, attr] of Object.entries(model.attributes)) {
      const a = attr as { type?: string; targetField?: string };
      if (a.type !== 'uid') continue;
      const current = data[name];
      const source =
        (typeof current === 'string' && current.trim()) ||
        (a.targetField && typeof data[a.targetField] === 'string'
          ? (data[a.targetField] as string)
          : '') ||
        `entry-${Date.now()}`;
      data[name] = await this.ensureUniqueSlug(uid, name, source, locale);
    }
  },
});
