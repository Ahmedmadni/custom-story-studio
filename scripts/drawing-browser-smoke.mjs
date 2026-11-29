import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.KIDZY_BROWSER_URL || "http://127.0.0.1:4173";
const artifacts = process.env.KIDZY_BROWSER_ARTIFACTS || "/tmp/kidzy-browser";
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 320, height: 740 }, acceptDownloads: true });
const page = await context.newPage();
page.setDefaultTimeout(20000);
page.on("pageerror", (error) => console.error("Browser page error:", error.message));
await context.route("**/*", (route) => {
  const url = new URL(route.request().url());
  return url.origin === new URL(base).origin ? route.continue() : route.abort();
});
const storageKey = "kidzy:desk:v1:blank";
const count = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]").length, storageKey);
const waitCount = (n) => page.waitForFunction(({ key, n }) =>
  JSON.parse(localStorage.getItem(key) || "[]").length === n, { key: storageKey, n });
const canvas = page.locator(".desk-paper canvas:not(.desk-preview)");
const undo = page.getByRole("button", { name: "تراجع", exact: true });
const redo = page.getByRole("button", { name: "إعادة", exact: true });

async function ready() {
  await canvas.waitFor({ state: "visible" });
  await page.locator(".desk-loading").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "الألوان", exact: true }).waitFor();
}

async function noOverflow() {
  const sizes = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert.ok(sizes.scrollWidth <= sizes.width + 2, JSON.stringify(sizes));
}

async function draw() {
  await canvas.evaluate((element) => element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
  const stroke = await canvas.evaluate((element) => {
    const box = element.getBoundingClientRect();
    // Find an exposed horizontal strip, excluding the sticky tool rack and any overlay.
    for (const y of [0.5, 0.6, 0.7, 0.4, 0.8, 0.3, 0.9, 0.2, 0.1]) {
      const start = { x: box.left + box.width * 0.35, y: box.top + box.height * y };
      const end = { x: box.left + box.width * 0.65, y: start.y };
      if ([start, end].every((p) => document.elementFromPoint(p.x, p.y) === element)) return { start, end };
    }
    return { blocked: true, box: box.toJSON(), hits: [0.2, 0.5, 0.8].map((fraction) => {
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height * fraction);
      return hit ? { tag: hit.tagName, className: String(hit.className) } : null;
    }) };
  });
  assert.ok(stroke && !stroke.blocked, "No exposed canvas stroke path: " + JSON.stringify(stroke));
  await page.mouse.move(stroke.start.x, stroke.start.y);
  await page.mouse.down();
  await page.mouse.move(stroke.end.x, stroke.end.y, { steps: 12 });
  await page.mouse.up();
}

async function download(button, filename, magic) {
  const pending = page.waitForEvent("download");
  await button.click();
  const file = await pending;
  const path = join(artifacts, filename);
  await file.saveAs(path);
  const data = await readFile(path);
  assert.ok(data.length > 100);
  assert.equal(data.subarray(0, magic.length).toString("hex"), Buffer.from(magic).toString("hex"));
}

try {
  await page.goto(base + "/games/drawing?sheet=blank", { waitUntil: "domcontentloaded" });
  await ready();
  await noOverflow();
  await page.getByRole("button", { name: "الألوان", exact: true }).click();
  await page.getByRole("button", { name: "مزج لون", exact: true }).click();
  await page.locator(".color-plane").waitFor({ state: "visible" });
  await page.getByRole("slider", { name: "طيف اللون" }).fill("120");
  await page.getByRole("button", { name: "حفظ في ألواني", exact: true }).click();
  await page.getByRole("button", { name: "ألواني", exact: true }).click();
  await page.getByRole("group", { name: "ألواني المحفوظة" }).waitFor();
  await page.screenshot({ path: join(artifacts, "phone-palette.png"), fullPage: false });
  await page.getByRole("button", { name: "إغلاق البالتة" }).click();
  await page.locator(".color-flyout").waitFor({ state: "hidden" });
  console.log("Testing pointer drawing and persistence");
  await draw();
  await waitCount(1);
  await undo.click();
  await waitCount(0);
  await redo.click();
  await waitCount(1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  assert.equal(await count(), 1);
  await undo.waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector('[aria-label="تراجع"]').disabled);
  await page.screenshot({ path: join(artifacts, "phone-drawing.png"), fullPage: true });

  await page.setViewportSize({ width: 1024, height: 768 });
  await noOverflow();
  const rack = await page.locator(".rack-shell").boundingBox();
  const mat = await page.locator(".desk-mat").boundingBox();
  assert.ok(rack && mat && Math.abs(rack.y - mat.y) < 4, "landscape rack must be beside the paper");
  await page.getByRole("button", { name: "إعدادات الأداة", exact: true }).click();
  await page.getByRole("slider", { name: "سُمك القلم أو الفرشاة" }).waitFor();
  await page.getByRole("button", { name: "إغلاق الإعدادات" }).click();
  await page.screenshot({ path: join(artifacts, "tablet-landscape.png"), fullPage: true });
  await download(page.getByRole("button", { name: "صورة PNG" }), "drawing.png", [137, 80, 78, 71]);
  await download(page.getByRole("button", { name: "PDF للطباعة" }), "drawing.pdf", [37, 80, 68, 70]);
  console.log("Kidzy browser smoke: palette, save/reload, undo/redo, landscape, PNG and PDF passed.");
} catch (error) {
  console.error("Drawing diagnostic:", await page.evaluate((key) => ({
    savedMarks: JSON.parse(localStorage.getItem(key) || "[]").length,
    status: document.querySelector(".desk-status")?.textContent,
    warning: document.querySelector(".desk-save-warning")?.textContent,
    selectedTool: document.querySelector('.pen-rack [aria-pressed="true"]')?.textContent,
  }), storageKey).catch(() => null));
  await page.screenshot({ path: join(artifacts, "failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
