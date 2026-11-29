export const PREPARED_DRAWINGS_CACHE = "kidzy-pwa-v2-prepared-drawings";

type DrawingCache = Pick<Cache, "match" | "put">;

export function drawingFiles(id: string) {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id)) throw new Error("Invalid drawing ID");
  return [`/drawing/${id}.webp`, `/drawing/${id}-cover.webp`];
}

export async function prepareDrawingCollection(
  cache: DrawingCache,
  ids: readonly string[],
  load: (url: string) => Promise<Response>,
  progress: (ready: number, total: number) => void,
  signal?: AbortSignal,
) {
  const unique = [...new Set(ids)];
  let ready = 0;
  for (const id of unique) {
    if (signal?.aborted) break;
    let complete = true;
    for (const url of drawingFiles(id)) {
      if (signal?.aborted) { complete = false; break; }
      try {
        if (!(await cache.match(url))) {
          const response = await load(url);
          if (signal?.aborted) { complete = false; break; }
          if (!response.ok || response.type !== "basic" ||
              !response.headers.get("content-type")?.startsWith("image/")) {
            complete = false;
            continue;
          }
          await cache.put(url, response);
        }
        if (!(await cache.match(url))) complete = false;
      } catch {
        complete = false;
      }
    }
    if (complete) ready++;
    progress(ready, unique.length);
  }
  return { ready, total: unique.length };
}

export async function inspectPreparedCollection(cache: Pick<Cache, "match">, ids: readonly string[]) {
  let ready = 0;
  let storedFiles = 0;
  for (const id of new Set(ids)) {
    const files = await Promise.all(drawingFiles(id).map((url) => cache.match(url)));
    const count = files.filter(Boolean).length;
    storedFiles += count;
    if (count === files.length) ready++;
  }
  return { ready, storedFiles, total: new Set(ids).size };
}

export async function removePreparedCollection(cache: Pick<Cache, "delete">, ids: readonly string[]) {
  // Only explicit downloads for these sheets; never touch local drawing history
  // or the shared application and temporary resource caches.
  for (const id of new Set(ids)) {
    for (const url of drawingFiles(id)) await cache.delete(url);
  }
}
