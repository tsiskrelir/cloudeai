import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<{ remaining: number; deadline: number }>();

/** One shared budget for all parallel requests and redirect hops in an API call. */
export function withRequestBudget<T>(maxRequests: number, timeoutMs: number, fn: () => T): T {
  return storage.run({ remaining: maxRequests, deadline: Date.now() + timeoutMs }, fn);
}

export function reserveOutboundRequest(): number {
  const budget = storage.getStore();
  if (!budget) return Infinity;
  const time = budget.deadline - Date.now();
  if (time <= 0 || budget.remaining <= 0) throw new Error('Outbound audit request budget exhausted; check not verified');
  budget.remaining--;
  return time;
}
