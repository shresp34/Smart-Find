import { env } from '../config/env.js';
import { AppError, Errors } from '../lib/errors.js';

export interface AiHealthResponse {
  status: string;
  service: string;
  model_name: string;
  model_version: string;
  model_loaded: boolean;
  device: string;
  embedding_dimension: number;
}

export interface EmbedResponse {
  model_version: string;
  device: string;
  dimension: number;
  normalized_texts: string[];
  embeddings: number[][];
}

export interface SimilarityResponse {
  model_version: string;
  device: string;
  scores: number[];
  raw_cosines: number[];
}

export async function fetchAiHealth(
  timeoutMs = Math.min(env.AI_SERVICE_TIMEOUT_MS, 2000)
): Promise<AiHealthResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${env.AI_SERVICE_URL}/health`, {
      method: 'GET',
      signal: controller.signal,
    });

    if (!response.ok) {
      throw Errors.serviceUnavailable(`AI health check returned HTTP ${response.status}`);
    }

    return (await response.json()) as AiHealthResponse;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw Errors.serviceUnavailable('AI matching service is currently unavailable');
  } finally {
    clearTimeout(timer);
  }
}

async function postToAiService<T>(
  path: string,
  body: unknown,
  timeoutMs = env.AI_SERVICE_TIMEOUT_MS
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw Errors.serviceUnavailable(
        `AI service returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`
      );
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw Errors.serviceUnavailable('AI matching service is currently unavailable');
  } finally {
    clearTimeout(timer);
  }
}

export async function requestEmbeddings(
  texts: string[],
  timeoutMs?: number
): Promise<EmbedResponse> {
  if (texts.length === 0) {
    throw Errors.badRequest('At least one text is required for embedding generation');
  }
  return postToAiService<EmbedResponse>('/embed', { texts }, timeoutMs);
}

export async function requestSimilarity(
  queryEmbedding: number[],
  candidateEmbeddings: number[][]
): Promise<SimilarityResponse> {
  return postToAiService<SimilarityResponse>('/similarity', {
    query_embedding: queryEmbedding,
    candidate_embeddings: candidateEmbeddings,
  });
}
