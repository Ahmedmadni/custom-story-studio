import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.KIDZY_BROWSER_URL || "http://127.0.0.1:4173";
const artifacts = process.env.KIDZY_BROWSER_ARTIFACTS || "/tmp/kidzy-browser";
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
const page = await context.newPage();
page.setDefaultTimeout(30000);
page.on("pageerror", (error) => console.error("Offline browser error:", error.message));
await context.route("**/*", (route) =>
  new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort(),
);

const gallery = "/games/drawing";
const group = gallery + "?group=special";
const preparedCache = "kidzy-pwa-v2-prepared-drawings";
try {
  await page.goto(base + gallery, { waitUntil: "load" });
  await page.getByRole("heading", { name: "مرسم كيدزي", exact: true }).waitFor();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, { timeout: 60000 });
  await page.waitForFunction(async () => {
    const shell = await caches.match("/games/drawing");
    const cache = await caches.open("kidzy-pwa-v2-assets");
    return Boolean(shell && (await cache.keys()).length);
  }, null, { timeout: 60000 });
  console.log("Production service worker controls the gallery and has cached assets.");
  await page.goto(base + group, { waitUntil: "load" });
  const preparation = page.getByRole("region", { name: "تجهيز المجموعة دون إنترنت" });
  await preparation.getByRole("button", { name: "تجهيز المجموعة دون إنترنت", exact: true }).click();
  await preparation.getByText("حُفظت صور المجموعة.", { exact: false }).waitFor({ timeout: 120000 });
  const cached = await page.evaluate(async (name) => (await (await caches.open(name)).keys()).map((key) => new URL(key.url).pathname), preparedCache);
  assert.ok(cached.includes("/drawing/sunny-otter.webp"));
  assert.ok(cached.includes("/drawing/sunny-otter-cover.webp"));
  await context.setOffline(true);
  await page.goto(base + group, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "رسومات متنوعة", exact: true }).waitFor();
  const sheet = page.locator('.studio-card[href*="sheet=sunny-otter"]');
  await sheet.click();
  const canvas = page.locator(".desk-paper canvas:not(.desk-preview)");
  await canvas.waitFor();
  await page.locator(".desk-loading").waitFor({ state: "hidden" });
  await page.waitForFunction(() => {
    const image = document.querySelector(".desk-paper img");
    return image?.complete && image.naturalWidth > 0;
  });
  await canvas.scrollIntoViewIfNeeded();
  const point = await canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    for (const fraction of [0.5, 0.7, 0.3, 0.8]) {
      const x = rect.left + rect.width * 0.5;
      const y = rect.top + rect.height * fraction;
      if (document.elementFromPoint(x, y) === element) return { x, y };
    }
    return null;
  });
  assert.ok(point, "No usable offline drawing point");
  await page.mouse.click(point.x, point.y);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("kidzy:desk:v1:sunny-otter") || "[]").length === 1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await canvas.waitFor();
  await page.locator(".desk-loading").waitFor({ state: "hidden" });
  await page.waitForFunction(() => !document.querySelector('[aria-label="تراجع"]')?.disabled);
  await page.screenshot({ path: join(artifacts, "production-offline-drawing.png"), fullPage: true });
  const savedHistory = await page.evaluate(() => localStorage.getItem("kidzy:desk:v1:sunny-otter"));
  await page.goto(base + gallery + "?mine=true", { waitUntil: "domcontentloaded" });
  const savedCard = page.locator('.studio-card[href*="sheet=sunny-otter"]');
  await savedCard.scrollIntoViewIfNeeded();
  const preview = savedCard.locator("img[data-saved-artwork-preview]");
  await preview.waitFor({ state: "visible" });
  assert.ok((await preview.getAttribute("src")).startsWith("data:image/png;"));
  assert.equal(await page.evaluate(() => localStorage.getItem("kidzy:desk:v1:sunny-otter")), savedHistory);
  await page.screenshot({ path: join(artifacts, "offline-personal-gallery-preview.png"), fullPage: true });
  console.log("Offline personal gallery reconstructs colored artwork from the prepared outline and saved history.");
  console.log("Production PWA smoke: install/control, prepared collection, offline gallery, drawing, save and reload passed.");
} catch (error) {
  await page.screenshot({ path: join(artifacts, "production-offline-failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
