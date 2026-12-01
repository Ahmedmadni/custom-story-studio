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
const snapshot = async () => {
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return canvas.evaluate(element => element.toDataURL());
};
const saved = () => page.evaluate(k => localStorage.getItem(k), key);
async function expectCanvasPixels(selector, expectedDataUrl) {
  // Wait for two presentation frames so engine-specific paint scheduling cannot
  // race the assertion. Compare decoded RGBA pixels, not PNG byte serialization.
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const difference = await page.evaluate(async ({ selector, expectedDataUrl }) => {
    const target = document.querySelector(selector);
    if (!(target instanceof HTMLCanvasElement)) throw new Error("Missing canvas: " + selector);
    const image = new Image();
    image.src = expectedDataUrl;
    await image.decode();
    const reference = document.createElement("canvas");
    reference.width = target.width;
    reference.height = target.height;
    const referenceContext = reference.getContext("2d", { willReadFrequently: true });
    const targetContext = target.getContext("2d", { willReadFrequently: true });
    if (!referenceContext || !targetContext) throw new Error("Canvas pixel comparison unavailable");
    referenceContext.drawImage(image, 0, 0);
    const expected = referenceContext.getImageData(0, 0, target.width, target.height).data;
    const actual = targetContext.getImageData(0, 0, target.width, target.height).data;
    let differentPixels = 0;
    let maxChannelDelta = 0;
    const sampleDifferences = [];
    for (let offset = 0; offset < actual.length; offset += 4) {
      let pixelDifferent = false;
      let pixelMaxDelta = 0;
      for (let channel = 0; channel < 4; channel++) {
        const delta = Math.abs(actual[offset + channel] - expected[offset + channel]);
        if (delta) pixelDifferent = true;
        if (delta > pixelMaxDelta) pixelMaxDelta = delta;
        if (delta > maxChannelDelta) maxChannelDelta = delta;
      }
      if (pixelDifferent) {
        differentPixels++;
        if (sampleDifferences.length < 12) {
          const pixel = offset / 4;
          sampleDifferences.push({
            x: pixel % target.width, y: Math.floor(pixel / target.width),
            expected: Array.from(expected.slice(offset, offset + 4)),
            actual: Array.from(actual.slice(offset, offset + 4)),
            maxChannelDelta: pixelMaxDelta,
          });
        }
      }
    }
    return {
      differentPixels, maxChannelDelta, totalPixels: target.width * target.height,
      sampleDifferences, actualDataUrl: target.toDataURL(),
    };
  }, { selector, expectedDataUrl });
  if (difference.differentPixels) {
    const actualDataUrl = difference.actualDataUrl;
    const { actualDataUrl: _omitted, ...metrics } = difference;
    await writeFile(join(artifacts, "pixel-difference-expected.png"),
      Buffer.from(expectedDataUrl.split(",")[1], "base64"));
    await writeFile(join(artifacts, "pixel-difference-actual.png"),
      Buffer.from(actualDataUrl.split(",")[1], "base64"));
    await writeFile(join(artifacts, "pixel-difference.json"), JSON.stringify(metrics, null, 2));
  }
  assert.equal(difference.differentPixels, 0,
    "Canvas pixels differ for " + selector + ": " + JSON.stringify({
      differentPixels: difference.differentPixels, maxChannelDelta: difference.maxChannelDelta,
      totalPixels: difference.totalPixels, sampleDifferences: difference.sampleDifferences,
    }));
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
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  assert.ok(box);
  const start = { x: box.x + box.width * .35, y: box.y + box.height * fraction };
  const end = { x: box.x + box.width * .65, y: start.y };
  assert.ok(await canvas.evaluate((element, positions) =>
    positions.every(p => document.elementFromPoint(p.x, p.y) === element), [start, end]), "Stroke path obstructed");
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
