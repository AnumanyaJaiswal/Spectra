const MODEL = 'gemini-embedding-2';
export const DIMENSIONS = 768;
export const INDEX_KEY = `${MODEL}:${DIMENSIONS}:v1`;

export const embeddingsEnabled = () =>
  !!process.env.GEMINI_API_KEY?.trim() && process.env.CHAT_SEMANTIC !== 'false';

export async function embed(texts: string[]): Promise<number[][]> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:batchEmbedContents`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY!.trim(),
      },
      body: JSON.stringify({
        requests: texts.map((text) => ({
          model: `models/${MODEL}`,
          content: { parts: [{ text }] },
          outputDimensionality: DIMENSIONS,
        })),
      }),
      signal: AbortSignal.timeout(20000),
    },
  );
  // Never include the response body in errors: it can echo the request.
  if (!response.ok) throw new Error(`Embedding failed (${response.status}).`);
  const data = (await response.json()) as {
    embeddings?: { values?: number[] }[];
  };
  const vectors = data.embeddings?.map((e) => e.values ?? []) ?? [];
  if (
    vectors.length !== texts.length ||
    vectors.some((v) => v.length !== DIMENSIONS)
  )
    throw new Error('Unexpected embedding response.');
  return vectors;
}