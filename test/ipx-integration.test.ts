import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterAll } from 'vitest';
import { setup, fetch as e2eFetch } from '@nuxt/test-utils/e2e';

const fixtureDir = fileURLToPath(new URL('./fixtures/ipx', import.meta.url));
const cacheDir = fileURLToPath(new URL('./fixtures/ipx/.cache', import.meta.url));

rmSync(cacheDir, { recursive: true, force: true });

describe('ipx integration', async () => {
  await setup({
    rootDir: fixtureDir,
  });

  afterAll(() => {
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it('caches /_ipx/** responses, preserves maxAge, handles 304 and ipx-purge', async () => {
    const res1 = await e2eFetch('/_ipx/f_webp&w_10/pixel.png');
    expect(res1.status).toBe(200);
    expect(res1.headers.get('cache-status')).toBe('MISS');
    expect(res1.headers.get('cache-control')).toBe('public, max-age=120, s-maxage=120, no-transform');
    expect(res1.headers.get('content-type')).toBe('image/webp');
    const body1 = Buffer.from(await res1.arrayBuffer());
    expect(body1.byteLength).toBeGreaterThan(0);

    const res2 = await e2eFetch('/_ipx/f_webp&w_10/pixel.png');
    expect(res2.status).toBe(200);
    expect(res2.headers.get('cache-status')).toBe('HIT');
    expect(res2.headers.get('cache-control')).toBe('public, max-age=120, s-maxage=120, no-transform');
    expect(res2.headers.get('content-type')).toBe('image/webp');
    const body2 = Buffer.from(await res2.arrayBuffer());
    expect(body2.equals(body1)).toBe(true);

    const etag = res2.headers.get('etag');
    expect(etag).toBeTruthy();

    const res304 = await e2eFetch('/_ipx/f_webp&w_10/pixel.png', {
      headers: { 'if-none-match': etag! },
    });
    expect(res304.status).toBe(304);
    expect(res304.headers.get('cache-status')).toBe('HIT');
    expect(res304.headers.get('cache-control')).toBe('public, max-age=120, s-maxage=120, no-transform');
    expect(res304.headers.get('cache-control')).toBe('public, max-age=120, s-maxage=120, no-transform');

    const resPurge = await e2eFetch('/_ipx/f_webp&w_10/pixel.png', {
      headers: { 'cache-control': 'ipx-purge' },
    });
    expect(resPurge.status).toBe(200);
    expect(resPurge.headers.get('cache-status')).toBe('MISS');
    expect(resPurge.headers.get('cache-control')).toBe('public, max-age=120, s-maxage=120, no-transform');
    const body3 = Buffer.from(await resPurge.arrayBuffer());
    expect(body3.equals(body1)).toBe(true);
  });
});
