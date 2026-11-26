/**
 * Embedding settings live in one place because the vector dimension is baked into
 * the database schema (vector(1536) columns). Changing the model to one with a
 * different dimension means a new migration plus re-embedding every row.
 */
export const EMBEDDING_MODEL = "text-embedding-3-small" as const;
export type EmbeddingModelId = typeof EMBEDDING_MODEL;

export const EMBEDDING_DIMENSIONS = 1536;
