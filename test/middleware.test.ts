import { existsSync } from 'node:fs';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createApp,
  createRouter,
  defineEventHandler,
  sendWebResponse,
  setResponseStatus,
  toNodeListener,
  type EventHandler,
} from 'h3';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { createIPXCache } from '../src/runtime/server/cache';
import { createIPXCacheMiddleware } from '../src/runtime/server/handler';
import { processPath } from '../src/runtime/utils/path';

async function startTestServer(downstreamHandler: EventHandler, maxAge = 60, cacheDir: string) {
  const app = createApp();
  app.use(createIPXCacheMiddleware({ ipxPrefix: '/_ipx', cacheDir, maxAge }));

  const router = createRouter();
  router.use('/_ipx/**', downstreamHandler);
  router.use(
    '/other',
    defineEventHandler(() => 'ok')
  );
  app.use(router);

  const server = createServer(toNodeListener(app));
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server');
  }
  return { server, baseUrl: `http://127.0.0.1:${address.port}`, port: address.port };
}

function rawHttpGet(port: number, path: string): Promise<{ statusCode: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('createIPXCacheMiddleware', () => {
  let cacheDir: string;
  let activeServer: Server | undefined;

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), 'nuxt-ipx-mw-test-'));
  });

  afterEach(async () => {
    vi.useRealTimers();
    if (activeServer) {
      await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
      activeServer = undefined;
    }
    await rm(cacheDir, { recursive: true, force: true });
  });

  it('short-circuits on cache HIT without invoking downstream handler and bypasses non-IPX / POST', async () => {
    let downstreamCalls = 0;
    const payload = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    const { server, baseUrl } = await startTestServer(
      defineEventHandler((event) => {
        downstreamCalls++;
        return sendWebResponse(
          event,
          new Response(payload, {
            status: 200,
            headers: {
              'content-type': 'image/png',
              etag: '"png-1"',
              'cache-control': 'max-age=300, public, s-maxage=300',
            },
          })
        );
      }),
      60,
      cacheDir
    );
    activeServer = server;

    // Non-IPX route bypasses middleware
    const otherRes = await fetch(`${baseUrl}/other`);
    expect(otherRes.status).toBe(200);
    expect(otherRes.headers.get('cache-status')).toBeNull();

    // Non-GET/HEAD method bypasses middleware
    const postRes = await fetch(`${baseUrl}/_ipx/w_10/test.png`, { method: 'POST' });
    expect(postRes.status).toBe(200);
    expect(downstreamCalls).toBe(1);

    // First GET -> MISS
    const res1 = await fetch(`${baseUrl}/_ipx/w_10/test.png`);
    expect(res1.status).toBe(200);
    expect(res1.headers.get('cache-status')).toBe('MISS');
    expect(res1.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=60, no-transform');
    expect(Buffer.from(await res1.arrayBuffer()).equals(Buffer.from(payload))).toBe(true);
    expect(downstreamCalls).toBe(2);

    // Second GET -> HIT (downstream MUST NOT be called)
    const res2 = await fetch(`${baseUrl}/_ipx/w_10/test.png`);
    expect(res2.status).toBe(200);
    expect(res2.headers.get('cache-status')).toBe('HIT');
    expect(res2.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=60, no-transform');
    expect(Buffer.from(await res2.arrayBuffer()).equals(Buffer.from(payload))).toBe(true);
    expect(downstreamCalls).toBe(2);
  });

  it('captures Uint8Array streams, res.write(), res.end(chunk), and handles HEAD properly', async () => {
    let downstreamCalls = 0;
    const chunkA = new Uint8Array([1, 2, 3]);
    const chunkB = Buffer.from([4, 5, 6]);

    const { server, baseUrl } = await startTestServer(
      defineEventHandler((event) => {
        downstreamCalls++;
        if (event.path.includes('stream')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(chunkA);
              controller.enqueue(new Uint8Array(chunkB));
              controller.close();
            },
          });
          return sendWebResponse(
            event,
            new Response(stream, {
              status: 200,
              headers: { 'content-type': 'image/webp', etag: '"stream-1"' },
            })
          );
        }

        if (event.path.includes('end-uint8')) {
          event.node.res.statusCode = 200;
          event.node.res.setHeader('content-type', 'image/webp');
          event.node.res.end(chunkA);
          return;
        }

        event.node.res.writeHead(200, {
          'content-type': 'image/webp',
          'cache-control': 'max-age=300, public',
        });
        event.node.res.write(chunkA);
        event.node.res.end(chunkB);
      }),
      120,
      cacheDir
    );
    activeServer = server;

    // 1. ReadableStream of Uint8Array via sendWebResponse
    const s1 = await fetch(`${baseUrl}/_ipx/w_10/stream.png`);
    expect(s1.status).toBe(200);
    expect(s1.headers.get('cache-status')).toBe('MISS');
    expect(Buffer.from(await s1.arrayBuffer())).toEqual(Buffer.from([1, 2, 3, 4, 5, 6]));

    const s2 = await fetch(`${baseUrl}/_ipx/w_10/stream.png`);
    expect(s2.headers.get('cache-status')).toBe('HIT');
    expect(Buffer.from(await s2.arrayBuffer())).toEqual(Buffer.from([1, 2, 3, 4, 5, 6]));
    expect(downstreamCalls).toBe(1);

    // 2. HEAD HIT short-circuits with content-length and empty body
    const headHit = await fetch(`${baseUrl}/_ipx/w_10/stream.png`, { method: 'HEAD' });
    expect(headHit.status).toBe(200);
    expect(headHit.headers.get('cache-status')).toBe('HIT');
    expect(headHit.headers.get('content-length')).toBe('6');
    expect((await headHit.arrayBuffer()).byteLength).toBe(0);
    expect(downstreamCalls).toBe(1);

    // 3. Direct res.end(Uint8Array)
    const u1 = await fetch(`${baseUrl}/_ipx/w_10/end-uint8.png`);
    expect(u1.headers.get('cache-status')).toBe('MISS');
    expect(Buffer.from(await u1.arrayBuffer())).toEqual(Buffer.from(chunkA));

    const u2 = await fetch(`${baseUrl}/_ipx/w_10/end-uint8.png`);
    expect(u2.headers.get('cache-status')).toBe('HIT');
    expect(Buffer.from(await u2.arrayBuffer())).toEqual(Buffer.from(chunkA));
    expect(downstreamCalls).toBe(2);

    // 4. writeHead + write(Uint8Array) + end(Buffer) preserves configured maxAge
    const w1 = await fetch(`${baseUrl}/_ipx/w_10/writehead.png`);
    expect(w1.headers.get('cache-status')).toBe('MISS');
    expect(w1.headers.get('cache-control')).toBe('public, max-age=120, s-maxage=120, no-transform');
    expect(Buffer.from(await w1.arrayBuffer())).toEqual(Buffer.from([1, 2, 3, 4, 5, 6]));

    const w2 = await fetch(`${baseUrl}/_ipx/w_10/writehead.png`);
    expect(w2.headers.get('cache-status')).toBe('HIT');
    expect(w2.headers.get('cache-control')).toBe('public, max-age=120, s-maxage=120, no-transform');
    expect(downstreamCalls).toBe(3);
  });

  it('ignores 0-byte, non-200, and HEAD MISS responses', async () => {
    let downstreamCalls = 0;

    const { server, baseUrl } = await startTestServer(
      defineEventHandler((event) => {
        downstreamCalls++;
        if (event.path.includes('empty')) {
          event.node.res.statusCode = 200;
          event.node.res.end();
          return;
        }
        if (event.path.includes('not-found')) {
          setResponseStatus(event, 404);
          return 'missing';
        }
        return Buffer.from('head-miss-body');
      }),
      60,
      cacheDir
    );
    activeServer = server;

    const emptyRes1 = await fetch(`${baseUrl}/_ipx/w_10/empty.png`);
    expect(emptyRes1.status).toBe(200);
    expect(emptyRes1.headers.get('cache-status')).toBe('MISS');

    const emptyRes2 = await fetch(`${baseUrl}/_ipx/w_10/empty.png`);
    expect(emptyRes2.headers.get('cache-status')).toBe('MISS');
    expect(downstreamCalls).toBe(2);

    const notFound1 = await fetch(`${baseUrl}/_ipx/w_10/not-found.png`);
    expect(notFound1.status).toBe(404);
    expect(notFound1.headers.get('cache-status')).toBe('MISS');
    expect(notFound1.headers.get('cache-control')).toBeNull();

    const notFound2 = await fetch(`${baseUrl}/_ipx/w_10/not-found.png`);
    expect(notFound2.status).toBe(404);
    expect(downstreamCalls).toBe(4);

    // HEAD MISS should not populate cache with empty body
    await fetch(`${baseUrl}/_ipx/w_10/head-miss.png`, { method: 'HEAD' });
    const afterHead = await fetch(`${baseUrl}/_ipx/w_10/head-miss.png`);
    expect(afterHead.headers.get('cache-status')).toBe('MISS');
    expect(downstreamCalls).toBe(6);
  });

  it('supports If-None-Match 304, ipx-purge bypass, and single-TTL expiration', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const start = new Date('2026-01-01T00:00:00.000Z').getTime();
    vi.setSystemTime(start);

    let version = 0;
    const { server, baseUrl } = await startTestServer(
      defineEventHandler((event) => {
        version++;
        return sendWebResponse(
          event,
          new Response(Buffer.from(`v${version}`), {
            status: 200,
            headers: {
              'content-type': 'image/webp',
              etag: `"v${version}"`,
              'cache-control': 'max-age=300, public',
            },
          })
        );
      }),
      10,
      cacheDir
    );
    activeServer = server;

    // 1. MISS -> caches v1
    const r1 = await fetch(`${baseUrl}/_ipx/w_10/logo.png`);
    expect(r1.headers.get('cache-status')).toBe('MISS');
    expect(await r1.text()).toBe('v1');

    // 2. If-None-Match exact & weak ETag -> 304 HIT without calling downstream
    const r304Exact = await fetch(`${baseUrl}/_ipx/w_10/logo.png`, {
      headers: { 'if-none-match': '"v1"' },
    });
    expect(r304Exact.status).toBe(304);
    expect(r304Exact.headers.get('cache-status')).toBe('HIT');
    expect(version).toBe(1);

    const r304Weak = await fetch(`${baseUrl}/_ipx/w_10/logo.png`, {
      headers: { 'if-none-match': 'W/"v1"' },
    });
    expect(r304Weak.status).toBe(304);
    expect(r304Weak.headers.get('cache-status')).toBe('HIT');
    expect(version).toBe(1);

    // 3. cache-control: ipx-purge -> bypasses cache and stores v2
    const rPurge = await fetch(`${baseUrl}/_ipx/w_10/logo.png`, {
      headers: { 'cache-control': 'ipx-purge' },
    });
    expect(rPurge.status).toBe(200);
    expect(rPurge.headers.get('cache-status')).toBe('MISS');
    expect(await rPurge.text()).toBe('v2');
    expect(version).toBe(2);

    // 4. Advance past maxAge (11s < 2 * 10s) -> entry expires and downstream produces v3
    vi.setSystemTime(start + 11_000);
    const rExpired = await fetch(`${baseUrl}/_ipx/w_10/logo.png`);
    expect(rExpired.status).toBe(200);
    expect(rExpired.headers.get('cache-status')).toBe('MISS');
    expect(await rExpired.text()).toBe('v3');
    expect(version).toBe(3);
  });

  it('prevents path traversal requests from writing outside cacheDir', async () => {
    const { server, port } = await startTestServer(
      defineEventHandler(() => Buffer.from('traversal-payload')),
      60,
      cacheDir
    );
    activeServer = server;

    const payloads = [
      '/_ipx/w_10/%2e%2e/%2e%2e/escaped.png',
      '/_ipx/w_10/..%2f..%2fescaped.png',
      '/_ipx/w_10/..%5c..%5cescaped.png',
      '/_ipx/w_10/..:..:escaped.png',
      '/_ipx/w_10/../../escaped-raw.png',
    ];

    for (const p of payloads) {
      const res = await rawHttpGet(port, p);
      expect(res.statusCode).toBe(200);
    }

    // Wait briefly for async cacheStore.set calls to flush
    await new Promise((r) => setTimeout(r, 50));

    expect(existsSync(join(dirname(cacheDir), 'escaped.png'))).toBe(false);
    expect(existsSync(join(dirname(cacheDir), 'escaped-raw.png'))).toBe(false);
    const entries = await readdir(cacheDir);
    expect(entries).toContain('_hashed');
  });

  it('overrides stale disk cache-control on HIT and downstream 304 MISS responses with configured maxAge', async () => {
    const store = createIPXCache(cacheDir, 45);
    const key = processPath('/_ipx/', '/_ipx/w_10/stale.png');
    await store.set(key, {
      data: Buffer.from('cached-image'),
      meta: {
        etag: '"stale-etag"',
        'content-type': 'image/webp',
        'cache-control': 'max-age=300, public, s-maxage=300',
        expires: new Date(Date.now() + 45_000).toUTCString(),
      },
    });

    const { server, baseUrl } = await startTestServer(
      defineEventHandler((event) => {
        event.node.res.writeHead(304, '', [
          'cache-control',
          'max-age=300, public, s-maxage=300',
          'etag',
          '"miss-304"',
        ]);
        event.node.res.end();
      }),
      45,
      cacheDir
    );
    activeServer = server;

    const hit200 = await fetch(`${baseUrl}/_ipx/w_10/stale.png`);
    expect(hit200.status).toBe(200);
    expect(hit200.headers.get('cache-status')).toBe('HIT');
    expect(hit200.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45, no-transform');

    const hit304 = await fetch(`${baseUrl}/_ipx/w_10/stale.png`, {
      headers: { 'if-none-match': '"stale-etag"' },
    });
    expect(hit304.status).toBe(304);
    expect(hit304.headers.get('cache-status')).toBe('HIT');
    expect(hit304.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45, no-transform');

    const miss304 = await fetch(`${baseUrl}/_ipx/w_10/uncached-304.png`);
    expect(miss304.status).toBe(304);
    expect(miss304.headers.get('cache-status')).toBe('MISS');
    expect(miss304.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45, no-transform');
  });
});
