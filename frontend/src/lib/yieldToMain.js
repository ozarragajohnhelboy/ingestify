/** Hand the main thread back so the browser can paint and handle input. */
export function yieldToMain() {
  const yieldFn = globalThis.scheduler?.yield;
  if (typeof yieldFn === "function") return yieldFn.call(globalThis.scheduler);
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * A real timer turn. scheduler.yield() can keep a long file scan marked
 * unresponsive; setTimeout lets clicks and scrolling run between files.
 */
export function yieldForInput() {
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
  // setTimeout, not scheduler.yield: a continuation can still be marked unresponsive.
  await yieldForInput();
  budget.until = performance.now() + budget.ms;
}
