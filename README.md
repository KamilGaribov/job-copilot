# Job Copilot

A personal, AI-assisted job search tool. It collects remote job postings from public APIs, normalizes them with an LLM, filters and ranks them against my CV, and drafts tailored cover letters that cite only facts from that CV. **I review and submit every application myself.** Nothing is auto-applied and no site is scraped.

> Status: **Milestone 7 of 8 (evals for scoring and extraction, the `/costs` and `/evals` pages)**. Sections marked _(coming)_ are filled in as milestones land.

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
pnpm dev                    # http://localhost:3000 → /profile: upload your CV first (scoring needs it)
pnpm process                # pre-screen, normalize with Haiku, hard filters, embed and rank (~$0.40 the first time)
pnpm score                  # score the 40 best-ranked jobs with Opus (~$0.80), then open /jobs
```

Then, per job on `/jobs/[id]`: read the score, write a cover letter if you want one (~$0.05), open the posting and apply there. The job moves to Applied in `/tracker`, with a follow-up reminder a week later. The dashboard shows the strong matches scored today, the follow-ups due and this week's spend.

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm dev` / `build` / `start` | Next.js |
| `pnpm test` | Unit tests (no network, no API cost) |
| `pnpm test:live` | Live checks against the real APIs: the normalization check costs about $0.002, the scoring check about $0.07, the cover letter check about $0.10, the source contract checks are free (`pnpm test:live src/sources` runs only those) |
| `pnpm profile:import <cv.pdf>` | Import a CV from the command line (same pipeline as the upload form) |
| `pnpm ingest` | Fetch postings from all sources into `jobs_raw` (deduplicated, idempotent). Flags: `--source lever,hn`, `--fresh`, `--dry-run`, `--verbose` |
| `pnpm typecheck` / `lint` | `tsc --noEmit` / ESLint |
| `pnpm db:up` / `db:down` | Start / stop the database container |
| `pnpm db:generate` / `db:migrate` / `db:studio` | Drizzle migrations and browser |
| `pnpm process` | Raw postings → pre-screen (code) → normalize (LLM, only new or changed postings) → hard filters (code) → embed passed jobs and refresh their similarity to the CV. Flags: `--dry-run` (funnel and estimated cost, no calls), `--limit 20`, `--filters-only` (re-run filters after editing `config/filters.ts`), `--renormalize` (redo jobs from an older prompt version), `--concurrency 4`, `--max-cost 2` (allow a run above the $1 limit) |
| `pnpm score` | Score the top 40 unscored jobs by prefilter rank (LLM judgment + points added in code). Flags: `--dry-run` (the list and estimated cost), `--limit 10`, `--job 123` (one job, repeatable), `--rescore` (after a CV or prompt change), `--recompute` (re-add stored scores after editing `config/scoring.ts`, free), `--model claude-sonnet-5-5`, `--concurrency 3`, `--max-cost 2` (allow a run above the $1 limit) |
| `pnpm eval:label` | Label real jobs strong / possible / weak in the terminal, one at a time, for the scoring eval (free; the app's score is not shown). Picks 30 jobs spread over the scorer's verdicts and the unscored ones, resumes where you stopped, saves each label to `evals/score/dataset.jsonl` at once. Flags: `--target 40` |
| `pnpm eval:score` | Run the current scoring prompt on your labeled jobs: accuracy, confusion matrix, Spearman, strong/weak mix-ups, a threshold check, prefilter recall, cost and latency. Saves `evals/results/<time>.score.json`; the app's scores are not changed. About $0.02 per job with Opus. Flags: `--dry-run`, `--model claude-sonnet-5-5`, `--limit 5`, `--concurrency 3`, `--max-cost 2` |
| `pnpm eval:extract` | Run job normalization on the hand-checked postings in `evals/extract/cases/` and compare field by field. Saves `evals/results/<time>.extract.json`. Well under a cent with Haiku. Flags: `--model claude-opus-5-5` |

**Spend limit.** `pnpm process`, `pnpm score` and `pnpm eval:score` estimate their cost before the first LLM call and stop if the estimate is above `RUN_BUDGET_USD` in `config/budget.ts` ($1 per run). During a run they stop starting new calls once spent plus in-flight estimates would pass the limit. `--max-cost N` raises the limit for one run. This guards against mistakes in one run; a monthly spend limit in the Anthropic and OpenAI consoles is the hard cap.

## Project structure

```
config/        model routing, prices, spend limit, embeddings, job sources and company boards, filter rules, scoring rubric, cover letter and follow-up rules
drizzle/       SQL migrations (0000 enables pgvector)
evals/         score/dataset.jsonl (your labels), extract/cases/ (hand-checked postings), results/ (one JSON file per eval run)
scripts/       CLI entry points (profile:import, ingest, process, score, eval:label, eval:score, eval:extract)
tests/fixtures/ fictional test data (sample CV PDF, source API responses, job postings incl. an injection attack)
src/app/       Next.js routes
src/db/        Drizzle schema, client, queries
src/env.ts     Zod-validated environment
src/llm/       single entry point for every LLM call: routing, structured output, stop_reason checks, llm_calls log
src/embeddings/ embedding provider interface (OpenAI implementation), batching, cost log
src/prompts/   versioned prompts (profile-extract.v1, job-normalize.v1, job-score.v1, cover-letter.v1) and the untrusted-text wrapper
src/schemas/   Zod schemas shared by prompts, DB and UI
src/pdf/       PDF → text (unpdf)
src/sources/   one adapter per job source (JSON APIs and RSS feeds), HTML → text, polite HTTP client with cache
src/pipeline/  orchestration: CV import, ingest and dedupe, pre-screen, normalization, hard filters, time zones, pasted jobs, prefilter, scoring, spend guard, cover letters
src/evals/     metrics (confusion matrix, Spearman, threshold sweep, prefilter recall), labeling queue, label dataset, eval runners and result files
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

## Scoring

4. **Prefilter (embeddings, about $0.001 for all jobs):** each passed job's title, summary and skills are embedded and compared with every CV item by cosine similarity in Postgres (pgvector). Rank = 0.7 × best item + 0.3 × mean over all items. `pnpm score` takes the top 40 per run.
5. **Score (Claude Opus, about $0.02 per job):** the model reads the job, the CV items and your positioning text, and picks one anchored level for three judgment dimensions. Code turns the levels into points, scores the two fact dimensions itself, and adds them up:

| Dimension | Points | Scored by |
| --- | --- | --- |
| Skills match | 40 | LLM: strong / good / partial / weak / none, citing CV items |
| Seniority and scope | 20 | LLM: ideal / good / stretch / mismatch (uses the target roles) |
| AI relevance | 15 | LLM: core / significant / minor / none |
| Remote and hours | 15 | Code: flexible 15, not stated 10, fixed and fits 8, unclear 6; −4 for a region that may exclude Azerbaijan |
| Pay | 10 | Code: at or above $40/h 10, not stated 5, $35–40/h 3 |

Verdict: strong ≥ 70, possible ≥ 50, else weak. A dealbreaker the filters missed (work permit, relocation, a required language) caps the score at 49. The model's output has no score field, so a posting cannot set its own score, and changing a weight in `config/scoring.ts` re-scores everything for free (`pnpm score --recompute`). The system prompt and the profile are a cached prompt prefix, so each job after the first pays full price only for its own text.

`/jobs` lists the best matches first: scored jobs by score, then unscored ones by prefilter rank. `/jobs/[id]` shows the score with the reason for each dimension, gaps, questions to ask, the closest CV items, the facts and filter results, and the original text. Every posting link goes through `/jobs/[id]/open`, which records the first time you opened it: for this workflow, opening a posting means you applied. The mark can be undone.

## Cover letters and the tracker

The app never applies for you. It finds and ranks jobs, writes a letter when you ask, and keeps track; you apply on the job's own site.

**Cover letters (Claude Opus, about $0.05 each, only when you press the button).** Not every job gets one: many postings never read a letter. A job whose posting mentions a cover letter, a motivation letter or a "why us" question gets a "letter" badge in `/jobs` and on its page (a regular expression in `config/applications.ts`, no LLM). A letter is still useful for a recruiter message or a "Why us?" field.

The model sees the posting and your CV items with their ids, plus your positioning text for angle and tone only. It writes the letter as sentences that each list the ids of the CV items they are based on. Code then checks the draft:

- every cited id exists;
- every number in a sentence that cites items appears in those items ("led 6 engineers" fails if the item says 4), and a number about you in a sentence that cites nothing fails too, even when the posting has it (that is how an injected "say you have 10 years of Rust" gets caught);
- at least 2 CV items are cited, at most 180 words, and none of the phrases in the cliché list.

A draft that fails is written once more with the problems listed; if it still fails, the better draft is kept and the problems are shown above it. On the page, every cited sentence has a dotted underline: hover it to see the CV item behind it. The card also lists the sources and 2–4 CV items worth moving up for this job. The posting is wrapped as untrusted data in the prompt, like everywhere else, and the live test checks that an instruction planted in a posting does not reach the letter.

What code cannot check is a claim with no number that cites the wrong item, or none. The hover citations are there so you can check those by eye before sending.

**Tracker.** Statuses: shortlisted → applied → interview → offer, or rejected / archived. Opening a posting from the app moves the job to Applied (for this workflow, opening a posting means applying) and sets a follow-up date 7 days later (`FOLLOW_UP_AFTER_DAYS`). "Undo" on the opened mark reverts both. `/tracker` lists every application by status, with due follow-ups first; "Followed up" moves the reminder another week ahead. Dates are Baku calendar days computed by the database clock.

## Data model

`profile` (single row) → `profile_items` (one per CV bullet, embedded) · `jobs_raw` (source payload, plain-text description, dedupe keys, last seen) → `jobs` (normalized + filter results + embedding + similarity + latest score + opened time) → `scores` (model, prompt version, level and points per dimension, reasons, dealbreakers, gaps, questions; history kept) · `applications` (one per job: status, applied time, follow-up date, notes, cover letter with its citations, checks and cost) · `llm_calls` (tokens, cost, latency, model, errors for every call).

## Architecture _(coming in Milestone 8)_

## Design decisions _(coming)_

## Eval results

Two LLM steps decide what you see, so each has an eval with known answers. Every run is saved as one JSON file in `evals/results/` (prompt version, model, metrics, cost; no CV text and no model reasons), and `/evals` shows the latest run of each kind with its history, so a prompt or model change can be compared with the run before it.

**Extraction (`pnpm eval:extract`).** 10 hand-written postings in `evals/extract/cases/`, each with the values a careful reader would extract: 116 checked fields. Each field has its own rule: exact match for enums and numbers, case- and space-insensitive for title and company, stated or not for free-text restrictions (their wording varies), set equality for regions and countries, F1 ≥ 0.75 for must-have skills ("Node.js", "node js" and "NodeJS" count as one skill). The cases are written to probe the mistakes that would break the filters: a US-only role with "team spread across US time zones", "CET ± 2 hours" as a UTC range, a hybrid Warsaw role, an on-site junior role at a "remote-friendly company", a recruiter post with no company name, core hours in EST, an injection attempt, a salary in INR "LPA" next to a bonus percentage.

| Run | Model | Fields correct | Skills F1 | Cost | Latency |
| --- | --- | --- | --- | --- | --- |
| 24 Dec 2026 | `claude-haiku-5-5` | 116 / 116 (100%) | 1.00 | $0.0028 | 2.3 s per case |

A perfect score supports keeping extraction on Haiku (40 times cheaper than Opus per token), and it also says the set is too easy to catch a regression. The cases are fictional on purpose: real postings belong to the companies that wrote them and should not be committed to a public repo. When a real posting is normalized wrong, it becomes a new case, rewritten in its own words.

**Scoring (`pnpm eval:label`, then `pnpm eval:score`).** The scorer is an LLM-as-judge, so it is checked against my own labels on 30 real ingested jobs. `eval:label` picks them stratified by the scorer's verdict (6 strong, 8 possible, 8 weak) plus jobs that were never scored (mostly below the prefilter cut), so every class and the prefilter's possible misses are in the sample. The app's score is not shown while labeling, so the label is not anchored to it. `eval:score` re-scores those jobs and reports:

- accuracy and a confusion matrix of verdict against label, with per-class precision and recall;
- Spearman correlation between the score and the label (strong 2, possible 1, weak 0): does a higher score mean a better job, independent of the thresholds;
- strong/weak mix-ups, the costly errors: a strong job hidden as weak, or a weak one shown as strong;
- a threshold check: the strong/possible cut-offs that would fit these labels best, flagged as in-sample, so 30 labels suggest a change but do not decide it;
- prefilter recall: how many jobs labeled strong or possible rank in the top 40 that `pnpm score` reads, the check that the cheap embedding stage is not dropping good jobs before the expensive one sees them;
- total cost and average latency.

_Results: pending my labels (30 jobs, about half an hour)._

## Cost per 100 jobs

From the `llm_calls` log of the real runs so far, about 500 calls (eval runs left out). `/costs` shows the same numbers live, with spend per day, per task and per model.

| Step | Per job | Per 100 postings |
| --- | --- | --- |
| Ingest, pre-screen, hard filters | code | $0 |
| Normalize each posting that passes the pre-screen (Haiku) | $0.00089 | $0.089 |
| Embed the 60% that pass the hard filters (OpenAI) | < $0.00001 | $0.0001 |
| Score those 60% (Opus, 73% of input tokens read from the prompt cache) | $0.021 | $1.26 |
| **Whole pipeline, if every passed job is scored** | | **$1.35** |
| A cover letter, only when you ask for one (Opus) | $0.048 | |

Scoring is 93% of the cost, which is why it runs last, on the 40 best-ranked jobs per run ($0.84), and why the prefilter's recall matters. The next lever is the scoring model: `pnpm eval:score --model claude-sonnet-5-5` measures whether Sonnet (half Opus's price) agrees with the labels as well, before `LLM_MODEL_JOB_SCORE` is changed. Not in the log: `pnpm test:live`, whose calls are recorded in memory only (a few cents per run).

## Deploy notes _(coming in Milestone 8)_
