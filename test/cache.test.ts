import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { createIPXCache } from '../src/runtime/server/cache';

describe('createIPXCache', () => {
  let cacheDir: string;

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), 'nuxt-ipx-cache-test-'));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(cacheDir, { recursive: true, force: true });
  });

  it('returns raw Buffer from get() instead of Blob', async () => {
    const cache = createIPXCache(cacheDir, 60);
    const payload = Buffer.from([0x52, 0x49, 0x46, 0x46]);

    await cache.set('localhost/w_100/test.webp', {
      data: payload,
      meta: {
        'content-type': 'image/webp',
        'cache-control': 'public, max-age=60, s-maxage=60, no-transform',
        etag: '"abc"',
      },
    });

    const cached = await cache.get('localhost/w_100/test.webp');
    expect(cached).toBeDefined();
    expect(Buffer.isBuffer(cached!.data)).toBe(true);
    expect(cached!.data.equals(payload)).toBe(true);
    expect(cached!.meta['content-type']).toBe('image/webp');
  });

  it('treats 0-byte files and missing metadata as cache misses and cleans them up', async () => {
    const cache = createIPXCache(cacheDir, 60);

    const zeroKey = 'localhost/w_100/zero.webp';
    const zeroFile = join(cacheDir, zeroKey);
    await mkdir(dirname(zeroFile), { recursive: true });
    await writeFile(zeroFile, Buffer.alloc(0));
    await writeFile(
      `${zeroFile}.json`,
      JSON.stringify({ expires: new Date(Date.now() + 60_000).toUTCString() })
    );

    expect(await cache.get(zeroKey)).toBeUndefined();
    expect(existsSync(zeroFile)).toBe(false);

    const orphanKey = 'localhost/w_100/orphan.webp';
    const orphanFile = join(cacheDir, orphanKey);
    await writeFile(orphanFile, Buffer.from('abc'));
    expect(await cache.get(orphanKey)).toBeUndefined();
    expect(existsSync(orphanFile)).toBe(false);
  });

  it('expires entries after maxAge (not 2 * maxAge) and deletes files', async () => {
    vi.useFakeTimers();
    const start = new Date('2026-01-01T00:00:00.000Z').getTime();
    vi.setSystemTime(start);

    const maxAge = 10;
    const cache = createIPXCache(cacheDir, maxAge);
    const key = 'localhost/w_100/ttl.webp';

    await cache.set(key, {
      data: Buffer.from('image-bytes'),
      meta: {
        expires: new Date(start + maxAge * 1000).toUTCString(),
        'content-type': 'image/webp',
      },
    });

    vi.setSystemTime(start + 9_000);
    expect(await cache.get(key)).toBeDefined();

    // Past maxAge (11s) but well before 2 * maxAge (20s)
    vi.setSystemTime(start + 11_000);
    expect(await cache.get(key)).toBeUndefined();
    expect(existsSync(join(cacheDir, key))).toBe(false);
    expect(existsSync(join(cacheDir, `${key}.json`))).toBe(false);
  });

  it('blocks direct traversal keys from reading or writing outside cacheDir', async () => {
    const parentTarget = join(dirname(cacheDir), 'outside-secret.txt');
    await writeFile(parentTarget, 'top-secret');

    try {
      const cache = createIPXCache(cacheDir, 60);
      await cache.set('../../outside-write.txt', {
        data: Buffer.from('pwned'),
        meta: { expires: new Date(Date.now() + 60_000).toUTCString() },
      });
      await cache.set('..:..:outside-colon.txt', {
        data: Buffer.from('pwned'),
        meta: { expires: new Date(Date.now() + 60_000).toUTCString() },
      });

      expect(existsSync(join(dirname(cacheDir), 'outside-write.txt'))).toBe(false);
      expect(existsSync(join(dirname(cacheDir), 'outside-colon.txt'))).toBe(false);
      expect(await cache.get('../outside-secret.txt')).toBeUndefined();
      expect(await cache.get('..:outside-secret.txt')).toBeUndefined();
    } finally {
      await rm(parentTarget, { force: true });
    }
  });
});
