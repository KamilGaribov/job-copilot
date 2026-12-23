# Job Copilot

A personal, AI-assisted job search tool. It collects remote job postings from public APIs, normalizes them with an LLM, filters and ranks them against my CV, and drafts tailored cover letters that cite only facts from that CV. **I review and submit every application myself.** Nothing is auto-applied and no site is scraped.

> Status: **Milestone 4 of 8 (normalization with an LLM, hard filters in code, the `/jobs` list and the "Paste a job" form)**. Sections marked _(coming)_ are filled in as milestones land.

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
pnpm ingest                 # fetch postings from the public job APIs (~30 s)
pnpm process                # pre-screen, normalize new postings with Haiku, run the hard filters (~$0.40 the first time)
pnpm dev                    # http://localhost:3000 → /profile to upload your CV, /jobs for the list
```

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm dev` / `build` / `start` | Next.js |
| `pnpm test` | Unit tests (no network, no API cost) |
| `pnpm test:live` | Live checks against the real APIs: the LLM check costs about $0.001, the source contract checks are free (`pnpm test:live src/sources` runs only those) |
| `pnpm profile:import <cv.pdf>` | Import a CV from the command line (same pipeline as the upload form) |
| `pnpm ingest` | Fetch postings from all sources into `jobs_raw` (deduplicated, idempotent). Flags: `--source lever,hn`, `--fresh`, `--dry-run`, `--verbose` |
| `pnpm typecheck` / `lint` | `tsc --noEmit` / ESLint |
| `pnpm db:up` / `db:down` | Start / stop the database container |
| `pnpm db:generate` / `db:migrate` / `db:studio` | Drizzle migrations and browser |
| `pnpm process` | Raw postings → pre-screen (code) → normalize (LLM, only new or changed postings) → hard filters (code). Flags: `--dry-run` (funnel and estimated cost, no calls), `--limit 20`, `--filters-only` (re-run filters after editing `config/filters.ts`), `--renormalize` (redo jobs from an older prompt version), `--concurrency 4` |
| `pnpm eval:*` | _(coming in Milestone 7)_ |

## Project structure

```
config/        model routing, prices, embeddings, job sources and company boards, filter rules
drizzle/       SQL migrations (0000 enables pgvector)
evals/         eval datasets and results (coming)
scripts/       CLI entry points (profile:import, ingest, process; evals coming)
tests/fixtures/ fictional test data (sample CV PDF, source API responses, job postings incl. an injection attack)
src/app/       Next.js routes
src/db/        Drizzle schema, client, queries
src/env.ts     Zod-validated environment
src/llm/       single entry point for every LLM call: routing, structured output, stop_reason checks, llm_calls log
src/embeddings/ embedding provider interface (OpenAI implementation), batching, cost log
src/prompts/   versioned prompts (profile-extract.v1, job-normalize.v1) and the untrusted-text wrapper
src/schemas/   Zod schemas shared by prompts, DB and UI
src/pdf/       PDF → text (unpdf)
src/sources/   one adapter per job source (JSON APIs and RSS feeds), HTML → text, polite HTTP client with cache
src/pipeline/  orchestration: CV import, ingest and dedupe, pre-screen, normalization, hard filters, time zones, pasted jobs
src/evals/     (coming)
```

## Job sources and attribution

Only public APIs meant for reuse. Nothing is scraped and nothing is submitted automatically. Every request carries the User-Agent `JobCopilot/0.1 (personal job search tool; reads public job board APIs only)`, goes at most once per second per host, and is cached in `.cache/sources/`.

| Source | Endpoint | Limits we respect | Attribution |
| --- | --- | --- | --- |
| Greenhouse | `boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true` | 1 req/s, 2 h cache | Link to the posting |
| Lever | `api.lever.co/v0/postings/{token}?mode=json` | 1 req/s, 2 h cache | Link to the posting |
| Ashby | `api.ashbyhq.com/posting-api/job-board/{token}?includeCompensation=true` | 1 req/s, 2 h cache | Link to the posting |
| Remotive | `remotive.com/api/remote-jobs?category=software-dev` | At most 4 requests a day (6 h floor, even with `--fresh`) | Link back to the job on Remotive and name Remotive as the source |
| Himalayas | `himalayas.app/jobs/api/search?country=AZ&sort=recent`, 8 keyword searches | Up to 5 pages per search, stops at postings older than 30 days, 3 h cache. Optional free key (`HIMALAYAS_API_KEY`) for higher limits | Apply link is Himalayas' `applicationLink`, unchanged, and Himalayas is shown as the source. Postings are not passed on to other job boards |
| Remote OK | `remoteok.com/api` (latest jobs) | One request, 3 h cache | Followed link back to the job on Remote OK and Remote OK named as the source |
| Jobicy | `jobicy.com/api/jobs?industry=dev` | At most one pass an hour (1 h floor, even with `--fresh`), 3 h cache | Jobicy credited as the source, Apply goes to the job's Jobicy page |
| We Work Remotely | Official RSS feeds for full-stack, front-end and back-end programming | 2 h cache | Link to the job on We Work Remotely |
| Djinni | Official RSS: `djinni.co/jobs/rss/?primary_keyword=…&employment=remote`, 6 keywords | 2 h cache | Link to the job on Djinni |
| Hacker News | Algolia HN API: newest "Ask HN: Who is hiring?" thread, one request for the whole tree | 3 h cache | Link to the original comment |
| Pasted by hand | `/jobs/new` | Never fetched: only the text you paste (the link is stored, never opened) | Your own link |

The 30 company boards live in `config/companies.ts`. Each was checked against its live API before it was added. `pnpm ingest --dry-run` re-checks them all without writing anything. Search keywords, categories and feed keywords for the aggregators live in `config/sources.ts`.

**Not collected automatically:** LinkedIn and Indeed (their terms forbid it) and JustJoin.it (no public API, and its robots.txt disallows `/api/`). Postings from those sites come in through the paste form.

## Filters

From raw posting to the list, cheapest step first (`config/filters.ts` holds every threshold):

1. **Pre-screen (code, free):** posted in the last 30 days; an engineering title in the target stack; not marked on-site or hybrid by the board's own fields; a location that is not only places outside Azerbaijan's regions ("Remote - US", "Canada, USA"). Unclear cases go on. The same job on several boards is read once, from the company's own board when there is one.
2. **Normalization (Claude Haiku):** the posting, wrapped as untrusted data, becomes a `JobSchema` object. A salary the posting does not state is dropped in code.
3. **Hard filters (code, free to re-run):** remote only; a region that includes Azerbaijan; Baku (UTC+4) inside any stated candidate time zone range; fixed hours that start 08:00–13:00 Baku time; any required overlap inside 08:00–21:00 Baku time; not junior or an internship; stated pay at least $35/h at the top of the range. **Unknown values pass.** Ambiguous ones (a "Europe" region, hours without a time zone) pass with a warning.

The list ranks flexible hours first, then postings that do not state hours, then fixed schedules that fit.

## Data model

`profile` (single row) → `profile_items` (one per CV bullet, embedded) · `jobs_raw` (source payload, plain-text description, dedupe keys, last seen) → `jobs` (normalized + filter results + embedding) → `scores` (model, prompt version, per-dimension points) · `applications` (status, follow-up, cover letter) · `llm_calls` (tokens, cost, latency, model, errors for every call).

## Architecture _(coming in Milestone 8)_

## Design decisions _(coming)_

## Eval results _(coming in Milestone 7)_

## Cost per 100 jobs _(coming in Milestone 7)_

## Deploy notes _(coming in Milestone 8)_
