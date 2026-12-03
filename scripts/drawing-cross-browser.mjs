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
async function pixelHash(selector, targetPage = page) {
  // Hash raw RGBA bytes in the same browser context. A PNG encode/decode round
  // trip can quantize premultiplied alpha at antialiased stroke edges.
  await targetPage.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return targetPage.evaluate(async selector => {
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
async function verifyTabletTouch() {
  // Isolate touch storage from the desktop mouse scenario. Playwright tap
  // exercises the browser's touch input path, not synthetic DOM dispatch.
  const tablet = await browser.newContext({ viewport: { width: 768, height: 1024 }, hasTouch: true });
  const p = await tablet.newPage();
  p.setDefaultTimeout(30000);
  const tabletErrors = [];
  p.on("pageerror", error => tabletErrors.push(error.message));
  await tablet.route("**/*", route =>
    new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
  const selector = ".desk-paper canvas:not(.desk-preview)";
  const paper = p.locator(selector);
  const read = () => p.evaluate(k => localStorage.getItem(k), key);
  const count = n => p.waitForFunction(({ key, n }) => {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) && value.length === n;
  }, { key, n });
  const settle = () => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const checkReady = async () => {
    await paper.waitFor({ state: "visible" });
    await p.locator(".desk-loading").waitFor({ state: "hidden" });
  };
  const geometry = () => p.evaluate(() => {
    const rack = document.querySelector(".desk .rack-shell").getBoundingClientRect();
    const mat = document.querySelector(".desk .desk-mat").getBoundingClientRect();
    return { rack: { x: rack.x, y: rack.y, width: rack.width, height: rack.height },
      mat: { x: mat.x, y: mat.y, width: mat.width, height: mat.height },
      screen: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth };
  });
  async function tapPaper(fraction) {
    await paper.evaluate(element => element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
    await settle();
    const box = await paper.boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0);
    const x = box.width * fraction, y = box.height * .5;
    await paper.tap({ position: { x, y } });
  }
  try {
    await p.goto(base + "/games/drawing?sheet=blank", { waitUntil: "domcontentloaded" });
    await checkReady();
    await p.getByRole("button", { name: "حبر", exact: true }).tap();
    await p.evaluate(selector => {
      window.__kidzyTouchEvents = [];
      document.querySelector(selector).addEventListener("pointerdown", event => {
        window.__kidzyTouchEvents.push({ type: event.pointerType, trusted: event.isTrusted });
      });
    }, selector);
    const blank = await pixelHash(selector, p);
    await tapPaper(.4);
    await count(1);
    const first = await pixelHash(selector, p);
    assert.notEqual(first, blank, "Touch tap must leave a visible mark");
    const events = await p.evaluate(() => window.__kidzyTouchEvents);
    assert.ok(events.some(event => event.type === "touch" && event.trusted), "Expected genuine browser-generated touch pointer event");
    const firstStorage = await read();
    const portrait = await geometry();
    assert.ok(portrait.documentWidth <= portrait.screen.width + 2, "Portrait document overflows horizontally");
    await p.screenshot({ path: join(artifacts, "tablet-portrait.png"), fullPage: true });
    await p.setViewportSize({ width: 1024, height: 768 });
    await settle();
    const landscape = await geometry();
    assert.ok(Math.abs(landscape.rack.y - landscape.mat.y) < 4, "Landscape tool rack must sit beside paper");
    assert.ok(landscape.rack.width > 0 && landscape.mat.width > 0, "Landscape rack or paper collapsed");
    assert.ok(landscape.documentWidth <= landscape.screen.width + 2, "Landscape document overflows horizontally");
    assert.equal(await read(), firstStorage, "Rotation must not change saved marks");
    assert.equal(await pixelHash(selector, p), first, "Rotation must preserve canvas pixels");
    await tapPaper(.65);
    await count(2);
    const second = await pixelHash(selector, p);
    assert.notEqual(second, first, "Second touch after rotation must draw");
    await p.getByRole("button", { name: "تراجع", exact: true }).tap();
    await count(1);
    assert.equal(await pixelHash(selector, p), first, "Touch undo must restore first drawing");
    await p.getByRole("button", { name: "إعادة", exact: true }).tap();
    await count(2);
    assert.equal(await pixelHash(selector, p), second, "Touch redo must restore second drawing");
    const savedDrawing = await read();
    await p.screenshot({ path: join(artifacts, "tablet-landscape.png"), fullPage: true });
    await p.setViewportSize({ width: 768, height: 1024 });
    await p.reload({ waitUntil: "domcontentloaded" });
    await checkReady();
    await count(2);
    assert.equal(await read(), savedDrawing, "Reload must preserve touch drawing storage");
    assert.equal(await pixelHash(selector, p), second, "Reload must preserve touch drawing pixels");
    assert.deepEqual(tabletErrors, [], "Unexpected tablet browser exceptions");
    return { portrait, landscape, tap: "pass", rotation: "pass", undoRedo: "pass", reload: "pass", physicalDevice: "not tested", multiTouch: "not tested" };
  } catch (error) {
    await p.screenshot({ path: join(artifacts, "tablet-failure.png"), fullPage: true }).catch(() => {});
    throw error;
  } finally {
    await tablet.close();
  }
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
  const tabletTouch = await verifyTabletTouch();
  await writeFile(join(artifacts, "cross-browser.json"), JSON.stringify({
    engine, version: browser.version(), target: new URL(base).origin,
    drawing: "pass", undoRedo: "pass", reload: "pass", recordedSeek: "pass",
    originalIsolation: "pass", capabilities, tabletTouch,
    physicalStylus: "not tested", encodedVideo: "not tested", offlinePwa: "not tested",
  }, null, 2));
  console.log(engine + " drawing, undo/redo, persistence and exact recorded playback passed.");
} catch (error) {
  await page.screenshot({ path: join(artifacts, "failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
