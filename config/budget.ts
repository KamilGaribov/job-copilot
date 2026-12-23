/**
 * Spend guard for the paid batch commands (`pnpm score`, `pnpm process`).
 *
 * Before a run makes any LLM call, it estimates its cost. If the estimate is above this
 * limit, the run stops and says what it would cost; pass `--max-cost <usd>` to allow a
 * bigger run on purpose. While a run is going, it also stops starting new calls once the
 * money actually spent plus the next call would pass the limit, so a low estimate cannot
 * run away either.
 *
 * Single clicks in the UI (score one job, write one cover letter) cost cents and are not
 * limited here. For a hard ceiling on the whole account, set a spend limit in the Claude
 * Console as well.
 */
export const RUN_BUDGET_USD = 1;
