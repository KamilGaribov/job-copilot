-- pgvector must exist before any vector(n) column is created.
-- Kept in a migration (not a docker init script) so Neon/Supabase deploys get it too.
CREATE EXTENSION IF NOT EXISTS vector;
