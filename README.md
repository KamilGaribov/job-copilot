# Job Copilot

A personal, AI-assisted job search tool. It collects remote job postings from public APIs, normalizes them with an LLM, filters and ranks them against my CV, and drafts tailored cover letters that cite only facts from that CV. **I review and submit every application myself.** Nothing is auto-applied and no site is scraped.

> Status: **Milestone 2 of 8 (profile: CV → structured profile → embeddings)**. Sections marked _(coming)_ are filled in as milestones land.

## Core loop

```
collect jobs → normalize (LLM) → hard filters (code) → semantic prefilter (embeddings)
→ score with reasons (LLM-as-judge) → I shortlist → grounded cover letter (LLM) → I apply → tracker
```

## Tech stack

| Layer | Choice |
| --- | --- |
| App | Next.js 16 (App Router, Cache Components), TypeScript strict, Tailwind CSS 4, shadcn/ui |
| Data | Postgres 16 + pgvector (Docker), Drizzle ORM + drizzle-kit migrations |
| Validation | Zod at every boundary (env, API responses, LLM output) |
| LLM | Anthropic Claude via `@anthropic-ai/sdk`, structured outputs, behind a provider-agnostic `llm/` module |
| Embeddings | OpenAI `text-embedding-3-small` (1536 dims) behind an `embeddings/` interface |
| Tests | Vitest |

## Model routing

Each LLM task picks its own model (`config/models.ts`). Every call is logged with the model that served it, its tokens and cost, so evals can compare models on real data.

| Task | Default model | Why |
| --- | --- | --- |
| `profile_extract` | `claude-haiku-5-5` | Fill a fixed schema from text: high volume, simple |
| `job_normalize` | `claude-haiku-5-5` | Same shape, runs on every ingested job |
| `job_score` | `claude-opus-5-5` | Judgment against a rubric, runs on the top N only |
| `cover_letter` | `claude-opus-5-5` | Careful, grounded writing, a few per week |

Override per group (`LLM_MODEL_EXTRACT`, `LLM_MODEL_REASON`) or per task (`LLM_MODEL_JOB_SCORE`, …) in `.env`. To put extraction on Opus too, set `LLM_MODEL_EXTRACT=claude-opus-5-5`. See [LEARNING.md](LEARNING.md#milestone-1-scaffold-model-routing-and-cost-accounting) for the trade-off.

## Quick start

Requirements: Node 24 LTS (`nvm use` reads `.nvmrc`; 22.12+ works), pnpm 10, Docker, an Anthropic API key and an OpenAI API key (embeddings only).

```bash
nvm use                     # Node 24 from .nvmrc
pnpm install
cp .env.example .env        # add OPENAI_API_KEY; Anthropic key or `ant auth login`
pnpm db:up                  # Postgres 16 + pgvector on localhost:5432
pnpm db:migrate             # enables pgvector, creates tables
pnpm dev                    # http://localhost:3000 → /profile to upload your CV
```

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm dev` / `build` / `start` | Next.js |
| `pnpm test` | Unit tests (no network, no API cost) |
| `pnpm test:live` | Live checks against the real APIs (costs about $0.001 per run) |
| `pnpm profile:import <cv.pdf>` | Import a CV from the command line (same pipeline as the upload form) |
| `pnpm typecheck` / `lint` | `tsc --noEmit` / ESLint |
| `pnpm db:up` / `db:down` | Start / stop the database container |
| `pnpm db:generate` / `db:migrate` / `db:studio` | Drizzle migrations and browser |
| `pnpm ingest`, `pnpm process`, `pnpm eval:*` | _(coming in milestones 3–7)_ |

## Project structure

```
config/        model routing, price table, embedding settings (filters, companies: coming)
drizzle/       SQL migrations (0000 enables pgvector)
evals/         eval datasets and results (coming)
scripts/       CLI entry points (profile:import; ingest/process/evals coming)
tests/fixtures/ fictional test data (sample CV PDF)
src/app/       Next.js routes
src/db/        Drizzle schema, client, queries
src/env.ts     Zod-validated environment
src/llm/       single entry point for every LLM call: routing, structured output, stop_reason checks, llm_calls log
src/embeddings/ embedding provider interface (OpenAI implementation), batching, cost log
src/prompts/   versioned prompts (profile-extract.v1) and the untrusted-text wrapper
src/schemas/   Zod schemas shared by prompts, DB and UI
src/pdf/       PDF → text (unpdf)
src/pipeline/  orchestration (CV import, re-embedding)
src/sources/ src/evals/   (coming)
```

## Data model

`profile` (single row) → `profile_items` (one per CV bullet, embedded) · `jobs_raw` (untouched source payloads) → `jobs` (normalized + filter results + embedding) → `scores` (model, prompt version, per-dimension points) · `applications` (status, follow-up, cover letter) · `llm_calls` (tokens, cost, latency, model, errors for every call).

## Architecture _(coming in Milestone 8)_

## Design decisions _(coming)_

## Eval results _(coming in Milestone 7)_

## Cost per 100 jobs _(coming in Milestone 7)_

## Deploy notes _(coming in Milestone 8)_
