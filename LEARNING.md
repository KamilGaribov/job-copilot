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

---

## Milestone 2: CV → structured profile → embeddings

The first real AI pipeline: a PDF goes in, and out come a typed profile and one embedded "fact" per CV bullet. Measured on the fictional test CV (`tests/fixtures/pdf/sample-cv.pdf`): extraction on Claude Haiku 5.5 used 2,037 input and 728 output tokens, cost **$0.00057** and took 4.0 s. Embedding the 7 items used 163 tokens and cost **$0.000003**.

### 1. Structured outputs

**The idea.** Instead of asking the model to "please answer in JSON" and hoping, we send a JSON Schema with the request (`output_config.format`). The API then *constrains decoding*: at each step the model may only produce tokens that keep the output valid against the schema. The response is always parseable JSON with the right fields and types.

**How it works here.**

1. `ProfileSchema` (Zod) is the single source of truth. `zodOutputFormat()` from the SDK converts it to the JSON Schema subset that structured outputs support.
2. Constraints the API cannot enforce (`max(60)`, string lengths) are moved into the field description as hints. So **we validate again with Zod** after the call. Structured outputs guarantee the *shape*; Zod also guarantees the *rules*.
3. The `.describe()` texts in the schema are part of the prompt: the model reads them to learn what each field means.

**Why `create()` and not the SDK's `parse()`.** `parse()` parses the JSON for you, but if the output was cut off at `max_tokens` it throws a JSON error and the response (tokens, stop reason) is lost. We call `create()`, then check `stop_reason` *before* reading any content:

| `stop_reason` | Meaning | What we do |
| --- | --- | --- |
| `end_turn` | Finished normally | Parse JSON, validate with Zod |
| `max_tokens` | Output cut off: the JSON is incomplete | `LlmTruncatedError` (raise the limit or shorten input) |
| `refusal` | A safety classifier declined | `LlmRefusalError` with the category; retrying the same input won't help |
| anything else | Unexpected for a single structured call | `LlmUnexpectedStopError` |

Every outcome is logged to `llm_calls`, failures included: a refusal still bills input tokens.

**What structured outputs do *not* fix.** A schema-valid answer can still be wrong: an invented skill, a merged bullet, a changed number. That is a *faithfulness* problem, handled by the prompt ("use only facts written in the CV"), by keeping the raw model output (`profile.extracted`) for audits, by a live check (`pnpm test:live` asserts that numbers like "12,000" and "500+" survive exactly), and later by evals (Milestone 7).

**Alternatives.**
- *"Reply with JSON" in the prompt:* breaks on markdown fences, chatty preambles and trailing commas. Needs repair logic.
- *Forced tool use* (a fake tool whose input is the JSON): the classic trick before structured outputs. On Claude Opus 5.5, forced `tool_choice` returns a 400, and tools are meant for actions, not output formatting.
- *Free text + regex:* fragile, untestable.

**Where it lives.** `src/schemas/profile.ts` (`ProfileSchema`), `src/llm/anthropic.ts` (`buildAnthropicParams`), `src/llm/client.ts` (`readStructuredOutput`, `createLlmClient`), `src/llm/errors.ts`, tests in `src/llm/*.test.ts`.

### 2. One wrapper for every LLM call

`createLlmClient()` is the only way app code talks to a model. One call does, in order: resolve the model for the task (`config/models.ts`), make the provider call, check `stop_reason`, validate, compute cost from the model that *served* the call, write one `llm_calls` row, and return typed data or a typed error.

- **Provider-agnostic.** `LlmProvider` has one method, `complete()`. Swapping Anthropic for another provider means one new file; the pipeline code does not change. Tests use a fake provider, so they are free and deterministic.
- **Retries.** The Anthropic and OpenAI SDKs retry 429, 5xx and connection errors with exponential backoff and honour `retry-after`. We set `maxRetries: 3` in one place instead of writing our own loop. Trade-off: one logical call is one log row, and its latency includes any retries.
- **Logging never breaks the feature.** If the `llm_calls` insert fails, the answer is still returned and the failure goes to stderr.
- **No CV text in logs.** Error messages are written by us and contain no input text. A test checks that a "SECRET CV TEXT" marker never reaches the log.
- **Refusal fallback.** For Opus and Sonnet, requests carry `fallbacks: "default"`: if a classifier declines, the API re-runs the request on a fallback model inside the same call. Haiku 5.5 has no server-side fallback. The served model is logged and priced (the fallback targets are in the price table).

### 3. Embeddings

**The idea.** An embedding model turns a text into a fixed-length vector (here 1,536 numbers). Texts with similar meaning end up close together, even with different words: "built a RAG assistant" lands near "experience with retrieval-augmented generation". Closeness is measured with **cosine similarity**, the cosine of the angle between two vectors: 1 means the same direction, 0 means unrelated. OpenAI's vectors are unit length (we checked: ‖v‖² ≈ 1.000 in the database), so cosine similarity is just the dot product.

**Design choices.**
- **One vector per CV bullet, not one per CV.** A whole-CV vector averages everything into one blurry point. Per-item vectors let us find the *specific* evidence for a job (Milestone 5 uses the max and mean similarity over items). The same items are what cover letters cite (Milestone 6). Trade-off: short texts give noisier vectors, and there are more rows.
- **What we embed matters.** The input is `text + "Skills: …"` (`profileItemEmbeddingInput`), so technology names the bullet only implies still count. The role/company context is left out: company names add noise to similarity.
- **Edits invalidate vectors.** Changing an item's text or skills sets `embedding = null`, and it is re-embedded right away. If OpenAI is down or the key is missing, the profile is still saved and `/profile` offers "Compute missing embeddings".
- **Vectors belong to one model.** Vectors from different models are not comparable. Switching models means re-embedding everything, and a different dimension also means a migration. That is why the model and dimension live in `config/embeddings.ts`.

**Alternatives.** Voyage AI (Anthropic's recommended embeddings partner); `text-embedding-3-large` (3,072 dims, better quality, 6.5× the price); open-source models run locally (free, private, but you host them); a dedicated vector database (Pinecone, Qdrant) instead of pgvector. With a few thousand rows, pgvector keeps vectors next to the data they describe, with one database and transactional writes.

**Where it lives.** `src/embeddings/` (`EmbeddingProvider`, `createOpenAIEmbeddingProvider`, `createEmbedder` with batching and dimension checks), `src/pipeline/profile.ts` (`embedMissingProfileItems`, `profileItemEmbeddingInput`), the `vector(1536)` columns and HNSW indexes in `src/db/schema.ts`.

### 4. PDF → text, and treating the CV as untrusted input

We extract the text layer locally with `unpdf` (a serverless build of Mozilla's PDF.js, actively maintained, no native dependencies) and send *text* to the model.

- **Alternative: send the PDF itself to Claude.** Claude reads PDFs natively, scans included. But every page is processed as an image plus text, which costs more tokens. We also want the raw text stored (`profile.raw_text`) so we can re-run extraction with a new prompt or model for free. Scanned CVs are rejected with a clear message; native PDF input is the upgrade path if that ever matters.
- **Untrusted input, even my own CV.** The text is wrapped by `wrapUntrusted("cv", …)`, and any `</cv>` inside the text is neutralized, so the document cannot close the tag and pose as instructions. Today the CV is mine; in Milestone 4 the same helper wraps job postings written by strangers.
- **Versioned prompt.** `src/prompts/profile-extract.v1.ts` with `PROFILE_EXTRACT_PROMPT_VERSION`, stored on the profile and on every `llm_calls` row.

### 5. A note on the model choice for extraction

With the measured token counts, the same extraction on Opus 5.5 would cost about 2,037 × $4/M + 728 × $20/M ≈ **$0.023**, 40 times the Haiku price. On the fictional CV, Haiku extracted all 7 bullets faithfully: every number was intact, each bullet had the right role, AI skills were kept separate from core skills, and years of experience came out as 6. A CV is uploaded rarely, so cost hardly matters here. The real test of Haiku is job normalization in Milestone 4, which runs on every job.

### Interview questions

**Q1. How do you get reliable structured data out of an LLM?**
Use the API's structured outputs: send a JSON Schema and let the API constrain decoding, so the response always parses and has the right shape. Define the schema once in Zod and validate again after the call, because some constraints (number ranges, lengths) are only hints to the model. Check `stop_reason` before reading content: a `max_tokens` cut-off or a refusal should be a typed error, not a JSON parse error. Schema-valid does not mean correct, so faithfulness needs prompt rules plus evals.

**Q2. Why embed each CV bullet separately instead of the whole CV?**
One vector for a whole document averages all its topics. Per-bullet vectors let you match a job to the specific experience that supports it, using the max similarity for strong single evidence and the mean for overall fit. The same granular items are what generated text can cite, which makes grounding checkable. The cost is more vectors and noisier similarity on very short texts, which we reduce by adding the skill names to each item's embedding input.

**Q3. An extraction call fails in production. How do you find out why, and what do you do?**
Every call is logged with model, prompt version, tokens, latency, `stop_reason` and a content-free error. `max_tokens` means the output limit is too low or the input too long. `refusal` means a safety classifier declined: retrying won't help, so use a fallback model or surface it to the user. A schema validation error means the output broke a rule the schema could only hint at, so tighten the prompt or the schema. 429/5xx/network errors are transient and already retried with backoff by the SDK. If the profile is saved but embeddings failed, the data is kept and only the vectors are recomputed later.
