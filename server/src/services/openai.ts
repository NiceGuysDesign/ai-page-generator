import OpenAI from 'openai';
import type { Core } from '@strapi/strapi';

import { DEFAULT_BASE_URL, OPENAI_TIMEOUT_MS, PLUGIN_ID } from '../constants';
import { anthropicText } from './anthropic';
import { AppError, type ContentTypeAiSchema } from './content-type-schema';
import { getProviderSettings } from './provider';
import { TRANSLATE_SYSTEM_PROMPT, resolveSystemPrompt } from './system-prompt';

export type GenerateMode = 'create' | 'edit';

export type TranslateParams = {
  schema: ContentTypeAiSchema;
  data: Record<string, unknown>;
  from?: string;
  to: string;
  signal?: AbortSignal;
};

export type GenerateParams = {
  schema: ContentTypeAiSchema;
  prompt: string;
  locale?: string;
  mode?: GenerateMode;
  currentData?: Record<string, unknown>;
  signal?: AbortSignal;
};

function getBaseUrl(strapi: Core.Strapi): string {
  const fromConfig = strapi.config.get(`plugin::${PLUGIN_ID}.baseUrl`) as
    | string
    | undefined;
  return (
    (typeof fromConfig === 'string' && fromConfig.trim()) ||
    process.env.AI_PAGE_GENERATOR_BASE_URL?.trim() ||
    DEFAULT_BASE_URL
  );
}

function buildUserMessage(params: GenerateParams): string {
  const mode = params.mode || 'create';
  const parts = [
    `Mode: ${mode}`,
    `Content Type UID: ${params.schema.uid}`,
    `Content Type display name: ${params.schema.displayName}`,
    `Kind: ${params.schema.kind}`,
    params.locale ? `Locale: ${params.locale}` : null,
    'Schema JSON:',
    JSON.stringify(
      {
        fields: params.schema.fields,
        notes: params.schema.notes,
      },
      null,
      2
    ),
    'User request:',
    params.prompt,
  ];

  if (mode === 'edit' && params.currentData) {
    parts.push(
      'Current entry data (revise according to the user request):',
      JSON.stringify(params.currentData, null, 2)
    );
  }

  parts.push(
    'CRITICAL OUTPUT RULES:',
    '- Reply with ONE raw JSON object only.',
    '- Do NOT wrap it in markdown fences (no ```).',
    '- Do NOT add commentary before or after the JSON.',
    '- The first character must be "{" and the last must be "}".'
  );

  return parts.filter(Boolean).join('\n\n');
}

/**
 * Models (esp. Claude via OpenRouter) often return ```json ... ``` or prose + JSON.
 */
export function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AppError('AI returned an empty response', 502);
  }

  const candidates: string[] = [trimmed];

  const fenceMatch = trimmed.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenceMatch?.[1]) {
    candidates.unshift(fenceMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch (error) {
      lastError = error;
    }
  }

  const preview = trimmed.slice(0, 120).replace(/\s+/g, ' ');
  // eslint-disable-next-line no-console
  console.warn(
    `[${PLUGIN_ID}] invalid JSON from model (len=${trimmed.length}, preview="${preview}…")`,
    lastError instanceof Error ? lastError.message : ''
  );
  throw new AppError(
    'AI returned invalid JSON. Try again, or set AI_PAGE_GENERATOR_MODEL=openai/gpt-4o-mini',
    502
  );
}

function normalizeMessageContent(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const p = part as { text?: string; type?: string; content?: string };
          if (typeof p.text === 'string') return p.text;
          if (typeof p.content === 'string') return p.content;
        }
        return '';
      })
      .join('\n')
      .trim();
  }
  return '';
}

function mapProviderError(error: unknown): AppError {
  if (error instanceof AppError) return error;

  if (error instanceof Error && error.name === 'AbortError') {
    return new AppError('Generation was cancelled or timed out', 408);
  }

  const anyErr = error as {
    status?: number;
    code?: string;
    message?: string;
    error?: { message?: string };
  };

  const status = anyErr.status;
  const message =
    anyErr.error?.message || anyErr.message || 'AI provider request failed';

  if (status === 429 || anyErr.code === 'rate_limit_exceeded') {
    return new AppError('AI rate limit exceeded. Please try again later.', 429);
  }
  if (status === 401 || status === 403) {
    return new AppError('AI authentication failed. Check the API key.', 502);
  }
  if (status === 408 || anyErr.code === 'ETIMEDOUT') {
    return new AppError('AI request timed out. Please try again.', 408);
  }

  safeLog(message);
  return new AppError('AI generation failed. Please try again.', 502);
}

function safeLog(message: string) {
  if (message.toLowerCase().includes('api key') || message.length > 300) {
    return;
  }
  // eslint-disable-next-line no-console
  console.warn(`[${PLUGIN_ID}] provider error: ${message}`);
}

function supportsJsonObjectMode(model: string): boolean {
  const id = model.toLowerCase();
  // Anthropic via OpenRouter is unreliable with response_format=json_object
  if (id.includes('anthropic/') || id.includes('claude')) {
    return false;
  }
  return true;
}

function buildTranslateMessage(params: TranslateParams): string {
  return [
    `Translate this ${params.schema.displayName} entry${params.from ? ` from locale "${params.from}"` : ''} into locale "${params.to}".`,
    'Schema JSON (for field meaning and maxLength limits):',
    JSON.stringify({ fields: params.schema.fields }, null, 2),
    'Source entry JSON:',
    JSON.stringify(params.data, null, 2),
    'CRITICAL OUTPUT RULES:',
    '- Reply with ONE raw JSON object only, no markdown fences, no commentary.',
    '- Same keys, same nesting, same array lengths and order, same "__component" values as the source.',
    '- Translate every human-readable text. Keep URLs, anchors (#...), paths, slugs, emails, phone numbers and enum values unchanged.',
  ].join('\n\n');
}

/** OpenRouter (OpenAI-compatible API): one chat completion that must contain a JSON object. */
async function openRouterText(
  strapi: Core.Strapi,
  params: { system: string; user: string; signal?: AbortSignal }
): Promise<string> {
  const { apiKey, model } = getProviderSettings(strapi);
  const client = new OpenAI({
    apiKey,
    baseURL: getBaseUrl(strapi),
    timeout: OPENAI_TIMEOUT_MS,
    defaultHeaders: {
      'HTTP-Referer': process.env.AI_PAGE_GENERATOR_REFERER || 'https://strapi.local',
      'X-Title': process.env.AI_PAGE_GENERATOR_APP_NAME || 'Strapi AI Page Generator',
    },
  });
  const requestBody: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming = {
    model,
    temperature: 0.3,
    messages: [
      { role: 'system', content: params.system },
      { role: 'user', content: params.user },
    ],
  };
  if (supportsJsonObjectMode(model)) {
    requestBody.response_format = { type: 'json_object' };
  }
  let completion: OpenAI.Chat.ChatCompletion;
  try {
    completion = await client.chat.completions.create(requestBody, { signal: params.signal });
  } catch (error) {
    // Some OpenRouter models reject response_format — retry without it.
    if (!requestBody.response_format) throw error;
    delete requestBody.response_format;
    completion = await client.chat.completions.create(requestBody, { signal: params.signal });
  }
  return normalizeMessageContent(completion.choices?.[0]?.message?.content);
}

/** Sends one system + user message to the configured provider and returns the JSON object it answered with. */
async function requestJson(
  strapi: Core.Strapi,
  params: { system: string; user: string; signal?: AbortSignal }
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timeout);
      throw new AppError('Generation was cancelled', 408);
    }
    params.signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const call = { system: params.system, user: params.user, signal: controller.signal };
    const raw =
      getProviderSettings(strapi).provider === 'anthropic'
        ? await anthropicText(strapi, call)
        : await openRouterText(strapi, call);
    return extractJsonObject(raw);
  } catch (error) {
    throw mapProviderError(error);
  } finally {
    clearTimeout(timeout);
    params.signal?.removeEventListener('abort', onAbort);
  }
}

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async generateStructuredContent(params: GenerateParams): Promise<Record<string, unknown>> {
    return requestJson(strapi, {
      system: resolveSystemPrompt(strapi),
      user: buildUserMessage(params),
      signal: params.signal,
    });
  },

  /** Same structure, texts in another language. The caller merges it onto the source (see services/translate). */
  async translateStructuredContent(params: TranslateParams): Promise<Record<string, unknown>> {
    return requestJson(strapi, {
      system: resolveSystemPrompt(strapi, TRANSLATE_SYSTEM_PROMPT),
      user: buildTranslateMessage(params),
      signal: params.signal,
    });
  },
});
