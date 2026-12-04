/**
 * Decide whether the workspace file or the IndexedDB copy wins on startup.
 *
 * `diskModifiedAt` is the file's filesystem mtime in milliseconds.
 * `diskLastModified` and `cacheLastModified` are the timestamps stored inside
 * each copy, also in milliseconds.
 *
 * A file touched after the cache was saved was changed outside the app — a
 * git discard, a checkout, or another editor. That file wins even when the
 * timestamp inside the JSON is older than the cache.
 *
 * The cache wins only when it is newer than the JSON and the file itself has
 * not been touched since the cache was saved, which means the last write never
 * reached disk.
 *
 * @returns {"disk" | "cache" | "same"}
 */
export function preferredDiagramSource({
  diskModifiedAt = 0,
  diskLastModified = 0,
  cacheLastModified = 0,
} = {}) {
  const fileTime = Number(diskModifiedAt) || 0;
  const diskTime = Number(diskLastModified);
  const localTime = Number(cacheLastModified);
  const localOk = Number.isFinite(localTime);
  const diskOk = Number.isFinite(diskTime);

  if (localOk && fileTime >= localTime) return "disk";
  if (localOk && diskOk && localTime > diskTime) return "cache";
  if (localOk && diskOk && diskTime > localTime) return "disk";
  return "same";
}
