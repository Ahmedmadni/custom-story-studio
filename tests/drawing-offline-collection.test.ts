import { describe, expect, it } from "bun:test";
import { drawingFiles, prepareDrawingCollection, PREPARED_DRAWINGS_CACHE, inspectPreparedCollection, removePreparedCollection } from "../src/features/games/drawing/offline-collection";
import { sheets } from "../src/features/games/drawing/catalog";

function fixture() {
  const files = new Map<string, Response>();
  const cache = {
    match: async (key: string) => files.get(key),
    put: async (key: string, response: Response) => { files.set(key, response); },
  } as unknown as Cache;
  const image = { ok: true, type: "basic", headers: { get: () => "image/webp" } } as unknown as Response;
  return { cache, files, image };
}

describe("prepare offline collections", () => {
  it("accepts all catalog IDs and keeps the explicit cache separate", () => {
    expect(PREPARED_DRAWINGS_CACHE).toBe("kidzy-pwa-v2-prepared-drawings");
    for (const sheet of sheets) expect(drawingFiles(sheet.id)).toHaveLength(2);
    expect(() => drawingFiles("../private")).toThrow();
  });
  it("counts both files, deduplicates IDs and retries only missing images", async () => {
    const { cache, files, image } = fixture();
    const requests: string[] = [];
    const progress: number[] = [];
    const first = await prepareDrawingCollection(cache, ["a", "b", "a"], async (url) => {
      requests.push(url);
      if (url === "/drawing/b-cover.webp") throw new Error("offline");
      return image;
    }, (ready) => progress.push(ready));
    expect(first).toEqual({ ready: 1, total: 2 });
    expect(files.size).toBe(3);
    expect(progress).toEqual([1, 1]);
    requests.length = 0;
    const second = await prepareDrawingCollection(cache, ["a", "b"], async (url) => {
      requests.push(url);
      return image;
    }, () => {});
    expect(second).toEqual({ ready: 2, total: 2 });
    expect(requests).toEqual(["/drawing/b-cover.webp"]);
  });
  it("does not count HTML errors or failed cache writes as saved images", async () => {
    const { cache, image } = fixture();
    const html = { ...image, headers: { get: () => "text/html" } } as unknown as Response;
    const result = await prepareDrawingCollection(cache, ["a"], async () => html, () => {});
    expect(result.ready).toBe(0);
    const failing = { match: cache.match, put: async () => { throw new Error("quota"); } };
    expect((await prepareDrawingCollection(failing, ["a"], async () => image, () => {})).ready).toBe(0);
  });
  it("reports partial downloads and removes only selected collection files", async () => {
    const { cache, files, image } = fixture();
    await prepareDrawingCollection(cache, ["a", "b"], async () => image, () => {});
    files.delete("/drawing/a-cover.webp");
    expect(await inspectPreparedCollection(cache, ["a", "a"])).toEqual({
      ready: 0, storedFiles: 1, total: 1,
    });
    const removal = { delete: async (url: string) => files.delete(url) };
    await removePreparedCollection(removal as unknown as Cache, ["a"]);
    expect(await inspectPreparedCollection(cache, ["a"])).toEqual({
      ready: 0, storedFiles: 0, total: 1,
    });
    expect(await inspectPreparedCollection(cache, ["b"])).toEqual({
      ready: 1, storedFiles: 2, total: 1,
    });
  });
  it("stops preparing when leaving the collection", async () => {
    const { cache, files, image } = fixture();
    const controller = new AbortController();
    const result = await prepareDrawingCollection(cache, ["a", "b"], async () => image,
      () => controller.abort(), controller.signal);
    expect(result).toEqual({ ready: 1, total: 2 });
    expect(files.size).toBe(2);
  });
});
