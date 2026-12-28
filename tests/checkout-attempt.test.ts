import { describe, expect, test } from "bun:test";
import { clearCheckoutAttempt, getCheckoutAttempt } from "../src/features/orders/checkout-attempt";

const template1 = "00000000-0000-4000-8000-000000000001";
const template2 = "00000000-0000-4000-8000-000000000002";
const request1 = "10000000-0000-4000-8000-000000000001";
const request2 = "10000000-0000-4000-8000-000000000002";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

describe("checkout idempotency receipt", () => {
  test("same cart and account retries, including same-tab reload, reuse ID", () => {
    const storage = memoryStorage();
    const a = getCheckoutAttempt(null, "a", [template1, template2], storage, () => request1);
    expect(getCheckoutAttempt(a, "a", [template2, template1], storage, () => request2).requestId).toBe(request1);
    expect(getCheckoutAttempt(null, "a", [template1, template2], storage, () => request2).requestId).toBe(request1);
  });
  test("new cart or different account creates new identity", () => {
    const storage = memoryStorage();
    const a = getCheckoutAttempt(null, "a", [template1], storage, () => request1);
    expect(getCheckoutAttempt(a, "b", [template1], storage, () => request2).requestId).toBe(request2);
    expect(getCheckoutAttempt(a, "a", [template2], storage, () => request2).requestId).toBe(request2);
  });
  test("confirmed success clears only its own stored identity", () => {
    const storage = memoryStorage();
    const a = getCheckoutAttempt(null, "a", [template1], storage, () => request1);
    clearCheckoutAttempt(a, storage);
    expect(getCheckoutAttempt(null, "a", [template1], storage, () => request2).requestId).toBe(request2);
  });
  test("storage unavailable still permits ID reuse in the mounted page", () => {
    const a = getCheckoutAttempt(null, "a", [template1], null, () => request1);
    expect(getCheckoutAttempt(a, "a", [template1], null, () => request2).requestId).toBe(request1);
  });
});
