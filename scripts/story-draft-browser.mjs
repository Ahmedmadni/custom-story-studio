import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const artifacts = process.env.KIDZY_BROWSER_ARTIFACTS || "/tmp/kidzy-story-draft";
await mkdir(artifacts, { recursive: true });
const base = "http://127.0.0.1:4183";
const fixtureOrigin = "http://127.0.0.1:4184";
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "story-fixture@example.invalid", aud: "authenticated", role: "authenticated",
  app_metadata: { provider: "email" }, user_metadata: {},
  created_at: "2020-01-01T00:00:00Z",
};
const expires = Math.floor(Date.now() / 1000) + 3600;
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
// This token is solely for the ephemeral HTTP fixture, not a usable account credential.
const token = [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: user.id, aud: user.aud, role: user.role, exp: expires }), "fixture"].join(".");
const session = { access_token: token, refresh_token: "fixture-refresh", expires_in: 3600, expires_at: expires, token_type: "bearer", user };
let draft = null;
let writes = [];
const fixture = createServer(async (req, res) => {
  const url = new URL(req.url, fixtureOrigin);
  const path = url.pathname;
  res.setHeader("Access-Control-Allow-Origin", base);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] || "*");
  if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
  const raw = [];
  for await (const chunk of req) raw.push(chunk);
  const body = raw.length ? JSON.parse(Buffer.concat(raw).toString()) : null;
  const reply = (data, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const single = (rows) => req.headers.accept?.includes("vnd.pgrst.object") ? rows[0] ?? null : rows;
  if (path === "/auth/v1/token" && body?.email === user.email && body?.password === "fixture-password") return reply(session);
  if (path === "/auth/v1/user" && req.headers.authorization === "Bearer " + token) return reply(user);
  if (path === "/rest/v1/user_roles") return reply(single([{ role: "admin" }]));
  if (path === "/rest/v1/profiles") return reply(single([{ onboarding_completed_at: "2020-01-01" }]));
  if (path === "/rest/v1/wizard_drafts") {
    if (req.method === "GET") return reply(single(draft ? [{ payload: draft, updated_at: "2020-01-01" }] : []));
    if (req.method === "POST") {
      assert.equal(body.user_id, user.id);
      draft = structuredClone(body.payload);
      writes.push(draft);
      return reply({}, 201);
    }
    if (req.method === "DELETE") { draft = null; return reply({}); }
  }
  if (path.startsWith("/rest/v1/")) return reply([]);
  return reply({ message: "Not implemented by synthetic fixture" }, 404);
});
await new Promise((resolve) => fixture.listen(4184, "127.0.0.1", resolve));
// Override every relevant app environment value, and never use repository .env or real data.
const child = spawn("bun", ["run", "dev", "--host", "127.0.0.1", "--port", "4183", "--strictPort"], {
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
const results = [];
try {
  for (let i = 0; i < 90; i++) {
    try { if ((await fetch(base + "/create", { signal: AbortSignal.timeout(5000) })).ok) break; } catch {}
    if (child.exitCode !== null || i === 89) throw new Error("Local app failed to start");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] } : {}),
  });
  for (const width of [360, 390, 1440]) {
    draft = null; writes = [];
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 500, hasTouch: width < 500, serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      const origin = new URL(route.request().url()).origin;
      return [base, fixtureOrigin].includes(origin) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const next = () => page.getByRole("button", { name: "التالي", exact: true }).click();
    const selected = (button) => button.evaluate((el) => el.className.includes("bg-primary/10"));
    const pageCount = (n) => page.getByRole("button", { name: new RegExp("^" + n + " صفحة") });
    const portrait = () => page.getByRole("button", { name: /عمودي \(طولي\)/ });
    const landscape = () => page.getByRole("button", { name: /أفقي \(عريض\)/ });
    const waitForWrite = async (predicate) => {
      for (let i = 0; i < 100; i++) {
        if (draft && predicate(draft)) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("Draft write missing: " + JSON.stringify(draft));
    };
    try {
      await page.goto(base + "/auth");
      await page.waitForLoadState("networkidle");
      const login = page.getByRole("button", { name: "دخول إلى كيدزي" });
      for (let attempt = 0; attempt < 8; attempt++) {
        await page.locator("#email1").fill(user.email);
        await page.locator("#pass1").fill("fixture-password");
        if (await login.isEnabled()) break;
        await page.waitForTimeout(1000);
      }
      await page.getByRole("button", { name: "دخول إلى كيدزي" }).click();
      await page.waitForURL(base + "/");
      await page.goto(base + "/create");
      await page.waitForLoadState("networkidle");
      await page.waitForResponse((r) => r.url().includes("/rest/v1/user_roles") && r.ok(), { timeout: 3000 }).catch(() => {});
      await page.locator("#childName").fill("بطل اختبار اصطناعي");
      await page.getByRole("button", { name: /ولد/ }).click();
      await next();
      await page.locator("#age").fill("7");
      await next();
      await page.getByRole("button", { name: /العربية فقط/ }).click();
      await next();
      await next();
      await page.locator("#topic").fill("رحلة اختبارية إلى الحديقة");
      await waitForWrite((d) => d.topic === "رحلة اختبارية إلى الحديقة");
      await pageCount(16).click();
      await portrait().click();
      // No other field change: a genuine edit after the prior autosave settled.
      await page.waitForTimeout(2200);
      const firstSaved = structuredClone(draft);
      await page.screenshot({ path: join(artifacts, `selected-${width}.png`) });
      await page.reload();
      await page.getByRole("button", { name: "استئناف", exact: true }).click();
      await page.locator("#topic").waitFor();
      const first = {
        pages16: await selected(pageCount(16)), portrait: await selected(portrait()),
        topic: await page.locator("#topic").inputValue(),
      };
      await page.screenshot({ path: join(artifacts, `reopened-${width}.png`) });
      // Edit and allow the real server save handler to persist the new draft.
      await pageCount(10).click();
      await landscape().click();
      await page.locator("#topic").fill("رحلة اختبارية معدّلة");
      await waitForWrite((d) => d.topic === "رحلة اختبارية معدّلة");
      const secondSaved = structuredClone(draft);
      await page.reload();
      await page.getByRole("button", { name: "استئناف", exact: true }).click();
      const second = {
        pages10: await selected(pageCount(10)), landscape: await selected(landscape()),
        topic: await page.locator("#topic").inputValue(),
      };
      await next();
      const review = await page.getByText(/عدد الصفحات:.*10 صفحة/).isVisible();
      const pass = first.pages16 && first.portrait && first.topic === "رحلة اختبارية إلى الحديقة" &&
        firstSaved.pagesCount === 16 && firstSaved.orientation === "portrait" &&
        second.pages10 && second.landscape && second.topic === "رحلة اختبارية معدّلة" &&
        secondSaved.pagesCount === 10 && secondSaved.orientation === "landscape" && review && errors.length === 0;
      results.push({ width, pass, first, second, firstSaved, secondSaved, review, writes: writes.length, errors });
      console.log(JSON.stringify(results.at(-1)));
    } catch (err) {
      results.push({ width, pass: false, error: String(err), draft, errors });
      await page.screenshot({ path: join(artifacts, `error-${width}.png`) }).catch(() => {});
      console.error(JSON.stringify(results.at(-1)));
    } finally { await context.close(); }
  }
  await writeFile(join(artifacts, "story-draft-results.json"), JSON.stringify(results, null, 2));
  assert.ok(results.every((r) => r.pass), "Draft configuration lost after reloading");
} finally {
  if (browser) await browser.close();
  try { process.kill(-child.pid, "SIGTERM"); } catch {}
  fixture.close();
  await writeFile(join(artifacts, "story-draft-server.log"), serverLog);
}
