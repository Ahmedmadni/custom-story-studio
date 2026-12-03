import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.KIDZY_BROWSER_URL || "http://127.0.0.1:4173";
const artifacts = process.env.KIDZY_BROWSER_ARTIFACTS || "/tmp/kidzy-browser";
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 320, height: 740 }, acceptDownloads: true });
const page = await context.newPage();
const observedScripts = new Set();
page.on("response", response => {
  const url = new URL(response.url());
  if (url.origin === new URL(base).origin && response.ok() &&
      response.request().resourceType() === "script" && /\.(?:m?js)$/.test(url.pathname)) {
    observedScripts.add(url.pathname);
  }
});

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

async function strokePath() {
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
  return stroke;
}

async function draw() {
  const stroke = await strokePath();
  await page.mouse.move(stroke.start.x, stroke.start.y);
  await page.mouse.down();
  await page.mouse.move(stroke.end.x, stroke.end.y, { steps: 12 });
  await page.mouse.up();
}

async function verifyGestureAndInterruption() {
  const cdp = await context.newCDPSession(page);
  const original = await page.evaluate(key => localStorage.getItem(key), storageKey);
  // Compare full raw RGBA hashes without serializing millions of array entries.
  const hash = () => canvas.evaluate(async element => {
    const bytes = element.getContext("2d").getImageData(0, 0, element.width, element.height).data;
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).join(",");
  });
  const before = await hash();
  const zoom = page.getByRole("group", { name: "تكبير الورقة" });
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  try {
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    const path = await strokePath();
    const mid = (path.start.x + path.end.x) / 2;
    const half = (path.end.x - path.start.x) / 2;
    const point = (id, fraction) => ({ id, x: mid + half * fraction, y: path.start.y });
    const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    // Begin a touch stroke, then add a second finger. Pinch must roll back
    // the draft rather than create a mark or alter the saved canvas.
    await touch("touchStart", [point(1, -.5)]);
    await touch("touchMove", [point(1, -.65)]);
    await touch("touchStart", [point(1, -.65), point(2, .35)]);
    await touch("touchMove", [point(1, -.95), point(2, .95)]);
    await settle();
    await page.waitForFunction(() => parseInt(document.querySelector(".desk-zoom span").textContent, 10) > 100);
    await touch("touchEnd", []);
    await settle();
    assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), original, "Pinch must not save a stroke");
    assert.equal(await hash(), before, "Pinch must roll back the first touch draft");
    // Repeatedly use the existing zoom-out control until back at 100%.
    const out = zoom.getByRole("button").first();
    for (let i = 0; i < 5 && await out.isEnabled(); i++) await out.click();
    await zoom.getByText("100٪", { exact: true }).waitFor();

    // A lifecycle interruption must discard a partial stroke and release
    // pointer ownership, even if the original pointerup arrives later.
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    const stroke = await strokePath();
    await page.mouse.move(stroke.start.x, stroke.start.y);
    await page.mouse.down();
    await page.mouse.move(stroke.end.x, stroke.end.y, { steps: 5 });
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.mouse.up();
    await settle();
    assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), original, "Interrupted draft must not save");
    assert.equal(await hash(), before, "Interrupted draft must leave no pixels");
    await draw();
    await waitCount(2);
    await undo.click();
    await waitCount(1);
    assert.equal(await hash(), before, "Drawing must recover after interruption");
    console.log("Pinch rollback, zoom reset, simulated pagehide and resumed drawing passed.");
  } finally {
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {});
    await cdp.detach();
  }
}

async function verifyTouchAndPen() {
  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    const stroke = await strokePath();
    const touchPoint = (fraction) => ({
      x: stroke.start.x + fraction * (stroke.end.x - stroke.start.x),
      y: stroke.start.y,
      id: 1,
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [touchPoint(0)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [touchPoint(0.5)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await waitCount(2);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [touchPoint(0)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [touchPoint(0.5)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    assert.equal(await count(), 2, "Interrupted touch must not save a mark");
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    const pen = await strokePath();
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed", x: pen.start.x, y: pen.start.y,
      pointerType: "pen", button: "left", buttons: 1, clickCount: 1, force: 0.25,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: pen.end.x, y: pen.end.y,
      pointerType: "pen", button: "left", buttons: 1, force: 0.8,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased", x: pen.end.x, y: pen.end.y,
      pointerType: "pen", button: "left", buttons: 0, clickCount: 1, force: 0,
    });
    await waitCount(3);
    const mark = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).at(-1), storageKey);
    assert.ok(Array.isArray(mark.pressures), "Stylus mark must retain pressure samples");
    assert.equal(mark.pressures.length, mark.points.length);
    assert.ok(Math.min(...mark.pressures) < 0.4 && Math.max(...mark.pressures) > 0.6,
      "Stylus pressure must vary with the simulated force");
    await undo.click();
    await waitCount(2);
    await undo.click();
    await waitCount(1);
    console.log("Chromium emulated touch, canceled touch, and variable stylus pressure passed.");
  } finally {
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {});
    await cdp.detach();
  }
}

async function verifyPalmPriorityAndDensePen() {
  const original = await page.evaluate(key => localStorage.getItem(key), storageKey);
  const hash = () => canvas.evaluate(async element => {
    const data = element.getContext("2d").getImageData(0, 0, element.width, element.height).data;
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data))).join(",");
  });
  const before = await hash();
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // The browser's CDP touch and mouse-emulation paths do not guarantee
  // simultaneous independent pen/touch streams. Test the exact React pointer
  // event ordering with synthetic DOM events and a scoped capture shim.
  // Real pressure/dense input is exercised independently via CDP below.
  async function scenario(kind) {
    const path = await strokePath();
    return canvas.evaluate((element, { path, kind }) => {
      const captures = new Set();
      const names = ["setPointerCapture", "hasPointerCapture", "releasePointerCapture"];
      const descriptors = names.map(name => Object.getOwnPropertyDescriptor(element, name));
      const methods = [
        id => captures.add(id),
        id => captures.has(id),
        id => captures.delete(id),
      ];
      try {
        names.forEach((name, i) => Object.defineProperty(element, name, { configurable: true, value: methods[i] }));
        const emit = (type, pointerType, pointerId, fraction, pressure = .5) => {
          element.dispatchEvent(new PointerEvent(type, {
            bubbles: true, cancelable: true, pointerType, pointerId,
            isPrimary: true, button: type === "pointermove" ? -1 : 0,
            buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
            pressure, clientX: path.start.x + (path.end.x - path.start.x) * fraction,
            clientY: path.start.y,
          }));
          // Browsers implicitly release capture at the end of a pointer.
          if (type === "pointerup" || type === "pointercancel") captures.delete(pointerId);
        };
        if (kind === "pen-cancel") {
          emit("pointerdown", "pen", 903, .1, .25);
          emit("pointermove", "pen", 903, .6, .8);
          emit("pointercancel", "pen", 903, .6, 0);
          return { remainingCaptures: captures.size };
        } else if (kind === "touch-only") {
          emit("pointerdown", "touch", 801, .1);
          emit("pointermove", "touch", 801, .25);
          emit("pointerup", "touch", 801, .3, 0);
        } else {
          // A finger/palm either waits pending or has already drawn a draft.
          emit("pointerdown", "touch", 801, .1);
          if (kind === "active") emit("pointermove", "touch", 801, .2);
          emit("pointerdown", "pen", 901, .35, .25);
          const palmReleased = !captures.has(801);
          emit("pointermove", "touch", 801, .3);
          emit("pointerdown", "touch", 802, .15);
          emit("pointermove", "touch", 802, .2);
          emit("pointermove", "pen", 901, .7, .8);
          emit("pointerup", "touch", 801, .3, 0);
          emit("pointerup", "touch", 802, .2, 0);
          emit("pointerup", "pen", 901, .9, 0);
          return { palmReleased, remainingCaptures: captures.size };
        }
        return { remainingCaptures: captures.size };
      } finally {
        names.forEach((name, i) => {
          if (descriptors[i]) Object.defineProperty(element, name, descriptors[i]);
          else delete element[name];
        });
      }
    }, { path, kind });
  }
  // Wait out the previous test's intentional 750ms pen rejection window so
  // the pen-only mode is tested independently of that window.
  await page.waitForTimeout(800);
  const settings = page.getByRole("button", { name: "إعدادات الأداة", exact: true });
  const close = page.getByRole("button", { name: "إغلاق الإعدادات" });
  const penOnly = page.locator(".desk-pen-mode");
  await settings.click();
  await penOnly.waitFor({ state: "visible" });
  assert.equal(await penOnly.getAttribute("aria-pressed"), "false");
  await penOnly.click();
  assert.equal(await penOnly.getAttribute("aria-pressed"), "true");
  await close.click();
  await scenario("touch-only");
  await settle();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), original, "Pen-only mode must reject touch");
  assert.equal(await hash(), before, "Pen-only mode must not paint");
  // Reset the persisted preference deterministically instead of reopening
  // a transient Radix popover after synthetic pointer-capture events.
  await page.evaluate(() => localStorage.setItem("kidzy:desk:pen-only:v1", "false"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  assert.equal(await page.evaluate(() => localStorage.getItem("kidzy:desk:pen-only:v1")), "false");
  // A canceled stylus gesture must discard its preview, release pointer
  // ownership, and leave the previously committed drawing byte-for-byte intact.
  const canceledPen = await scenario("pen-cancel");
  assert.deepEqual(canceledPen, { remainingCaptures: 0 });
  await settle();
  assert.equal(await count(), 1, "Canceled stylus input must not commit a mark");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), original);
  assert.equal(await hash(), before, "Canceled stylus input must restore exact original pixels");
  await page.waitForTimeout(800);
  for (const kind of ["pending", "active"]) {
    // Avoid masking the active-touch scenario with a preceding stylus cooldown.
    await page.waitForTimeout(800);
    const result = await scenario(kind);
    assert.deepEqual(result, { palmReleased: true, remainingCaptures: 0 }, "Input ownership must return to neutral");
    await waitCount(2);
    const mark = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).at(-1), storageKey);
    assert.ok(mark.pressures?.length >= 2, "Only the stylus stroke may be committed");
    assert.equal(mark.pressures.length, mark.points.length);
    assert.ok(Math.min(...mark.pressures) < .4 && Math.max(...mark.pressures) > .6);
    const penHash = await hash();
    assert.notEqual(penHash, before);
    await scenario("touch-only");
    await settle();
    assert.equal(await count(), 2, "Immediate post-pen palm contact must be rejected");
    assert.equal(await hash(), penHash);
    await undo.click();
    await waitCount(1);
    assert.equal(await hash(), before, "Undo must restore exact original pixels after palm/pen overlap");
  }
  console.log("Synthetic palm ordering, pen-only mode and post-pen rejection passed.");
  // Genuine browser-generated pen events: exercise a sustained variable
  // pressure stream, then compare exact pixels before/after undo and redo.
  const cdp = await context.newCDPSession(page);
  try {
    const path = await strokePath();
    const started = Date.now();
    const at = fraction => ({ x: path.start.x + (path.end.x - path.start.x) * fraction, y: path.start.y });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at(0), pointerType: "pen", button: "left", buttons: 1, clickCount: 1, force: .2 });
    for (let i = 1; i <= 120; i++) {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(i / 120), pointerType: "pen", button: "left", buttons: 1, force: .2 + .6 * (i / 120) });
    }
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at(1), pointerType: "pen", button: "left", buttons: 0, clickCount: 1, force: 0 });
    await waitCount(2);
    const mark = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).at(-1), storageKey);
    assert.ok(mark.points.length >= 30, "Dense pen input must preserve a substantial sample stream");
    assert.equal(mark.pressures.length, mark.points.length);
    assert.ok(Math.min(...mark.pressures) < .35 && Math.max(...mark.pressures) > .65);
    const dense = await hash();
    await undo.click();
    await waitCount(1);
    assert.equal(await hash(), before);
    await redo.click();
    await waitCount(2);
    assert.equal(await hash(), dense, "Dense pen redo must match the original pixels");
    await undo.click();
    await waitCount(1);
    assert.equal(await hash(), before);

    // Sustained history/storage stress. performance.memory is Chromium-only
    // telemetry, so it is recorded when available and never used as a flaky
    // cross-run pass/fail threshold.
    const heapBefore = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
    const stressStarted = Date.now();
    const stressMarks = 20;
    for (let i = 0; i < stressMarks; i++) {
      await draw();
      await waitCount(i + 2);
    }
    const stressHash = await hash();
    const stressStorage = await page.evaluate(key => localStorage.getItem(key) || "", storageKey);
    assert.equal(await count(), stressMarks + 1, "All sustained drawing marks must persist");
    const heapAfter = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
    const canvasBytes = await canvas.evaluate(element => element.width * element.height * 4);
    for (let i = stressMarks - 1; i >= 0; i--) {
      await undo.click();
      await waitCount(i + 1);
    }
    assert.equal(await hash(), before, "Undoing the stress session must restore exact original pixels");
    for (let i = 0; i < stressMarks; i++) {
      await redo.click();
      await waitCount(i + 2);
    }
    assert.equal(await hash(), stressHash, "Redoing the stress session must reproduce exact pixels");
    for (let i = stressMarks - 1; i >= 0; i--) {
      await undo.click();
      await waitCount(i + 1);
    }
    assert.equal(await hash(), before, "Stress cleanup must restore the baseline");
    const evidence = {
      syntheticPalmOrdering: "pass", penOnly: "pass", emulatedPenMoves: 120,
      retainedSamples: mark.points.length, densePenElapsedMs: Date.now() - started,
      exactUndoRedo: "pass", stressMarks, stressElapsedMs: Date.now() - stressStarted,
      stressStorageBytes: Buffer.byteLength(stressStorage, "utf8"), canvasRgbaBytes: canvasBytes,
      jsHeapBeforeBytes: heapBefore, jsHeapAfterBytes: heapAfter,
      jsHeapDeltaBytes: heapBefore !== null && heapAfter !== null ? heapAfter - heapBefore : null,
      physicalStylus: "not tested", nativeCanvasMemory: "not measurable through this browser API",
    };
    await writeFile(join(artifacts, "pen-input-evidence.json"), JSON.stringify(evidence, null, 2));
    console.log("Palm ordering, dense pen input, 20-mark stress and exact undo/redo passed:", JSON.stringify(evidence));
  } finally {
    await cdp.detach();
  }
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
  await verifyGestureAndInterruption();
  await verifyTouchAndPen();
  await verifyPalmPriorityAndDensePen();

  // A new setting must affect future marks only, including after a reload.
  const calligraphy = page.getByRole("button", { name: "خط عربي", exact: true });
  const settings = page.getByRole("button", { name: "إعدادات الأداة", exact: true });
  const closeSettings = page.getByRole("button", { name: "إغلاق الإعدادات", exact: true });
  const nib = page.getByRole("slider", { name: "زاوية سن قلم الخط العربي" });
  await calligraphy.click();
  await settings.click();
  await nib.fill("0");
  await closeSettings.click();
  await nib.waitFor({ state: "hidden" });
  await draw();
  await waitCount(2);

  await settings.click();
  await nib.fill("90");
  await closeSettings.click();
  await nib.waitFor({ state: "hidden" });
  await draw();
  await waitCount(3);
  const getNibMarks = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]")
    .filter((mark) => mark.tool === "calligraphy")
    .map((mark) => ({ angle: mark.nibAngle, curve: mark.curve })), storageKey);
  const expectedNibMarks = [
    { angle: 0, curve: "rounded-v1" },
    { angle: 90, curve: "rounded-v1" },
  ];
  assert.deepEqual(await getNibMarks(), expectedNibMarks);
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  await page.waitForFunction(() => document.querySelector('.pen-rack button[aria-pressed="true"]')?.textContent?.trim() === "خط عربي");
  await settings.click();
  await nib.waitFor({ state: "visible" });
  assert.equal(await nib.inputValue(), "90", "Nib setting must survive reload");
  await page.screenshot({ path: join(artifacts, "calligraphy-nib-settings.png"), fullPage: true });
  await page.getByRole("button", { name: "استعادة إعدادات هذه الأداة" }).click();
  assert.equal(await nib.inputValue(), "36");
  assert.deepEqual(await getNibMarks(), expectedNibMarks, "Resetting the tool must not rewrite stored marks");
  await closeSettings.click();
  await nib.waitFor({ state: "hidden" });
  await undo.click();
  await waitCount(2);
  await undo.click();
  await waitCount(1);
  await page.getByRole("button", { name: "فرشاة ناعمة", exact: true }).click();
  console.log("Calligraphy nib angles, per-mark preservation, reload and tool reset passed.");
  await page.screenshot({ path: join(artifacts, "tablet-landscape.png"), fullPage: true });
  await download(page.getByRole("button", { name: "صورة PNG" }), "drawing.png", [137, 80, 78, 71]);
  await download(page.getByRole("button", { name: "PDF للطباعة" }), "drawing.pdf", [37, 80, 68, 70]);
  await page.goto(base + "/games/drawing?mine=true", { waitUntil: "domcontentloaded" });
  const savedPreview = page.locator('.studio-free-card img[data-saved-artwork-preview]');
  await page.locator(".studio-free-card").scrollIntoViewIfNeeded();
  await savedPreview.waitFor({ state: "visible" });
  assert.ok((await savedPreview.getAttribute("src")).startsWith("data:image/png;"));
  assert.equal(await count(), 1, "Gallery thumbnail must not change saved history");
  await page.screenshot({ path: join(artifacts, "personal-gallery-preview.png"), fullPage: true });
  console.log("Personal gallery renders saved artwork without changing drawing history.");
  await page.goto(base + "/games/drawing?sheet=blank", { waitUntil: "domcontentloaded" });
  await ready();
  await page.waitForFunction(() => !document.querySelector('[aria-label="تراجع"]').disabled);
  const layerButton = page.getByRole("button", { name: "الطبقات", exact: true });
  const closeLayers = page.getByRole("button", { name: "إغلاق الطبقات", exact: true });
  const panel = page.getByRole("region", { name: "طبقات الرسم", exact: true });
  const record = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storageKey);
  const waitLayers = (n) => page.waitForFunction(({ key, n }) => JSON.parse(localStorage.getItem(key) || "null")?.layers?.length === n, { key: storageKey, n });
  const pixelSnapshot = () => canvas.evaluate(element => element.toDataURL());
  await layerButton.click();
  await panel.getByRole("button", { name: "إضافة طبقة", exact: true }).click();
  await waitLayers(2);
  await closeLayers.click();
  await panel.waitFor({ state: "hidden" });
  const baseline = await pixelSnapshot();
  await draw();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).layers[1].marks.length === 1, storageKey);
  const drawn = await record();
  assert.equal(drawn.layers[0].marks.length, 1);
  assert.equal(drawn.layers[1].marks.length, 1);
  await layerButton.click();
  await panel.getByRole("button", { name: "إخفاء طبقة 1", exact: true }).click();
  await closeLayers.click();
  await panel.waitFor({ state: "hidden" });
  assert.equal(await pixelSnapshot(), baseline, "Hiding the upper layer must restore the untouched lower composite");
  await draw();
  assert.equal((await record()).layers[1].marks.length, 1, "Hidden layer must not accept paint");
  await undo.click();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).layers[1].visible, storageKey);
  await layerButton.click();
  await panel.getByRole("slider", { name: "شفافية الطبقة المحددة" }).fill("40");
  await closeLayers.click();
  await panel.waitFor({ state: "hidden" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  await layerButton.click();
  assert.equal(await panel.getByRole("slider", { name: "شفافية الطبقة المحددة" }).inputValue(), "40");
  assert.deepEqual((await record()).layers[0].marks, drawn.layers[0].marks);
  assert.deepEqual((await record()).layers[1].marks, drawn.layers[1].marks);
  await panel.getByRole("button", { name: "حذف طبقة 1", exact: true }).click();
  await panel.getByRole("button", { name: "تأكيد الحذف", exact: true }).click();
  await waitLayers(1);
  await closeLayers.click();
  await panel.waitFor({ state: "hidden" });
  await undo.click();
  await waitLayers(2);
  assert.deepEqual((await record()).layers[1].marks, drawn.layers[1].marks);
  // Verify real pixel isolation for a new opaque fill and a destructive tool.
  const beforeFill = await pixelSnapshot();
  const beforeFillRecord = await record();
  await layerButton.click();
  await panel.getByRole("button", { name: "إضافة طبقة", exact: true }).click();
  await waitLayers(3);
  await closeLayers.click();
  await panel.waitFor({ state: "hidden" });
  const waitTopMarks = (n) => page.waitForFunction(({ key, n }) =>
    JSON.parse(localStorage.getItem(key)).layers.at(-1).marks.length === n, { key: storageKey, n });
  await page.getByRole("button", { name: "تعبئة", exact: true }).click();
  await page.getByRole("button", { name: "لون المساحة", exact: true }).click();
  await closeSettings.click();
  await closeSettings.waitFor({ state: "hidden" });
  const fillPath = await strokePath();
  await page.mouse.click(fillPath.start.x, fillPath.start.y);
  await waitTopMarks(1);
  const filled = await record();
  assert.equal(filled.layers[2].marks[0].tool, "fill");
  const pixel = (point) => canvas.evaluate((element, [x,y]) =>
    Array.from(element.getContext("2d").getImageData(x,y,1,1).data), point);
  const fillColor = filled.layers[2].marks[0].color;
  const expectedColor = [1,3,5].map(i => parseInt(fillColor.slice(i,i+2),16));
  assert.deepEqual(await pixel([0,0]), [...expectedColor,255], "A blank active layer must fill independently of underlying strokes");
  const filledPixels = await pixelSnapshot();
  await page.getByRole("button", { name: "ممحاة", exact: true }).click();
  await draw();
  await waitTopMarks(2);
  const erased = await record();
  assert.equal(erased.layers[2].marks[1].tool, "eraser");
  const erasedPoint = erased.layers[2].marks[1].points[0];
  const erasedPixel = await pixel(erasedPoint);
  const erasedPixels = await pixelSnapshot();
  assert.notEqual(erasedPixels, filledPixels, "Eraser must change the composite");
  assert.deepEqual(erased.layers.slice(0,2), beforeFillRecord.layers, "Eraser must not change underlying histories");
  await page.getByRole("button", { name: "مسح الألوان", exact: true }).click();
  await page.getByRole("button", { name: "امسح الألوان", exact: true }).click();
  await waitTopMarks(3);
  assert.equal(await pixelSnapshot(), beforeFill, "Clearing the top layer must reveal the exact previous composite");
  assert.deepEqual(await pixel(erasedPoint), erasedPixel, "The eraser must reveal lower pixels, not erase them");
  await undo.click();
  await waitTopMarks(2);
  assert.equal(await pixelSnapshot(), erasedPixels);
  await undo.click();
  await waitTopMarks(1);
  assert.equal(await pixelSnapshot(), filledPixels);
  await redo.click();
  await waitTopMarks(2);
  assert.equal(await pixelSnapshot(), erasedPixels);
  await layerButton.click();
  await panel.getByRole("button", { name: "إخفاء طبقة 2", exact: true }).click();
  await closeLayers.click();
  await panel.waitFor({ state: "hidden" });
  assert.equal(await pixelSnapshot(), beforeFill);
  assert.deepEqual((await record()).layers.slice(0,2), beforeFillRecord.layers);
  await page.screenshot({ path: join(artifacts, "layer-isolation.png"), fullPage: true });
  console.log("Layer fill, eraser, clear and undo/redo passed with exact composite pixel comparisons.");
  await layerButton.click();
  await panel.getByRole("button", { name: "طبقة الرسم", exact: true }).click();
  await panel.getByRole("button", { name: "إعادة تسمية الطبقة المحددة", exact: true }).click();
  await panel.getByRole("textbox", { name: "اسم الطبقة الجديد", exact: true }).fill("الخلفية");
  await panel.getByRole("button", { name: "حفظ الاسم", exact: true }).click();
  await panel.getByRole("button", { name: "قفل الطبقة المحددة", exact: true }).click();
  await page.waitForFunction(key => {
    const record = JSON.parse(localStorage.getItem(key));
    return record.layers[0].name === "الخلفية" && record.layers[0].locked === true;
  }, storageKey);
  assert.equal(await panel.getByRole("button", { name: "حذف الخلفية", exact: true }).isDisabled(), true);
  await closeLayers.click();
  await panel.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("button", { name: "مسح الألوان", exact: true }).isDisabled(), true);
  const lockedRecord = await record();
  const lockedPixels = await pixelSnapshot();
  await page.getByRole("button", { name: "فرشاة ناعمة", exact: true }).click();
  await draw();
  assert.deepEqual(await record(), lockedRecord);
  assert.equal(await pixelSnapshot(), lockedPixels);
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  await layerButton.click();
  assert.equal(await panel.getByRole("button", { name: "الخلفية", exact: true }).getAttribute("aria-pressed"), "true");
  await panel.getByRole("button", { name: "فتح قفل الطبقة المحددة", exact: true }).click();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).layers[0].locked === false, storageKey);
  await closeLayers.click();
  await panel.waitFor({ state: "hidden" });
  await draw();
  await page.waitForFunction(({ key, length }) => JSON.parse(localStorage.getItem(key)).layers[0].marks.length === length + 1,
    { key: storageKey, length: lockedRecord.layers[0].marks.length });
  console.log("Layer name and lock survive reload; drawing is blocked while locked and restored after unlocking.");

  const replayOriginal = await page.evaluate(key => localStorage.getItem(key), storageKey);
  const replayOriginalPixels = await pixelSnapshot();
  await page.getByRole("button", { name: "عرض مراحل الرسم", exact: true }).click();
  const replayDialog = page.getByRole("dialog", { name: "مراحل رسمتك" });
  const replaySlider = replayDialog.getByRole("slider", { name: "التنقل بين مراحل الرسم" });
  const replayCanvas = replayDialog.locator("canvas");
  await replaySlider.waitFor({ state: "visible" });
  assert.equal(await replaySlider.inputValue(), "0");
  const emptyFrame = await replayCanvas.evaluate(element => element.toDataURL());
  const replayMax = await replaySlider.getAttribute("max");
  await replaySlider.fill(replayMax);
  await page.waitForFunction(expected => document.querySelector('canvas[aria-label="معاينة مراحل الرسم"]')?.toDataURL() === expected, replayOriginalPixels);
  assert.notEqual(emptyFrame, replayOriginalPixels);
  await replayDialog.getByRole("button", { name: "العودة للبداية", exact: true }).click();
  await replayDialog.getByRole("combobox", { name: "سرعة التشغيل" }).selectOption("2");
  await replayDialog.getByRole("button", { name: "تشغيل مراحل الرسم", exact: true }).click();
  await replayDialog.getByRole("button", { name: "إيقاف مؤقت", exact: true }).click();
  const pausedStep = await replaySlider.inputValue();
  await page.waitForTimeout(180);
  assert.equal(await replaySlider.inputValue(), pausedStep, "Pause must stop playback");
  await replayDialog.getByRole("button", { name: "تشغيل مراحل الرسم", exact: true }).click();
  await page.waitForFunction(max => document.querySelector('input[aria-label="التنقل بين مراحل الرسم"]')?.value === max, replayMax);
  await page.waitForFunction(expected => document.querySelector('canvas[aria-label="معاينة مراحل الرسم"]')?.toDataURL() === expected, replayOriginalPixels);
  await page.keyboard.press("Control+z");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), replayOriginal, "Replay must not mutate persisted artwork");
  await page.screenshot({ path: join(artifacts, "artwork-replay.png"), fullPage: true });
  const exportButton = replayDialog.getByRole("button", { name: "تصدير فيديو", exact: true });
  await exportButton.click();
  await replayDialog.getByRole("button", { name: "إلغاء التصدير", exact: true }).click();
  await replayDialog.getByText("أُلغي التصدير. رسمة الأصل لم تتغير.", { exact: true }).waitFor();
  await exportButton.click();
  const videoLink = replayDialog.getByRole("link", { name: "حفظ الفيديو", exact: true });
  await videoLink.waitFor({ state: "visible", timeout: 30000 });
  const metadata = await videoLink.evaluate(async element => {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Video decode timeout")), 10000);
      video.onloadeddata = () => {
        clearTimeout(timer);
        resolve({ width: video.videoWidth, height: video.videoHeight });
        video.removeAttribute("src");
        video.load();
      };
      video.onerror = () => { clearTimeout(timer); reject(new Error("Video decode failed")); };
      video.src = element.href;
    });
  });
  assert.deepEqual(metadata, { width: 900, height: 1200 });
  const filename = await videoLink.getAttribute("download");
  assert.ok(filename.endsWith(".webm") || filename.endsWith(".mp4"));
  const pendingVideo = page.waitForEvent("download");
  await videoLink.click();
  const videoFile = await pendingVideo;
  const videoPath = join(artifacts, filename.endsWith(".mp4") ? "replay.mp4" : "replay.webm");
  await videoFile.saveAs(videoPath);
  const videoBytes = await readFile(videoPath);
  assert.ok(videoBytes.length > 1000);
  if (filename.endsWith(".webm")) assert.equal(videoBytes.subarray(0,4).toString("hex"), "1a45dfa3");
  else assert.equal(videoBytes.subarray(4,8).toString(), "ftyp");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), replayOriginal);
  console.log("Local video export, cancellation, decoding, resolution and saved drawing integrity passed.");

  await replayDialog.getByRole("button", { name: "العودة إلى المرسم" }).click();
  await replayDialog.waitFor({ state: "hidden" });
  assert.equal(await pixelSnapshot(), replayOriginalPixels);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), replayOriginal);
  console.log("Replay seeking, speed, pause, final frame and read-only isolation passed.");
  const sessionBaseline = await pixelSnapshot();
  const sessionControls = page.getByRole("group", { name: "تسجيل جلسة الرسم", exact: true });
  await sessionControls.getByRole("button", { name: "بدء تسجيل الرسم", exact: true }).click();
  await sessionControls.getByRole("button", { name: "إيقاف التسجيل", exact: true }).waitFor();
  const recordingCDP = await context.newCDPSession(page);
  try {
    // Exercise pressure and chronological samples in the same real editor path.
    const pen = await strokePath();
    const point = fraction => ({
      x: pen.start.x + fraction * (pen.end.x - pen.start.x),
      y: pen.start.y + fraction * (pen.end.y - pen.start.y),
    });
    await recordingCDP.send("Input.dispatchMouseEvent", {
      type: "mousePressed", ...point(0), pointerType: "pen",
      button: "left", buttons: 1, clickCount: 1, force: 0.25,
    });
    for (const [fraction, force] of [[0.25, 0.4], [0.5, 0.6], [0.75, 0.9], [1, 0.8]]) {
      await page.waitForTimeout(45);
      await recordingCDP.send("Input.dispatchMouseEvent", {
        type: "mouseMoved", ...point(fraction), pointerType: "pen",
        button: "left", buttons: 1, force,
      });
    }
    await recordingCDP.send("Input.dispatchMouseEvent", {
      type: "mouseReleased", ...point(1), pointerType: "pen",
      button: "left", buttons: 0, clickCount: 1, force: 0,
    });
  } finally {
    await recordingCDP.detach();
  }
  await sessionControls.getByText("جارٍ تسجيل التعديلات · 1 تعديل", { exact: true }).waitFor();
  const sessionDrawn = await pixelSnapshot();
  await undo.click();
  await sessionControls.getByText("جارٍ تسجيل التعديلات · 2 تعديل", { exact: true }).waitFor();
  assert.equal(await pixelSnapshot(), sessionBaseline);
  await redo.click();
  await sessionControls.getByText("جارٍ تسجيل التعديلات · 3 تعديل", { exact: true }).waitFor();
  assert.equal(await pixelSnapshot(), sessionDrawn);
  await sessionControls.getByRole("button", { name: "إيقاف التسجيل", exact: true }).click();
  const sessionSaved = await page.evaluate(key => localStorage.getItem(key), storageKey);
  await sessionControls.getByRole("button", { name: "مشاهدة التسجيل", exact: true }).click();
  const sessionDialog = page.getByRole("dialog", { name: "تسجيل جلسة الرسم" });
  const sessionSlider = sessionDialog.getByRole("slider", { name: "التنقل بين مراحل الرسم" });
  await sessionSlider.waitFor({ state: "visible" });
  const checkSessionFrame = async (position, pixels) => {
    await sessionSlider.fill(String(position));
    await page.waitForFunction(expected => document.querySelector('canvas[aria-label="معاينة مراحل الرسم"]')?.toDataURL() === expected, pixels);
  };
  await checkSessionFrame(0, sessionBaseline);
  await checkSessionFrame(1, sessionDrawn);
  await checkSessionFrame(2, sessionBaseline);
  await checkSessionFrame(3, sessionDrawn);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  await sessionDialog.getByRole("button", { name: "العودة إلى المرسم" }).click();
  await sessionDialog.waitFor({ state: "hidden" });
  assert.equal(await pixelSnapshot(), sessionDrawn);
  const pendingSessionFile = page.waitForEvent("download");
  await sessionControls.getByRole("button", { name: "حفظ ملف التسجيل", exact: true }).click();
  const sessionFile = await pendingSessionFile;
  const sessionPath = join(artifacts, "drawing.kidzy-session.json");
  await sessionFile.saveAs(sessionPath);
  const sessionBytes = await readFile(sessionPath);
  const portable = JSON.parse(sessionBytes.toString());
  assert.equal(portable.app, "kidzy-drawing-session");
  assert.equal(portable.sheetId, "blank");
  assert.equal(portable.frames.length, 4);
  const sampledStroke = portable.frames[1].stroke;
  assert.ok(sampledStroke, "A committed recorded pointer stroke must include its timing");
  const sampledLayer = portable.frames[1].layers.find(layer => layer.id === sampledStroke.layerId);
  const sampledMark = portable.marks[sampledLayer.marks.at(-1)];
  assert.equal(sampledStroke.sampleTimes.length, sampledMark.points.length);
  assert.equal(sampledMark.pressures.length, sampledMark.points.length);
  assert.ok(Math.min(...sampledMark.pressures) < 0.4 && Math.max(...sampledMark.pressures) > 0.6,
    "Recording must preserve variable stylus pressure");
  assert.ok(sampledStroke.sampleTimes.at(-1) > sampledStroke.sampleTimes[0],
    "Recorded movement must span actual sample times");
  console.log("Recorded stylus pressure and chronological samples preserved in portable session.");
  assert.ok(sampledStroke.sampleTimes.every((time, index, times) =>
    time >= (index ? times[index - 1] : 0) && time <= portable.frames[1].atMs));
  assert.equal(portable.frames[2].stroke, undefined, "Undo must not be recorded as a progressive stroke");
  assert.equal(portable.frames[3].stroke, undefined, "Redo must remain a committed edit");
  assert.ok(portable.frames[3].atMs >= portable.frames[1].atMs);
  page.once("dialog", dialog => dialog.accept());
  await sessionControls.getByRole("button", { name: "حذف التسجيل", exact: true }).click();
  await sessionControls.getByRole("button", { name: "بدء تسجيل الرسم", exact: true }).waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  console.log("Timed session recording, committed undo/redo frames, read-only review and discard passed.");
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready();
  const fileInput = sessionControls.locator('input[type="file"]');
  await fileInput.setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await sessionControls.getByRole("alert").waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  const wrongSheet = { ...portable, sheetId: "other-sheet" };
  await fileInput.setInputFiles({ name: "wrong.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(wrongSheet)) });
  await sessionControls.getByRole("alert").waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  // Verify the newly deployed geometry limit with a compact but expensive file.
  await sessionControls.getByText(/بلوغ حد تعقيد الرسم/).waitFor();
  const oversizedSession = {
    app: "kidzy-drawing-session", version: 1, sheetId: "blank", durationMs: 2000, stopped: "manual",
    marks: [{ tool: "ink", color: "#123456", size: 10, points: Array.from({ length: 20000 }, () => [10,10]) }],
    frames: [{ atMs: 0, activeLayerId: "base", layers: [{ id: "base", name: "Limit test", visible: true, opacity: 1, marks: Array(13).fill(0) }] }]
  };
  await fileInput.setInputFiles({ name: "geometry-limit.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(oversizedSession)) });
  await sessionControls.getByRole("alert").filter({ hasText: "250 ألف نقطة" }).waitFor();
  await sessionControls.getByRole("button", { name: "بدء تسجيل الرسم", exact: true }).waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  // Re-export a real previously captured session with extra unrelated metadata.
  const decoratedSession = JSON.parse(await readFile(sessionPath, "utf8"));
  decoratedSession.marks[0].unrelatedReleaseTest = { note: "discard this field" };
  decoratedSession.frames[1].stroke.unrelatedReleaseTest = "discard timing metadata";
  await fileInput.setInputFiles({ name: "decorated-session.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(decoratedSession)) });
  await sessionControls.getByText("تم فتح التسجيل للعرض فقط؛ لم تتغير الرسمة الحالية.", { exact: true }).waitFor();
  await sessionControls.getByRole("alert").waitFor({ state: "hidden" });
  const cleanDownloadPromise = page.waitForEvent("download");
  await sessionControls.getByRole("button", { name: "حفظ ملف التسجيل", exact: true }).click();
  const cleanDownload = await cleanDownloadPromise;
  const cleanPath = join(artifacts, "canonical-session.kidzy-session.json");
  await cleanDownload.saveAs(cleanPath);
  const cleanSession = JSON.parse(await readFile(cleanPath, "utf8"));
  assert.equal(cleanSession.marks[0].unrelatedReleaseTest, undefined);
  assert.equal(cleanSession.frames[1].stroke.unrelatedReleaseTest, undefined);
  assert.deepEqual(cleanSession.marks, portable.marks);
  assert.deepEqual(cleanSession.frames, portable.frames);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  console.log("Release safeguards: compact geometry expansion rejected and canonical session re-export preserved known fields.");
  await sessionControls.getByRole("button", { name: "مشاهدة التسجيل", exact: true }).click();
  await sessionSlider.waitFor({ state: "visible" });
  await checkSessionFrame(0, sessionBaseline);
  await checkSessionFrame(1, sessionDrawn);
  await checkSessionFrame(2, sessionBaseline);
  await checkSessionFrame(3, sessionDrawn);
  await sessionDialog.getByRole("button", { name: "العودة إلى المرسم" }).click();
  await sessionDialog.waitFor({ state: "hidden" });
  assert.equal(await pixelSnapshot(), sessionDrawn);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  console.log("Portable session download, invalid/wrong-sheet rejection, reload, import and exact frame preservation passed.");
  // Deterministic long stroke: enough time to observe a partial frame even on CI.
  page.once("dialog", dialog => dialog.accept());
  await sessionControls.getByRole("button", { name: "حذف التسجيل", exact: true }).click();
  await fileInput.waitFor({ state: "attached" });
  const syntheticLayer = { id: "base", name: "Test", visible: true, opacity: 1, marks: [] };
  const syntheticSession = {
    app: "kidzy-drawing-session", version: 1, sheetId: "blank", durationMs: 4000, stopped: "manual",
    marks: [{ tool: "ink", color: "#ff0000", size: 50, points: [[100,100],[400,100],[800,100]], pressures: [0.5,0.7,1] }],
    frames: [
      { atMs: 0, activeLayerId: "base", layers: [syntheticLayer] },
      { atMs: 3500, activeLayerId: "base", layers: [{ ...syntheticLayer, marks: [0] }], stroke: { layerId: "base", sampleTimes: [300,1300,3000] } }
    ]
  };
  await fileInput.setInputFiles({ name: "progressive.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(syntheticSession)) });
  await sessionControls.getByRole("button", { name: "مشاهدة التسجيل", exact: true }).click();
  await sessionSlider.waitFor({ state: "visible" });
  await sessionDialog.getByRole("button", { name: "تشغيل مراحل الرسم", exact: true }).click();
  await page.waitForFunction(() => {
    const ctx = document.querySelector('canvas[aria-label="معاينة مراحل الرسم"]')?.getContext("2d");
    return ctx && ctx.getImageData(100,100,1,1).data[3] > 0 && ctx.getImageData(800,100,1,1).data[3] === 0;
  });
  await sessionDialog.getByRole("button", { name: "إيقاف مؤقت", exact: true }).click();
  const pausedPixels = await sessionDialog.locator("canvas").evaluate(element => element.toDataURL());
  await page.waitForTimeout(250);
  assert.equal(await sessionDialog.locator("canvas").evaluate(element => element.toDataURL()), pausedPixels);
  await sessionDialog.getByRole("button", { name: "تشغيل مراحل الرسم", exact: true }).click();
  await page.waitForFunction(() => {
    const ctx = document.querySelector('canvas[aria-label="معاينة مراحل الرسم"]')?.getContext("2d");
    return ctx && ctx.getImageData(800,100,1,1).data[3] > 0;
  });
  await sessionSlider.fill("1");
  const completedPixels = await sessionDialog.locator("canvas").evaluate(element => element.toDataURL());
  await sessionSlider.fill("0");
  await sessionSlider.fill("1");
  assert.equal(await sessionDialog.locator("canvas").evaluate(element => element.toDataURL()), completedPixels);
  // Decode actual video frames, not just the file header or editor preview.
  await sessionDialog.getByRole("combobox", { name: "سرعة التشغيل" }).selectOption("2");
  await sessionDialog.getByRole("button", { name: "تصدير فيديو", exact: true }).click();
  const progressiveVideo = sessionDialog.getByRole("link", { name: "حفظ الفيديو", exact: true });
  await progressiveVideo.waitFor({ state: "visible", timeout: 30000 });
  const decodedProgression = await progressiveVideo.evaluate(async link => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.style.cssText = "position:fixed;left:0;top:0;width:90px;height:120px;opacity:0;pointer-events:none";
    document.body.append(video);
    const sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = 90;
    sampleCanvas.height = 120;
    const ctx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    let partial = false, full = false, frames = 0;
    const red = x => {
      const p = ctx.getImageData(x,10,1,1).data;
      return p[0] > 150 && p[0] - p[1] > 65 && p[0] - p[2] > 65;
    };
    try {
      return await new Promise((resolve, reject) => {
        let callback = 0;
        let settled = false;
        const timeout = setTimeout(() => finish(new Error("Timed video decoding timeout")), 15000);
        function finish(error) {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          if (callback) video.cancelVideoFrameCallback(callback);
          if (error) reject(error);
          else resolve({ partial, full, frames, width: video.videoWidth, height: video.videoHeight });
        }
        function inspect() {
          if (settled) return;
          try {
            ctx.drawImage(video,0,0,90,120);
            frames++;
            if (red(10) && !red(80)) partial = true;
            if (red(10) && red(80)) full = true;
            if (partial && full) finish();
            else callback = video.requestVideoFrameCallback(inspect);
          } catch (error) { finish(error); }
        }
        video.onerror = () => finish(new Error("Timed video decoding failed"));
        video.onended = () => finish();
        video.src = link.href;
        callback = video.requestVideoFrameCallback(inspect);
        video.play().catch(finish);
      });
    } finally {
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
      sampleCanvas.width = sampleCanvas.height = 0;
    }
  });
  assert.equal(decodedProgression.width, 900);
  assert.equal(decodedProgression.height, 1200);
  assert.ok(decodedProgression.partial && decodedProgression.full && decodedProgression.frames > 1, JSON.stringify(decodedProgression));
  console.log("Encoded progressive video: decoded partial and complete stroke frames at 900x1200.");
  await sessionDialog.getByRole("button", { name: "العودة إلى المرسم" }).click();
  await sessionDialog.waitFor({ state: "hidden" });
  assert.equal(await pixelSnapshot(), sessionDrawn);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  console.log("Progressive playback: partial pixels, paused frame, final seek and original drawing isolation passed.");
  const sessionTrigger = sessionControls.getByRole("button", { name: "مشاهدة التسجيل", exact: true });
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "مشاهدة التسجيل");
  const originalViewport = page.viewportSize();
  for (const size of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(size);
    await sessionTrigger.click();
    await sessionSlider.waitFor({ state: "visible" });
    const geometry = await sessionDialog.evaluate(element => {
      const paper = element.querySelector(".desk-replay-paper").getBoundingClientRect();
      const side = element.querySelector(".desk-replay-side").getBoundingClientRect();
      const dialog = element.getBoundingClientRect();
      return { paper: { x: paper.x, y: paper.y, width: paper.width, height: paper.height },
        side: { x: side.x, y: side.y, width: side.width },
        dialog: { left: dialog.left, right: dialog.right, top: dialog.top, bottom: dialog.bottom },
        overflow: element.scrollWidth - element.clientWidth,
        landscape: matchMedia("(orientation: landscape) and (min-width: 640px)").matches };
    });
    assert.ok(geometry.overflow <= 2, JSON.stringify(geometry));
    assert.ok(geometry.paper.width > 100 && geometry.paper.height > 100);
    assert.ok(geometry.dialog.left >= -1 && geometry.dialog.right <= size.width + 1);
    assert.ok(geometry.dialog.top >= -1 && geometry.dialog.bottom <= size.height + 1);
    if (geometry.landscape) {
      assert.ok(Math.abs(geometry.paper.y - geometry.side.y) < 3, JSON.stringify(geometry));
      assert.ok(geometry.paper.x >= geometry.side.x + geometry.side.width - 1 ||
        geometry.side.x >= geometry.paper.x + geometry.paper.width - 1, JSON.stringify(geometry));
    } else assert.ok(geometry.side.y >= geometry.paper.y + geometry.paper.height - 1);
    await sessionDialog.getByRole("button", { name: "العودة إلى المرسم" }).click();
    await sessionDialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "مشاهدة التسجيل");
  }
  await page.setViewportSize(originalViewport);
  console.log("Replay responsive layout and focus restoration passed for phone, landscape phone and tablet.");
  // Stress the maximum supported frame count and layer count, without
  // touching the real editor history or relying on machine-specific FPS.
  page.once("dialog", dialog => dialog.accept());
  await sessionControls.getByRole("button", { name: "حذف التسجيل", exact: true }).click();
  await fileInput.waitFor({ state: "attached" });
  const stressMarks = [];
  const stressLayers = Array.from({ length: 6 }, (_, i) => ({
    id: i === 0 ? "base" : "stress-" + i, name: "Stress " + i,
    visible: true, opacity: 1, marks: [],
  }));
  const stressFrames = [{ atMs: 0, activeLayerId: "base", layers: structuredClone(stressLayers) }];
  const spot = i => [35 + (i % 20) * 42, 35 + Math.floor(i / 20) * 75];
  for (let i = 0; i < 299; i++) {
    const layer = stressLayers[i % 6];
    stressMarks.push({ tool: "ink", color: "#123456", size: 12, points: [spot(i)] });
    layer.marks.push(i);
    stressFrames.push({ atMs: (i + 1) * 1000, activeLayerId: layer.id, layers: structuredClone(stressLayers) });
  }
  const stressFile = {
    app: "kidzy-drawing-session", version: 1, sheetId: "blank",
    durationMs: 300000, stopped: "duration", marks: stressMarks, frames: stressFrames,
  };
  const stressBytes = Buffer.from(JSON.stringify(stressFile));
  assert.ok(stressBytes.length < 10 * 1024 * 1024);
  const stressStarted = Date.now();
  await fileInput.setInputFiles({ name: "stress.json", mimeType: "application/json", buffer: stressBytes });
  await sessionTrigger.click();
  await sessionSlider.waitFor({ state: "visible" });
  assert.equal(await sessionSlider.getAttribute("max"), "299");
  const stressReplayCanvas = sessionDialog.locator("canvas");
  async function checkStressFrame(position) {
    await sessionSlider.fill(String(position));
    const pixels = await stressReplayCanvas.evaluate((element, points) => {
      const ctx = element.getContext("2d");
      return points.map(([x,y]) => ctx.getImageData(x,y,1,1).data[3]);
    }, [spot(0), spot(149), spot(298)]);
    assert.deepEqual(pixels.map(alpha => alpha > 0), [position > 0, position > 149, position > 298]);
  }
  await checkStressFrame(0);
  await checkStressFrame(1);
  await checkStressFrame(150);
  await checkStressFrame(299);
  const stressFinal = await stressReplayCanvas.evaluate(element => element.toDataURL());
  for (const position of [30, 298, 0, 200, 1, 299]) await checkStressFrame(position);
  assert.equal(await stressReplayCanvas.evaluate(element => element.toDataURL()), stressFinal);
  await sessionDialog.getByRole("button", { name: "العودة إلى المرسم" }).click();
  await sessionDialog.waitFor({ state: "hidden" });
  await sessionTrigger.click();
  await sessionSlider.waitFor({ state: "visible" });
  await checkStressFrame(299);
  assert.equal(await stressReplayCanvas.evaluate(element => element.toDataURL()), stressFinal);
  await sessionDialog.getByRole("button", { name: "العودة إلى المرسم" }).click();
  await sessionDialog.waitFor({ state: "hidden" });
  assert.equal(await pixelSnapshot(), sessionDrawn);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), sessionSaved);
  console.log("Stress replay: 6 layers, 299 edits, 300 frames, 5-minute timeline, repeated seek and reopen passed; CI elapsed ms:", Date.now() - stressStarted);





  await download(page.getByRole("button", { name: "صورة PNG" }), "layered-drawing.png", [137, 80, 78, 71]);
  await page.goto(base + "/games/drawing?mine=true", { waitUntil: "domcontentloaded" });
  await page.locator(".studio-free-card").scrollIntoViewIfNeeded();
  await page.locator(".studio-free-card img[data-saved-artwork-preview]").waitFor({ state: "visible" });
  console.log("Layered desk: isolated paint, visibility, undo, persisted opacity, deletion recovery, export and gallery passed.");

  // Record the actual asset paths observed by this isolated browser, rather
  // than mistaking the Git checkout for the deployed application version.
  // Exclude query strings, credentials, cookies, storage and user data.
  const scriptPaths = [...observedScripts].sort();
  const evidence = {
    target: new URL(base).origin,
    browser: browser.version(),
    scriptPaths,
    assetPathFingerprint: createHash("sha256").update(JSON.stringify(scriptPaths)).digest("hex"),
  };
  await writeFile(join(artifacts, "browser-release-evidence.json"), JSON.stringify(evidence, null, 2));
  console.log("Browser release evidence:", JSON.stringify({ target: evidence.target, browser: evidence.browser,
    observedScripts: scriptPaths.length, assetPathFingerprint: evidence.assetPathFingerprint }));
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
