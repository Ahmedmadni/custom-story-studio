import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const artifacts = process.env.KIDZY_CHECKOUT_ARTIFACTS || "/tmp/kidzy-checkout-fixture";
await mkdir(artifacts, { recursive: true });
const base = "http://127.0.0.1:4185";
const fixtureOrigin = "http://127.0.0.1:4186";
const user = {
  id: "00000000-0000-4000-8000-000000000011",
  email: "checkout-fixture@example.invalid", aud: "authenticated", role: "authenticated",
  app_metadata: { provider: "email" }, user_metadata: {},
  created_at: "2020-01-01T00:00:00Z",
};
const templateId = "00000000-0000-4000-8000-000000000012";
const orderId = "00000000-0000-4000-8000-000000000013";
const expires = Math.floor(Date.now() / 1000) + 3600;
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
// Synthetic token, accepted by this localhost fixture only.
const token = [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: user.id, aud: user.aud, role: user.role, exp: expires }), "fixture"].join(".");
const session = { access_token: token, refresh_token: "fixture-refresh", expires_in: 3600, expires_at: expires, token_type: "bearer", user };
const stored = new Set();
const calls = [];
const fixture = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, fixtureOrigin);
    const path = decodeURIComponent(url.pathname);
    res.setHeader("Access-Control-Allow-Origin", base);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] || "*");
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    const raw = [];
    for await (const chunk of req) raw.push(chunk);
    const bytes = Buffer.concat(raw);
    const type = req.headers["content-type"] || "";
    const body = bytes.length && type.includes("application/json") ? JSON.parse(bytes.toString()) : null;
    const reply = (data, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const single = (rows) => req.headers.accept?.includes("vnd.pgrst.object") ? rows[0] ?? null : rows;
    if (path === "/auth/v1/token" && body?.email === user.email && body?.password === "fixture-password") return reply(session);
    if (path === "/auth/v1/user" && req.headers.authorization === "Bearer " + token) return reply(user);
    if (path === "/rest/v1/user_roles") return reply(single([{ role: "user" }]));
    if (path === "/rest/v1/profiles") return reply(single([{ onboarding_completed_at: "2020-01-01" }]));
    if (path === "/rest/v1/reward_accounts") return reply(single([{ balance: 100 }]));
    if (path === "/rest/v1/story_templates") return reply(single([{ id: templateId, is_custom: false, category: null }]));
    if (path.startsWith("/storage/v1/object/list/") && req.method === "POST") {
      const bucket = path.split("/").at(-1);
      const candidate = bucket + "/" + body?.prefix + "/" + body?.search;
      return reply(stored.has(candidate) ? [{ name: body.search }] : []);
    }
    if (path.startsWith("/storage/v1/object/") && req.method === "POST") {
      const key = path.slice("/storage/v1/object/".length);
      assert.ok(key.includes("/" + user.id + "/"));
      assert.ok(bytes.length > 0);
      stored.add(key);
      return reply({ Key: key, Id: key });
    }
    if (path === "/rest/v1/rpc/create_story_checkout") {
      calls.push(body);
      assert.equal(body._user_id, user.id);
      assert.match(body._request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      assert.equal(body._points, 100);
      assert.equal(body._rows[0].template_id, templateId);
      assert.equal(body._rows[0].price_egp, 150); // RPC applies the existing 25 EGP reward atomically.
      // The first local request fails; a retry must retain the original request ID.
      if (calls.length === 1) return reply({ message: "Synthetic transient failure", code: "FIXTURE" }, 503);
      return reply([orderId]);
    }
    if (path.startsWith("/rest/v1/")) return reply([]);
    return reply({ message: "Not implemented in checkout fixture" }, 404);
  } catch (error) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: String(error) }));
  }
});
await new Promise((resolve) => fixture.listen(4186, "127.0.0.1", resolve));
const child = spawn("bun", ["run", "dev", "--host", "127.0.0.1", "--port", "4185", "--strictPort"], {
  env: {
    PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8",
    VITE_SUPABASE_URL: fixtureOrigin, VITE_SUPABASE_PUBLISHABLE_KEY: "fixture-public-key",
    SUPABASE_URL: fixtureOrigin, SUPABASE_PUBLISHABLE_KEY: "fixture-public-key",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-server-key",
  },
  stdio: ["ignore", "pipe", "pipe"],
  detached: true,
});
let serverLog = "";
child.stdout.on("data", (data) => { serverLog += data; });
child.stderr.on("data", (data) => { serverLog += data; });
let browser;
let page;
const errors = [];
try {
  for (let i = 0; i < 90; i++) {
    try { if ((await fetch(base + "/auth", { signal: AbortSignal.timeout(5000) })).ok) break; } catch {}
    if (child.exitCode !== null || i === 89) throw new Error("Local app failed to start");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  await context.route("**/*", (route) => {
    const origin = new URL(route.request().url()).origin;
    return [base, fixtureOrigin].includes(origin) ? route.continue() : route.abort();
  });
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(base + "/auth");
  await page.waitForLoadState("networkidle");
  const login = page.getByRole("button", { name: "دخول إلى كيدزي" });
  for (let attempt = 0; attempt < 8; attempt++) {
    await page.locator("#email1").fill(user.email);
    await page.locator("#pass1").fill("fixture-password");
    if (await login.isEnabled()) break;
    await page.waitForTimeout(1000);
  }
  await login.click();
  await page.waitForURL(base + "/");
  // Direct checkout load with the existing cart storage, exercising hydration.
  await page.evaluate((id) => localStorage.setItem("hakayati_cart_v2", JSON.stringify([{
    templateId: id, slug: "cart-fixture", title: "قصة اختبارية", coverUrl: null, contentType: "story", isCustom: false,
  }])), templateId);
  await page.goto(base + "/checkout");
  const image = { name: "fixture.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3S0AAAAASUVORK5CYII=", "base64") };
  const reward = () => page.getByRole("checkbox", { name: "استبدال 100 نقطة بخصم 25 جنيه" });
  const submit = () => page.getByRole("button", { name: "تأكيد الطلب وإرسال للمراجعة" });
  const fill = async () => {
    await page.getByRole("heading", { name: "إتمام الطلب" }).waitFor();
    await page.getByPlaceholder("مثال: يوسف").fill("طفل اختبار اصطناعي");
    await page.getByRole("button", { name: /ولد/ }).click();
    await page.getByPlaceholder("01012345678").fill("01000000000");
    const files = page.locator('input[type="file"]');
    assert.equal(await files.count(), 2);
    await files.nth(0).setInputFiles(image);
    await files.nth(1).setInputFiles(image);
    await reward().waitFor();
    await reward().click();
    assert.equal(await reward().getAttribute("data-state"), "checked");
    await page.getByText("125 ج", { exact: true }).waitFor();
  };
  await fill();
  await page.screenshot({ path: join(artifacts, "checkout-reward-390.png") });
  await submit().click();
  await page.getByText(/تعذر إرسال الطلب أو تطبيق الخصم/).waitFor();
  assert.equal(calls.length, 1);
  await page.reload();
  await fill();
  await submit().click();
  await page.waitForURL(base + "/my-orders");
  assert.equal(calls.length, 2);
  assert.equal(calls[0]._request_id, calls[1]._request_id);
  assert.equal(calls[0]._points, calls[1]._points);
  assert.deepEqual(errors, []);
  const result = {
    pass: true, viewportWidth: 390, cartHydration: true, rewardSelection: true,
    estimatedTotalEgp: 125, fixtureRequests: calls.length, sameRequestIdAfterReload: true,
    noProductionRequests: true,
  };
  await writeFile(join(artifacts, "checkout-results.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (error) {
  await page?.screenshot({ path: join(artifacts, "checkout-error.png") }).catch(() => {});
  await writeFile(join(artifacts, "checkout-results.json"), JSON.stringify({ pass: false, error: String(error), rpcCalls: calls.length, errors }, null, 2));
  console.error(String(error));
  throw error;
} finally {
  if (browser) await browser.close();
  try { process.kill(-child.pid, "SIGTERM"); } catch {}
  fixture.close();
  await writeFile(join(artifacts, "checkout-server.log"), serverLog);
}
