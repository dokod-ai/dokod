/**
 * Cache an in-flight promise by key. Rejected promises are removed so callers can retry.
 */
export function cachePromise<T>(
  map: Map<string, Promise<T>>,
  key: string,
  factory: () => Promise<T>
): Promise<T> {
  const cached = map.get(key);
  if (cached) {
    return cached;
  }

  const promise = factory().then(
    (value) => value,
    (error: unknown) => {
      map.delete(key);
      throw error;
    }
  );
  map.set(key, promise);
  return promise;
}
