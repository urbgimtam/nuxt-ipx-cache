import type { OutgoingHttpHeaders } from 'node:http';
import { resolve, sep } from 'node:path';

import { createStorage } from 'unstorage';
import fsDriver from 'unstorage/drivers/fs-lite';

/**
 * @param cacheDir Persistance cache directory.
 * @param defaultTTL Default TTL in seconds
 */
export function createIPXCache(cacheDir: string, defaultTTL = 86400): CacheStorage {
  const store = createStorage<string>({ driver: fsDriver({ base: cacheDir }) });
  const resolvedCacheDir = resolve(cacheDir);
  const cacheDirPrefix = resolvedCacheDir.endsWith(sep) ? resolvedCacheDir : `${resolvedCacheDir}${sep}`;
  const pendingWrites = new Map<string, Promise<void>>();

  function isSafeCacheKey(key: string): boolean {
    if (!key || key.includes('\0') || key.startsWith('/') || key.startsWith('\\')) return false;
    const segments = key.split(/[/\\:]/);
    if (segments.some((seg) => seg === '.' || seg === '..')) return false;
    const nonEmpty = segments.filter(Boolean);
    if (nonEmpty.length === 0) return false;
    const targetPath = resolve(resolvedCacheDir, ...nonEmpty);
    return targetPath.startsWith(cacheDirPrefix);
  }

  return <CacheStorage>{
    async get(path) {
      if (!isSafeCacheKey(path)) return;

      const pending = pendingWrites.get(path);
      if (pending) await pending;

      const raw = await store.getItemRaw(path);
      const data = Buffer.isBuffer(raw) ? raw : raw instanceof Uint8Array ? Buffer.from(raw) : undefined;
      if (!data || data.byteLength === 0) {
        if (data !== undefined) await this.del(path);
        return;
      }

      const meta = await store.getItem<OutgoingHttpHeaders>(`${path}.json`);
      if (!meta || typeof meta !== 'object') {
        await this.del(path);
        return;
      }

      const expiresAt = new Date(meta.expires || 0).getTime();
      if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
        // Item is expired, delete it and return nothing.
        await this.del(path);
        return;
      }

      return { meta, data };
    },

    async set(path, { data, meta }) {
      if (!isSafeCacheKey(path)) return;

      const buffer = Buffer.isBuffer(data)
        ? data
        : data instanceof Uint8Array
          ? Buffer.from(data)
          : Buffer.from(await data.arrayBuffer());

      if (buffer.byteLength === 0) return;

      const normalizedMeta: OutgoingHttpHeaders = {
        ...meta,
        expires: meta.expires ?? new Date(Date.now() + defaultTTL * 1000).toUTCString(),
      };

      const prevWrite = pendingWrites.get(path);
      const writePromise = (async () => {
        if (prevWrite) await prevWrite;
        await Promise.all([
          store.setItemRaw(path, buffer),
          store.setItem(`${path}.json`, JSON.stringify(normalizedMeta)),
        ]);
      })()
        .catch(console.error)
        .finally(() => {
          if (pendingWrites.get(path) === writePromise) {
            pendingWrites.delete(path);
          }
        });

      pendingWrites.set(path, writePromise);
      await writePromise;
    },

    async del(path) {
      if (!isSafeCacheKey(path)) return;

      const pending = pendingWrites.get(path);
      if (pending) await pending;

      const promises = [store.removeItem(path), store.removeItem(`${path}.json`)];
      await Promise.all(promises).catch(() => void 0);
    },

    async clear() {
      await Promise.allSettled(pendingWrites.values());
      await store.clear();
    },
  };
}

export interface CachedData {
  data: Buffer;
  meta: OutgoingHttpHeaders;
}

export type PayloadData = Omit<CachedData, 'data'> & { data: Buffer | Uint8Array | Blob };

export interface CacheStorage {
  set: (path: string, val: PayloadData) => Promise<void>;
  get: (path: string) => Promise<CachedData | undefined>;
  del: (path: string) => Promise<void>;
  clear: () => Promise<void>;
}
