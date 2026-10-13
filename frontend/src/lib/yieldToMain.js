/** Hand the main thread back so the browser can paint and handle input. */
export function yieldToMain() {
  const yieldFn = globalThis.scheduler?.yield;
  if (typeof yieldFn === "function") return yieldFn.call(globalThis.scheduler);
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Yield only after this much main-thread time, so fast work stays fast. */
export function frameBudget(ms = 12) {
  return { until: 0, ms };
}

export async function yieldIfNeeded(budget) {
  const now = performance.now();
  if (!budget.until) {
    budget.until = now + budget.ms;
    return;
  }
  if (now < budget.until) return;
  await yieldToMain();
  budget.until = performance.now() + budget.ms;
}
