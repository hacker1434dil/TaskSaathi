import { SARVAM_ECOSYSTEM_ENDPOINTS } from '../../../src/lib/sarvamConfig.ts';
import { requestSarvamApi, SarvamApiError } from '../httpClient.ts';

export interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionParams {
  messages: ChatCompletionMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface ChatCompletionResult {
  model: string;
  content: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

/**
 * Reusable Sarvam 105B chat completion service.
 * Keeps existing `/api/ai/*` routes intact while offering a shared typed module for ecosystem services.
 */
export async function createChatCompletion(
  params: ChatCompletionParams
): Promise<ChatCompletionResult> {
  const response = await requestSarvamApi({
    productId: 'chat_105b',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.chatCompletions,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'sarvam-105b',
      messages: params.messages,
      temperature: params.temperature ?? 0.3,
      max_tokens: params.maxTokens ?? 1200,
    }),
    timeoutMs: params.timeoutMs ?? 30_000,
    retryTransient: true,
  });

  const data = (await response.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new SarvamApiError(
      'Sarvam 105B returned an empty completion response.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  return {
    model: data.model || 'sarvam-105b',
    content,
    usage: data.usage
      ? {
          promptTokens: data.usage.prompt_tokens,
          completionTokens: data.usage.completion_tokens,
          totalTokens: data.usage.total_tokens,
        }
      : undefined,
  };
}
