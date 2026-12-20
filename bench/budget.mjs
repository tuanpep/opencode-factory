// A hard spending limit for a benchmark run. It counts what the runs report: dollars when OpenCode reports a cost,
// and always tokens (input plus output). The runner checks it before each run and stops once either limit is reached.

/** Build a budget. A limit of 0, undefined, or NaN is off. */
export function createBudget({ usd, tokens } = {}) {
  const limit = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : undefined)
  const state = { limitUsd: limit(usd), limitTokens: limit(tokens), usd: 0, tokens: 0 }
  return {
    state,
    /** Add one run's totals (`report.totals`). */
    add(totals = {}) {
      state.usd += Number(totals.costUsd) || 0
      state.tokens += (Number(totals.inputTokens) || 0) + (Number(totals.outputTokens) || 0)
    },
    /** Why the budget is spent, or undefined while there is room. Reaching the limit counts as spent. */
    exceeded() {
      if (state.limitUsd !== undefined && state.usd >= state.limitUsd) return `cost $${state.usd.toFixed(4)} reached the $${state.limitUsd} budget`
      if (state.limitTokens !== undefined && state.tokens >= state.limitTokens) return `${state.tokens} tokens reached the ${state.limitTokens} token budget`
      return undefined
    },
  }
}
