import type { GoogleGenAI } from '@google/genai';
import { rankRelevantMemories } from '../../src/lib/agentEngine';
import type { MemoryCategory, MemoryItem } from '../../src/lib/types';

const embeddingCache = new Map<string, number[]>();

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function getEmbedding(ai: GoogleGenAI, text: string): Promise<number[] | null> {
  const key = text.slice(0, 500);
  const cached = embeddingCache.get(key);
  if (cached) return cached;

  try {
    const res = await ai.models.embedContent({
      model: 'text-embedding-004',
      contents: key,
    });
    const values = res.embeddings?.[0]?.values;
    if (Array.isArray(values) && values.length > 0) {
      embeddingCache.set(key, values);
      return values;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Hybrid semantic + keyword memory ranking.
 * Falls back to keyword ranking if embeddings are unavailable.
 */
export async function rankMemoriesHybrid(
  ai: GoogleGenAI,
  memories: MemoryItem[],
  query: string,
  category?: MemoryCategory,
  limit = 6,
): Promise<Array<{ memory: MemoryItem; score: number }>> {
  const keywordRanked = rankRelevantMemories(memories, query, category, memories.length);
  const queryVec = await getEmbedding(ai, query);
  if (!queryVec) {
    return keywordRanked.slice(0, limit);
  }

  const scored: Array<{ memory: MemoryItem; score: number }> = [];
  for (const item of keywordRanked.slice(0, 25)) {
    const memVec = await getEmbedding(ai, `${item.memory.title}\n${item.memory.content}`);
    const semanticScore = memVec ? cosineSimilarity(queryVec, memVec) * 10 : 0;
    scored.push({
      memory: item.memory,
      score: item.score + semanticScore,
    });
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}
