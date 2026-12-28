/** Browser-tab scoped idempotency receipt. No child or receipt information is stored. */
export type CheckoutAttempt = {
  accountId: string;
  cartKey: string;
  requestId: string;
};
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const keyFor = (accountId: string) => "kidzy-checkout-request-v1:" + accountId;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getCheckoutAttempt(
  previous: CheckoutAttempt | null,
  accountId: string,
  templateIds: string[],
  storage: StorageLike | null,
  createId: () => string = () => crypto.randomUUID(),
): CheckoutAttempt {
  const cartKey = JSON.stringify([...templateIds].sort());
  const matches = (candidate: CheckoutAttempt | null): candidate is CheckoutAttempt =>
    Boolean(candidate && candidate.accountId === accountId &&
      candidate.cartKey === cartKey && uuidPattern.test(candidate.requestId));
  if (matches(previous)) return previous;
  try {
    const saved = storage?.getItem(keyFor(accountId));
    const candidate = saved ? JSON.parse(saved) as CheckoutAttempt : null;
    if (matches(candidate)) return candidate;
  } catch {
    // Browser storage unavailable or malformed; use the in-memory attempt ref.
  }
  const attempt = { accountId, cartKey, requestId: createId() };
  try { storage?.setItem(keyFor(accountId), JSON.stringify(attempt)); } catch { /* In-memory fallback. */ }
  return attempt;
}

export function clearCheckoutAttempt(attempt: CheckoutAttempt, storage: StorageLike | null) {
  try {
    const saved = storage?.getItem(keyFor(attempt.accountId));
    if (saved && (JSON.parse(saved) as CheckoutAttempt).requestId === attempt.requestId) {
      storage?.removeItem(keyFor(attempt.accountId));
    }
  } catch { /* No stored attempt to clear. */ }
}
