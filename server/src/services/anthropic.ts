import Anthropic from '@anthropic-ai/sdk';
import type { Core } from '@strapi/strapi';

import { OPENAI_TIMEOUT_MS } from '../constants';
import { AppError } from './content-type-schema';
import { getProviderSettings } from './provider';

/** Models with server-side refusal fallbacks (Haiku has none). */
const SERVER_FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5)/;

function mapAnthropicError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Anthropic.APIUserAbortError) {
    return new AppError('Generation was cancelled or timed out', 408);
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new AppError('Claude authentication failed. Check ANTHROPIC_API_KEY.', 502);
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new AppError('Claude rate limit exceeded. Please try again later.', 429);
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new AppError('Claude request timed out. Please try again.', 408);
  }
  if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) {
    return new AppError('Claude API credit balance is too low (Plans & Billing in the Claude Console).', 402);
  }
  if (error instanceof Anthropic.APIError) {
    return new AppError(`Claude API error (${error.status ?? 'network'}). Please try again.`, 502);
  }
  return new AppError('AI generation failed. Please try again.', 502);
}

/**
 * One request to the Claude API (official SDK) that must answer with a single JSON object in text.
 * Returns the raw text; the caller extracts and validates the JSON.
 */
export async function anthropicText(
  strapi: Core.Strapi,
  params: { system: string; user: string; signal?: AbortSignal }
): Promise<string> {
  const settings = getProviderSettings(strapi);
  // Reads ANTHROPIC_API_KEY by default (apiKeyEnvVar overrides the variable name).
  const client = new Anthropic({ apiKey: settings.apiKey, timeout: OPENAI_TIMEOUT_MS });

  try {
    const response = await client.beta.messages.create(
      {
        model: settings.model,
        max_tokens: 16000,
        system: params.system,
        messages: [{ role: 'user', content: params.user }],
        thinking: { type: 'adaptive' },
        output_config: { effort: settings.effort },
        // If a safety classifier declines, the API retries on a fallback model in the same call.
        ...(SERVER_FALLBACK_MODELS.test(settings.model)
          ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
          : {}),
      },
      { signal: params.signal }
    );

    if (response.stop_reason === 'refusal') {
      throw new AppError('Claude declined this request. Rephrase the prompt and try again.', 422);
    }
    if (response.stop_reason === 'max_tokens') {
      throw new AppError('The generated content was too long and got cut off. Ask for a shorter page.', 502);
    }
    return response.content
      .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();
  } catch (error) {
    throw mapAnthropicError(error);
  }
}
