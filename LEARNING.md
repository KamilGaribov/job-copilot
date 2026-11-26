# Learning notes

One section per milestone. Each one explains the AI engineering idea in plain language, why it was built this way, what the alternatives were, where it lives in the code, and three interview questions with short answers.

---

## Milestone 1: Scaffold, model routing and cost accounting

Milestone 1 makes no LLM calls yet. It does make two decisions that shape everything after it: **which model handles which task**, and **how every call is costed**. It also prepares the database to store embeddings.

### 1. Model routing per task

**The idea.** One app can use several models. Routing means picking a model per task, based on what the task needs, rather than one model for everything.

Our four LLM tasks fall into two groups:

| Group | Tasks | What the task is | Volume | Default |
| --- | --- | --- | --- | --- |
| extract | `profile_extract`, `job_normalize` | Read text, fill a fixed schema, copy facts, don't judge | Every job ingested (hundreds a week) | Claude Haiku 5.5 |
| reason | `job_score`, `cover_letter` | Weigh evidence against a rubric; write persuasive, grounded text | Top 40 per run; a few letters a week | Claude Opus 5.5 |

**Why.** The price gap is large. Take one normalization call with roughly 3,000 input tokens and 1,500 output tokens (thinking tokens count as output):

- Haiku 5.5: 3,000 × $0.10/M + 1,500 × $0.50/M ≈ **$0.001**
- Opus 5.5: 3,000 × $4/M + 1,500 × $20/M ≈ **$0.042**, about 40 times more

At 1,000 jobs a month that is about $1 against about $42 for normalization alone. Scoring runs only on the jobs that survive the filters and the prefilter, so paying for the strongest model is affordable there. That is also where quality matters most: a bad score hides a good job from me.

**The trade-off.** The cheaper model costs something too:

- **Extraction errors flow downstream.** If Haiku misreads "must be authorized to work in the US" and leaves `locationRestrictions` null, the hard filter lets a job through that it should reject. The opposite mistake rejects a good job silently. That is worse, because I never see it.
- **Not every error costs the same.** A wrong `summary` is harmless. A wrong `salaryPeriod` ("year" read as "hour") breaks the pay filter. When we evaluate extraction (`pnpm eval:extract`, Milestone 7), the fields that feed filters matter most.
- **Errors can be repaired.** `jobs_raw` keeps the untouched payload, so I can re-run normalization with a better model or prompt later. That makes starting cheap a low-risk choice.
- **Speed.** Haiku is faster, so `pnpm process` finishes sooner on a large batch.

**How we keep it honest.** Every call writes a row to `llm_calls` with `model` (the model that actually served it; a refusal fallback can change it), `requested_model`, `prompt_version`, tokens, `cost_usd`, latency and an optional `run_tag`. The eval scripts can run the same dataset with `--model` overrides and compare accuracy against cost. The routing decision rests on measurements, not on gut feeling.

**Alternatives considered.**

1. **One model for everything.** Simplest option, with consistent behaviour and one prompt-cache namespace, but cost grows with job volume. This is the right baseline for evals.
2. **Same strong model at lower effort.** On current Claude models, `effort` (low → max) controls how much the model thinks. Opus at `low` is sometimes as good as a smaller model at higher effort and keeps one model in the stack. Our evals should include this option.
3. **Cascade.** Run Haiku first and escalate to Opus only when Zod validation fails or the output looks unsure. This is cheap on average but needs more code, and two models means two cache namespaces.
4. **Batch API.** `pnpm process` runs offline, so the Message Batches API (about 50% cheaper, asynchronous) suits it well. Noted for later.

**Where it lives.**

- `config/models.ts`: `TASKS` (group, effort, max tokens per task), `GROUP_DEFAULTS`, `resolveTaskModel()` (order: override → task env → group env → default), `MODEL_CAPABILITIES` (e.g. which models support server-side refusal fallback).
- `src/env.ts`: `EnvSchema` checks the model env vars against the known model list.
- `src/app/page.tsx`: `ModelRoutingCard` shows the routing that is in effect.
- `config/models.test.ts`: the resolution order and the fail-fast on unknown models.

### 2. Token cost accounting

**The idea.** You pay for LLM calls per token. There are four kinds, each with its own rate:

| Kind | What it is |
| --- | --- |
| input | uncached prompt tokens |
| output | generated tokens, **thinking included** |
| cache read | prompt prefix served from the prompt cache (much cheaper than input) |
| cache write | prompt prefix stored in the cache (1.25 × input for the 5-minute TTL) |

`config/pricing.ts` holds a price table keyed by model id. `estimateLlmCostUsd()` turns an API `usage` object into dollars.

**Easy things to get wrong** (each one is handled or tested):

- **Rate cards with tiers.** Haiku 5.5 costs more when the whole prompt is over 100K tokens, and cached tokens count toward that threshold. See the test in `config/pricing.test.ts`.
- **Unknown models.** If an env var names a model that has no price, the cost would quietly come out as $0. `resolveTaskModel()` and `EnvSchema` reject unknown models up front.
- **Who actually served the call.** With a refusal fallback, the response can come from another model. We log `response.model`, not the model we asked for.
- **Tokens are not comparable across models.** Different tokenizers count the same text differently. Compare **cost per task** (per job normalized, per letter), not price per token.
- **Retries cost money too.** Each attempt is billed. The wrapper (Milestone 2) will log failures and retries as well.

**Alternatives.** Use the provider's usage and cost dashboards or Admin API. They are accurate for the bill but can't say "this eval run" or "this job". Per-call logging in our own table gives that detail, and the provider bill stays the cross-check.

**Where it lives.** `config/pricing.ts` (`LLM_PRICING`, `EMBEDDING_PRICING`, `estimateLlmCostUsd`, `estimateEmbeddingCostUsd`), the `llm_calls` table in `src/db/schema.ts`, `config/pricing.test.ts`.

### 3. Preparing for embeddings (preview)

`profile_items.embedding` and `jobs.embedding` are `vector(1536)` columns from the pgvector extension. Each has an **HNSW** index using `vector_cosine_ops`, so "find the CV bullets closest to this job" runs as fast approximate nearest-neighbour search inside Postgres. The dimension is set once, in `config/embeddings.ts`, because it is baked into the schema: a model with a different size needs a migration and a full re-embed. The pgvector extension is enabled in a migration (`drizzle/0000_enable_pgvector.sql`), not in a Docker init script, so a hosted Postgres (Neon, Supabase) gets it too. Milestones 2 and 5 cover the details.

### Interview questions

**Q1. Why not use the strongest model for every LLM call?**
Cost scales with volume, and different tasks need different capability. Normalization runs on every job and only fills a schema, so a small model is about 40 times cheaper per call and usually good enough. Scoring and cover letters run on a few items and need judgment, so the strong model's cost is justified there. I make the choice per task and check it with evals, so it is measured.

**Q2. How would you decide whether the cheaper model is good enough for extraction?**
Build a small labelled set of real postings with expected JSON. Run both models and measure accuracy per field. Weight the fields that drive decisions (location restrictions, salary, seniority) above cosmetic ones. Compare cost per job and look at the actual errors: if the cheap model's mistakes would flip filter outcomes, it is not good enough for those fields. Also consider the middle options: the strong model at low effort, or a cascade that escalates when validation fails.

**Q3. What goes into the cost of one LLM call, and what is easy to get wrong?**
Four token counts at different rates: uncached input, output (thinking included), cache reads and cache writes. Common mistakes: forgetting that thinking is billed as output, ignoring long-context rate cards, pricing by the requested model when a fallback served the call, comparing per-token prices across models with different tokenizers, and not counting failed attempts and retries. I log tokens and computed cost per call with the model that served it, and use the provider's bill as a cross-check.
