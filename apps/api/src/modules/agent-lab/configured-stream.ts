import type { StreamChunk, ChatResponse } from '../llm/providers/types';

/** Collect the actual provider stream while persisting bounded checkpoints.
 * Checkpoints are private runtime evidence, never a public answer projection.
 */
export async function collectConfiguredStream(chunks: AsyncIterable<StreamChunk>, identity: { provider: string; model: string },
  checkpoint: (content: string) => Promise<void>): Promise<ChatResponse & { checkpointError?: unknown }> {
  let content = '', saved = 0, savedAt = Date.now();
  let usage = { promptTokens: 0, completionTokens: 0 }, finishReason = 'error';
  let provider = identity.provider, model = identity.model;
  let checkpointError: unknown;
  const runCheckpoint = async (snapshot: string) => {
    try {
      await checkpoint(snapshot);
      saved = snapshot.length;
      savedAt = Date.now();
    } catch (error) {
      checkpointError = error;
      finishReason = 'error';
    }
  };
  try {
    for await (const chunk of chunks) {
      if (checkpointError) break;
      if (chunk.toolCall || chunk.isFallbackMarker) throw new Error('Configured text stream changed protocol');
      if (chunk.content) {
        content += chunk.content;
        if (content.length > 32768) throw new Error('Configured stream exceeds output bound');
        if (content.length - saved >= 256 || Date.now() - savedAt >= 250) await runCheckpoint(content);
      }
      if (checkpointError) break;
      if (chunk.usage) usage = chunk.usage;
      if (chunk.finishReason) finishReason = chunk.finishReason;
      if (chunk.provider) provider = chunk.provider;
      if (chunk.model) model = chunk.model;
    }
  } catch {
    // A provider interruption has no local checkpoint cause. Keep received usage.
    finishReason = 'error';
  }
  if (!checkpointError && content.length !== saved) await runCheckpoint(content);
  if (finishReason !== 'stop' && finishReason !== 'length') finishReason = 'error';
  return { content, usage, finishReason, provider, model, ...(checkpointError ? { checkpointError } : {}) };
}
