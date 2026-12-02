import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const engine = process.env.KIDZY_BROWSER_ENGINE;
assert.ok(["firefox", "webkit"].includes(engine), "Select firefox or webkit");
const base = process.env.KIDZY_BROWSER_URL || "http://127.0.0.1:4173";
const artifacts = process.env.KIDZY_BROWSER_ARTIFACTS || "/tmp/kidzy-cross-browser";
await mkdir(artifacts, { recursive: true });
const browser = await playwright[engine].launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
const page = await context.newPage();
page.setDefaultTimeout(30000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await context.route("**/*", route =>
  new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
const key = "kidzy:desk:v1:blank";
const canvas = page.locator(".desk-paper canvas:not(.desk-preview)");
const undo = page.getByRole("button", { name: "تراجع", exact: true });
const redo = page.getByRole("button", { name: "إعادة", exact: true });
const session = page.getByRole("group", { name: "تسجيل جلسة الرسم", exact: true });
async function pixelHash(selector) {
  // Hash raw RGBA bytes in the same browser context. A PNG encode/decode round
  // trip can quantize premultiplied alpha at antialiased stroke edges.
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(async selector => {
    const target = document.querySelector(selector);
    if (!(target instanceof HTMLCanvasElement)) throw new Error("Missing canvas: " + selector);
    const context = target.getContext("2d", { willReadFrequently: true });
    if (!context || !crypto.subtle) throw new Error("Raw canvas pixel hashing unavailable");
    const pixels = context.getImageData(0, 0, target.width, target.height).data;
    const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }, selector);
}
const snapshot = () => pixelHash(".desk-paper canvas:not(.desk-preview)");
const saved = () => page.evaluate(k => localStorage.getItem(k), key);
async function expectCanvasPixels(selector, expectedHash) {
  const actualHash = await pixelHash(selector);
  assert.equal(actualHash, expectedHash,
    "Raw RGBA pixels differ for " + selector + ": expected " + expectedHash + ", received " + actualHash);
}
async function waitCount(n) {
  await page.waitForFunction(({ key, n }) => {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) && value.length === n;
  }, { key, n });
}
async function ready() {
  await canvas.waitFor({ state: "visible" });
  await page.locator(".desk-loading").waitFor({ state: "hidden" });
  await session.getByRole("button", { name: "بدء تسجيل الرسم", exact: true }).waitFor();
}
async function stroke(fraction) {
  // A partially visible canvas satisfies scrollIntoViewIfNeeded, but a
  // sticky header or clipped paper can still intercept the chosen stroke.
  await canvas.evaluate(element => element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const size = await canvas.boundingBox();
  assert.ok(size);
  await canvas.hover({ position: { x: size.width * .5, y: size.height * fraction } });
  const box = await canvas.boundingBox();
  assert.ok(box);
  const start = { x: box.x + box.width * .35, y: box.y + box.height * fraction };
  const end = { x: box.x + box.width * .65, y: start.y };
  const blocked = await canvas.evaluate((element, positions) =>
    positions.flatMap(p => {
      const hit = document.elementFromPoint(p.x, p.y);
      return hit === element ? [] : [{ ...p, target: hit?.tagName ?? null, className: hit?.getAttribute("class") ?? null }];
    }), Array.from({ length: 7 }, (_, i) => ({ x: start.x + (end.x - start.x) * i / 6, y: start.y })));
  assert.deepEqual(blocked, [], "Stroke path obstructed: " + JSON.stringify({ box, blocked }));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
}
try {
  await page.goto(base + "/games/drawing?sheet=blank", { waitUntil: "domcontentloaded" });
  await ready();
  await page.getByRole("button", { name: "حبر", exact: true }).click();
  const blank = await snapshot();
  await stroke(.4);
  await waitCount(1);
  const original = await snapshot();
  assert.notEqual(original, blank);
  await undo.click();
  await waitCount(0);
  await expectCanvasPixels(".desk-paper canvas:not(.desk-preview)", blank);
  await redo.click();
  await waitCount(1);
  await expectCanvasPixels(".desk-paper canvas:not(.desk-preview)", original);
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  await waitCount(1);
  await expectCanvasPixels(".desk-paper canvas:not(.desk-preview)", original);
  await session.getByRole("button", { name: "بدء تسجيل الرسم", exact: true }).click();
  await stroke(.65);
  await waitCount(2);
  await session.getByText("جارٍ تسجيل التعديلات · 1 تعديل", { exact: true }).waitFor();
  const final = await snapshot();
  assert.notEqual(final, original);
  await session.getByRole("button", { name: "إيقاف التسجيل", exact: true }).click();
  const originalStorage = await saved();
  await session.getByRole("button", { name: "مشاهدة التسجيل", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "تسجيل جلسة الرسم" });
  const slider = dialog.getByRole("slider", { name: "التنقل بين مراحل الرسم" });
  await slider.waitFor({ state: "visible" });
  for (const [position, expected] of [[0, original], [1, final], [0, original], [1, final]]) {
    await slider.fill(String(position));
    await expectCanvasPixels('canvas[aria-label="معاينة مراحل الرسم"]', expected);
  }
  await dialog.getByRole("button", { name: "العودة إلى المرسم" }).click();
  await dialog.waitFor({ state: "hidden" });
  await expectCanvasPixels(".desk-paper canvas:not(.desk-preview)", final);
  assert.equal(await saved(), originalStorage);
  // Capabilities are evidence only: WebKit/Firefox encoder support may differ.
  const capabilities = await page.evaluate(() => ({
    mediaRecorder: typeof MediaRecorder !== "undefined",
    canvasCapture: typeof HTMLCanvasElement.prototype.captureStream === "function",
    coalescedPointerSamples: typeof PointerEvent.prototype.getCoalescedEvents === "function",
  }));
  assert.deepEqual(errors, [], "Unexpected uncaught browser exceptions");
  await writeFile(join(artifacts, "cross-browser.json"), JSON.stringify({
    engine, version: browser.version(), target: new URL(base).origin,
    drawing: "pass", undoRedo: "pass", reload: "pass", recordedSeek: "pass",
    originalIsolation: "pass", capabilities,
    physicalStylus: "not tested", encodedVideo: "not tested", offlinePwa: "not tested",
  }, null, 2));
  console.log(engine + " drawing, undo/redo, persistence and exact recorded playback passed.");
} catch (error) {
  await page.screenshot({ path: join(artifacts, "failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
